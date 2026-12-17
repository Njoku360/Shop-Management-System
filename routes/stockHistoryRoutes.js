const express = require('express');
const router = express.Router();
const stockHistoryController = require('../controllers/stockHistoryController');
const { ensureAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/roles');

router.get('/:id/history', ensureAuth, requireRole('owner'), stockHistoryController.page);

module.exports = router;