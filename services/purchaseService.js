const mongoose = require('mongoose');
const Product = require('../models/Product');
const Supplier = require('../models/Supplier');
const Purchase = require('../models/Purchase');
const StockMovement = require('../models/StockMovement');
const Payment = require('../models/Payment');
const supplierService = require('./supplierService');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Name of the field on Product that holds the cost of ONE base unit.
const COST_FIELD = 'costPrice';

// How many base units are in one `unit` of this product.
// Returns null if the product does not have that unit.
function baseUnitsIn(product, unit) {
  if (unit === 'base') return 1;
  const selectedUnit = product.units.find((productUnit) => productUnit.name === unit);
  return selectedUnit ? selectedUnit.quantity : null;
}

// Adds the stock, updates the cost price, and records the money paid out.
// Safe to run twice for the same purchase: it only fills in what is missing.
async function recordStockAndPayment({ shopId, user, purchase, method }) {
  // One stock movement per product, even if the product has two lines.
  const perProduct = new Map();
  purchase.items.forEach((item) => {
    const key = String(item.product);
    const row = perProduct.get(key) || { product: item.product, baseQuantity: 0, lineTotal: 0 };
    row.baseQuantity += item.baseQuantity;
    row.lineTotal += item.lineTotal;
    perProduct.set(key, row);
  });

  for (const row of perProduct.values()) {
    const done = await StockMovement.exists({
      shop: shopId,
      type: 'purchase',
      reference: purchase._id,
      product: row.product,
    });
    if (!done) {
      await StockMovement.create({
        shop: shopId,
        product: row.product,
        type: 'purchase',
        quantity: row.baseQuantity, // positive: stock comes in
        reference: purchase._id,
        occurredAt: purchase.purchasedAt,
        user: user.id,
      });
    }

    // Latest cost: the product's cost becomes the cost on this purchase.
    const costPerBase = row.baseQuantity > 0 ? round2(row.lineTotal / row.baseQuantity) : 0;
    await Product.updateOne({ _id: row.product, shop: shopId }, { $set: { [COST_FIELD]: costPerBase } });
  }

  const paid = Number.isFinite(purchase.paidAmount)
    ? purchase.paidAmount
    : round2(purchase.total - purchase.amountOwed - (Number(purchase.creditUsed) || 0));
  if (paid > 0) {
    const done = await Payment.exists({ shop: shopId, kind: 'purchase', reference: purchase._id });
    if (!done) {
      await Payment.create({
        shop: shopId,
        kind: 'purchase',
        direction: 'out',
        method,
        amount: paid,
        reference: purchase._id,
        supplier: purchase.supplier,
        user: user.id,
        occurredAt: purchase.purchasedAt,
      });
    }
  }
}

