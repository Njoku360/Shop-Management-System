const Product = require('../models/Product')

// Round the amount of money to 2 decimal places eg 100.00
const money = (v) => Math.round(Number(v) * 100) / 100
const isMoney = (v) => v !== '' && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0
const PRODUCT_PAGE_SIZE = 10

function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Owner's products page: paginated products, with cost prices.
exports.listProducts = async (req, res, next) => {
    try {
        const search = String(req.query.q || '').trim().slice(0, 80)
        const requestedPage = Number.parseInt(req.query.page, 10)
        const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
        const filter = { shop: req.user.shop }
        if (search) {
            const searchRegex = { $regex: escapeRegex(search), $options: 'i' }

            filter.$or = [
                { name: searchRegex },
                { barcode: searchRegex }
            ]
        }
        const totalProducts = await Product.countDocuments(filter)
        const totalPages = Math.ceil(totalProducts / PRODUCT_PAGE_SIZE)
        const currentPage = totalPages ? Math.min(page, totalPages) : 1
        const products = await Product.find(filter)
            .sort({ name: 1, _id: 1 })
            .skip((currentPage - 1) * PRODUCT_PAGE_SIZE)
            .limit(PRODUCT_PAGE_SIZE)

        res.render('products', {
            title: 'Products',
            products,
            search,
            currentPage,
            totalPages,
            totalProducts,
        })
    } catch (err) {
        next(err)
    }
}

// Reads and check the product form. Used by both 'add' and 'edit' form.
function readProductForm(body) {
    // everything needed when adding a product by the owner
    const {
        name, barcode, baseUnit, costPrice, sellPrice, reorderLevel,
        unitName, unitQuantity, unitPrice 
    } = body

    // Barcodes are strings so leading zeros are preserved.
    if (barcode !== undefined && typeof barcode !== 'string') {
        return { error: 'Enter a valid barcode.' }
    }

    const cleanBarcode = typeof barcode === 'string'
        ? barcode.trim()
        : ''

    if (cleanBarcode.length > 64) {
        return { error: 'Barcode cannot be longer than 64 characters.' }
    }
    
    // return the message if there was no name given to the product
    if (!name || !name.trim()) return { error: 'Product name is required.' }
    
    // return the message if there was no valid selling price given.
    if (!isMoney(sellPrice)) return { error: 'Enter a valid selling price.' }
    
    // return the message if there was no valid cost price given.
    if (costPrice !== '' && !isMoney(costPrice)) return { error: 'Enter a valid cost price.' }
    
    /* return the message if there was no valid 
    quantity of goods given(quantity of goods used to determine
    if owner needs to restock a particular goods ) */
    if (reorderLevel !== '' && !isMoney(reorderLevel)) return { error: 'Enter a valid reorder level.' }
    
    // The sell and cost price
    const sell = money(sellPrice)
    const cost = costPrice === '' ? 0 : money(costPrice)
    
    // Optional bigger unit, such as carton.
    const units = []
    // There should be a name for each product
    if (unitName && unitName.trim()) {
        // each pack(single) in a carton must be determined by a number
        const qty = Number(unitQuantity)

        // if each pack is not determined by a number or the pack in a carton is less than 2, return a message
        if (!Number.isInteger(qty) || qty < 2){
            return { error: 'Units in a carton must be a whole number, 2 or more.' }
        }
        // if the carton price is not determined(using a Number not a string), return the message
        if (unitPrice !== '' && !isMoney(unitPrice)) return { error: 'Enter a valid carton price.' }
        
        // if the owner leaves the carton price empty, suggest product price * qty.
        const price = unitPrice === '' ? money(sell * qty) : money(unitPrice)
        // the owner adds the name of the carton, the number of packets inside the carton and the total price
        units.push({ 
            name: unitName,
            quantity: qty,
            price
        })
    }

    // Warn (but still save) when the sell price is not above cost
    let note = ''
    if (cost > 0 && sell <= cost) note = ' Warning: the selling price is not above the cost price.'
    // sends a message if the owner puts the selling price of the carton below the cost price
    if (units.length && cost > 0 && units[0].price <= cost * units[0].quantity) {
        note += ' Warning: the carton price is not above its cost.'
    }


    return {
        data: {
            name,
            barcode: cleanBarcode || undefined,
            baseUnit: baseUnit && baseUnit.trim() ? baseUnit : undefined,
            sellPrice: sell,
            costPrice: cost,
            reorderLevel: reorderLevel === '' ? 0 : Number(reorderLevel),
            units
        },
        note
    }
}

