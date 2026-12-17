const express = require('express')
const router = express.Router()

const syncController = require('../../controllers/syncController')
const { ensureAuthApi } = require('../../middleware/auth')

// Any looged-in person (owner or attendant) can send their sales.
router.post('/sales', ensureAuthApi, syncController.syncSales)

module.exports = router