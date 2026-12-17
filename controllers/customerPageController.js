const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const customerService = require('../services/customerService');
const CUSTOMER_PAGE_SIZE = 10;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// GET /owner/debtors
exports.list = async (req, res, next) => {
  try {
    const search = String(req.query.q || '').trim().slice(0, 80);
    const requestedPage = Number.parseInt(req.query.page, 10);
    const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const filter = { shop: req.user.shop };
    if (search) {
      const matcher = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ name: matcher }, { phone: matcher }];
    }

    const [totalCustomers, balances] = await Promise.all([
      Customer.countDocuments(filter),
      customerService.getBalances(req.user.shop),
    ]);
    const totalPages = Math.ceil(totalCustomers / CUSTOMER_PAGE_SIZE);
    const currentPage = totalPages ? Math.min(page, totalPages) : 1;
    const customers = await Customer.find(filter)
      .sort({ active: -1, name: 1, _id: 1 })
      .skip((currentPage - 1) * CUSTOMER_PAGE_SIZE)
      .limit(CUSTOMER_PAGE_SIZE);

    const values = Object.values(balances);
    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    const totalOwed = round2(values.filter((v) => v > 0).reduce((sum, v) => sum + v, 0));
    const creditHeld = round2(-values.filter((v) => v < 0).reduce((sum, v) => sum + v, 0));

    const isPartial = req.query.partial === '1';
    if (isPartial) res.set('X-Result-Count', String(totalCustomers));
    res.render(isPartial ? 'partials/customer-results' : 'customers', {
      title: 'Customers',
      user: req.user,
      customers,
      balances,
      totalOwed,
      creditHeld,
      search,
      currentPage,
      totalPages,
      totalCustomers,
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/debtors
exports.add = async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    const phone = String(req.body.phone || '').trim();

    if (name.length < 2 || name.length > 50) {
      req.flash('error', "Enter the customer's name (2 to 50 letters).");
      return res.redirect('/owner/debtors');
    }
    if (phone && !/^[0-9+(). /-]*[0-9][0-9+(). /-]*$/.test(phone)) {
      req.flash('error', 'Enter a valid phone number using digits.');
      return res.redirect('/owner/debtors');
    }
    if (phone.length > 15) {
      req.flash('error', 'The phone number is too long.');
      return res.redirect('/owner/debtors');
    }

    const existing = await Customer.findOne({
      shop: req.user.shop,
      name: new RegExp('^' + escapeRegex(name) + '$', 'i'),
      phone,
    });
    if (existing) {
      req.flash('error', 'This customer is already in the list.');
      return res.redirect('/owner/debtors');
    }

    await Customer.create({ shop: req.user.shop, name, phone, createdBy: req.user.id });
    req.flash('success', `${name} added.`);
    res.redirect('/owner/debtors');
  } catch (err) {
    next(err);
  }
};

// POST /owner/debtors/:id/toggle  (switch a customer off or on, never delete)
exports.toggle = async (req, res, next) => {
  try {
    const customer = await Customer.findOne({ _id: req.params.id, shop: req.user.shop });
    if (!customer) {
      req.flash('error', 'Customer not found.');
      return res.redirect('/owner/debtors');
    }

    customer.active = !customer.active;
    await customer.save();
    req.flash('success', `${customer.name} ${customer.active ? 'switched on' : 'switched off'}.`);
    res.redirect('/owner/debtors');
  } catch (err) {
    next(err);
  }
}

// GET /owner/debtors/:id/edit
exports.editForm = async (req, res, next) => {
  try {
    const customer = mongoose.isValidObjectId(req.params.id)
      ? await Customer.findOne({ _id: req.params.id, shop: req.user.shop })
      : null;

    if (!customer) {
      req.flash('error', 'Customer not found.');
      return res.redirect('/owner/debtors');
    }
    res.render('customer-edit', { title: 'Edit customer', user: req.user, customer });
  } catch (err) {
    next(err);
  }
};

// POST /owner/debtors/:id/edit
exports.update = async (req, res, next) => {
  try {
    const customer = mongoose.isValidObjectId(req.params.id)
      ? await Customer.findOne({ _id: req.params.id, shop: req.user.shop })
      : null;

    if (!customer) {
      req.flash('error', 'Customer not found.');
      return res.redirect('/owner/debtors');
    }

    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    const phone = String(req.body.phone || '').trim();
    const back = `/owner/debtors/${customer.id}/edit`;

    if (name.length < 2 || name.length > 80) {
      req.flash('error', "Enter the customer's name (2 to 80 letters).");
      return res.redirect(back);
    }
    if (phone.length > 20) {
      req.flash('error', 'The phone number is too long.');
      return res.redirect(back);
    }

    // Another customer with the same name and phone already exists?
    const duplicate = await Customer.findOne({
      _id: { $ne: customer._id },
      shop: req.user.shop,
      active: true,
      name: new RegExp('^' + escapeRegex(name) + '$', 'i'),
      phone,
    });
    if (duplicate) {
      req.flash('error', 'Another customer already has this name and phone.');
      return res.redirect(back);
    }

    customer.name = name;
    customer.phone = phone;
    await customer.save();

    req.flash('success', `${customer.name} updated.`);
    res.redirect('/owner/debtors');
  } catch (err) {
    next(err);
  }
}

// GET /owner/debtors/:id
exports.detail = async (req, res, next) => {
  try {
    const customer = mongoose.isValidObjectId(req.params.id)
      ? await Customer.findOne({ _id: req.params.id, shop: req.user.shop })
      : null;

    if (!customer) {
      req.flash('error', 'Customer not found.');
      return res.redirect('/owner/debtors');
    }

    const [balance, history] = await Promise.all([
      customerService.getBalance(req.user.shop, customer._id),
      customerService.getHistory(req.user.shop, customer._id),
    ]);

    res.render('customer', { title: customer.name, user: req.user, customer, balance, history });
  } catch (err) {
    next(err);
  }
};

// POST /owner/debtors/:id/pay
exports.pay = async (req, res, next) => {
  try {
    const result = await customerService.recordDebtPayment({
      shopId: req.user.shop,
      user: req.user,
      customerId: req.params.id,
      amount: req.body.amount,
      method: req.body.method,
    });

    if (result.error) {
      req.flash('error', result.error);
    } else {
      req.flash(
        'success',
        `Payment recorded. ${result.customer.name} now owes ${customerService.naira(result.balance)}.`
      );
    }
    res.redirect(`/owner/debtors/${req.params.id}`);
  } catch (err) {
    next(err);
  }
};