const express = require('express');
const { ensureAuth } = require('../middleware/auth');
const controller = require('../controllers/purchasePageController');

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
router.get('/new', controller.newForm);
router.post('/', express.json(), controller.create);
router.post('/:id/void', controller.voidPurchase);

module.exports = router;