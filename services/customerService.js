const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const Sale = require('../models/Sale');
const Payment = require('../models/Payment');
const SaleReturn = require('../models/SaleReturn');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const toId = (id) => new mongoose.Types.ObjectId(String(id));
const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Positive balances are owed; negative balances are unused customer credit.
// Returns { customerId: amountOwed }. Pass customerId to get one customer.
async function getBalances(shopId, customerId = null) {
  const shop = toId(shopId);
  const customerFilter = customerId ? toId(customerId) : { $ne: null };

  const [credits, paid, held] = await Promise.all([
    Sale.aggregate([
      { $match: { shop, customer: customerFilter, status: { $ne: 'voided' }, voided: { $ne: true } } },
      { $group: { _id: '$customer', credit: { $sum: '$creditAmount' }, used: { $sum: '$storeCreditUsed' } } },
    ]),
    Payment.aggregate([
      { $match: { shop, kind: 'debt', customer: customerFilter } },
      { $group: { _id: '$customer', total: { $sum: '$amount' } } },
    ]),

    SaleReturn.aggregate([
      { $match: { shop, customer: customerFilter } },
      { $group: { _id: '$customer', total: { $sum: '$creditHeld' } } },
    ]),
  ]);

  const balances = {};
  credits.forEach((row) => {
    balances[String(row._id)] = row.credit + row.used;
  });
  paid.forEach((row) => {
    balances[String(row._id)] = (balances[String(row._id)] || 0) - row.total;
  });
  held.forEach((row) => {
    balances[String(row._id)] = (balances[String(row._id)] || 0) - row.total;
  });
  Object.keys(balances).forEach((key) => {
    balances[key] = round2(balances[key]);
  });
  return balances;
}

async function getBalance(shopId, customerId) {
  const balances = await getBalances(shopId, customerId);
  return balances[String(customerId)] || 0;
}

// Credit given and payments received, newest first.
async function getHistory(shopId, customerId) {
  const [sales, voidedSales, payments, returns] = await Promise.all([
    Sale.find({
      shop: shopId,
      customer: customerId,
      status: { $ne: 'voided' },
      $or: [{ creditAmount: { $gt: 0 } }, { storeCreditUsed: { $gt: 0 } }],
      voided: { $ne: true }
    }),
    Sale.find({
      shop: shopId,
      customer: customerId,
      $and: [
        { $or: [{ voided: true }, { status: 'voided' }] },
        { $or: [{ creditAmount: { $gt: 0 } }, { storeCreditUsed: { $gt: 0 } }] },
      ],
    }),
    Payment.find({ shop: shopId, kind: 'debt', customer: customerId }),
    SaleReturn.find({ shop: shopId, customer: customerId, creditHeld: { $gt: 0 } })
]);

  const entries = [
    ...sales.flatMap((sale) => {
      const rows = [];
      if (sale.creditAmount > 0) {
        rows.push({
          type: 'credit',
          date: sale.occurredAt || sale.createdAt,
          amount: sale.creditAmount,
          note: `Sale of ${naira(sale.total)}`,
        });
      }
      if (sale.storeCreditUsed > 0) {
        rows.push({
          type: 'creditUsed',
          date: sale.occurredAt || sale.createdAt,
          amount: sale.storeCreditUsed,
          note: `Used for a purchase of ${naira(sale.total)}`,
        });
      }
      return rows;
    }),
    ...voidedSales.flatMap((sale) => {
      const rows = [];
      const date = sale.voidedAt || sale.updatedAt || sale.createdAt;
      if (sale.creditAmount > 0) {
        rows.push({
          type: 'creditReversed',
          date,
          amount: sale.creditAmount,
          note: `Voided credit sale of ${naira(sale.total)}`,
        });
      }
      if (sale.storeCreditUsed > 0) {
        rows.push({
          type: 'creditReturned',
          date,
          amount: sale.storeCreditUsed,
          note: `Credit restored from voided sale of ${naira(sale.total)}`,
        });
      }
      return rows;
    }),
    ...payments.map((payment) => ({
      type: 'payment',
      date: payment.occurredAt || payment.createdAt,
      amount: payment.amount,
      note: payment.method,
    })),
    ...returns.map((saleReturn) => ({
      type: 'return',
      date: saleReturn.returnedAt,
      amount: saleReturn.creditHeld,
      note: saleReturn.reason,
    }))
  ];
  return entries.sort((a, b) => new Date(b.date) - new Date(a.date));
}

// A customer pays back some or all of what they owe.
// Returns { error } for a problem the owner can fix, or { customer, balance }.
async function recordDebtPayment({ shopId, user, customerId, amount, method }) {
  const value = round2(Number(amount));
  if (!(value > 0)) return { error: 'Enter an amount more than 0.' };
  if (!['cash', 'transfer'].includes(method)) return { error: 'Choose cash or transfer.' };
  if (!mongoose.isValidObjectId(customerId)) return { error: 'Customer not found.' };

  const customer = await Customer.findOne({ _id: customerId, shop: shopId });
  if (!customer) return { error: 'Customer not found.' };

  const balance = await getBalance(shopId, customer._id);
  if (balance <= 0) {
    return {
      error: balance < 0
        ? `This customer has ${naira(-balance)} in held credit, not an amount owed.`
        : 'This customer has no outstanding debt.',
    };
  }
  if (value > balance) {
    return { error: `This customer owes ${naira(balance)}. You cannot record more than that.` };
  }

  await Payment.create({
    shop: shopId,
    kind: 'debt',
    direction: 'in',
    method,
    amount: value,
    customer: customer._id,
    user: user.id, // use your Payment's own name for "who recorded it", if different
    occurredAt: new Date(),
  });

  return { customer, balance: round2(balance - value) };
}

module.exports = { getBalances, getBalance, getHistory, recordDebtPayment, naira };