const mongoose = require('mongoose')

// One line of a sale: what was sold, in which unit, and what price
const saleItemSchema = new mongoose.Schema(
    {
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        productName: { type: String, required:true }, // saved as it was, even if the product is renamed later

        unitName: { type: String, required: true }, // "packet" or "carton"
        unitSize: { type: Number, required: true, min: 1 }, // smallest units in one of this unit
        quantity: { type: Number, required: true, min: 1 }, // how many of this unit were sold
        baseQuantity: { type: Number, required: true, min: 1 }, // quantity x unitSize, for stock

        unitPrice: { type: Number, required: true, min: 0 }, //price of ONE of this unit, when sold
        costPerBase: { type: Number, required: true, min: 0 }, //cost of one of smallest unit, when sold
        lineTotal: { type: Number, required: true, min: 0 }
    },
    { _id: false }
)

const saleSchema = new mongoose.Schema(
    {
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true },
        
        // Made on the phone when the sale starts. It stops the same sale being saved twice.
        clientId: { type: String, required: true },

        // The attendant or owner who made the sale
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

        items: {
            type: [saleItemSchema],
            validate: { validator: (list) => list.length > 0, message: 'A sale needs at least one item.'},
        },
        total: { type: Number, required: true, min: 0 },

        // A void sale stays on record. Its stock goes back through new stock movements.
        status: { type: String, enum: ['completed', 'voided'], default: 'completed' },

        // True when the phone had no internet while making this sale. The owner sees a flag.
        madeOffline: { type: Boolean, default: false },

        // Who took goods on credit. Only set when creditAmount is more than 0.
        customer: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },

        // The part of the total left unpaid when the sale was made. Never changed afterwards.
        creditAmount: { type: Number, default: 0, min: 0 },

        // The part of the total paid with the customer's held credit. Fixed once saved.
        storeCreditUsed: { type: Number, default: 0, min: 0 },
        
        //When the sale really happened (the phone's time). createdAt is whenever the server got it
        occurredAt: { type: Date, default: Date.now },

        // Set when the owner voids the sale. The sale itself is never deleted.
        voided: { type: Boolean, default: false, index: true },
        voidedAt: { type: Date, default: null },
        voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        voidReason: { type: String, trim: true, default: '' },
    },
    { timestamps: true }
)

// The same phone-made ID can only be saved once per shop.
saleSchema.index({ shop: 1, clientId: 1 }, { unique: true })

// For daily reports
saleSchema.index({ shop: 1, occurredAt: -1 })

module.exports = mongoose.model('Sale', saleSchema)

