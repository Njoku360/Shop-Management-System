const mongoose = require('mongoose');
const Closing = require('../models/Closing');
const Payment = require('../models/Payment');

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const toId = (id) => new mongoose.Types.ObjectId(String(id));

async function lastClosing(shopId) {
  return Closing.findOne({ shop: shopId }).sort({ closedAt: -1 });
}

// What the system expects for the open period, counted before `cutoff`.
// The period starts when the previous closing was saved.
async function getFigures({ shopId, cutoff }) {
  const last = await lastClosing(shopId);
  const periodStart = last ? last.closedAt : null;

  // Records are placed by the time the server received them, so nothing can fall between two closings.
  const createdAt = { $lt: cutoff };
  if (periodStart) createdAt.$gte = periodStart;

  const rows = await Payment.aggregate([
    { $match: { shop: toId(shopId), createdAt, method: { $in: ['cash', 'transfer'] } } },
    {
      $group: {
        _id: { direction: '$direction', method: '$method', kind: '$kind' },
        total: { $sum: '$amount' },
      },
    },
  ]);

  let cashIn = 0;
  let cashOut = 0;
  let transferIn = 0;
  let transferOut = 0;
  const breakdown = [];

  rows.forEach((row) => {
    const { direction, method, kind } = row._id;
    const amount = row.total;

    if (method === 'cash') {
      if (direction === 'in') cashIn += amount;
      else cashOut += amount;
    } else if (method === 'transfer') {
      if (direction === 'in') transferIn += amount;
      else transferOut += amount;
    }
    breakdown.push({ kind, direction, method, total: round2(amount) });
  });
  breakdown.sort((a, b) => String(a.kind).localeCompare(String(b.kind)));

  const openingCash = last ? last.cashLeft : 0;

  return {
    last,
    periodStart,
    cutoff,
    openingCash,
    cashIn: round2(cashIn),
    cashOut: round2(cashOut),
    expectedCash: round2(openingCash + cashIn - cashOut),
    transferIn: round2(transferIn),
    transferOut: round2(transferOut),
    breakdown,
  };
}

