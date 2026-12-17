// Authentication middleware for the shop system

// For pages: If not logged in, send to the login page. If logged in, continue to the next middleware
const ensureAuth = (req, res, next) => {
    if (req.isAuthenticated()){
        return next()
    }
    req.flash('error', 'Please log in first.')
    return res.redirect('/login')
}

const ensureAuthApi = (req, res, next) => {
    if (req.isAuthenticated()) {
        return next()
    }
    res.status(401).json({ error: 'Not logged in' })
}

// For the login page: User already logged in, go straight to their home page
const ensureGuest = (req, res, next) => {
    if (!req.isAuthenticated()){
        return next()
    }
    return res.redirect(homeFor(req.user))
}

// Where each role lands the user after login. Either it's the owner or the attendant
const homeFor = (user) => {
    return user.role === 'owner' ? '/owner/dashboard' : '/app/'
}

module.exports = { ensureAuth, ensureAuthApi, ensureGuest, homeFor }