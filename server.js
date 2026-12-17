require('node:dns').setServers(['1.1.1.1', '1.0.0.1'])
require('dotenv').config()

const path = require('path')
const express = require('express')
const session = require('express-session')
const { MongoStore } = require('connect-mongo')
const passport = require('passport')
const flash = require('connect-flash')

const connectDB = require('./config/db')
require('./config/passport')(passport)

const { ensureAuth, ensureAuthApi } = require('./middleware/auth')
const authRoutes = require('./routes/authRoutes')
const passwordRoutes = require('./routes/passwordRoutes')
const forgotPasswordRoutes = require('./routes/forgotPasswordRoutes')
const ownerRoutes = require('./routes/ownerRoutes')
const productApiRoutes = require('./routes/api/productRoutes')
const customerApiRoutes = require('./routes/api/customerRoutes')
const syncApiRoutes = require('./routes/api/syncRoutes')
const customerPageRoutes = require('./routes/customerPageRoutes')
const supplierRoutes = require('./routes/supplierRoutes')
const purchaseRoutes = require('./routes/purchaseRoutes');
const expenseRoutes = require('./routes/expenseRoutes');
const staffRoutes = require('./routes/staffRoutes')
const salePageRoutes = require('./routes/salePageRoutes');
const closingRoutes = require('./routes/closingRoutes');
const reportRoutes = require('./routes/reportRoutes');
const stockHistoryRoutes = require('./routes/stockHistoryRoutes')

const app = express()
const isProd = process.env.NODE_ENV === 'production'
const sessionSecret = process.env.SESSION_SECRET

if (isProd && !sessionSecret) {
    throw new Error('SESSION_SECRET must be set in production.')
}

// Hosts like Render sit behind a proxy. Needed so secure cookies work there
if (isProd){
    app.set('trust proxy', 1)
}

// Used by the keep-awake ping. No login, no database, no session.
app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).send('ok');
});

// Page templates. Telling the server it's ejs we are using
app.set('view engine', 'ejs')
// To connect to the views folder 
app.set('views', path.join(__dirname, 'views'))

// Read form data and JSON sent to the server
app.use(express.urlencoded({ extended: false }))
app.use(express.json({ limit: '1mb' }))

// The sales app is only for logged in owner/attendent. Coming from the public folder
app.use(express.static(path.join(__dirname, 'public')))

// Sessions: the login is remembered in a cookie, and stored in Mongodb.
app.use(
    session({
        secret: sessionSecret || 'dev-only-secret',
        resave: false,
        saveUninitialized: false,
        store: MongoStore.create({ mongoUrl: process.env.MONGO_URI}),
        cookie: {
            httpOnly: true,
            sameSite: 'lax',
            secure: isProd,
            maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days. How long before the cookie expire which keeps the user's session id.
        }
    })
)

// Login system and one-time messages. Using passport and flash module

app.use(passport.initialize())
app.use(passport.session())
app.use(flash())

// Makes user, error and success available in every page
app.use((req, res, next) => {
    res.locals.user = req.user || null
    res.locals.error = req.flash('error')
    res.locals.success = req.flash('success')
    next()
})

const csrf = require('./middleware/csrf');
app.use(csrf);

// Lets the offline sales page get a token for its fetch calls
app.get('/api/csrf', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ token: req.session.csrfToken });
});


// Routes
// Mount the authentication routes at the site root/ root route.
app.use('/', authRoutes)
app.use('/', passwordRoutes)
app.use('/', forgotPasswordRoutes)

// For the customer page routes
app.use('/owner/debtors', customerPageRoutes)

// For the suppliers' page route
app.use('/owner/suppliers', supplierRoutes)

app.use('/owner/purchases', purchaseRoutes);

app.use('/owner/expenses', expenseRoutes);

app.use('/owner/staff', staffRoutes);

app.use('/owner/sales', salePageRoutes);

app.use('/owner/closing', closingRoutes);

app.use('/owner/reports', reportRoutes)

app.use('/owner/stock', stockHistoryRoutes)

// Use the '/owner' route for the dashboard, users and product route(owner only)
app.use('/owner', ownerRoutes)

// Use the '/api/products', '/api/debtors' and '/api/syncRoutes' route in the sales app.
app.use('/api/products', productApiRoutes)
app.use('/api/customers', customerApiRoutes)
app.use('/api/debtors', customerApiRoutes)
app.use('/api/sync', syncApiRoutes)

// Tells the phone app who is logged in.
app.get('/api/me', ensureAuthApi, (req, res) => {
    res.json({ id: req.user.id, name: req.user.name, role: req.user.role })
})


// Page not found 
app.use((req, res) => {
    res.status(404).render('forbidden', {title: 'Not found', message: 'Page not found.'})
})

// Any unexpected error
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    console.error(err)
    res.status(500).render('forbidden', { title: 'Error', message: 'Something went wrong.' })
})

// Let the shop system run on port 3000 or host server
const PORT = process.env.PORT || 3000

// Connect to the database before running the server on port 3000
connectDB()
    .then(() => {
        app.listen(PORT, () => console.log(`Shop system running on port ${PORT}`))
    })
    .catch((err) => {
        console.error('Could not start:', err.message)
        process.exit(1)
    })
