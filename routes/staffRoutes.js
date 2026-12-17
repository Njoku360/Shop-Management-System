const express = require('express');
const { ensureAuth } = require('../middleware/auth');
const controller = require('../controllers/staffPageController');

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
router.get('/:id', controller.payHistory);

module.exports = router;

