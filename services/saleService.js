const mongoose = require('mongoose')
const Product = require('../models/Product')
const Sale = require('../models/Sale')
const Payment = require('../models/Payment')
const StockMovement = require('../models/StockMovement')
const Customer = require('../models/Customer')
const customerService = require('./customerService');

const money = (v) => Math.round(Number(v) * 100) / 100

// A problem with what the phone sent. The message is safe to show to the attendant
class SaleError extends Error {}

// A date from the phone. Bad or future dates become "now".
function validDate(value) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 5 * 60 * 1000) {
        return new Date()
    }
    return date
}

// Build the sales lines. Prices and costs come from the server, never from the phone.
async function buildItems(shopId, user, rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
        throw new SaleError('Add at least one item.')
    }

    // Each item/product that is on sale
    const items = []
    for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') throw new SaleError('Invalid sale item.')

        const quantity = Number(raw.quantity)
        if (!Number.isInteger(quantity) || quantity < 1) {
            throw new SaleError('Quantities must be whole numbers, 1 or more.')
        }
        if (!mongoose.isValidObjectId(raw.productId)) throw new SaleError('Unknown product.')

        const product = await Product.findOne({ _id: raw.productId, shop: shopId, active: true })
        if (!product) throw new SaleError('A product in this sale was not found or is switched off.')
        
        // Smallest unit by default, or one of the product's own unit such as carton.
        let unitName = product.baseUnit
        let unitSize = 1
        let unitPrice = product.sellPrice
        // if not the baseunit, then it's the unit(carton, bag..)
        if (raw.unit && raw.unit !== 'base') {
            const chosen = product.units.find((u) => u.name === raw.unit)
            if(!chosen) throw new SaleError(`${product.name}: unknown unit.`)
            unitName = chosen.name
            unitSize = chosen.quantity
            unitPrice = chosen.price
        }

        //Only if the owner sell at a different price
        if (user.role === 'owner' && raw.unitPrice !== undefined && raw.unitPrice !== '') {
            const custom = Number(raw.unitPrice)
            if (!Number.isFinite(custom) || custom < 0) throw new SaleError('Invalid price.')
            unitPrice = money(custom)
        }
        
        //Attendants cannot sell at or below cost.
        if (user.role !== 'owner' && product.costPrice > 0 && unitPrice <= product.costPrice * unitSize) {
            throw new SaleError(`${product.name} cannot be sold right now. Ask the owner to check its price.`)
        }

        items.push({
            product: product._id,
            productName: product.name,
            unitName,
            unitSize,
            quantity,
            baseQuantity: quantity * unitSize,
            unitPrice,
            costPerBase: product.costPrice,
            lineTotal: money(unitPrice * quantity)
        })
    }
    return items
}

// Check the payments. One cash line and one transfer line at most, and they must match the total.
function buildPayments(rawPayments, total) {
    if (rawPayments !== undefined && !Array.isArray(rawPayments)) {
        throw new SaleError('Payments must be a list.')
    }

    const byMethod = {}

    for (const raw of rawPayments || []) {
        if (!raw || typeof raw !== 'object') throw new SaleError('Invalid payment.')
        if (!['cash', 'transfer'].includes(raw.method)) {
           throw new SaleError('Payment must be cash or transfer.') 
        }
        const amount = money(raw.amount)
        if (!Number.isFinite(amount) || !(amount > 0)) {
            throw new SaleError('Payment amounts must be more than zero.')
        }
        byMethod[raw.method] = money((byMethod[raw.method] || 0) + amount)
    }
    
    const paid = money(Object.values(byMethod).reduce((sum, a) => sum + a, 0))
    if (paid < total) {
        throw new SaleError('The payments do not cover the total amount.')
    }
    if (paid > total) throw new SaleError('The payments add up to more than the total amount.')
    
    return Object.entries(byMethod).map(([method, amount]) => ({ method, amount}))
}

async function recordStockAndPayments(sale, payments) {
    // One stock line per product, even if it appears twice (for example 1 carton and 3 packets)
    const perProduct = new Map()
    for (const item of sale.items) {
        const key = item.product.toString()
        perProduct.set(key, (perProduct.get(key) || 0) + item.baseQuantity)
    }

    for(const [productId, baseQuantity] of perProduct) {
        try {
            await StockMovement.create({
                shop: sale.shop,
                product: productId,
                quantity: -baseQuantity,
                type: 'sale',
                reference: sale._id,
                user: sale.user,
                occurredAt: sale.occurredAt
            })
        } catch (err) {
            if (err.code !== 11000) throw err
        }
    }

    for (const payment of payments) {
        try {
            await Payment.create({
                shop: sale.shop,
                kind: 'sale',
                direction: 'in',
                method: payment.method,
                amount: payment.amount,
                reference: sale._id,
                user: sale.user,
                occurredAt: sale.occurredAt
            })
        } catch (err) {
            if (err.code !== 11000) throw err
        }
    }
}

