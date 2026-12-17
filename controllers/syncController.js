const { createSale, SaleError } = require('../services/saleService')

// Receives sale from the phone: { sales: [ {...}, {...} ] }
//Replies with one result per sale, so the phone knoows which ones it can stop keeping(the saved and the dupicate).
exports.syncSales = async (req, res, next) => {
    try {
        const sales = req.body && req.body.sales

        if (!Array.isArray(sales) || sales.length === 0 || sales.length > 50) {
            return res.status(400).json({ error: 'Send between 1 and 50 sales.'})
        }

        const results = []

        // One at a time in order, so Older sales are saved first
        for (const data of sales) {
            if (!data || typeof data !== 'object') {
                results.push({ clientId: null, status: 'rejected', error: 'Invalid sale.' })
                continue
            }

            //A sale must be sent by the person who made it(owner or attendant), so it is never credited to someone else.
            if (data.userId && data.userId !== req.user.id) {
                results.push({
                    clientId: data.clientId,
                    status: 'rejected',
                    error: 'This sale was made by another user. Log in as that user to send it.',
                })
                continue
            }

            try {
                const { sale, duplicate } = await createSale({
                    shopId: req.user.shop,
                    user: req.user,
                    data
                })

                results.push({
                    clientId: sale.clientId,
                    status: duplicate ? 'duplicate' : 'saved',
                    total: sale.total
                })
            } catch (err) {
                if (err instanceof SaleError) {
                    results.push({ clientId: data.clientId, status: 'rejected', error: err.message })
                } else {
                    throw err
                }
            }
        }

        res.json({ results, serverTime: new Date().toString() })
    } catch (err) {
        next(err)
    }
}