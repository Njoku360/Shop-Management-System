// Roles: Owner/attendant

const requireRole = (...allowedRoles) => {
    return (req, res, next) => {
        if (req.isAuthenticated() && allowedRoles.includes(req.user.role)) {
            return next()
        } 

        // Record the blocked attempt. Later this becomes a flag useful for the shop owner to see if an attendant is trying to access the owner's pages
        const who = req.user ? `${req.user.username}, Role: ${req.user.role}` : 'Unauthenticated user'
        console.warn(`BLOCKED: ${who} tries ${req.method} ${req.originalUrl}`)

        // The phone app gets a plain error. Pages get a "not allowed" screen.
        if (req.originalUrl.startsWith('/api/')) {
            return res.status(403).json({ error: 'Not allowed'})
        }
        res.status(403).render('forbidden', { title: 'Not allowed' })
    }
}

module.exports = { requireRole }