// Checks a credit sale. Returns the customer id to save, or null if there is no credit.
async function checkCredit({ shopId, user, creditAmount, customerId, newCustomer }) {
  if (creditAmount <= 0) return null;

  if (user.role !== 'owner') {
    throw new SaleError('Only the owner can sell on credit.');
  }

  // A customer the phone made while offline: find them by the phone-made ID, or add them now.
  if (newCustomer && newCustomer.clientId) {
    const name = String(newCustomer.name || '').trim().replace(/\s+/g, ' ');
    const phone = String(newCustomer.phone || '').trim();
    if (name.length < 2 || name.length > 80 || phone.length > 20) {
      throw new SaleError('The new customer details are not valid.');
    }
    const clientId = String(newCustomer.clientId).slice(0, 80);

    let customer = await Customer.findOne({ shop: shopId, clientId });
    if (!customer) {
      try {
        customer = await Customer.create({ shop: shopId, name, phone, clientId, createdBy: user.id });
      } catch (err) {
        if (err.code !== 11000) throw err; // another copy of the same sale got there first
        customer = await Customer.findOne({ shop: shopId, clientId });
      }
    }
    return customer._id;
  }

  if (!customerId || !mongoose.isValidObjectId(customerId)) {
    throw new SaleError('Choose the customer who is taking the goods on credit.');
  }

  const customer = await Customer.findOne({ _id: customerId, shop: shopId, active: true });
  if (!customer) {
    throw new SaleError('This customer was not found, or is switched off.');
  }
  return customer._id;
}


// Save one sale. Returns { sale, duplicate }
async function createSale({ shopId, user, data }) {
    const clientId = String(data.clientId || '').trim()
    if (!clientId || clientId.length > 100) throw new SaleError('Missing sale ID.')
    
    // Already saved before? The phone is sending it again, so just finish any missing parts.
    let sale = await Sale.findOne({ shop: shopId, clientId })
    if (sale) {
        await recordStockAndPayments(
            sale,
            buildPayments(
                data.payments,
                money(sale.total - (sale.creditAmount || 0) - (sale.storeCreditUsed || 0))
            )
        )
        return { sale, duplicate: true }
    }

    const items = await buildItems(shopId, user, data.items)
    const total = money(items.reduce((sum, item) => sum + item.lineTotal, 0))
    if (!(total > 0)) throw new SaleError ('The sale total must be more than zero.')

    const creditAmount = money(Number(data.creditAmount || 0));
    if (!(creditAmount >= 0) || creditAmount > total) {
      throw new SaleError('The credit amount is not valid.');
    }

    const storeCreditUsed = money(Number(data.storeCreditUsed || 0));
    if (!(storeCreditUsed >= 0) || creditAmount + storeCreditUsed > total) {
      throw new SaleError('The credit amounts are not valid.');
    }
    if (storeCreditUsed > 0 && data.newCustomer) {
      throw new SaleError('A new customer has no credit to use.');
    }

    const customerId = await checkCredit({
      shopId,
      user,
      creditAmount: creditAmount + storeCreditUsed,
      customerId: data.customerId,
      newCustomer: data.newCustomer,
    });

    if (storeCreditUsed > 0) {
      const balance = await customerService.getBalance(shopId, customerId);
      const available = Math.max(0, -balance);
      if (storeCreditUsed > available + 0.001) {
        throw new SaleError(
          `This customer has only ${customerService.naira(available)} credit. Take a smaller amount from it.`
        );
      }
    }
    const payments = buildPayments(data.payments, money(total - creditAmount - storeCreditUsed))

    let duplicate = false
    try{
        sale = await Sale.create({
            shop: shopId,
            clientId,
            user: user._id,
            items,
            total,
            customer: customerId,
            creditAmount,
            storeCreditUsed,
            madeOffline: Boolean(data.madeOffline),
            occurredAt: validDate(data.occurredAt)
        })
    } catch (err) {
        if (err.code !== 11000) throw err
        sale = await Sale.findOne({ shop: shopId, clientId }) // another request saved it first
        duplicate = true
    }

    await recordStockAndPayments(sale, payments)
    return { sale, duplicate }
}

module.exports = { createSale, SaleError }