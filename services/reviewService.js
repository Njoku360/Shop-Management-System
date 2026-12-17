const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const Purchase = require('../models/Purchase');
const Expense = require('../models/Expense');
const SaleReturn = require('../models/SaleReturn');
const StockMovement = require('../models/StockMovement');
const Product = require('../models/Product');

const toId = (id) => new mongoose.Types.ObjectId(String(id));

// Match the closing period: from `from` (if present), before `to`.
function inPeriod(field, from, to) {
  const range = { $lt: to };
  if (from) range.$gte = from;
  return { [field]: range };
}

// What deserves the owner's attention in a period.
async function getReview({ shopId, from, to, includeStock = false }) {
  const [voidedSales, voidedPurchases, voidedExpenses, returns, offlineCredit] = await Promise.all([
    Sale.find({ shop: shopId, voided: true, ...inPeriod('voidedAt', from, to) })
      .sort({ voidedAt: -1 })
      .populate('voidedBy', 'name')
      .populate('user', 'name'),
    Purchase.find({ shop: shopId, voided: true, ...inPeriod('voidedAt', from, to) })
      .sort({ voidedAt: -1 })
      .populate('voidedBy', 'name')
      .populate('supplier', 'name'),
    Expense.find({ shop: shopId, voided: true, ...inPeriod('voidedAt', from, to) })
      .sort({ voidedAt: -1 })
      .populate('voidedBy', 'name'),
    SaleReturn.find({ shop: shopId, ...inPeriod('returnedAt', from, to) })
      .sort({ returnedAt: -1 })
      .populate('customer', 'name'),
    Sale.find({ shop: shopId, madeOffline: true, creditAmount: { $gt: 0 }, ...inPeriod('createdAt', from, to) })
      .sort({ createdAt: -1 })
      .populate('customer', 'name')
      .populate('user', 'name'),
  ]);

  // Products whose stock records say less than nothing: more was sold than was ever recorded in.
  let negativeStock = [];
  if (includeStock) {
    const rows = await StockMovement.aggregate([
      { $match: { shop: toId(shopId) } },
      { $group: { _id: '$product', stock: { $sum: '$quantity' } } },
      { $match: { stock: { $lt: 0 } } },
      { $sort: { stock: 1 } },
      { $limit: 20 },
    ]);
    const products = await Product.find({ _id: { $in: rows.map((row) => row._id) }, shop: shopId });
    const byId = new Map(products.map((product) => [String(product._id), product]));
    negativeStock = rows.map((row) => {
      const product = byId.get(String(row._id));
      return {
        name: product ? product.name : 'Unknown product',
        unit: product && product.baseUnit ? product.baseUnit : 'unit',
        stock: row.stock,
      };
    });
  }

  const total =
    voidedSales.length +
    voidedPurchases.length +
    voidedExpenses.length +
    returns.length +
    offlineCredit.length +
    negativeStock.length;

  return { voidedSales, voidedPurchases, voidedExpenses, returns, offlineCredit, negativeStock, total, includeStock };
}

module.exports = { getReview };