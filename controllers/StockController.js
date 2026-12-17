const Product = require('../models/Product')
const StockMovement = require('../models/StockMovement')
const { getStockLevels, getStock, describeStock } = require('../services/stockService')

// reasons for stock adjustment
const REASONS = ['damage', 'expired', 'miscounted', 'missing', 'other']
const STOCK_PAGE_SIZE = 10

function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// The owner's stock page: current stock per product and the latest movement.
exports.showStock = async (req, res, next) => {
    try {
        const search = String(req.query.q || '').trim().slice(0, 80)
        const requestedPage = Number.parseInt(req.query.page, 10)
        const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
        const filter = { shop: req.user.shop, active: true }
        if (search) filter.name = { $regex: escapeRegex(search), $options: 'i' }
        const isPartial = req.query.partial === '1'

        const totalProducts = await Product.countDocuments(filter)
        const totalPages = Math.ceil(totalProducts / STOCK_PAGE_SIZE)
        const currentPage = totalPages ? Math.min(page, totalPages) : 1
        const [products, recent] = await Promise.all([
            Product.find(filter)
                .sort({ name: 1, _id: 1 })
                .skip((currentPage - 1) * STOCK_PAGE_SIZE)
                .limit(STOCK_PAGE_SIZE),
            isPartial
                ? Promise.resolve([])
                : StockMovement.find({ shop: req.user.shop })
                    .sort({ createdAt: -1 })
                    .limit(20)
                    .populate('product', 'name baseUnit')
                    .populate('user', 'name')
        ])
        const levels = await getStockLevels(req.user.shop, products.map((product) => product._id))

        // insert the showStock functions in stock.ejs
        if (isPartial) res.set('X-Result-Count', String(totalProducts))
        res.render(isPartial ? 'partials/stock-results' : 'stock', {
            title: 'Stock',
            products,
            levels,
            recent,
            describeStock,
            search,
            currentPage,
            totalPages,
            totalProducts,
        })
    } catch (err) {
        next(err)
    }
}

// Show the "count this product" page for stock adjustment
exports.showAdjust = async (req, res, next) => {
    try {
        const product = await Product.findOne({ _id: req.params.productId, shop: req.user.shop })

        if (!product){
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/stock')
        }

        const current = await getStock(req.user.shop, product._id)
        res.render('stock-adjust', { title: 'Count stock', product, current, describeStock })
    } catch (err) {
        if (err.name === 'CastError') {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/stock')
        }
        next(err)
    }
}

// Compare the real shelf count with the system count and record the difference.
exports.adjustStock = async (req, res, next) => {
    try {
        const product = await Product.findOne({ _id: req.params.productId, shop: req.user.shop })

        if (!product) {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/stock')
        }

        const back = (message) => {
            req.flash('error', message)
            return res.redirect(`/owner/stock/${product.id}/adjust`)
        }

        const { unit, quantity, loose, reason, note } = req.body

        if (!REASONS.includes(reason)) return back('Choose a reason.')
        
        const qty = Number(quantity || 0)
        // extra number of product(in baseunit), the owner forgot to add
        const extra = Number(loose || 0)

        if (!Number.isInteger(qty) || qty < 0 || !Number.isInteger(extra) || extra < 0) {
            return back('Counts must be a whole number, 0 or more.')
        }

        const selectedUnit = !unit || unit === 'base'
            ? { quantity: 1 }
            : product.units.find((productUnit) => productUnit.name === unit)
        if (!selectedUnit) return back('That unit doesn\'t belong to this product.')
        
        // What the owner really counted(shelf), in the smallest unit.
        const counted = qty * selectedUnit.quantity + extra
        // the current stock in the system
        const current = await getStock(req.user.shop, product._id)

        // products added / removed from the current system
        const difference = counted - current

        if (difference === 0) {
            req.flash('success', `${product.name}: your count matches the system. Nothing changed.`)
            return res.redirect('/owner/stock')
        }

        // if there's a difference, create the stock adjustment
        await StockMovement.create({
            shop: req.user.shop,
            product: product._id,
            quantity: difference,
            type: 'adjustment',
            reason,
            note,
            user: req.user.id
        })

        // cost price of the difference()
        const worth = (Math.abs(difference) * product.costPrice).toLocaleString('en-NG')
        const sign = difference > 0 ? '+' : ''
        req.flash(
            'success',
            `${product.name}: system had ${current}, you counted ${counted}.` + `Adjusted by ${sign}${difference} ${product.baseUnit} ( ₦${worth} at cost).`
        )
        res.redirect('/owner/stock')
    }catch (err) {
        if (err.name === 'CastError') {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/stock')
        }
        next(err)
    }
}
