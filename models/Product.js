const mongoose = require('mongoose')
 
// A bigger way to sell the same product, such as a carton of 24 packets.
const unitSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, lowercase: true }, // Carton/Full pack
        quantity: { type: Number, required: true, min: 2}, // how many smallest units(packets) inside
        price: { type: Number, required: true, min: 0} // price for one of this unit(carton)
    },
    { _id: false }
)

// For each product
const productSchema = new mongoose.Schema(
    {
        // which shop owns the product. Every query(name, barcode, price etc) must filter by this
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true },

        name: {type: String, required: true, trim: true },

        // optional. Used for scanning a product to know the actual price
        barcode: {
            type: String,
            trim: true,
            set: (v) => v || undefined, // an empty box means no barcode
        },

        // The smallest unit(each product in a pack). Stock is always counted in this: packet, tin, cup...
        baseUnit: { type: String, required: true, trim: true, lowercase: true, default: 'piece' },

        // Prices for one baseunit(1 product) in naira.
        sellPrice: {type: Number, required: true, min: 0},
        costPrice: { type: Number, required: true, min: 0, default: 0 }, // owner only

        // To sell it as a carton
        units: { type: [unitSchema], default: [] },

        // Warn the owner when stock falls to this many base units or fewer, ie to restock
        reorderLevel: {type: Number, default: 0, min: 0 },

        // Products are switched off, never deleted, so old sales still make sense
        active: {type: Boolean, default: true },
    },
    { timestamps: true }
)

// No two products with the same name in one shop.
productSchema.index({ shop: 1, name: 1}, { unique: true })

// No two products with the same barcode in one shop (only checked when a barcode exists)
productSchema.index(
    { shop: 1, barcode: 1},
    { unique: true, partialFilterExpression: { barcode: { $type: 'string'}}}
)

module.exports = mongoose.model('Product', productSchema)