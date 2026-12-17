const mongoose = require('mongoose')

// Stock(total number of a product in a shop) model
const stockMovementSchema = new mongoose.Schema(
    {
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true },
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },

        // Always in the product's smallest unit(baseunit). Plus adds stock, minus remove it.
        quantity: {
            type: Number,
            required: true,
            validate: {
                validator: (n) => Number.isFinite(n) && n !== 0,
                message: 'Quantity cannot be zero.'
            }
        },
        
        /*type to check stock
        opening: the amount of stock had before sales or anything happened
        purchase: products added to the stock
        sale: sold a product from the stock
        sale_void: customer didn't buy the product they wanted
        return: customer returned the product after making a purchase
        adjustments: if product was missing from the stock or spoilt*/
        type: {
            type: String,
            required: true,
            enum: ['opening', 'purchase', 'sale', 'void', 'return', 'adjustment']
        },

        // Only for adjustments: why the stock count changed
        reason: {
            type: String,
            enum: ['damage', 'expired', 'miscounted', 'missing', 'other']
        },
        note: { type: String, trim: true },

        // Who recorded it(attendants/owner)
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

        // The sale or purchase that caused a stock change(increases/decreases), if any.
        reference: { type: mongoose.Schema.Types.ObjectId },

        // When it really happened. For offline sales, this is the phone's time.
        occurredAt: { type: Date, default: Date.now }
    },
    { timestamps: true }
)

// Fast lookup of one product's history inside our shop.
stockMovementSchema.index({ shop: 1, product: 1, occurredAt: -1 })

stockMovementSchema.index(
    { shop: 1, reference: 1, type: 1, product: 1 },
    { unique: true, partialFilterExpression: { reference: { $type: 'objectId' } } }
)

/* A movement(record for sale/purchse) can be added, but never change or
deleted, to avoid product missing or a theft. Add a new movement instead.*/
const lockedMessage = 'Stock records cannot be changed or deleted. Add a new record instead.'

stockMovementSchema.pre('save', function () {
    if (!this.isNew) throw new Error(lockedMessage)
})

// Throw an error message if the attendant/owner tries to make an edit/update to a record or delete it.
stockMovementSchema.pre(
    ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndDelete', 'deleteOne', 'deleteMany'],
    () => {
        throw new Error(lockedMessage)
    }
)

module.exports = mongoose.model('StockMovement', stockMovementSchema)