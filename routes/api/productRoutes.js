const express = require('express')
const router = express.Router()

const productController = require('../../controllers/productController')
const { ensureAuthApi } = require('../../middleware/auth')

// The sales app asks for the product list here. Any logged-in person may ask.
router.get('/', ensureAuthApi, productController.apiList)

module.exports = router