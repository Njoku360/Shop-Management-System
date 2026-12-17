const mongoose = require('mongoose');
const Supplier = require('../models/Supplier')
const supplierService = require('../services/supplierService');
const SUPPLIER_PAGE_SIZE = 10;

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readFields(req) {
  return {
    name: String(req.body.name || '').trim().replace(/\s+/g, ' '),
    phone: String(req.body.phone || '').trim(),
  };
}

// Returns a message if the name or phone is not acceptable, otherwise null.
function checkFields({ name, phone }) {
  if (name.length < 2 || name.length > 80) return "Enter the supplier's name (2 to 80 characters).";
  if (phone && !/^[0-9+(). /-]*[0-9][0-9+(). /-]*$/.test(phone)) {
    return 'Enter a valid phone number using digits.';
  }
  if (phone.length > 20) return 'The phone number is too long.';
  return null;
}

async function findOwn(req) {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  return Supplier.findOne({ _id: req.params.id, shop: req.user.shop });
}

// GET /owner/suppliers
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

    const [totalSuppliers, balances] = await Promise.all([
      Supplier.countDocuments(filter),
      supplierService.getBalances(req.user.shop),
    ]);
    const totalPages = Math.ceil(totalSuppliers / SUPPLIER_PAGE_SIZE);
    const currentPage = totalPages ? Math.min(page, totalPages) : 1;
    const suppliers = await Supplier.find(filter)
      .sort({ active: -1, name: 1, _id: 1 })
      .skip((currentPage - 1) * SUPPLIER_PAGE_SIZE)
      .limit(SUPPLIER_PAGE_SIZE);

    const totals = Object.values(balances).reduce(
      (result, balance) => {
        if (balance > 0) result.totalOwed += balance;
        if (balance < 0) result.totalCredit -= balance;
        return result;
      },
      { totalOwed: 0, totalCredit: 0 }
    );

    if (req.query.partial === '1') res.set('X-Result-Count', String(totalSuppliers));
    res.render(req.query.partial === '1' ? 'partials/supplier-results' : 'suppliers', {
      title: 'Suppliers',
      user: req.user,
      suppliers,
      balances,
      search,
      currentPage,
      totalPages,
      totalSuppliers,
      ...totals,
    });
  } catch (err) {
    next(err);
  }
};

// POST /owner/suppliers
exports.add = async (req, res, next) => {
  try {
    const fields = readFields(req);
    const problem = checkFields(fields);
    if (problem) {
      req.flash('error', problem);
      return res.redirect('/owner/suppliers');
    }

    const existing = await Supplier.findOne({
      shop: req.user.shop,
      active: true,
      name: new RegExp('^' + escapeRegex(fields.name) + '$', 'i'),
      phone: fields.phone,
    });
    if (existing) {
      req.flash('error', 'This supplier is already in the list.');
      return res.redirect('/owner/suppliers');
    }

    await Supplier.create({ shop: req.user.shop, ...fields, createdBy: req.user.id });
    req.flash('success', `${fields.name} added.`);
    res.redirect('/owner/suppliers');
  } catch (err) {
    next(err);
  }
};

// POST /owner/suppliers/:id/toggle  (switch off or on, never delete)
exports.toggle = async (req, res, next) => {
  try {
    const supplier = await findOwn(req);
    if (!supplier) {
      req.flash('error', 'Supplier not found.');
      return res.redirect('/owner/suppliers');
    }

    supplier.active = !supplier.active;
    await supplier.save();
    req.flash('success', `${supplier.name} ${supplier.active ? 'switched on' : 'switched off'}.`);
    res.redirect('/owner/suppliers');
  } catch (err) {
    next(err);
  }
};

// GET /owner/suppliers/:id/edit
exports.editForm = async (req, res, next) => {
  try {
    const supplier = await findOwn(req);
    if (!supplier) {
      req.flash('error', 'Supplier not found.');
      return res.redirect('/owner/suppliers');
    }
    res.render('supplier-edit', { title: 'Edit supplier', user: req.user, supplier });
  } catch (err) {
    next(err);
  }
};

// POST /owner/suppliers/:id/edit
exports.update = async (req, res, next) => {
  try {
    const supplier = await findOwn(req);
    if (!supplier) {
      req.flash('error', 'Supplier not found.');
      return res.redirect('/owner/suppliers');
    }

    const fields = readFields(req);
    const back = `/owner/suppliers/${supplier.id}/edit`;
    const problem = checkFields(fields);
    if (problem) {
      req.flash('error', problem);
      return res.redirect(back);
    }

    const duplicate = await Supplier.findOne({
      _id: { $ne: supplier._id },
      shop: req.user.shop,
      active: true,
      name: new RegExp('^' + escapeRegex(fields.name) + '$', 'i'),
      phone: fields.phone,
    });
    if (duplicate) {
      req.flash('error', 'Another supplier already has this name and phone.');
      return res.redirect(back);
    }

    supplier.name = fields.name;
    supplier.phone = fields.phone;
    await supplier.save();

    req.flash('success', `${supplier.name} updated.`);
    res.redirect('/owner/suppliers');
  } catch (err) {
    next(err);
  }
};

// GET /owner/suppliers/:id
exports.detail = async (req, res, next) => {
  try {
    const supplier = await findOwn(req);
    if (!supplier) {
      req.flash('error', 'Supplier not found.');
      return res.redirect('/owner/suppliers');
    }

    const [balance, history] = await Promise.all([
      supplierService.getBalance(req.user.shop, supplier._id),
      supplierService.getHistory(req.user.shop, supplier._id),
    ]);

    res.render('supplier', { title: supplier.name, user: req.user, supplier, balance, history });
  } catch (err) {
    next(err);
  }
};

// POST /owner/suppliers/:id/pay
exports.pay = async (req, res, next) => {
  try {
    const result = await supplierService.recordSupplierPayment({
      shopId: req.user.shop,
      user: req.user,
      supplierId: req.params.id,
      amount: req.body.amount,
      method: req.body.method,
    });

    if (result.error) {
      req.flash('error', result.error);
    } else {
      req.flash(
        'success',
        `Payment recorded. You now owe ${result.supplier.name} ${supplierService.naira(result.balance)}.`
      );
    }
    res.redirect(`/owner/suppliers/${req.params.id}`);
  } catch (err) {
    next(err);
  }
};