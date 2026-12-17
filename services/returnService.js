const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const Customer = require('../models/Customer');
const SaleReturn = require('../models/SaleReturn');
const StockMovement = require('../models/StockMovement');
const Payment = require('../models/Payment');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const unitKey = (product, unit, unitSize, unitPrice) =>
  `${product}|${unit}|${unitSize}|${round2(unitPrice)}`;
const returnUnitSize = (item) =>
  item.unitSize || (item.quantity ? item.baseQuantity / item.quantity : 1);

// Puts the items back in stock and records the refund going out.
// Safe to run twice for the same return: it only fills in what is missing.
async function recordStockAndRefund({ shopId, user, saleReturn }) {
  const perProduct = new Map();
  saleReturn.items.forEach((item) => {
    const key = String(item.product);
    perProduct.set(key, {
      product: item.product,
      baseQuantity: (perProduct.has(key) ? perProduct.get(key).baseQuantity : 0) + item.baseQuantity,
    });
  });

  for (const row of perProduct.values()) {
    const done = await StockMovement.exists({
      shop: shopId,
      type: 'return',
      reference: saleReturn._id,
      product: row.product,
    });
    if (done) continue;

    await StockMovement.create({
      shop: shopId,
      product: row.product,
      type: 'return',
      quantity: row.baseQuantity, // positive: stock comes back
      reference: saleReturn._id,
      user: user.id,
      occurredAt: saleReturn.returnedAt,
    });
  }

  if (saleReturn.refundAmount > 0) {
    const done = await Payment.exists({ shop: shopId, kind: 'return', reference: saleReturn._id });
    if (!done) {
      await Payment.create({
        shop: shopId,
        kind: 'return',
        direction: 'out',
        method: saleReturn.refundMethod,
        amount: saleReturn.refundAmount,
        reference: saleReturn._id,
        user: user.id, // use your Payment's own name for "who recorded it", if different
        occurredAt: saleReturn.returnedAt,
      });
    }
  }
}

