const mongoose = require('mongoose');
const Supplier = require('../models/Supplier');
const Purchase = require('../models/Purchase');
const Payment = require('../models/Payment');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function dateValue(value) {
  const timestamp = new Date(value || 0).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function compareByDate(a, b, field) {
  return dateValue(a[field]) - dateValue(b[field]) || String(a._id).localeCompare(String(b._id));
}

function calculateLedger(purchases, payments) {
  const bySupplier = new Map();
  for (const purchase of purchases) {
    const key = String(purchase.supplier);
    const rows = bySupplier.get(key) || [];
    rows.push(purchase);
    bySupplier.set(key, rows);
  }

  const paymentsBySupplier = new Map();
  for (const payment of payments) {
    const key = String(payment.supplier);
    const rows = paymentsBySupplier.get(key) || [];
    rows.push(payment);
    paymentsBySupplier.set(key, rows);
  }

  const balances = {};
  const purchaseCredits = {};
  const supplierIds = new Set([...bySupplier.keys(), ...paymentsBySupplier.keys()]);

  for (const supplierId of supplierIds) {
    const supplierPurchases = (bySupplier.get(supplierId) || []).sort((a, b) =>
      compareByDate(a, b, 'purchasedAt')
    );
    const supplierPayments = (paymentsBySupplier.get(supplierId) || []).sort((a, b) =>
      compareByDate(a, b, 'occurredAt')
    );
    const remaining = new Map(
      supplierPurchases.map((purchase) => [String(purchase._id), Number(purchase.amountOwed) || 0])
    );
    let credit = 0;

    for (const purchase of supplierPurchases) {
      const creditUsed = Number(purchase.creditUsed) || 0;
      if (purchase.voided) {
        const paidAtPurchase = Number.isFinite(purchase.paidAmount)
          ? purchase.paidAmount
          : Math.max(
              0,
              (Number(purchase.total) || 0) - (Number(purchase.amountOwed) || 0) - creditUsed
            );
        const key = String(purchase._id);
        purchaseCredits[key] = round2(paidAtPurchase);
        credit += paidAtPurchase;
      } else {
        credit -= creditUsed;
      }
    }

    for (const payment of supplierPayments) {
      const paymentDate = dateValue(payment.occurredAt || payment.createdAt);
      let unallocated = Number(payment.amount) || 0;

      for (const purchase of supplierPurchases) {
        if (unallocated <= 0) break;
        if (dateValue(purchase.purchasedAt) > paymentDate) continue;
        if (
          purchase.createdAt &&
          payment.createdAt &&
          dateValue(purchase.createdAt) > dateValue(payment.createdAt)
        ) continue;
        if (purchase.voided && dateValue(purchase.voidedAt) <= paymentDate) continue;

        const purchaseId = String(purchase._id);
        const due = remaining.get(purchaseId) || 0;
        if (due <= 0) continue;

        const applied = Math.min(due, unallocated);
        remaining.set(purchaseId, round2(due - applied));
        unallocated = round2(unallocated - applied);

        if (purchase.voided) {
          purchaseCredits[purchaseId] = round2((purchaseCredits[purchaseId] || 0) + applied);
          credit += applied;
        }
      }

      // Any supplier payment that cannot be applied to an open purchase remains a credit.
      credit += unallocated;
    }

    const owed = supplierPurchases.reduce((sum, purchase) => {
      return sum + (purchase.voided ? 0 : remaining.get(String(purchase._id)) || 0);
    }, 0);
    balances[supplierId] = round2(owed - credit);
  }

  return { balances, purchaseCredits };
}

// Supplier balance includes voided-purchase credits, credit usage, and oldest-first payments.
// Pass supplierId to get just one supplier.
async function getBalances(shopId, supplierId = null) {
  const supplierFilter = supplierId ? supplierId : { $ne: null };

  const [purchases, payments] = await Promise.all([
    Purchase.find({ shop: shopId, supplier: supplierFilter })
      .select('_id supplier purchasedAt createdAt total amountOwed paidAmount creditUsed voided voidedAt')
      .lean(),
    Payment.find({ shop: shopId, kind: 'supplier', direction: 'out', supplier: supplierFilter })
      .select('_id supplier occurredAt createdAt amount')
      .lean(),
  ]);

  return calculateLedger(purchases, payments).balances;
}

async function getBalance(shopId, supplierId) {
  const balances = await getBalances(shopId, supplierId);
  return balances[String(supplierId)] || 0;
}

// Purchases and payments for one supplier, newest first.
async function getHistory(shopId, supplierId) {
  const [purchases, payments] = await Promise.all([
    Purchase.find({ shop: shopId, supplier: supplierId })
      .select('_id supplier purchasedAt createdAt total amountOwed paidAmount creditUsed voided voidedAt updatedAt')
      .lean(),
    Payment.find({ shop: shopId, kind: 'supplier', direction: 'out', supplier: supplierId })
      .select('_id supplier occurredAt createdAt amount method')
      .lean(),
  ]);
  const { purchaseCredits } = calculateLedger(purchases, payments);

  const entries = [
    ...purchases.map((purchase) => {
      if (purchase.voided) {
        const amount = purchaseCredits[String(purchase._id)] || 0;
        return {
          type: 'credit',
          date: purchase.voidedAt || purchase.updatedAt,
          amount,
          creditUsed: Number(purchase.creditUsed) || 0,
          note: amount > 0
            ? `Credit from voided purchase of ${naira(purchase.total)}`
            : `Voided purchase of ${naira(purchase.total)}; unpaid balance canceled`,
        };
      }
      return {
        type: 'purchase',
        date: purchase.purchasedAt,
        amount: purchase.amountOwed,
        creditUsed: Number(purchase.creditUsed) || 0,
        note: `Purchase of ${naira(purchase.total)}`,
      };
    }),
    ...payments.map((payment) => ({
      type: 'payment',
      date: payment.occurredAt || payment.createdAt,
      amount: payment.amount,
      note: payment.method === 'owner' ? "owner's pocket" : payment.method,
    })),
  ];
  return entries.sort((a, b) => new Date(b.date) - new Date(a.date));
}

// You pay a supplier some or all of what you owe.
// Returns { error } for a problem the owner can fix, or { supplier, balance }.
async function recordSupplierPayment({ shopId, user, supplierId, amount, method }) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return { error: 'Enter an amount more than 0.' };
  const value = round2(numericAmount);
  if (!(value > 0)) return { error: 'Enter an amount more than 0.' };
  if (!['cash', 'transfer', 'owner'].includes(method)) {
    return { error: "Choose cash, transfer, or the owner's pocket." };
  }
  if (!mongoose.isValidObjectId(supplierId)) return { error: 'Supplier not found.' };

  const supplier = await Supplier.findOne({ _id: supplierId, shop: shopId });
  if (!supplier) return { error: 'Supplier not found.' };

  const balance = await getBalance(shopId, supplier._id);
  if (balance <= 0) {
    return {
      error: balance < 0
        ? `This supplier has ${naira(-balance)} in credit; no payment is due.`
        : 'There is no balance due to this supplier.',
    };
  }
  if (value > balance) {
    return { error: `You owe this supplier ${naira(balance)}. You cannot record more than that.` };
  }

  await Payment.create({
    shop: shopId,
    kind: 'supplier',
    direction: 'out',
    method,
    amount: value,
    supplier: supplier._id,
    user: user.id, // use your Payment's own name for "who recorded it", if different
    occurredAt: new Date(),
  });

  return { supplier, balance: round2(balance - value) };
}

module.exports = { getBalances, getBalance, getHistory, recordSupplierPayment, naira };