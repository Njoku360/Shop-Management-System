const mongoose = require('mongoose');

const supplierSchema = new mongoose.Schema(
  {
    // Which shop buys from this supplier.
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },

    name: { type: String, required: true, trim: true },

    // Optional contact number.
    phone: { type: String, trim: true, default: '' },

    // Suppliers are switched off, never deleted, so old purchases keep their name.
    active: { type: Boolean, default: true },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// Fast search by name inside one shop.
supplierSchema.index({ shop: 1, name: 1 });

module.exports = mongoose.model('Supplier', supplierSchema)