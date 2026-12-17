const mongoose = require('mongoose')

const paymentSchema = new mongoose.Schema(
    {
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true },

        // What the money was for .
        kind: {
            type: String,
            required: true,
            enum: ['sale', 'debt', 'purchase', 'supplier', 'expense', 'refund', 'void', 'return']
        },

        // 'in' = money came into the shop. 'out' = money left the shop.
        direction: { type: String, required: true, enum: ['in', 'out'] },

        // Payment channel/source. Owner-pocket payments are kept out of shop cash closings.
        method: { type: String, required: true, enum: ['cash', 'transfer', 'owner'] },

        amount: { type: Number, required: true, min: 0.01 },

        //The sale, purchase or expense this payment belongs to.
        reference: {
            type: mongoose.Schema.Types.ObjectId,
            required: function () { return !['debt', 'supplier'].includes(this.kind); },
            default: null
        },

        //Who recorded it.
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

        // optional
        note: { type: String, trim: true },

        // Set for customer debt payments or supplier payments.
        customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
        supplier: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null, index: true },

        // When it really happened (the phone's clock for offline sales).
        occurredAt: { type: Date, default: Date.now }
    },
    { timestamps: true }
)

// For daily cash and transfer totals.
paymentSchema.index({ shop: 1, occurredAt: -1 })

//One sale can have one cash line and one transfer line, never two of the same kind.
// This also stops a sale's payment being saved twice if the phone send it again.
paymentSchema.index(
    { shop: 1, reference: 1, kind: 1, method: 1 },
    { unique: true, partialFilterExpression: { reference: { $type: 'objectId' } } }
)

//A payment can be added, but never changed or deleted.
const lockedMessage = 'Payments cannot be changed or deleted. Add a new record instead.'

paymentSchema.pre('save', function () {
    if (!this.isNew) throw new Error(lockedMessage)
})

paymentSchema.pre(
    ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndDelete', 'deleteOne', 'deleteMany'],
    function () {
        throw new Error(lockedMessage)
    }
)

module.exports = mongoose.model('Payment', paymentSchema)