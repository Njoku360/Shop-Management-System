const mongoose = require('mongoose');

const startingCashChangeSchema = new mongoose.Schema(
  {
    previousCash: { type: Number, required: true, min: 0 },
    correctedCash: { type: Number, required: true, min: 0 },
    changedAt: { type: Date, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    clientId: { type: String, default: null },
  },
  { _id: false }
);

const closingSchema = new mongoose.Schema(
  {
    shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    isStart: { type: Boolean, default: false },

    // The period covered: records at or after the previous closing, before this one.
    // periodStart is empty for the very first closing.
    periodStart: { type: Date, default: null },
    closedAt: { type: Date, required: true, default: Date.now },

    // ---- Cash ----
    openingCash: { type: Number, default: 0 }, // the cash left at the previous closing
    cashIn: { type: Number, default: 0 },
    cashOut: { type: Number, default: 0 },
    expectedCash: { type: Number, default: 0 }, // openingCash + cashIn - cashOut
    countedCash: { type: Number, required: true, min: 0 }, // what the owner counted
    cashDifference: { type: Number, default: 0 }, // counted - expected (below 0 = missing)
    cashTakenOut: { type: Number, default: 0, min: 0 }, // taken out of the drawer after counting
    cashLeft: { type: Number, default: 0, min: 0 }, // counted - taken out: tomorrow's opening cash
    startingCashChanges: { type: [startingCashChangeSchema], default: [] },

    // ---- Transfers ----
    transferIn: { type: Number, default: 0 }, // transfers the system says were received
    transferOut: { type: Number, default: 0 }, // transfers paid out (for information only)
    countedTransfer: { type: Number, required: true, min: 0 }, // received, from the bank app
    transferDifference: { type: Number, default: 0 }, // counted - expected (below 0 = missing)

    note: { type: String, trim: true, default: '' },

    // Made by the form when it opens. Stops a double tap from saving the closing twice.
    clientId: { type: String, default: null },

    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

// A form can only be saved once per shop.
closingSchema.index(
  { shop: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
);

// Fast "latest closing" and history lookups.
closingSchema.index({ shop: 1, closedAt: -1 });
closingSchema.index(
  { shop: 1, isStart: 1 },
  { unique: true, partialFilterExpression: { isStart: true } }
);
closingSchema.index(
  { shop: 1, periodStart: 1 },
  { unique: true, partialFilterExpression: { periodStart: { $type: 'date' } } }
);

// A saved closing is a record of what was counted. It is never changed or deleted.
const locked = () => {
  throw new Error('A closing cannot be changed or deleted.');
};
[
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'replaceOne',
  'deleteOne',
  'deleteMany',
].forEach((operation) => closingSchema.pre(operation, locked));

closingSchema.pre('save', function () {
  if (!this.isNew) throw new Error('A closing cannot be changed or deleted.');
});

closingSchema.statics.correctStartingCash = async function ({
  shopId,
  startId,
  countedCash,
  userId,
  clientId,
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const start = await this.findOne({ _id: startId, shop: shopId, isStart: true });
    if (!start) return null;

    if (clientId && start.startingCashChanges.some((change) => change.clientId === clientId)) {
      return { closing: start, duplicate: true };
    }

    const changedAt = new Date();
    const filter = { _id: start._id, shop: start.shop, isStart: true, cashLeft: start.cashLeft };
    if (clientId) filter['startingCashChanges.clientId'] = { $ne: clientId };
    const correction = {
      previousCash: start.cashLeft,
      correctedCash: countedCash,
      changedAt,
      changedBy: userId,
      clientId: clientId || null,
    };
    const result = await this.collection.updateOne(
      filter,
      {
        $set: {
          countedCash,
          cashLeft: countedCash,
          updatedAt: changedAt,
        },
        $push: { startingCashChanges: correction },
      }
    );
    if (result.matchedCount) {
      return { closing: await this.findById(start._id), duplicate: false };
    }
  }

  return null;
};

module.exports = mongoose.model('Closing', closingSchema);