// The very first closing: only sets the starting cash. Everything recorded before it is ignored.
// Returns { error } or { closing }.
async function startFresh({ shopId, user, data }) {
  const clientId = data.clientId ? String(data.clientId).slice(0, 80) : null;
  if (clientId) {
    const existing = await Closing.findOne({ shop: shopId, clientId });
    if (existing) return { closing: existing, updated: false };
  }

  // The starting cash can be corrected only until the first real closing.
  const last = await lastClosing(shopId);
  if (last && !last.isStart) {
    return { error: 'The starting cash can only be changed before the first real closing.' };
  }

  const countedCash = round2(Number(data.countedCash));
  if (!Number.isFinite(countedCash) || countedCash < 0) {
    return { error: 'Enter the cash that is in the drawer now (0 if it is empty).' };
  }

  if (last) {
    const closing = await Closing.correctStartingCash({
      shopId,
      startId: last._id,
      countedCash,
      userId: user.id,
      clientId,
    });
    if (!closing) return { error: 'Starting cash changed while you were editing it. Reload the page and try again.' };
    return { closing: closing.closing, updated: !closing.duplicate };
  }

  let closing;
  try {
    closing = await Closing.create({
      shop: shopId,
      isStart: true,
      periodStart: null,
      closedAt: new Date(),
      countedCash,
      cashLeft: countedCash,
      countedTransfer: 0,
      note: 'Starting point',
      clientId,
      closedBy: user.id,
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    if (clientId) {
      closing = await Closing.findOne({ shop: shopId, clientId });
      if (closing) return { closing };
    }
    if (await lastClosing(shopId)) return { error: 'Starting cash was already set. Reload the page.' };
    throw err;
  }
  return { closing, updated: false };
}

// Closes the period. The figures are worked out up to `asOf`, the time the page was opened,
// so what the owner saw is exactly what is saved. Anything recorded after that goes to the next closing.
// Returns { error } or { closing }.
//
// data = { clientId, asOf, countedCash, countedTransfer, cashTakenOut, note }
async function closeDay({ shopId, user, data }) {
  const clientId = data.clientId ? String(data.clientId).slice(0, 80) : null;
  if (clientId) {
    const existing = await Closing.findOne({ shop: shopId, clientId });
    if (existing) return { closing: existing };
  }

  const last = await lastClosing(shopId);
  if (!last) return { error: 'Set the starting cash first.' };

  // ---- The time the page was opened ----
  const cutoff = new Date(data.asOf);
  if (Number.isNaN(cutoff.getTime()) || cutoff.getTime() > Date.now() + 60 * 1000) {
    return { error: 'Reload the page and try again.' };
  }
  if (cutoff.getTime() <= last.closedAt.getTime()) {
    return { error: 'A newer closing already exists. Reload the page.' };
  }
  if (Date.now() - cutoff.getTime() > 12 * 60 * 60 * 1000) {
    return { error: 'This page is too old. Reload it so it includes the latest records.' };
  }

  // ---- What the owner counted ----
  const countedCash = round2(Number(data.countedCash));
  const countedTransfer = round2(Number(data.countedTransfer));
  const cashTakenOut = round2(Number(data.cashTakenOut) || 0);

  if (!Number.isFinite(countedCash) || countedCash < 0) return { error: 'Enter the cash you counted.' };
  if (!Number.isFinite(countedTransfer) || countedTransfer < 0) {
    return { error: 'Enter the transfers received (0 if none).' };
  }
  if (cashTakenOut < 0 || cashTakenOut > countedCash) {
    return { error: 'The cash taken out cannot be more than the cash counted.' };
  }

  const figures = await getFigures({ shopId, cutoff });
  if (
    String(figures.last._id) !== String(last._id) ||
    cutoff.getTime() <= figures.last.closedAt.getTime()
  ) {
    return { error: 'A newer closing already exists. Reload the page.' };
  }
  const cashDifference = round2(countedCash - figures.expectedCash);
  const transferDifference = round2(countedTransfer - figures.transferIn);

  // A difference needs an explanation.
  const note = String(data.note || '').trim().slice(0, 300);
  if ((cashDifference !== 0 || transferDifference !== 0) && note.length < 3) {
    return { error: 'The count does not match what the system expects. Write a note to explain it.' };
  }

  let closing;
  try {
    closing = await Closing.create({
      shop: shopId,
      periodStart: figures.periodStart,
      closedAt: cutoff,
      openingCash: figures.openingCash,
      cashIn: figures.cashIn,
      cashOut: figures.cashOut,
      expectedCash: figures.expectedCash,
      countedCash,
      cashDifference,
      cashTakenOut,
      cashLeft: round2(countedCash - cashTakenOut),
      transferIn: figures.transferIn,
      transferOut: figures.transferOut,
      countedTransfer,
      transferDifference,
      note,
      clientId,
      closedBy: user.id,
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    if (clientId) {
      closing = await Closing.findOne({ shop: shopId, clientId });
      if (closing) return { closing };
    }
    return { error: 'A newer closing already exists. Reload the page.' };
  }
  return { closing };
}

// What a past period was made of, by kind, direction and method.
// Payments never change, so this always gives the same answer for the same period.
async function getBreakdown({ shopId, from, to }) {
  const createdAt = { $lt: to };
  if (from) createdAt.$gte = from;

  const rows = await Payment.aggregate([
    { $match: { shop: toId(shopId), createdAt, method: { $in: ['cash', 'transfer'] } } },
    {
      $group: {
        _id: { direction: '$direction', method: '$method', kind: '$kind' },
        total: { $sum: '$amount' },
      },
    },
  ]);

  return rows
    .map((row) => ({
      kind: row._id.kind,
      direction: row._id.direction,
      method: row._id.method,
      total: round2(row.total),
    }))
    .sort((a, b) => String(a.kind).localeCompare(String(b.kind)));
}

module.exports = { lastClosing, getFigures, startFresh, closeDay, getBreakdown };
