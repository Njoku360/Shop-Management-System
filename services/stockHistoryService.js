const mongoose = require('mongoose');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');

const PAGE_SIZE = 30;
const DAY = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MOVEMENT_TYPES = new Set(['opening', 'purchase', 'sale', 'void', 'return', 'adjustment']);

function isCalendarDate(value) {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

async function getHistory({ shopId, productId, page = 1, type = '', from = '', to = '' }) {
  if (!mongoose.isValidObjectId(productId)) return null;

  const shop = new mongoose.Types.ObjectId(String(shopId));
  const product = await Product.findOne({ _id: productId, shop })
    .select('name baseUnit')
    .lean();
  if (!product) return null;

  if ([type, from, to].some((value) => typeof value !== 'string')) {
    return { error: 'Enter valid history filters.' };
  }
  if (type && !MOVEMENT_TYPES.has(type)) return { error: 'Choose a valid stock activity type.' };
  if ((from && !isCalendarDate(from)) || (to && !isCalendarDate(to))) {
    return { error: 'Enter valid dates for the history filter.' };
  }
  if (from && to && from > to) {
    return { error: 'The start date must be on or before the end date.' };
  }

  const baseFilter = { shop, product: product._id };
  const filter = { ...baseFilter };
  if (type) filter.type = type;
  if (from || to) {
    filter.occurredAt = {};
    if (from) filter.occurredAt.$gte = new Date(`${from}T00:00:00+01:00`);
    if (to) filter.occurredAt.$lt = new Date(new Date(`${to}T00:00:00+01:00`).getTime() + DAY);
  }

  // Current stock and each displayed balance include all movement types and dates.
  const [totalAgg] = await StockMovement.aggregate([
    { $match: baseFilter },
    { $group: { _id: null, stock: { $sum: '$quantity' } } },
  ]);
  const currentStock = totalAgg ? totalAgg.stock : 0;
  const total = await StockMovement.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(Math.max(parseInt(page, 10) || 1, 1), pages);
  const skip = (current - 1) * PAGE_SIZE;

  const sort = { occurredAt: -1, createdAt: -1, _id: -1 }; // newest first

  const movements = await StockMovement.find(filter)
    .sort(sort)
    .skip(skip)
    .limit(PAGE_SIZE)
    .populate('user', 'name username')
    .lean();

  let rows;
  if (!type && !from && !to) {
    const newer = skip
      ? await StockMovement.find(baseFilter).sort(sort).limit(skip).select('quantity').lean()
      : [];
    let running = currentStock - newer.reduce((sum, movement) => sum + (Number(movement.quantity) || 0), 0);
    rows = movements.map((m) => {
      const row = {
        id: m._id,
        type: m.type,
        quantity: m.quantity,
        occurredAt: m.occurredAt || m.createdAt,
        by: m.user ? m.user.name || m.user.username : '',
        balanceAfter: running,
      };
      running -= Number(m.quantity) || 0;
      return row;
    });
  } else {
    rows = await Promise.all(movements.map(async (m) => {
      const newer = await StockMovement.aggregate([
        {
          $match: {
            ...baseFilter,
            $or: [
              { occurredAt: { $gt: m.occurredAt } },
              { occurredAt: m.occurredAt, createdAt: { $gt: m.createdAt } },
              { occurredAt: m.occurredAt, createdAt: m.createdAt, _id: { $gt: m._id } },
            ],
          },
        },
        { $group: { _id: null, quantity: { $sum: '$quantity' } } },
      ]);
      const newerSum = newer.length ? Number(newer[0].quantity) || 0 : 0;
      return {
        id: m._id,
        type: m.type,
        quantity: m.quantity,
        occurredAt: m.occurredAt || m.createdAt,
        by: m.user ? m.user.name || m.user.username : '',
        balanceAfter: currentStock - newerSum,
      };
    }));
  }

  return {
    product,
    currentStock,
    rows,
    page: current,
    pages,
    total,
    filters: { type, from, to },
  };
}

module.exports = { getHistory };