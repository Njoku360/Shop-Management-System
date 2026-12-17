const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const SaleReturn = require('../models/SaleReturn');
const Expense = require('../models/Expense');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// The field on each sale line that holds the cost of ONE unit when it was sold
const ITEM_COST_FIELD = 'costPerBase';

function isCalendarDate(value) {
  if (!ISO.test(value || '')) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

// Midnight in Lagos (UTC+1) for a given year, month, day
function dayStart(y, m, d) {
  return new Date(Date.UTC(y, m, d) - HOUR);
}

// Turns the page's choice into { key, label, from, to }. "to" is NOT included.
function rangeFor({ range, from, to } = {}) {
  const lagos = new Date(Date.now() + HOUR);
  const y = lagos.getUTCFullYear();
  const m = lagos.getUTCMonth();
  const d = lagos.getUTCDate();
  const todayStart = dayStart(y, m, d);

  if (range === 'week') {
    const back = (lagos.getUTCDay() + 6) % 7; // Monday = start of week
    return {
      key: 'week',
      label: 'This week',
      from: new Date(todayStart.getTime() - back * DAY),
      to: new Date(todayStart.getTime() + DAY),
    };
  }

  if (range === 'month') {
    return {
      key: 'month',
      label: 'This month',
      from: dayStart(y, m, 1),
      to: dayStart(y, m + 1, 1),
    };
  }

  if (range === 'custom' && isCalendarDate(from) && isCalendarDate(to)) {
    const start = new Date(from + 'T00:00:00+01:00');
    const end = new Date(new Date(to + 'T00:00:00+01:00').getTime() + DAY);
    const days = (end - start) / DAY;
    if (!isNaN(start) && !isNaN(end) && days > 0 && days <= 366) {
      return { key: 'custom', label: `${from} to ${to}`, from: start, to: end };
    }
  }

  return {
    key: 'today',
    label: 'Today',
    from: todayStart,
    to: new Date(todayStart.getTime() + DAY),
  };
}

async function getSummary({ shopId, from, to }) {
  const shop = new mongoose.Types.ObjectId(String(shopId));

  const saleMatch = {
    shop,
    voided: { $ne: true },
    occurredAt: { $gte: from, $lt: to },
  };

  // 1. Sales total, count and credit given
  const [salesAgg] = await Sale.aggregate([
    { $match: saleMatch },
    {
      $group: {
        _id: null,
        total: { $sum: '$total' },
        count: { $sum: 1 },
        credit: { $sum: { $ifNull: ['$creditAmount', 0] } },
      },
    },
  ]);

  // 2. Cost of goods sold = cost of one unit x quantity, for every line
  const [costAgg] = await Sale.aggregate([
    { $match: saleMatch },
    { $unwind: '$items' },
    {
      $group: {
        _id: null,
        cost: {
          $sum: {
            $multiply: [
              { $ifNull: ['$items.' + ITEM_COST_FIELD, 0] },
              { $ifNull: ['$items.baseQuantity', '$items.quantity'] },
            ],
          },
        },
      },
    },
  ]);

  // 3. Returns in this period: money given back, and the cost of goods that came back
  const returns = await SaleReturn.find({
    shop,
    returnedAt: { $gte: from, $lt: to },
  }).lean();

  let returnsTotal = 0;
  let returnedCost = 0;

  if (returns.length) {
    const saleIds = [...new Set(returns.map((r) => String(r.sale)))];
    const originals = await Sale.find({ shop, _id: { $in: saleIds } })
      .select('items')
      .lean();

    const costMap = new Map();
    originals.forEach((s) => {
      (s.items || []).forEach((it) => {
        const key = `${s._id}|${it.product}|${it.unitSize}`;
        costMap.set(key, Number(it[ITEM_COST_FIELD]) || 0);
      });
    });

    returns.forEach((r) => {
      returnsTotal += Number(r.total) || 0;
      (r.items || []).forEach((it) => {
        const unitSize = Number(it.unitSize) ||
          (Number(it.quantity) ? Number(it.baseQuantity) / Number(it.quantity) : 1);
        const unitCost = costMap.get(`${r.sale}|${it.product}|${unitSize}`) || 0;
        const baseQuantity = Number(it.baseQuantity) ||
          (Number(it.quantity) || 0) * unitSize;
        returnedCost += unitCost * baseQuantity;
      });
    });
  }

  // 4. Expenses by category (includes the ones paid from the owner's pocket)
  const expenseRows = await Expense.aggregate([
    {
      $match: {
        shop,
        voided: { $ne: true },
        spentAt: { $gte: from, $lt: to },
      },
    },
    { $group: { _id: '$category', total: { $sum: '$amount' } } },
    { $sort: { total: -1 } },
  ]);

  const expensesByCategory = expenseRows.map((r) => ({
    category: r._id || 'Other',
    total: r.total,
  }));
  const expensesTotal = round2(expensesByCategory.reduce((a, r) => a + r.total, 0));

  const salesTotal = salesAgg ? salesAgg.total : 0;
  const roundedSalesTotal = round2(salesTotal);
  returnsTotal = round2(returnsTotal);
  const netSales = round2(roundedSalesTotal - returnsTotal);
  const costOfGoods = round2((costAgg ? costAgg.cost : 0) - returnedCost);
  const grossProfit = round2(netSales - costOfGoods);

  return {
    salesCount: salesAgg ? salesAgg.count : 0,
    salesTotal: roundedSalesTotal,
    returnsTotal,
    netSales,
    costOfGoods,
    grossProfit,
    expensesTotal,
    expensesByCategory,
    netProfit: round2(grossProfit - expensesTotal),
    creditGiven: round2(salesAgg ? salesAgg.credit : 0),
  };
}

module.exports = { rangeFor, getSummary };