const User = require('../models/User')
const reportService = require('../services/reportService')
const customerService = require('../services/customerService')
const supplierService = require('../services/supplierService')
const reviewService = require('../services/reviewService')

// The owner's home page
exports.dashboard = async (req, res, next) => {
    try {
        const period = reportService.rangeFor({ range: 'today' })
        const [summary, customerBalances, supplierBalances, review] = await Promise.all([
            reportService.getSummary({
                shopId: req.user.shop,
                from: period.from,
                to: period.to,
            }),
            customerService.getBalances(req.user.shop),
            supplierService.getBalances(req.user.shop),
            reviewService.getReview({ shopId: req.user.shop, includeStock: true }),
        ])
        const summarizeOwed = (balances) => {
            const amounts = Object.values(balances).filter((amount) => amount > 0)
            return {
                count: amounts.length,
                total: amounts.reduce((total, amount) => total + amount, 0),
            }
        }

        res.render('dashboard', {
            title: 'Dashboard',
            summary,
            owedToYou: summarizeOwed(customerBalances),
            owedByYou: summarizeOwed(supplierBalances),

            // Existing negative-stock warnings.
            stockProblems: review.negativeStock,

            // New inventory alerts.
            lowStock: review.lowStock,
            outOfStock: review.outOfStock,
            lowStockCount: review.lowStockCount,
            outOfStockCount: review.outOfStockCount,
        })

        // res.render('dashboard', {
        //     title: 'Dashboard',
        //     summary,
        //     owedToYou: summarizeOwed(customerBalances),
        //     owedByYou: summarizeOwed(supplierBalances),
        //     stockProblems: review.negativeStock,
        // })
    } catch (err) {
        next(err)
    }
}

// List the attendant in the owner's shop only
exports.listUsers = async (req, res, next) => {
    try {
        const users = await User.find({ shop: req.user.shop }).sort({ role: 1, name: 1})
        res.render('users', {title: 'Users', users})
    } catch (err) {
        next(err)
    }
}

// Create an account / Add an attendant to the owner's shop.
exports.createUser = async (req, res, next) => {
    try {
        const {name, username, password, email} = req.body
        const normalizedName = typeof name === 'string' ? name.trim() : ''
        const normalizedUsername = typeof username === 'string' ? username.trim() : ''

        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : ''

        /* if there's no name or username input, return an error message
        and redirect owner back to the create attendant's page */ 
        if (!normalizedName || !normalizedUsername) {
            req.flash('error', 'Name and username are required.')
            return res.redirect('/owner/users')
        }

        // An attendant needs a password, a gmail address for Google sign-in, or both.
        if (!password && !normalizedEmail) {
            req.flash('error', 'Give a password, a Gmail address, or both.')
            return res.redirect('/owner/users')
        }
        // if the password characters are less than 8, throw an error and redirect the owner to the same page
        if (password && password.length < 8) {
            req.flash('error', 'Password must be at least 8 characters.')
            return res.redirect('/owner/users')
        }

        // what Owner uses to fill the attendant's info or detail when creating it
        await User.create({
            shop: req.user.shop,
            name: normalizedName,
            username: normalizedUsername,
            password: password || undefined,
            email: normalizedEmail || undefined,
            role: 'attendant'
        })

        // If the owner successfully creates attendnt's account, send a message and redirect the attendant to the owner's page
        req.flash('success', `${normalizedName} was added.`)
        res.redirect('/owner/users')
    }catch (err){ 
        if (err.code === 11000) {
            const duplicateField = Object.keys(err.keyPattern || {})[0]
            const message = duplicateField === 'username'
                ? 'That username is already in use. Choose another username.'
                : duplicateField === 'email'
                    ? 'That Gmail address is already linked to an account.'
                    : 'An account with those details already exists.'
            req.flash('error', message)
            return res.redirect('/owner/users')
        }
        next(err)
    }
}

// The owner switches the attendant on or off. Nobody is ever deleted.
exports.toggleActive = async (req, res, next) => {
    try {
        // The shop filter means that an owner cannot touch another owner's shop owner/attendant.
        const person = await User.findOne({ _id: req.params.id, shop: req.user.shop})

        // If owner/attendant's account is not found, throw an error and redirect to create user's page for the owner
        if (!person) {
            req.flash('error', 'User not found')
            return res.redirect('/owner/users')
        }

        // If the owner/attendant's account is found, throw in the message
        if(person.id === req.user.id) {
            req.flash('error', 'You cannot deactivate an account.')
            return res.redirect('/owner/users')
        }

        // Toggle the account active status.(on or off) 
        person.active = !person.active
        // Save the updated active state to the database.
        await person.save()

        req.flash('success', `${person.name} is now ${person.active ? 'active' : 'deactivated'}.`)
        res.redirect('/owner/users')

    }catch(err) {
        if(err.name === 'CastError') {
            req.flash('error', 'User not found')
            return res.redirect('/owner/users')
        }
        next(err)
    }
}

exports.resetAttendantPassword = async (req, res, next) => {
    try {
        const { password, confirm } = req.body
        if (typeof password !== 'string' || password.length < 8) {
            req.flash('error', 'Password must be at least 8 characters.')
            return res.redirect('/owner/users')
        }
        if (password !== confirm) {
            req.flash('error', 'The two passwords do not match.')
            return res.redirect('/owner/users')
        }

        const person = await User.findOne({
            _id: req.params.id,
            shop: req.user.shop,
            role: 'attendant',
        })
        if (!person) {
            req.flash('error', 'Attendant not found.')
            return res.redirect('/owner/users')
        }

        person.password = password
        await person.save()
        req.flash('success', `Password updated for ${person.name}.`)
        res.redirect('/owner/users')
    } catch (err) {
        if (err.name === 'CastError') {
            req.flash('error', 'Attendant not found.')
            return res.redirect('/owner/users')
        }
        next(err)
    }
}

exports.updateAttendantEmail = async (req, res, next) => {
    try {
        const email = typeof req.body.email === 'string'
            ? req.body.email.trim().toLowerCase()
            : ''
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            req.flash('error', 'Enter a valid Google email address.')
            return res.redirect('/owner/users')
        }

        const person = await User.findOne({
            _id: req.params.id,
            shop: req.user.shop,
            role: 'attendant',
        })
        if (!person) {
            req.flash('error', 'Attendant not found.')
            return res.redirect('/owner/users')
        }

        if (person.email !== email) {
            person.email = email
            person.googleId = undefined
            await person.save()
        }

        req.flash('success', `Google email saved for ${person.name}. They must verify it when signing in with Google.`)
        res.redirect('/owner/users')
    } catch (err) {
        if (err.code === 11000) {
            req.flash('error', 'That Google email is already linked to another user.')
            return res.redirect('/owner/users')
        }
        if (err.name === 'CastError') {
            req.flash('error', 'Attendant not found.')
            return res.redirect('/owner/users')
        }
        next(err)
    }
}