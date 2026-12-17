const express = require('express');
const router = express.Router();
const reportPageController = require('../controllers/reportPageController');
const { ensureAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/roles');

router.get('/', ensureAuth, requireRole('owner'), reportPageController.page);

module.exports = router;