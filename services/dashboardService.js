const mongoose = require('mongoose');
const reportService = require('./reportService');
const customerService = require('./customerService');
const supplierService = require('./supplierService');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');

// Accepts a Map, an array, or an object of balances.
// Each entry can be a number or { balance }. Only positive balances count.
function sumPositive(balances) {
  let list;
  if (balances instanceof Map) list = [...balances.values()];
  else if (Array.isArray(balances)) list = balances;
  else list = Object.values(balances || {});

  let total = 0;
  let count = 0;
  list.forEach((x) => {
    const n = typeof x === 'number' ? x : Number(x && x.balance) || 0;
    if (n > 0) {
      total += n;
      count += 1;
    }
  });
  return { total, count };
}

// Products whose stock is below zero (records mismatch)
async function getStockProblems(shopId) {
  const shop = new mongoose.Types.ObjectId(String(shopId));

  const rows = await StockMovement.aggregate([
    { $match: { shop } },
    { $group: { _id: '$product', stock: { $sum: '$quantity' } } },
    { $match: { stock: { $lt: 0 } } },
  ]);
  if (!rows.length) return [];

  const products = await Product.find({
    shop,
    _id: { $in: rows.map((r) => r._id) },
    active: { $ne: false },
  })
    .select('name baseUnit')
    .lean();

  const stockById = new Map(rows.map((r) => [String(r._id), r.stock]));

  return products
    .map((p) => ({
      id: p._id,
      name: p.name,
      unit: p.baseUnit,
      stock: stockById.get(String(p._id)),
    }))
    .sort((a, b) => a.stock - b.stock);
}

async function getDashboard(shopId) {
  const today = reportService.rangeFor({ range: 'today' });

  const [summary, customerBalances, supplierBalances, stockProblems] =
    await Promise.all([
      reportService.getSummary({ shopId, from: today.from, to: today.to }),
      customerService.getBalances(shopId),
      supplierService.getBalances(shopId),
      getStockProblems(shopId),
    ]);

  return {
    summary,
    owedToYou: sumPositive(customerBalances),
    owedByYou: sumPositive(supplierBalances),
    stockProblems,
  };
}

module.exports = { getDashboard, getStockProblems };