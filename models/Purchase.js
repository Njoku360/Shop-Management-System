const mongoose = require('mongoose');

// One line of a purchase: which product, how much, at what cost.
const purchaseItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },

    // 'base' (the smallest unit) or the product's carton unit.
    unit: { type: String, required: true },

    // How many were bought, in that unit.
    quantity: { type: Number, required: true, min: 0 },

    // The same amount in base units. This is what is added to stock.
    baseQuantity: { type: Number, required: true, min: 0 },

    // Cost of ONE of that unit, as entered by the owner.
    unitCost: { type: Number, required: true, min: 0 },

    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const purchaseSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },

    // Required when something is still owed. Can be empty for a purchase paid in full.
    supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null, index: true },

    // Made by the form when it opens. Stops a double tap from saving the purchase twice.
    clientId: { type: String, default: null },

    // The day the goods came in.
    purchasedAt: { type: Date, required: true, default: Date.now },

    items: {
      type: [purchaseItemSchema],
      validate: [(items) => items.length > 0, 'A purchase needs at least one item.'],
    },

    total: { type: Number, required: true, min: 0 },

    // Amount still owed after cash payment and any supplier credit used.
    amountOwed: { type: Number, default: 0, min: 0 },

    paidAmount: { type: Number, min: 0 },
    creditUsed: { type: Number, default: 0, min: 0 },

    note: { type: String, trim: true, default: '' },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Set when the owner voids this record. The record itself is never deleted.
    voided: { type: Boolean, default: false, index: true },
    voidedAt: { type: Date, default: null },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    voidReason: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

// A form can only be saved once per shop.
purchaseSchema.index(
  { shop: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

// Fast lists of a supplier's purchases, newest first.
purchaseSchema.index({ shop: 1, supplier: 1, purchasedAt: -1 });

module.exports = mongoose.model('Purchase', purchaseSchema);