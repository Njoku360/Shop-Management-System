const express = require('express');
const { ensureAuth } = require('../middleware/auth');
const controller = require('../controllers/customerPageController');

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
router.post('/:id/toggle', controller.toggle);
router.get('/:id/edit', controller.editForm);
router.post('/:id/edit', controller.update);
router.get('/:id', controller.detail);
router.post('/:id/pay', controller.pay);

module.exports = router;