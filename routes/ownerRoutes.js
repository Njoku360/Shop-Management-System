const express = require('express')
const router = express.Router()

const ownerController = require('../controllers/ownerController')
const { ensureAuth } = require('../middleware/auth')
const { requireRole } = require('../middleware/roles')
const productController = require('../controllers/productController')
const stockController = require('../controllers/StockController')

// Everything below needs a logged in owner

// firstly, are you logged in? Secondly, are you an owner ?
router.use(ensureAuth, requireRole('owner'))

// If the steps are above are being met, then the owner uses use the routes
router.get('/dashboard', ownerController.dashboard)

// routes for users(the owner can only access) - For creating and managing attendants 
router.get('/users', ownerController.listUsers)
router.post('/users', ownerController.createUser)
router.post('/users/:id/toggle', ownerController.toggleActive)
router.post('/users/:id/password', ownerController.resetAttendantPassword)
router.post('/users/:id/email', ownerController.updateAttendantEmail)

// product routes
router.get('/products', productController.listProducts)
router.post('/products', productController.createProduct)
router.post('/products/:id/toggle', productController.toggleActive)
router.get('/products/:id/edit', productController.showEdit)
router.post('/products/:id/update', productController.updateProduct)
router.get('/stock', stockController.showStock)
router.get('/stock/:productId/adjust', stockController.showAdjust)
router.get('/stock/:productId/edit', stockController.showAdjust)
router.post('/stock/:productId/adjust', stockController.adjustStock)

module.exports = router
