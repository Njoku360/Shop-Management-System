const LocalStrategy = require('passport-local').Strategy
const GoogleStrategy = require('passport-google-oauth20').Strategy
const User = require('../models/User')

module.exports = function (passport) {
    // Login with username and password using passport-local strategy
    passport.use(
        new LocalStrategy(
            { usernameField: 'username', passwordField: 'password' },
            async (username, password, done) => {
                try {
                    // Find the user by username
                    const user = await User.findOne({
                        username: username.trim().toLowerCase(),
                    }).select('+password') // Select the password field, which is not selected by default

                    // If user's username or password is not valid, send the message to the user
                    if (!user || !user.active || !(await user.comparePassword(password))) {
                        return done(null, false, { message: 'Invalid username or password' })
                    }

                    // the id of the user is stored in the session and will be used to retrieve the user object(data) from the database on subsequent requests(visits to the website)
                    // Update the last login time of the user to the current time
                    await User.updateOne({ _id: user._id }, { lastLoginAt: new Date() })
                    return done(null, user)
                
                // If there is an error, return the error to the user
                } catch (error) {
                    return done(error)
                }
            }
        )
    )

    // Login with google using passport-google-oauth20 strategy
    // The Google login strategy is only used when the Google OAuth credentials is in the .env file. If the credentials are not set, the Google login strategy will not be used.
    if(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
        passport.use(
            new GoogleStrategy(
                {
                    clientID: process.env.GOOGLE_CLIENT_ID,
                    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
                    callbackURL: process.env.GOOGLE_CALLBACK_URL,
                },
                async (accessToken, refreshToken, profile, done) => {
                    try {
                        // Find the user by googleId
                        let user = await User.findOne({ googleId: profile.id })

                        // // On first Google login, find an existing user account by verified email
                        // If the user is not found by googleId, check if the email is verified and find the user by email
                        if(!user) {
                            const entry = profile.emails && profile.emails[0]
                            const verified = profile._json && profile._json.email_verified

                            if(!entry || !verified) {
                                return done(null, false, { message: 'Google account is not verified' })
                            }

                            // Find an existing account with this verified Google email
                            user = await User.findOne({ email: entry.value.toLowerCase() })

                            // When the user's account is not found, the owner hasn't added the attendant's email
                            if(!user) {
                                return done(null, false, {
                                    message: 'This Google account has not been added by the shop owner'
                                })
                            }

                            // Link this existing account to the Google profile for future logins and its id for logged in sessions
                            await User.updateOne({ _id: user._id }, { googleId: profile.id })
                        }
                        
                        if (!user.active) {
                            return done(null, false, { message: 'This account has been deactivated by the shop owner' })    
                        }

                        // Update the last login time of the user to the current time
                        await User.updateOne({ _id: user._id }, { lastLoginAt: new Date() })
                        return done(null, user)

                    }catch (err){
                        return done(err)
                    }   
                }
            )
        )

        passport.use(
            'google-link',
            new GoogleStrategy(
                {
                    clientID: process.env.GOOGLE_CLIENT_ID,
                    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
                    callbackURL: process.env.GOOGLE_CALLBACK_URL,
                },
                (accessToken, refreshToken, profile, done) => {
                    const entry = profile.emails && profile.emails[0]
                    const verified = profile._json && profile._json.email_verified
                    if (!entry || typeof entry.value !== 'string' || !entry.value.trim() || !verified) {
                        return done(null, false, { message: 'Choose a verified Google account.' })
                    }

                    done(null, {
                        googleId: profile.id,
                        email: entry.value.trim().toLowerCase(),
                    })
                }
            )
        )
    }

    // Serialize(store) the user id to save in the cookie session in the browser.
    // On subsequent visits, check if the user id in the cookie session is stored in the database
    passport.serializeUser((user, done) => {
        done(null, user.id)
    })

    passport.deserializeUser(async (id, done) => {
        try {
            // Find the user by id in the cookie session and check for user in the database
            const user = await User.findById(id)
            // If the user is not found, return false or if the user's account is inactive, return null
            if (!user || !user.active) {
                return done(null, false, { message: 'This account doesn\'t exist or has been deactivated by the shop owner.'})
            }
            // If the user is found and active, return the user object to the request object
            done(null, user)
        } catch (err) {
            done(err)
        }
    })
}