const mongoose = require('mongoose');

// The choices on the form. Add or rename them here.
const CATEGORIES = ['Transport', 'Electricity', 'Salary', 'Rent', 'Generator fuel', 'Other'];

// Where the money came from.
const PAID_FROM = ['drawer', 'transfer', 'owner'];

const expenseSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },

    category: { type: String, enum: CATEGORIES, required: true },

    amount: { type: Number, required: true, min: 0.01 },

    // 'drawer' = cash from the shop drawer, 'transfer' = from the shop account,
    // 'owner' = the owner's own pocket (never counted in the closing check).
    paidFrom: { type: String, enum: PAID_FROM, required: true },

    // Set only for the Salary category: which attendant was paid.
    staff: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },

    note: { type: String, trim: true, default: '' },

    // The day it was paid.
    spentAt: { type: Date, required: true, default: Date.now },

    // Made by the form when it opens. Stops a double tap from saving the expense twice.
    clientId: { type: String, default: null },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    voided: { type: Boolean, default: false, index: true },
    voidedAt: { type: Date, default: null },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    voidReason: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

// A form can only be saved once per shop.
expenseSchema.index(
  { shop: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

// Fast lists, newest first.
expenseSchema.index({ shop: 1, spentAt: -1 });

const Expense = mongoose.model('Expense', expenseSchema);

module.exports = Expense;
module.exports.CATEGORIES = CATEGORIES;
module.exports.PAID_FROM = PAID_FROM;