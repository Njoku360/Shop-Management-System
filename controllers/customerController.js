const Customer = require('../models/Customer')
const customerService = require('../services/customerService');

//makes text safe to use inside a search pattern.
function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

//What we send to the phone: no internal fields.
function toJson(customer) {
  return { id: customer.id, name: customer.name, phone: customer.phone, clientId: customer.clientId };
}

// GET /api/customers?q=ngo   (names that contain the text)
//   &all=1          the full list, for saving on the phone
//   &creditOnly=1   owner only: just customers who hold credit, with the amount
exports.search = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const filter = { shop: req.user.shop, active: true };
    if (q) filter.name = new RegExp(escapeRegex(q), 'i');

    let balances = null;
    if (req.query.creditOnly === '1' && req.user.role === 'owner') {
      balances = await customerService.getBalances(req.user.shop);
      filter._id = { $in: Object.keys(balances).filter((id) => balances[id] < 0) };
    }

    const limit = req.query.all === '1' ? 2000 : 20;
    const customers = await Customer.find(filter).sort({ name: 1 }).limit(limit);

    res.json(
      customers.map((customer) => {
        const row = toJson(customer);
        if (balances) row.credit = -balances[customer.id];
        return row;
      })
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load customers.' });
  }
};

// POST /api/customers { name, phone }
exports.create = async (req, res) => {
    try {
        const name = String(req.body.name || '').trim().replace(/\s+/g, ' ')
        const phone = String(req.body.phone || '').trim()

        if (name.length < 2 || name.length > 50) {
            return res.status(400).json({ error: "Enter the customer's name (2 to 50 letters)"})
        }
        if (phone.length > 15) {
            return res.status(400).json({ error: "The phone number is too long."})
        }

        // Same name and phone already in this shop? Return that customer, not a copy.
        const existing = await Customer.findOne({
            shop: req.user.shop,
            name: new RegExp('^' + escapeRegex(name) + '$', 'i'),
            phone
        })
        if (existing) return res.json(toJson(existing))

        const customer = await Customer.create({
            shop: req.user.shop,
            name,
            phone,
            createdBy: req.user.id
        })
        res.status(201).json(toJson(customer))
    } catch (err) {
        console.error(err)
        res.status(500).json({ error: 'Could not save the customer.'})
    }
}