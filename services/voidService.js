const mongoose = require('mongoose');
const Sale = require('../models/Sale');
const StockMovement = require('../models/StockMovement');
const Payment = require('../models/Payment');
const SaleReturn = require('../models/SaleReturn');
const Purchase = require('../models/Purchase');
const Expense = require('../models/Expense');

// Puts the stock back and reverses the money for a voided sale.
// Safe to run twice: it only fills in what is missing.
async function reverseStockAndPayments({ shopId, user, sale }) {
  // Stock: for every movement the sale made, add the opposite.
  const movements = await StockMovement.find({ shop: shopId, type: 'sale', reference: sale._id });
  for (const movement of movements) {
    const done = await StockMovement.exists({
      shop: shopId,
      type: 'void',
      reference: sale._id,
      product: movement.product,
    });
    if (done) continue;

    await StockMovement.create({
      shop: shopId,
      product: movement.product,
      type: 'void',
      quantity: -movement.quantity, // the sale was negative, so this is positive
      reference: sale._id,
      user: user.id,
      occurredAt: new Date(),
    });
  }

  // Money: for every payment the sale received, record the same amount going back out.
  const payments = await Payment.find({ shop: shopId, kind: 'sale', reference: sale._id });
  for (const payment of payments) {
    const done = await Payment.exists({
      shop: shopId,
      kind: 'void',
      reference: sale._id,
      method: payment.method,
    });
    if (done) continue;

    await Payment.create({
      shop: shopId,
      kind: 'void',
      direction: 'out',
      method: payment.method,
      amount: payment.amount,
      reference: sale._id,
      user: user.id, // use your Payment's own name for "who recorded it", if different
      occurredAt: new Date(),
    });
  }
}

// Voids a sale.
// Returns { error } for a problem the owner can fix, or { sale, alreadyVoided }.
async function voidSale({ shopId, user, saleId, reason }) {
  const why = String(reason || '').trim().slice(0, 200);
  if (why.length < 3) return { error: 'Write the reason for voiding this sale.' };
  if (!mongoose.isValidObjectId(saleId)) return { error: 'Sale not found.' };

  if (await SaleReturn.exists({ shop: shopId, sale: saleId })) {
    return { error: 'This sale has returns, so it cannot be voided.' };
  }

  // Mark it voided in one step, so two taps can never void it twice.
  let sale = await Sale.findOneAndUpdate(
    { _id: saleId, shop: shopId, voided: { $ne: true } },
    { $set: { status: 'voided', voided: true, voidedAt: new Date(), voidedBy: user.id, voidReason: why } },
    { new: true }
  );

  let alreadyVoided = false;
  if (!sale) {
    sale = await Sale.findOne({ _id: saleId, shop: shopId });
    if (!sale) return { error: 'Sale not found.' };
    alreadyVoided = true;
  }
  
  await reverseStockAndPayments({ shopId, user, sale });
  return { sale, alreadyVoided };
}

// Reverses stock and, where appropriate, records cash returned for a voided record.
// Money paid out comes back in. Safe to run twice: it only fills in what is missing.
async function reverseRecords({
  shopId,
  user,
  reference,
  movementType,
  paymentKind,
  supplier = null,
  reversePayments = true,
}) {
  if (movementType) {
    const movements = await StockMovement.find({ shop: shopId, type: movementType, reference });
    for (const movement of movements) {
      const done = await StockMovement.exists({
        shop: shopId,
        type: 'void',
        reference,
        product: movement.product,
      });
      if (done) continue;

      await StockMovement.create({
        shop: shopId,
        product: movement.product,
        type: 'void',
        quantity: -movement.quantity, // the purchase was positive, so this is negative
        reference,
        user: user.id,
        occurredAt: new Date(),
      });
    }
  }

  if (reversePayments) {
    const payments = await Payment.find({ shop: shopId, kind: paymentKind, reference });
    for (const payment of payments) {
      const done = await Payment.exists({ shop: shopId, kind: 'void', reference, method: payment.method });
      if (done) continue;

      await Payment.create({
        shop: shopId,
        kind: 'void',
        direction: 'in', // the money comes back
        method: payment.method,
        amount: payment.amount,
        reference,
        supplier,
        user: user.id, // use your Payment's own name for "who recorded it", if different
        occurredAt: new Date(),
      });
    }
  }
}

// Marks a record voided in one step, so two taps can never void it twice.
async function markVoided({ Model, shopId, user, id, reason }) {
  const why = String(reason || '').trim().slice(0, 200);
  if (why.length < 3) return { error: 'Write the reason for voiding this.' };
  if (!mongoose.isValidObjectId(id)) return { error: 'Not found.' };

  let record = await Model.findOneAndUpdate(
    { _id: id, shop: shopId, voided: { $ne: true } },
    { $set: { voided: true, voidedAt: new Date(), voidedBy: user.id, voidReason: why } },
    { new: true }
  );

  let alreadyVoided = false;
  if (!record) {
    record = await Model.findOne({ _id: id, shop: shopId });
    if (!record) return { error: 'Not found.' };
    alreadyVoided = true;
  }
  return { record, alreadyVoided };
}

// Voids a purchase. Returns { error } or { purchase, alreadyVoided }.
async function voidPurchase({ shopId, user, purchaseId, reason }) {
  const marked = await markVoided({ Model: Purchase, shopId, user, id: purchaseId, reason });
  if (marked.error) return marked;

  await reverseRecords({
    shopId,
    user,
    reference: marked.record._id,
    movementType: 'purchase',
    paymentKind: 'purchase',
    supplier: marked.record.supplier,
    reversePayments: !marked.record.supplier,
  });
  return { purchase: marked.record, alreadyVoided: marked.alreadyVoided };
}

// Voids an expense. Returns { error } or { expense, alreadyVoided }.
async function voidExpense({ shopId, user, expenseId, reason }) {
  const marked = await markVoided({ Model: Expense, shopId, user, id: expenseId, reason });
  if (marked.error) return marked;

  await reverseRecords({
    shopId,
    user,
    reference: marked.record._id,
    movementType: null, // expenses never touch stock
    paymentKind: 'expense',
  });
  return { expense: marked.record, alreadyVoided: marked.alreadyVoided };
}

module.exports = { voidSale, voidPurchase, voidExpense }