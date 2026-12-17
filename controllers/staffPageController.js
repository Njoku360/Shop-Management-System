const mongoose = require('mongoose');
const User = require('../models/User');
const Expense = require('../models/Expense');

// GET /owner/staff/:id  (what one attendant has been paid)
exports.payHistory = async (req, res, next) => {
  try {
    const staff = mongoose.isValidObjectId(req.params.id)
      ? await User.findOne({ _id: req.params.id, shop: req.user.shop, role: 'attendant' })
      : null;

    if (!staff) {
      req.flash('error', 'Attendant not found.');
      return res.redirect('/owner/users');
    }

    const [payments, totals] = await Promise.all([
      Expense.find({ shop: req.user.shop, category: 'Salary', staff: staff._id })
        .sort({ spentAt: -1, createdAt: -1 })
        .limit(100),
      Expense.aggregate([
        {
          $match: {
            shop: new mongoose.Types.ObjectId(String(req.user.shop)),
            category: 'Salary',
            staff: staff._id,
          },
        },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
    ]);

    res.render('staff-pay', {
      title: staff.name,
      user: req.user,
      staff,
      payments,
      totalPaid: totals[0] ? totals[0].total : 0,
    });
  } catch (err) {
    next(err);
  }
};