async function hasProductConflict(shop, data, excludeId) {
    const conditions = [{ name: data.name.trim() }]
    const barcode = typeof data.barcode === 'string' ? data.barcode.trim() : ''
    if (barcode) conditions.push({ barcode })

    return Product.exists({
        shop,
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
        $or: conditions
    })
}

// Add a product(owner only)
exports.createProduct = async (req, res, next) => {
    try{
        // return an error message and redirect the owner back to the product page
        const result = readProductForm(req.body)
        if (result.error) {
            req.flash('error', result.error)
            return res.redirect('/owner/products')

        }

        if (await hasProductConflict(req.user.shop, result.data)) {
            req.flash('error', 'Another product already has that name or barcode.')
            return res.redirect('/owner/products')
        }
        
        await Product.create({ shop: req.user.shop, ...result.data })

        req.flash('success', `${result.data.name} was added.${result.note}`)
        res.redirect('/owner/products')
    } catch (err) {
        // if the owner tries to create another product with the same name and barcode of another product
        if (err.code === 11000) {
            req.flash('error', 'A product with that name or barcode already exists.')
            return res.redirect('/owner/products')
        }
        if (err.name === 'ValidationError') {
            req.flash('error', Object.values(err.errors)[0].message)
            return res.redirect('/owner/products')
        }
        next(err)
    }
}

// Edit form for one product.
exports.showEdit = async (req, res, next) => {
    try {
        const product = await Product.findOne({ _id: req.params.id, shop: req.user.shop })

        if (!product) {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/products')
        }
        res.render('product-edit', { title: 'Edit product', product })
    } catch (err) {
        if (err.name === 'CastError') {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/products')
        }
        next(err)
    }
}

// Save the edit or update changes
exports.updateProduct = async (req, res, next) => {
    const editPage = `/owner/products/${req.params.id}/edit`

    try {
        const product = await Product.findOne({ _id: req.params.id, shop: req.user.shop })

        if (!product) {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/products')
        }

        const result = readProductForm(req.body)
        if (result.error) {
            req.flash('error', result.error)
            return res.redirect(editPage)
        }

        if (!Object.prototype.hasOwnProperty.call(req.body, 'barcode')) {
            result.data.barcode = product.barcode
        }

        if (await hasProductConflict(req.user.shop, result.data, product._id)) {
            req.flash('error', 'Another product already has that name or barcode.')
            return res.redirect(editPage)
        }

        // The smallest unit(packet, sachet...) is locked: stock is counted in it, so changing it would break counts.
        const { baseUnit, ...changes } = result.data
        product.set(changes)
        await product.save()

        req.flash('success', `${product.name} was updated.${result.note}`)
        res.redirect('/owner/products')
    } catch (err) {
        if (err.code === 11000) {
            req.flash('error', 'Another product already has that name or barcode.')
            return res.redirect(editPage)
        }
        if (err.name === 'CastError') {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/products')
        }
        if (err.name === 'ValidationError') {
            req.flash('error', Object.values(err.errors)[0].message)
            return res.redirect(editPage)
        }
        next(err)
    }
}
    
// Switch a product on or off. Products are never deleted.
exports.toggleActive = async (req, res, next) => {
    try {
        const product = await Product.findOne({ _id: req.params.id, shop: req.user.shop })

        if (!product) {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/products')
        }

        product.active = !product.active
        await product.save()

        req.flash('success', `${product.name} is now ${product.active ? 'active' : 'switched of'}.`)
        res.redirect('/owner/products')
    } catch (err) {
        if (err.name === 'CastError') {
            req.flash('error', 'Product not found.')
            return res.redirect('/owner/products')
        }
        next(err)
    }
}

/* for the sales(app) page, active products will only show,
   only to the the users(owners/active attendants), without cost prices(only the owner can see the cost price) */
exports.apiList = async (req, res, next) => {
    try {
        const products = await Product.find({ shop: req.user.shop, active: true })
            .select('-costPrice -shop -__v')
            .sort({ name: 1 })
            .lean()

        res.json({ products, serverTime: new Date().toISOString() })
    } catch (err) {
        next(err)
    }
}
