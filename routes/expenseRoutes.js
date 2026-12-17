const express = require('express');
const { ensureAuth } = require('../middleware/auth');
const controller = require('../controllers/expensePageController');

const router = express.Router();

function ownerOnly(req, res, next) {
  if (req.user.role === 'owner') return next();
  res.status(403).render('forbidden', {
    title: 'Not allowed',
    user: req.user,
    message: 'Only the owner can open this page.',
  });
}

router.use(ensureAuth, ownerOnly);
router.get('/', controller.list);
router.post('/', controller.add);
router.post('/:id/void', controller.voidExpense);

module.exports = router;