// Saves a purchase.
// Returns { error } for a problem the owner can fix, or { purchase }.
//
// data = { clientId, supplierId, purchasedAt, note, paidAmount, creditUsed, paidMethod,
//          items: [{ productId, unit: 'base' | 'carton', quantity, unitCost }] }
async function createPurchase({ shopId, user, data }) {
  const clientId = data.clientId ? String(data.clientId).slice(0, 80) : null;

  // The same form sent twice: finish anything missing and change nothing else.
  if (clientId) {
    const existing = await Purchase.findOne({ shop: shopId, clientId });
    if (existing) {
      await recordStockAndPayment({ shopId, user, purchase: existing, method: data.paidMethod });
      return { purchase: existing };
    }
  }

  // ---- Items ----
  const rawItems = Array.isArray(data.items) ? data.items : [];
  if (rawItems.length === 0 || rawItems.length > 100) {
    return { error: 'Add between 1 and 100 items.' };
  }
  if (rawItems.some((raw) => !mongoose.isValidObjectId(raw.productId))) {
    return { error: 'One of the products is not valid.' };
  }

  const products = await Product.find({
    _id: { $in: rawItems.map((raw) => raw.productId) },
    shop: shopId,
    active: true,
  });
  const byId = new Map(products.map((product) => [String(product._id), product]));

  const items = [];
  for (const raw of rawItems) {
    const product = byId.get(String(raw.productId));
    if (!product) return { error: 'One of the products was not found.' };

    const perUnit = baseUnitsIn(product, raw.unit);
    if (perUnit === null) return { error: `${product.name} does not have that unit.` };

    const quantity = Number(raw.quantity);
    const unitCost = Number(raw.unitCost);
    if (!Number.isInteger(quantity) || !(quantity > 0)) {
      return { error: `Enter a whole quantity of 1 or more for ${product.name}.` };
    }
    if (!Number.isFinite(unitCost) || !(unitCost >= 0)) {
      return { error: `Enter the cost for ${product.name}.` };
    }

    items.push({
      product: product._id,
      unit: raw.unit,
      quantity,
      baseQuantity: quantity * perUnit,
      unitCost: round2(unitCost),
      lineTotal: round2(quantity * unitCost),
    });
  }

  const total = round2(items.reduce((sum, item) => sum + item.lineTotal, 0));
  if (!(total > 0)) return { error: 'The total must be more than 0.' };

  // ---- Money ----
  const paid = round2(Number(data.paidAmount) || 0);
  if (paid < 0 || paid > total) return { error: 'The amount paid must be between 0 and the total.' };
  const rawCreditUsed = data.creditUsed === undefined || data.creditUsed === '' ? 0 : Number(data.creditUsed);
  if (!Number.isFinite(rawCreditUsed) || rawCreditUsed < 0) {
    return { error: 'Enter a valid amount of supplier credit to use.' };
  }
  const creditUsed = round2(rawCreditUsed);
  if (round2(paid + creditUsed) > total) {
    return { error: 'The amount paid and supplier credit cannot exceed the total.' };
  }
  if (paid > 0 && !['cash', 'transfer', 'owner'].includes(data.paidMethod)) {
    return { error: 'Choose cash, transfer, or your own pocket for the amount paid.' };
  }

  // ---- Supplier ----
  let supplierId = null;
  if (data.supplierId) {
    if (!mongoose.isValidObjectId(data.supplierId)) return { error: 'Supplier not found.' };
    const supplier = await Supplier.findOne({ _id: data.supplierId, shop: shopId, active: true });
    if (!supplier) return { error: 'Supplier not found, or switched off.' };
    supplierId = supplier._id;
  }
  if (creditUsed > 0 && !supplierId) {
    return { error: 'Choose the supplier whose credit you want to use.' };
  }
  if (creditUsed > 0) {
    const availableCredit = Math.max(0, -await supplierService.getBalance(shopId, supplierId));
    if (creditUsed > availableCredit) {
      return { error: `Only ${supplierService.naira(availableCredit)} of supplier credit is available.` };
    }
  }

  const amountOwed = round2(total - paid - creditUsed);
  if (amountOwed > 0 && !supplierId) {
    return { error: 'Choose the supplier. Part of this purchase is still owed.' };
  }

  // ---- Date ----
  let purchasedAt = new Date();
  if (data.purchasedAt) {
    const chosen = new Date(data.purchasedAt);
    if (Number.isNaN(chosen.getTime())) return { error: 'The date is not valid.' };
    if (chosen.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      return { error: 'The date cannot be in the future.' };
    }
    purchasedAt = chosen;
  }

  // ---- Save ----
  let purchase;
  try {
    purchase = await Purchase.create({
      shop: shopId,
      supplier: supplierId,
      clientId,
      purchasedAt,
      items,
      total,
      paidAmount: paid,
      creditUsed,
      amountOwed,
      note: String(data.note || '').trim().slice(0, 300),
      createdBy: user.id,
    });
  } catch (err) {
    if (err.code !== 11000 || !clientId) throw err;
    purchase = await Purchase.findOne({ shop: shopId, clientId }); // another copy got in first
  }

  await recordStockAndPayment({ shopId, user, purchase, method: data.paidMethod });
  return { purchase };
}

module.exports = { createPurchase };