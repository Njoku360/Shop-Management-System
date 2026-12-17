const crypto = require('crypto');
const Product = require('../models/Product');
const Supplier = require('../models/Supplier');
const Purchase = require('../models/Purchase');
const purchaseService = require('../services/purchaseService');
const supplierService = require('../services/supplierService');
const voidService = require('../services/voidService');

const PURCHASE_PAGE_SIZE = 10;

const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function lagosDayStart(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDay = new Date(0);
  utcDay.setUTCFullYear(year, month - 1, day);
  utcDay.setUTCHours(0, 0, 0, 0);
  if (
    utcDay.getUTCFullYear() !== year ||
    utcDay.getUTCMonth() !== month - 1 ||
    utcDay.getUTCDate() !== day
  ) return null;

  return new Date(utcDay.getTime() - 60 * 60 * 1000);
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// GET /owner/purchases
exports.list = async (req, res, next) => {
  try {
    const search = String(req.query.q || '').trim().slice(0, 80);
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const fromStart = from ? lagosDayStart(from) : null;
    const toStart = to ? lagosDayStart(to) : null;

    if ((from && !fromStart) || (to && !toStart) || (fromStart && toStart && fromStart > toStart)) {
      req.flash('error', 'Enter valid purchase date filters.');
      return res.redirect('/owner/purchases');
    }

    const requestedPage = Number.parseInt(req.query.page, 10);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const filter = { shop: req.user.shop };
    if (search) {
      const matcher = { $regex: escapeRegex(search), $options: 'i' };
      const [supplierIds, productIds] = await Promise.all([
        Supplier.distinct('_id', { shop: req.user.shop, name: matcher }),
        Product.distinct('_id', { shop: req.user.shop, name: matcher }),
      ]);
      const searchConditions = [];
      if (supplierIds.length) searchConditions.push({ supplier: { $in: supplierIds } });
      if (productIds.length) searchConditions.push({ 'items.product': { $in: productIds } });
      if (searchConditions.length) filter.$or = searchConditions;
      else filter._id = { $in: [] };
    }

    if (fromStart || toStart) {
      filter.purchasedAt = {};
      if (fromStart) filter.purchasedAt.$gte = fromStart;
      if (toStart) filter.purchasedAt.$lt = new Date(toStart.getTime() + 24 * 60 * 60 * 1000);
    }

    const totalPurchases = await Purchase.countDocuments(filter);
    const totalPages = Math.ceil(totalPurchases / PURCHASE_PAGE_SIZE);
    const currentPage = totalPages ? Math.min(page, totalPages) : 1;
    const purchases = await Purchase.find(filter)
      .sort({ purchasedAt: -1, createdAt: -1 })
      .skip((currentPage - 1) * PURCHASE_PAGE_SIZE)
      .limit(PURCHASE_PAGE_SIZE)
      .populate('supplier', 'name')
      .populate('items.product', 'name');

    const isPartial = req.query.partial === '1';
    if (isPartial) res.set('X-Result-Count', String(totalPurchases));
    res.render(isPartial ? 'partials/purchase-results' : 'purchases', {
      title: 'Purchases',
      user: req.user,
      purchases,
      search,
      from,
      to,
      currentPage,
      totalPages,
      totalPurchases,
    });
  } catch (err) {
    next(err);
  }
};

// GET /owner/purchases/new
exports.newForm = async (req, res, next) => {
  try {
    const [products, suppliers, supplierBalances] = await Promise.all([
      Product.find({ shop: req.user.shop, active: true }).sort({ name: 1 }),
      Supplier.find({ shop: req.user.shop, active: true }).sort({ name: 1 }),
      supplierService.getBalances(req.user.shop),
    ]);
    const supplierCredits = {};
    suppliers.forEach((supplier) => {
      const balance = supplierBalances[String(supplier._id)] || 0;
      supplierCredits[String(supplier._id)] = Math.max(0, -balance);
    });

    // Only what the form needs.
    const productData = products.map((p) => ({
      id: p.id,
      name: p.name,
      baseUnit: p.baseUnit || 'unit', // the name of the smallest unit, e.g. "packet"
      costPrice: p.costPrice || 0, // cost of ONE base unit
      units: p.units.map((unit) => ({ name: unit.name, quantity: unit.quantity })),
      sellPrice: p.sellPrice || 0, // selling price of ONE base unit
    }));

    res.render('purchase-new', {
      title: 'New purchase',
      user: req.user,
      suppliers,
      supplierCredits,
      productData,
      clientId: crypto.randomUUID(), // lets the server ignore a double tap
      today: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }), // YYYY-MM-DD
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/purchases  (JSON from the form)
exports.create = async (req, res) => {
  try {
    const result = await purchaseService.createPurchase({
      shopId: req.user.shop,
      user: req.user,
      data: req.body,
    });
    if (result.error) return res.status(400).json({ error: result.error });

    req.flash('success', `Purchase saved: ${naira(result.purchase.total)}.`);

    // Warn about products whose new cost is at or above their selling price.
    const ids = result.purchase.items.map((item) => item.product);
    const products = await Product.find({ _id: { $in: ids }, shop: req.user.shop });
    const low = products.filter((p) => p.sellPrice > 0 && p.costPrice >= p.sellPrice).map((p) => p.name);
    if (low.length > 0) {
      req.flash(
        'error',
        `Check the selling price of: ${low.join(', ')}. The cost is now at or above it, so attendants cannot sell it.`
      );
    }

    res.json({ ok: true, redirect: '/owner/purchases' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save the purchase. Try again.' });
  }
};

// POST /owner/purchases/:id/void
exports.voidPurchase = async (req, res, next) => {
  try {
    const result = await voidService.voidPurchase({
      shopId: req.user.shop,
      user: req.user,
      purchaseId: req.params.id,
      reason: req.body.reason,
    });

    if (result.error) {
      req.flash('error', result.error);
    } else if (result.alreadyVoided) {
      req.flash('error', 'This purchase was already voided.');
    } else {
      req.flash(
        'success',
        result.purchase.supplier
          ? 'Purchase voided. The unpaid balance was canceled and amounts paid are now supplier credit.'
          : 'Purchase voided. The stock is back out and the money is reversed.'
      );
    }
    res.redirect('/owner/purchases');
  } catch (err) {
    next(err);
  }
};