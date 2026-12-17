const express = require('express');
const { ensureAuth } = require('../middleware/auth');
const controller = require('../controllers/closingPageController');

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
router.get('/', controller.page);
router.post('/start', controller.start);
router.post('/', controller.close);
router.get('/history', controller.history);
router.get('/history/:id', controller.detail);

module.exports = router;