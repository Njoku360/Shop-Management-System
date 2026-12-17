const mongoose = require('mongoose');

const returnItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },

    // The same unit the item was sold in ('base' or the carton).
    unit: { type: String, required: true },

    unitSize: { type: Number, min: 1 },

    quantity: { type: Number, required: true, min: 0 },

    // The same amount in base units. This is what goes back into stock.
    baseQuantity: { type: Number, required: true, min: 0 },

    // The price it was sold at, per unit.
    unitPrice: { type: Number, required: true, min: 0 },

    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const saleReturnSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },

    // The sale the items came from.
    sale: { type: mongoose.Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },

    // Who holds the credit. Required when creditHeld is more than 0.
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },

    // Made by the form when it opens. Stops a double tap from saving the return twice.
    clientId: { type: String, default: null },

    returnedAt: { type: Date, required: true, default: Date.now },

    items: {
      type: [returnItemSchema],
      validate: [(items) => items.length > 0, 'A return needs at least one item.'],
    },

    // Value of the returned items. Always refundAmount + creditHeld.
    total: { type: Number, required: true, min: 0 },

    refundAmount: { type: Number, default: 0, min: 0 },
    refundMethod: { type: String, default: '' }, // 'cash' or 'transfer' when refundAmount > 0

    // The part kept as credit for the customer. Fixed once saved.
    creditHeld: { type: Number, default: 0, min: 0 },

    reason: { type: String, trim: true, default: '' },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// A form can only be saved once per shop.
saleReturnSchema.index(
  { shop: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

module.exports = mongoose.model('SaleReturn', saleReturnSchema);