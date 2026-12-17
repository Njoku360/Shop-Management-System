const mongoose = require('mongoose')
const customerSchema = new mongoose.Schema(
    {
        // Which shop this customer belongs to.
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },

        name: { type: String, required: true, trim: true },

        // Optional. Helps tell customers with the same name apart.
        phone: { type: String, trim: true, default: ''},

        // Set when the phone made this customer while offline. Stops a retry adding them twice.
        clientId: { type: String, default: null },

        // Customers are switched off, never deleted, so old sales keep their name.
        active: { type: Boolean, default: true },

        createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Users' }
    },
    { timestamps: true }
)

// Fast search by name inside one shop.
customerSchema.index({ shop: 1, name: 1 })

customerSchema.index(
  { shop: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

module.exports = mongoose.model('Customer', customerSchema)