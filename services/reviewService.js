const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const Purchase = require('../models/Purchase');
const Expense = require('../models/Expense');
const SaleReturn = require('../models/SaleReturn');
const StockMovement = require('../models/StockMovement');
const Product = require('../models/Product');
const stockService = require('./stockService')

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


  // Inventory alerts shown on the owner's dashboard.
  let negativeStock = []
  let lowStock = []
  let outOfStock = []
  let lowStockCount = 0
  let outOfStockCount = 0

  if (includeStock) {
    // Keep the existing negative-stock check.
    const rows = await StockMovement.aggregate([
      { $match: { shop: toId(shopId) } },
      { $group: { _id: '$product', stock: { $sum: '$quantity' } } },
      { $match: { stock: { $lt: 0 } } },
      { $sort: { stock: 1 } },
      { $limit: 20 },
    ])

    const products = await Product.find({
      _id: { $in: rows.map((row) => row._id) },
      shop: shopId,
    })

    const byId = new Map(
      products.map((product) => [String(product._id), product])
    )

    negativeStock = rows.map((row) => {
      const product = byId.get(String(row._id))

      return {
        name: product ? product.name : 'Unknown product',
        unit: product && product.baseUnit ? product.baseUnit : 'unit',
        stock: row.stock,
      }
    })

    // Only active products belonging to this shop are considered.
    const activeProducts = await Product.find({
      shop: shopId,
      active: true,
    }).select('_id name baseUnit reorderLevel')

    // Reuse the existing stock service.
    // Stock is always calculated in each product's smallest/base unit.
    const stockLevels = await stockService.getStockLevels(
      shopId,
      activeProducts.map((product) => product._id)
    )

    const inventoryAlerts = activeProducts.map((product) => {
      const currentStock = stockLevels[String(product._id)] ?? 0

      return {
        name: product.name,
        unit: product.baseUnit || 'unit',
        stock: currentStock,
        reorderLevel: Number(product.reorderLevel || 0),
      }
    })

    // Low stock: above zero, but at or below the configured reorder level.
    const allLowStock = inventoryAlerts
      .filter(
        (product) =>
          product.stock > 0 &&
          product.reorderLevel > 0 &&
          product.stock <= product.reorderLevel
      )
      .sort((a, b) => a.stock - b.stock)

    // Out of stock: exactly zero.
    // Negative stock remains in the separate Stock problems section.
    const allOutOfStock = inventoryAlerts
      .filter((product) => product.stock === 0)
      .sort((a, b) => a.name.localeCompare(b.name))

    // Counts cover every matching product, even though the dashboard
    // displays at most 10 products in each list.
    lowStockCount = allLowStock.length
    outOfStockCount = allOutOfStock.length

    lowStock = allLowStock.slice(0, 10)
    outOfStock = allOutOfStock.slice(0, 10)
  }


  // // Products whose stock records say less than nothing: more was sold than was ever recorded in.
  // let negativeStock = [];
  // if (includeStock) {
  //   const rows = await StockMovement.aggregate([
  //     { $match: { shop: toId(shopId) } },
  //     { $group: { _id: '$product', stock: { $sum: '$quantity' } } },
  //     { $match: { stock: { $lt: 0 } } },
  //     { $sort: { stock: 1 } },
  //     { $limit: 20 },
  //   ]);
  //   const products = await Product.find({ _id: { $in: rows.map((row) => row._id) }, shop: shopId });
  //   const byId = new Map(products.map((product) => [String(product._id), product]));
  //   negativeStock = rows.map((row) => {
  //     const product = byId.get(String(row._id));
  //     return {
  //       name: product ? product.name : 'Unknown product',
  //       unit: product && product.baseUnit ? product.baseUnit : 'unit',
  //       stock: row.stock,
  //     };
  //   });
  // }

  const total =
    voidedSales.length +
    voidedPurchases.length +
    voidedExpenses.length +
    returns.length +
    offlineCredit.length +
    negativeStock.length;

  return {
  voidedSales,
  voidedPurchases,
  voidedExpenses,
  returns,
  offlineCredit,
  negativeStock,
  lowStock,
  outOfStock,
  lowStockCount,
  outOfStockCount,
  total,
  includeStock,
  }
}

module.exports = { getReview };