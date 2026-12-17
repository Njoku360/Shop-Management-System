const express = require('express')
const passport = require('passport')
const crypto = require('crypto')
const router = express.Router()

const authController = require('../controllers/authController')
const { ensureGuest, ensureAuth, homeFor } = require('../middleware/auth')
const { requireRole } = require('../middleware/roles')

// If google keys are not in .env yet, show a message instead of crashing and redirect the person back to the login page
function googleReady(req, res, next) {
    if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
        return next()
    }
    req.flash('error', 'Google sign-in is not set up yet')
    res.redirect('/login')
}

function startGoogleLink(req, res, next) {
    req.session.googleLinkState = crypto.randomBytes(32).toString('hex')
    req.session.save((err) => {
        if (err) return next(err)
        passport.authenticate('google-link', {
            scope: ['profile', 'email'],
            prompt: 'select_account',
            state: req.session.googleLinkState,
        })(req, res, next)
    })
}

function googleCallback(req, res, next) {
    const expectedState = req.session.googleLinkState
    const receivedState = req.query.state

    if (expectedState && typeof receivedState === 'string') {
        const expected = Buffer.from(expectedState)
        const received = Buffer.from(receivedState)
        if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
            delete req.session.googleLinkState
            req.flash('error', 'Google account linking expired. Please try again.')
            return res.redirect('/account/password')
        }
        if (!req.isAuthenticated() || req.user.role !== 'owner') {
            delete req.session.googleLinkState
            req.flash('error', 'Sign in as the owner before linking a Google account.')
            return res.redirect('/login')
        }

        return passport.authenticate('google-link', { session: false }, (err, identity, info) => {
            delete req.session.googleLinkState
            if (err) return next(err)
            if (!identity) {
                req.flash('error', (info && info.message) || 'Could not verify that Google account.')
                return res.redirect('/account/password')
            }
            authController.googleLinked(req, res, next, identity)
        })(req, res, next)
    }

    delete req.session.googleLinkState
    return passport.authenticate('google', {
        failureRedirect: '/login',
        failureFlash: true,
    })(req, res, next)
}

// Send user to the home page if authenticated. if not, redirect him back to the login page
router.get('/', (req, res) => {
    if (req.isAuthenticated()) {
        return res.redirect(homeFor(req.user))
    }
    res.redirect('/login')
})

// Routes for Username and password login page
router.get('/login', ensureGuest, authController.showLogin)
router.post('/login', ensureGuest, authController.login)

// Register a new shop (for people who are not logged in)
router.get('/register', ensureGuest, authController.showRegister)
router.post('/register', ensureGuest, authController.register)

// Google login: Route sends the person to google to verify email
router.get(
    '/auth/google',
    ensureGuest,
    googleReady,
    passport.authenticate('google', { scope: ['profile', 'email'] })
)

router.post('/auth/google/link', ensureAuth, requireRole('owner'), googleReady, startGoogleLink)

// Google login: Step 2 - Google sends user back to the site through this route after verifying that he has a google account.
router.get(
    '/auth/google/callback',
    googleReady,
    googleCallback,
    authController.googleSuccess
)

router.post('/logout', ensureAuth, authController.logout)

module.exports = router