// Saves a return.
// Returns { error } for a problem the owner can fix, or { saleReturn }.
//
// data = { clientId, saleId, reason, refundAmount, refundMethod, customerId,
//          items: [{ productId, unit, unitSize, unitPrice, quantity }] }
async function createReturn({ shopId, user, data }) {
  const clientId = data.clientId ? String(data.clientId).slice(0, 80) : null;

  // The same form sent twice: finish anything missing and change nothing else.
  if (clientId) {
    const existing = await SaleReturn.findOne({ shop: shopId, clientId });
    if (existing) {
      await recordStockAndRefund({ shopId, user, saleReturn: existing });
      return { saleReturn: existing };
    }
  }

  const reason = String(data.reason || '').trim().slice(0, 200);
  if (reason.length < 3) return { error: 'Write the reason for the return.' };
  if (!mongoose.isValidObjectId(data.saleId)) return { error: 'Sale not found.' };

  const sale = await Sale.findOne({ _id: data.saleId, shop: shopId });
  if (!sale) return { error: 'Sale not found.' };
  if (sale.voided) return { error: 'This sale was voided. There is nothing to return.' };

  // ---- What is being returned ----
  const rawItems = Array.isArray(data.items) ? data.items : [];
  const asked = new Map();
  for (const raw of rawItems) {
    const quantity = Number(raw.quantity);
    if (!(quantity > 0)) continue; // lines left at 0 are ignored
    if (!Number.isInteger(quantity)) return { error: 'Return quantities must be whole numbers.' };
    if (!mongoose.isValidObjectId(raw.productId)) return { error: 'One of the products is not valid.' };
    const unitSize = Number(raw.unitSize);
    const unitPrice = Number(raw.unitPrice);
    if (!Number.isInteger(unitSize) || unitSize < 1 || !Number.isFinite(unitPrice) || unitPrice < 0) {
      return { error: 'One of the return lines is not valid.' };
    }
    const key = unitKey(raw.productId, raw.unit, unitSize, unitPrice);
    asked.set(key, (asked.get(key) || 0) + quantity);
  }
  if (asked.size === 0) return { error: 'Choose at least one item to return.' };

  // Match returns to the exact unit size and price recorded on the sale.
  const sold = new Map();
  sale.items.forEach((item) => {
    const price = item.unitPrice !== undefined ? item.unitPrice : item.lineTotal / item.quantity;
    const unit = item.unitSize === 1 ? 'base' : item.unitName;
    const key = unitKey(item.product, unit, item.unitSize, price);
    const row = sold.get(key) || {
      product: item.product,
      unit,
      unitSize: item.unitSize,
      quantity: 0,
      price,
    };
    row.quantity += item.quantity;
    sold.set(key, row);
  });

  const earlier = await SaleReturn.find({ shop: shopId, sale: sale._id });
  const returned = new Map();
  earlier.forEach((earlierReturn) =>
    earlierReturn.items.forEach((item) => {
      const key = unitKey(item.product, item.unit, returnUnitSize(item), item.unitPrice);
      returned.set(key, (returned.get(key) || 0) + item.quantity);
    })
  );

  const items = [];
  for (const [key, quantity] of asked) {
    const line = sold.get(key);
    if (!line) return { error: 'One of these items was not part of this sale.' };

    const left = line.quantity - (returned.get(key) || 0);
    if (quantity > left + 1e-9) {
      return { error: `You can return at most ${left} of ${line.unit === 'base' ? 'this item' : line.unit}.` };
    }

    items.push({
      product: line.product,
      unit: line.unit,
      unitSize: line.unitSize,
      quantity,
      baseQuantity: quantity * line.unitSize,
      unitPrice: round2(line.price),
      lineTotal: round2(quantity * line.price),
    });
  }

  // ---- Settling the value ----
  const total = round2(items.reduce((sum, item) => sum + item.lineTotal, 0));
  const refundAmount = round2(Number(data.refundAmount) || 0);

  if (refundAmount < 0 || refundAmount > total) {
    return { error: 'The refund cannot be more than the value of the returned items.' };
  }
  if (refundAmount > 0) {
    if (!['cash', 'transfer'].includes(data.refundMethod)) {
      return { error: 'Choose cash or transfer for the refund.' };
    }

    // Money back only for money that was really paid. Debt is reduced with credit instead.
    const paid = await Payment.find({ shop: shopId, kind: 'sale', reference: sale._id });
    const paidTotal = paid.reduce((sum, payment) => sum + payment.amount, 0);
    const refundedBefore = earlier.reduce((sum, earlierReturn) => sum + earlierReturn.refundAmount, 0);
    const refundable = round2(paidTotal - refundedBefore);
    if (refundAmount > refundable) {
      return {
        error: `Only ${naira(refundable)} was paid for this sale and not yet refunded. Hold the rest as credit.`,
      };
    }
  }

  const creditHeld = round2(total - refundAmount);

  let customerId = sale.customer || null;
  if (creditHeld > 0) {
    if (!customerId && data.customerId && mongoose.isValidObjectId(data.customerId)) {
      customerId = data.customerId;
    }
    if (!customerId) return { error: 'Choose the customer who will hold the credit.' };

    const customer = await Customer.findOne({ _id: customerId, shop: shopId });
    if (!customer) return { error: 'Customer not found.' };
    customerId = customer._id;
  }

  // ---- Save ----
  let saleReturn;
  try {
    saleReturn = await SaleReturn.create({
      shop: shopId,
      sale: sale._id,
      customer: customerId,
      clientId,
      returnedAt: new Date(),
      items,
      total,
      refundAmount,
      refundMethod: refundAmount > 0 ? data.refundMethod : '',
      creditHeld,
      reason,
      createdBy: user.id,
    });
  } catch (err) {
    if (err.code !== 11000 || !clientId) throw err;
    saleReturn = await SaleReturn.findOne({ shop: shopId, clientId }); // another copy got in first
  }

  await recordStockAndRefund({ shopId, user, saleReturn });
  return { saleReturn };
}

// What can still be returned from a sale, and how much cash can still be refunded.
async function describeSale({ shopId, sale }) {
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const earlier = await SaleReturn.find({ shop: shopId, sale: sale._id });

  const returned = new Map();
  earlier.forEach((earlierReturn) =>
    earlierReturn.items.forEach((item) => {
      const key = unitKey(item.product, item.unit, returnUnitSize(item), item.unitPrice);
      returned.set(key, (returned.get(key) || 0) + item.quantity);
    })
  );

  const lines = new Map();
  sale.items.forEach((item) => {
    // The product may be a full document (when populated) or just an id.
    const productId = String(item.product && item.product._id ? item.product._id : item.product);
    const unit = item.unitSize === 1 ? 'base' : item.unitName;
    const price = item.unitPrice !== undefined ? item.unitPrice : item.lineTotal / item.quantity;
    const key = unitKey(productId, unit, item.unitSize, price);
    const row = lines.get(key) || {
      productId,
      unit,
      unitSize: item.unitSize,
      sold: 0,
      price: round2(price),
    };
    row.sold += item.quantity;
    lines.set(key, row);
  });

  const paid = await Payment.find({ shop: shopId, kind: 'sale', reference: sale._id });
  const paidTotal = paid.reduce((sum, payment) => sum + payment.amount, 0);
  const refundedBefore = earlier.reduce((sum, earlierReturn) => sum + earlierReturn.refundAmount, 0);

  return {
    lines: [...lines.entries()].map(([key, row]) => ({ ...row, left: round3(row.sold - (returned.get(key) || 0)) })),
    refundable: Math.max(0, round2(paidTotal - refundedBefore)),
  };
}

module.exports = { createReturn, describeSale };