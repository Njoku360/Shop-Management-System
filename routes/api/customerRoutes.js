const express = require('express')
const { ensureAuthApi } = require('../../middleware/auth')
const customerController = require('../../controllers/customerController')

const router = express.Router()

router.use(ensureAuthApi)
router.get('/', customerController.search)
router.post('/', customerController.create)

module.exports = router