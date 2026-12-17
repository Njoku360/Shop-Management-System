const Shop = require('../models/Shop')
const User = require('../models/User')
const passport = require('passport')
const {homeFor} = require('../middleware/auth')

// Show the login page. The Google button page appears only if the Google keys are set.
exports.showLogin = (req, res) => {
    res.render('login', {
        title: 'Log in',
        googleEnabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
    })
}

// Username and password login
exports.login = (req, res, next) => {
    passport.authenticate('local', (err, user, info) => {
        // if there's an err when loggin in, return the err
        if (err) return next(err)
        
        /* If the user is not authenticated, redirect him/her back to the login page 
        and return the info of why the user can't log in or say 'could not log in' */
        if (!user) {
            req.flash('error',(info && info.message) || 'Could not log in.')
            return res.redirect('/login')
        }

        // If the user is authenticated, log in the user and redirect to the home page
        req.login(user, (err) => {
            if (err) return next(err)
            delete req.session.viaGoogle
            res.redirect(homeFor(user))
        })
    })(req, res, next)
}

// Returns user to the homepage after Google has confirmed the person and our invite-only check passed.
exports.googleSuccess = (req, res) => {
    req.session.viaGoogle = true
    res.redirect(homeFor(req.user))
}

exports.googleLinked = async (req, res, next, identity) => {
    try {
        const owner = await User.findOne({ _id: req.user._id, role: 'owner', active: true })
        if (!owner) {
            req.flash('error', 'Owner account not found. Please sign in again.')
            return res.redirect('/login')
        }

        const [existingGoogle, existingEmail] = await Promise.all([
            User.findOne({ googleId: identity.googleId, _id: { $ne: owner._id } }),
            User.findOne({ email: identity.email, _id: { $ne: owner._id } }),
        ])
        if (existingGoogle || existingEmail) {
            req.flash('error', 'That Google account is already linked to another user.')
            return res.redirect('/account/password')
        }

        owner.googleId = identity.googleId
        owner.email = identity.email
        await owner.save()

        req.flash('success', `Google sign-in connected for ${identity.email}.`)
        res.redirect('/account/password')
    } catch (err) {
        if (err.code === 11000) {
            req.flash('error', 'That Google account is already linked to another user.')
            return res.redirect('/account/password')
        }
        next(err)
    }
}

// Render the 'sign up' or registration form for the owner
exports.showRegister = (req, res) => {
    res.render('register', { title: 'Register your shop', form: {}})
}

// Create a new shop and its owner, then log the owner in
exports.register = async (req, res, next) => {
    // what will be used to fill for the registration of a shop(from the user model)
    const { shopName, name, username, password, confirmPassword, email } = req.body

    //  if failed to register, show the form with a message. Keeping what the person typed, not the password.
    const fail = (message) => res.status(400).render('register', {
            title: 'Register your shop',
            error: [message],
            form: { shopName, name, username, email }
        })

    if (!shopName || !name || !username || !password) {
        return fail('Shop name, your name, username, and password are required.')
    }
    if (password.length < 8) {
        return fail('Password must be at least 8 characters.')
    }
    if (password !== confirmPassword) {
        return fail('The two passwords do not match.')
    }

    let shop
    let owner

    try {
        // Create the owner with the new shop's ID, then save the linked shop.
        shop = new Shop({ name: shopName })
        owner = await User.create({
            shop: shop._id,
            name,
            username,
            password,
            email,
            role: 'owner'
        })
        shop.owner = owner._id
        await shop.save()
    }catch(err) {
        // if Something failed, remove the half-made records. No empty
        if (owner) await User.deleteOne({ _id: owner._id})
        if (shop) await Shop.deleteOne({ _id: shop._id })
        
        if (err.code === 11000) {
            return fail('That username or email is already used.')
        }
        if (err.name === 'ValidationError') {
            return fail(Object.values(err.errors)[0].message)
        }
        return next(err)
    }

    // Log the new owner in straight away
    req.login(owner, (err) => {
        if (err) return next(err)
        req.flash('success', `Welcome, ${owner.name}! ${shop.name} is ready.`)
        res.redirect(homeFor(owner))
    })
}

// Log out and destroy the session.
exports.logout = (req, res, next) => {
    req.logout((err) => {
        if (err) return next(err)
        req.session.destroy((err) => {
            if (err) return next(err)
            res.clearCookie('connect.sid')
            res.redirect('/login')
        })
    })
}
