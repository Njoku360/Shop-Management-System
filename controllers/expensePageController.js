const crypto = require('crypto');
const Expense = require('../models/Expense');
const User = require('../models/User');
const expenseService = require('../services/expenseService');
const voidService = require('../services/voidService');

const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const EXPENSE_PAGE_SIZE = 10;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// GET /owner/expenses
exports.list = async (req, res, next) => {
  try {
    const monthKey = req.query.month === undefined
      ? expenseService.currentMonthKey()
      : String(req.query.month);
    const range = expenseService.monthRange(monthKey);
    if (!range) {
      req.flash('error', 'Choose a valid expense month.');
      return res.redirect('/owner/expenses');
    }

    const search = String(req.query.q || '').trim().slice(0, 80);
    const requestedPage = Number.parseInt(req.query.page, 10);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const isPartial = req.query.partial === '1';
    const filter = {
      shop: req.user.shop,
      spentAt: { $gte: range.start, $lt: range.end },
    };

    if (search) {
      const matcher = { $regex: escapeRegex(search), $options: 'i' };
      const staffIds = await User.distinct('_id', {
        shop: req.user.shop,
        role: 'attendant',
        name: matcher,
      });
      filter.$or = [
        { category: matcher },
        { note: matcher },
        { paidFrom: matcher },
        ...(staffIds.length ? [{ staff: { $in: staffIds } }] : []),
      ];
    }

    const [totalExpenses, staffList, summary] = await Promise.all([
      Expense.countDocuments(filter),
      isPartial ? Promise.resolve([]) : User.find({ shop: req.user.shop, role: 'attendant' }).sort({ name: 1 }),
      isPartial ? Promise.resolve(null) : expenseService.monthSummary(req.user.shop, monthKey),
    ]);
    const totalPages = Math.ceil(totalExpenses / EXPENSE_PAGE_SIZE);
    const currentPage = totalPages ? Math.min(page, totalPages) : 1;
    const expenses = await Expense.find(filter)
      .sort({ spentAt: -1, createdAt: -1, _id: -1 })
      .skip((currentPage - 1) * EXPENSE_PAGE_SIZE)
      .limit(EXPENSE_PAGE_SIZE)
      .populate('staff', 'name');

    if (isPartial) res.set('X-Result-Count', String(totalExpenses));
    res.render(isPartial ? 'partials/expense-results' : 'expenses', {
      title: 'Expenses',
      user: req.user,
      expenses,
      staffList,
      summary,
      monthKey,
      search,
      currentPage,
      totalPages,
      totalExpenses,
      currentMonth: expenseService.currentMonthKey(),
      categories: Expense.CATEGORIES,
      clientId: crypto.randomUUID(), // lets the server ignore a double tap
      today: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }), // YYYY-MM-DD
      preset: { category: req.query.category || '', staffId: req.query.staffId || '' }
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/expenses
exports.add = async (req, res, next) => {
  try {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

    const result = await expenseService.createExpense({
      shopId: req.user.shop,
      user: req.user,
      data: {
        clientId: req.body.clientId,
        category: req.body.category,
        amount: req.body.amount,
        paidFrom: req.body.paidFrom,
        staffId: req.body.staffId,
        note: req.body.note,
        // Today means "now". Another day is saved as that date.
        spentAt: req.body.spentAt && req.body.spentAt !== today ? req.body.spentAt : '',
      },
    });

    if (result.error) {
      req.flash('error', result.error);
    } else {
      req.flash('success', `${result.expense.category} expense saved: ${naira(result.expense.amount)}.`);
    }
    res.redirect('/owner/expenses');
  } catch (err) {
    next(err);
  }
};

// POST /owner/expenses/:id/void
exports.voidExpense = async (req, res, next) => {
  try {
    const result = await voidService.voidExpense({
      shopId: req.user.shop,
      user: req.user,
      expenseId: req.params.id,
      reason: req.body.reason,
    });

    if (result.error) {
      req.flash('error', result.error);
    } else if (result.alreadyVoided) {
      req.flash('error', 'This expense was already voided.');
    } else {
      req.flash('success', 'Expense voided. The money is reversed.');
    }
    res.redirect('/owner/expenses');
  } catch (err) {
    next(err);
  }
};