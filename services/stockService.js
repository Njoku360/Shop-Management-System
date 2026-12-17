const mongoose = require('mongoose')
const StockMovement = require('../models/StockMovement')

// Stock levels for a shop, optionally restricted to the products on the current page.
const getStockLevels = async (shopId, productIds) => {
    if (productIds && productIds.length === 0) return {}

    const match = { shop: new mongoose.Types.ObjectId(shopId) }
    if (productIds) match.product = { $in: productIds }

    const rows = await StockMovement.aggregate([
        { $match: match },
        { $group: { _id: '$product', quantity: { $sum: '$quantity' } } },
    ])

    const levels = {}
    // each of the product id is now used to find the total count of each product
    rows.forEach((row) => {
        levels[row._id.toString()] = row.quantity
    })
    return levels
}

// Stock for one product
const getStock = async (shopId, productId) => {
    const rows = await StockMovement.aggregate([
        {
            $match: {
                shop: new mongoose.Types.ObjectId(shopId),
                product: new mongoose.Types.ObjectId(productId)
            }
        },
        { $group: { _id: null, quantity: { $sum: '$quantity' } } }
    ])

    return rows.length ? rows[0].quantity : 0
}

const plural = (n, word) => (n === 1 ? word : `${word}s`)

// Turn a count into words. for example 218 packets with a carton of 20 becomes "10 cartons, 18 packets"
function describeStock(quantity, product) {
    const qty = quantity || 0

    // No carton, or the count is negative (a mismatch): show it plainly in the smallest unit
    if (!product.units.length || qty < 0) {
        // eg 1 sachet, 2 pieces
        return `${qty} ${plural(Math.abs(qty), product.baseUnit)}`
    }

    // Use the biggest unit the product has by getting the total count of products in each unit(carton, bag) 
    const biggest = product.units.reduce((a, b) => (b.quantity > a.quantity ? b : a))

    // count and round the number of biggest unit to the nearest high number
    const big = Math.floor(qty / biggest.quantity)

    // count the rest of the product as the smallest unit
    const rest = qty % biggest.quantity

    const parts = []
    if (big > 0) parts.push(`${big} ${plural(big, biggest.name)}`)
    if (rest > 0 || parts.length === 0) parts.push(`${rest} ${plural(rest, product.baseUnit)}`)
    
    // return stock count after a movement as eg; 10 cartons, 18 packets
    return parts.join(', ')
}

module.exports = { getStockLevels, getStock, describeStock}