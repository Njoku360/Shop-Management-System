const crypto = require('crypto');
const closingService = require('../services/closingService');
const mongoose = require('mongoose');
const Closing = require('../models/Closing');
const reviewService = require('../services/reviewService');

const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// GET /owner/closing
exports.page = async (req, res, next) => {
  try {
    const last = await closingService.lastClosing(req.user.shop);

    // No closing yet: ask for the starting cash.
    if (!last) {
      return res.render('closing-start', {
        title: 'Set starting cash',
        user: req.user,
        clientId: crypto.randomUUID(),
      });
    }

    const cutoff = new Date(); // everything recorded up to this moment
    const figures = await closingService.getFigures({ shopId: req.user.shop, cutoff });

    const review = await reviewService.getReview({
      shopId: req.user.shop,
      from: figures.periodStart,
      to: figures.cutoff,
      includeStock: true,
    });

    res.render('closing', {
      title: 'Close the day',
      user: req.user,
      figures,
      asOf: cutoff.toISOString(),
      clientId: crypto.randomUUID(), // lets the server ignore a double tap
      startClientId: crypto.randomUUID(), // for the "set starting cash again" form
      review
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/closing/start
exports.start = async (req, res, next) => {
  try {
    const result = await closingService.startFresh({
      shopId: req.user.shop,
      user: req.user,
      data: { clientId: req.body.clientId, countedCash: req.body.countedCash },
    });

    if (result.error) {
      req.flash('error', result.error);
    } else {
      req.flash(
        'success',
        `Starting cash ${result.updated ? 'updated' : 'set'} to ${naira(result.closing.cashLeft)}.`
      );
    }
    res.redirect('/owner/closing');
  } catch (err) {
    next(err);
  }
};

// POST /owner/closing
exports.close = async (req, res, next) => {
  try {
    const result = await closingService.closeDay({
      shopId: req.user.shop,
      user: req.user,
      data: {
        clientId: req.body.clientId,
        asOf: req.body.asOf,
        countedCash: req.body.countedCash,
        countedTransfer: req.body.countedTransfer,
        cashTakenOut: req.body.cashTakenOut,
        note: req.body.note,
      },
    });

    if (result.error) {
      req.flash('error', result.error);
    } else {
      const closing = result.closing;
      const describe = (n) => (n === 0 ? 'matched' : n > 0 ? `${naira(n)} extra` : `${naira(-n)} missing`);
      req.flash(
        'success',
        `Closing saved. Cash ${describe(closing.cashDifference)}, transfers ${describe(closing.transferDifference)}. ${naira(closing.cashLeft)} stays in the drawer.`
      );
    }
    res.redirect('/owner/closing');
  } catch (err) {
    next(err);
  }
};

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// GET /owner/closing/history
exports.history = async (req, res, next) => {
  try {
    const closings = await Closing.find({ shop: req.user.shop })
      .sort({ closedAt: -1 })
      .limit(60)
      .populate('closedBy', 'name');

    // Totals over the latest 30 real closings (not the starting-cash ones).
    const recent = closings.filter((c) => !c.isStart).slice(0, 30);
    const totals = {
      count: recent.length,
      cash: round2(recent.reduce((sum, c) => sum + c.cashDifference, 0)),
      transfer: round2(recent.reduce((sum, c) => sum + c.transferDifference, 0)),
    };

    res.render('closings', { title: 'Past closings', user: req.user, closings, totals });
  } catch (err) {
    next(err);
  }
};

// GET /owner/closing/history/:id
exports.detail = async (req, res, next) => {
  try {
    const closing = mongoose.isValidObjectId(req.params.id)
      ? await Closing.findOne({ _id: req.params.id, shop: req.user.shop }).populate('closedBy', 'name')
      : null;

    if (!closing) {
      req.flash('error', 'Closing not found.');
      return res.redirect('/owner/closing/history');
    }

    const breakdown = closing.isStart
      ? []
      : await closingService.getBreakdown({
          shopId: req.user.shop,
          from: closing.periodStart,
          to: closing.closedAt,
        });

    await closing.populate('startingCashChanges.changedBy', 'name');
    const review = closing.isStart
      ? null
      : await reviewService.getReview({
          shopId: req.user.shop,
          from: closing.periodStart,
          to: closing.closedAt,
          includeStock: false,
        });

    res.render('closing-detail', {
      title: 'Closing',
      user: req.user,
      closing,
      breakdown,
      review,
    });
  } catch (err) {
    next(err);
  }
};