const express = require('express');
const { ensureAuth } = require('../middleware/auth');
const controller = require('../controllers/salePageController');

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
router.post('/:id/void', controller.voidSale);
router.get('/:id/return', controller.returnForm);
router.post('/:id/return', controller.returnSave);

module.exports = router;