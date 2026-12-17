const express = require('express');
const router = express.Router();
const passwordController = require('../controllers/passwordController');

// Any logged-in user (owner or attendant). Adjust the name to match your middleware
const { ensureAuth } = require('../middleware/auth');

router.get('/account/password', ensureAuth, passwordController.page);
router.post('/account/password', ensureAuth, passwordController.change);

module.exports = router;