const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const User = require('../models/User');
const Payment = require('../models/Payment');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const toId = (id) => new mongoose.Types.ObjectId(String(id));
const submissionLocks = new Map();

function withSubmissionLock(key, operation) {
  const previous = submissionLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  submissionLocks.set(key, queued);

  return previous.then(async () => {
    try {
      return await operation();
    } finally {
      release();
      if (submissionLocks.get(key) === queued) submissionLocks.delete(key);
    }
  });
}

// Money out for expenses paid from the drawer or by transfer.
// Expenses from the owner's pocket make no payment, so the closing check ignores them.
// Safe to run twice for the same expense: it only fills in what is missing.
async function recordPayment({ shopId, user, expense }) {
  if (expense.paidFrom === 'owner') return;

  const done = await Payment.exists({ shop: shopId, kind: 'expense', reference: expense._id });
  if (done) return;

  await Payment.create({
    shop: shopId,
    kind: 'expense',
    direction: 'out',
    method: expense.paidFrom === 'drawer' ? 'cash' : 'transfer',
    amount: expense.amount,
    reference: expense._id,
    user: user.id, // use your Payment's own name for "who recorded it", if different
    occurredAt: expense.spentAt,
  });
}

// Saves an expense.
// Returns { error } for a problem the owner can fix, or { expense }.
//
// data = { clientId, category, amount, paidFrom, staffId, note, spentAt }
async function createExpense({ shopId, user, data }) {
  const clientId = typeof data.clientId === 'string' ? data.clientId.trim().slice(0, 80) : '';
  if (!clientId) return { error: 'Refresh the expense form and try again.' };

  return withSubmissionLock(`${shopId}:${clientId}`, () =>
    createExpenseOnce({ shopId, user, data }, clientId)
  );
}

async function createExpenseOnce({ shopId, user, data }, clientId) {
  // The same form sent twice: finish anything missing and change nothing else.
  const existing = await Expense.findOne({ shop: shopId, clientId });
  if (existing) {
    await recordPayment({ shopId, user, expense: existing });
    return { expense: existing };
  }

  if (!Expense.CATEGORIES.includes(data.category)) return { error: 'Choose a category.' };
  if (!Expense.PAID_FROM.includes(data.paidFrom)) return { error: 'Choose where the money came from.' };

  const amount = round2(Number(data.amount));
  if (!Number.isFinite(amount) || !(amount > 0)) return { error: 'Enter an amount more than 0.' };

  // Salary must say which attendant was paid.
  let staffId = null;
  if (data.category === 'Salary') {
    if (!data.staffId || !mongoose.isValidObjectId(data.staffId)) {
      return { error: 'Choose the attendant who was paid.' };
    }
    const staff = await User.findOne({ _id: data.staffId, shop: shopId, role: 'attendant' });
    if (!staff) return { error: 'Attendant not found.' };
    staffId = staff._id;
  }

  let spentAt = new Date();
  if (data.spentAt) {
    const chosen = new Date(data.spentAt);
    if (Number.isNaN(chosen.getTime())) return { error: 'The date is not valid.' };
    if (chosen.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      return { error: 'The date cannot be in the future.' };
    }
    spentAt = chosen;
  }

  let expense;
  try {
    expense = await Expense.create({
      shop: shopId,
      category: data.category,
      amount,
      paidFrom: data.paidFrom,
      staff: staffId,
      note: String(data.note || '').trim().slice(0, 300),
      spentAt,
      clientId,
      createdBy: user.id,
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    expense = await Expense.findOne({ shop: shopId, clientId });
    if (!expense) throw err;
  }

  await recordPayment({ shopId, user, expense });
  return { expense };
}

function currentMonthKey() {
  const lagosNow = new Date(Date.now() + 60 * 60 * 1000);
  return `${lagosNow.getUTCFullYear()}-${String(lagosNow.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthRange(monthKey) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) return null;

  const [year, month] = monthKey.split('-').map(Number);
  const lagosOffset = 60 * 60 * 1000;
  const start = new Date(Date.UTC(year, month - 1, 1) - lagosOffset);
  const end = new Date(Date.UTC(year, month, 1) - lagosOffset);
  const monthName = new Date(start.getTime() + lagosOffset).toLocaleString('en-GB', {
    timeZone: 'Africa/Lagos',
    month: 'long',
    year: 'numeric',
  });

  return { monthKey, start, end, monthName };
}

async function expensesForMonth(shopId, monthKey) {
  const range = monthRange(monthKey);
  if (!range) throw new Error('Invalid expense month.');

  return Expense.find({
    shop: shopId,
    spentAt: { $gte: range.start, $lt: range.end },
  })
    .sort({ spentAt: -1, createdAt: -1 })
    .populate('staff', 'name');
}

// Monthly expenses by category (the month is counted in Lagos time).
async function monthSummary(shopId, monthKey) {
  const range = monthRange(monthKey);
  if (!range) throw new Error('Invalid expense month.');

  const rows = await Expense.aggregate([
    {
      $match: {
        shop: toId(shopId),
        spentAt: { $gte: range.start, $lt: range.end },
        voided: { $ne: true },
      },
    },
    { $group: { _id: '$category', total: { $sum: '$amount' } } },
    { $sort: { total: -1 } },
  ]);

  const byCategory = rows.map((row) => ({ category: row._id, total: round2(row.total) }));
  const total = round2(byCategory.reduce((sum, row) => sum + row.total, 0));

  return { monthName: range.monthName, byCategory, total };
}

module.exports = { createExpense, currentMonthKey, expensesForMonth, monthRange, monthSummary };