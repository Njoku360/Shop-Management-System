const Sale = require('../models/Sale');
const voidService = require('../services/voidService');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const User = require('../models/User');
const returnService = require('../services/returnService');
const SALES_PAGE_SIZE = 10;

const todayInLagos = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }); // YYYY-MM-DD
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /owner/sales?date=YYYY-MM-DD  (one day of sales, newest first)
exports.list = async (req, res, next) => {
  try {
    const asked = String(req.query.date || '');
    const day = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(new Date(asked).getTime()) ? asked : todayInLagos();

    // Lagos time is always one hour ahead of UTC.
    const start = new Date(`${day}T00:00:00+01:00`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const dayFilter = {
      shop: req.user.shop,
      occurredAt: { $gte: start, $lt: end },
    };
    const filter = { ...dayFilter };
    const search = String(req.query.q || '').trim().slice(0, 80);

    if (search) {
      const matcher = { $regex: escapeRegex(search), $options: 'i' };
      const [userIds, customerIds] = await Promise.all([
        User.distinct('_id', { shop: req.user.shop, name: matcher }),
        Customer.distinct('_id', { shop: req.user.shop, name: matcher }),
      ]);
      filter.$or = [
        { 'items.productName': matcher },
        ...(userIds.length ? [{ user: { $in: userIds } }] : []),
        ...(customerIds.length ? [{ customer: { $in: customerIds } }] : []),
      ];
    }

    const requestedPage = Number.parseInt(req.query.page, 10);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const [daySalesCount, dayTotals, totalSales] = await Promise.all([
      Sale.countDocuments(dayFilter),
      Sale.aggregate([
        {
          $match: {
            shop: new mongoose.Types.ObjectId(String(req.user.shop)),
            occurredAt: { $gte: start, $lt: end },
            voided: { $ne: true },
          },
        },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]),
      Sale.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalSales / SALES_PAGE_SIZE);
    const currentPage = totalPages ? Math.min(page, totalPages) : 1;
    const sales = await Sale.find(filter)
      .sort({ occurredAt: -1 })
      .skip((currentPage - 1) * SALES_PAGE_SIZE)
      .limit(SALES_PAGE_SIZE)
      .populate('user', 'name')
      .populate('customer', 'name')
      .populate('items.product', 'name');

    const isPartial = req.query.partial === '1';
    if (isPartial) res.set('X-Result-Count', String(totalSales));
    res.render(isPartial ? 'partials/sales-results' : 'sales', {
      title: 'Sales',
      user: req.user,
      sales,
      day,
      today: todayInLagos(),
      dayTotal: dayTotals[0] ? dayTotals[0].total : 0,
      daySalesCount,
      search,
      currentPage,
      totalPages,
      totalSales,
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/sales/:id/void
exports.voidSale = async (req, res, next) => {
  try {
    const result = await voidService.voidSale({
      shopId: req.user.shop,
      user: req.user,
      saleId: req.params.id,
      reason: req.body.reason,
    });

    if (result.error) {
      req.flash('error', result.error);
    } else if (result.alreadyVoided) {
      req.flash('error', 'This sale was already voided.');
    } else {
      const creditMessage = result.sale.storeCreditUsed > 0
        ? ` ${naira(result.sale.storeCreditUsed)} in customer credit was restored.`
        : '';
      req.flash('success', `Sale voided. The stock is back and the payments are reversed.${creditMessage}`);
    }

    const day = validDay(req.body.day);
    const search = validSearch(req.body.q);
    const page = validPage(req.body.page);
    res.redirect(backToSales(day, search, page));
  } catch (err) {
    next(err);
  }
};

const naira = (n) =>
  '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const validDay = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : '');
const validSearch = (value) => String(value || '').trim().slice(0, 80);
const validPage = (value) => {
  const page = Number.parseInt(value, 10);
  return Number.isInteger(page) && page > 0 ? page : '';
};
const backToSales = (day, search = '', page = '') => {
  const params = new URLSearchParams();
  if (day) params.set('date', day);
  if (search) params.set('q', search);
  if (page) params.set('page', String(page));
  const query = params.toString();
  return '/owner/sales' + (query ? `?${query}` : '');
};
const returnFormUrl = (saleId, day, search, page) => {
  const params = new URLSearchParams();
  if (day) params.set('day', day);
  if (search) params.set('q', search);
  if (page) params.set('page', String(page));
  const query = params.toString();
  return `/owner/sales/${saleId}/return` + (query ? `?${query}` : '');
};

// GET /owner/sales/:id/return
exports.returnForm = async (req, res, next) => {
  try {
    const day = validDay(req.query.day);
    const search = validSearch(req.query.q);
    const page = validPage(req.query.page);
    const sale = mongoose.isValidObjectId(req.params.id)
      ? await Sale.findOne({ _id: req.params.id, shop: req.user.shop })
          .populate('items.product', 'name baseUnit')
          .populate('customer', 'name')
      : null;

    if (!sale) {
      req.flash('error', 'Sale not found.');
      return res.redirect(backToSales(day, search, page));
    }
    if (sale.voided) {
      req.flash('error', 'This sale was voided. There is nothing to return.');
      return res.redirect(backToSales(day, search, page));
    }

    const { lines, refundable } = await returnService.describeSale({ shopId: req.user.shop, sale });

    // Add the product names to the lines.
    const products = new Map(
      sale.items.map((item) => [String(item.product && item.product._id ? item.product._id : item.product), item.product])
    );
    const rows = lines.map((line) => {
      const product = products.get(line.productId);
      return {
        ...line,
        name: product && product.name ? product.name : 'Unknown product',
        unitLabel: line.unit === 'base' ? (product && product.baseUnit) || 'unit' : line.unit,
      };
    });

    // The credit needs a customer to hold it, unless the sale already has one.
    const customers = sale.customer
      ? []
      : await Customer.find({ shop: req.user.shop, active: true }).sort({ name: 1 });

    res.render('return', {
      title: 'Return items',
      user: req.user,
      sale,
      rows,
      refundable,
      customers,
      day,
      search,
      page,
      backToSales: backToSales(day, search, page),
      clientId: crypto.randomUUID(), // lets the server ignore a double tap
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/sales/:id/return
exports.returnSave = async (req, res, next) => {
  try {
    const day = validDay(req.body.day);
    const search = validSearch(req.body.q);
    const page = validPage(req.body.page);

    // Repeated form fields arrive as a list, or as a single value when there is only one.
    const list = (value) => [].concat(value === undefined ? [] : value);
    const productIds = list(req.body.productId);
    const units = list(req.body.unit);
    const unitSizes = list(req.body.unitSize);
    const unitPrices = list(req.body.unitPrice);
    const quantities = list(req.body.quantity);
    const items = productIds.map((productId, i) => ({
      productId,
      unit: units[i],
      unitSize: unitSizes[i],
      unitPrice: unitPrices[i],
      quantity: quantities[i],
    }));

    const result = await returnService.createReturn({
      shopId: req.user.shop,
      user: req.user,
      data: {
        clientId: req.body.clientId,
        saleId: req.params.id,
        reason: req.body.reason,
        refundAmount: req.body.refundAmount,
        refundMethod: req.body.refundMethod,
        customerId: req.body.customerId,
        items,
      },
    });

    if (result.error) {
      req.flash('error', result.error);
      return res.redirect(returnFormUrl(req.params.id, day, search, page));
    }

    const saved = result.saleReturn;
    req.flash(
      'success',
      `Return saved: ${naira(saved.total)}. Refunded ${naira(saved.refundAmount)}, held as credit ${naira(saved.creditHeld)}.`
    );
    res.redirect(backToSales(day, search, page));
  } catch (err) {
    next(err);
  }
};