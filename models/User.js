const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

// Create the user schema for both the owner and the attendant
const userSchema = new mongoose.Schema(
    {
        // To know which shop does the user works for. Every user belongs to one shop
        shop: { type: mongoose.Schema.Types.ObjectId, ref: 'Shop', required: true},

        name: { type: String, required: true, trim: true},

        username: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            minlength: 5
        },

        // Optional. Only needed if user signs in with google
        email: {
            type: String,
            trim: true,
            lowercase: true,
            set: (v) => v || undefined
        },

        googleId: {type: String, unique: true, sparse: true },

        // For password authentication. Only needed if user signs in with username and password
        password: {
            type: String,
            required: true,
            minlength: 8,
            select: false, // This will prevent the password from being returned when querying the user, but it's still used for authentication
            required: function () {
                return !this.email && !this.googleId // Password is required if email and googleId are not provided
            }
        },

        role: {type: String, enum: ['owner', 'attendant'], required: true, default: 'attendant'},

        // People are deactivated, never deleted, so old records still show who made them.
        active: {type: Boolean, default: true},
        lastLoginAt: {type: Date}, 
    },
    // When user account was created and updated
    {timestamps: true}
)

userSchema.index(
    { email: 1 },
    {
        unique: true,
        partialFilterExpression: { email: { $type: 'string', $gt: '' } }
    }
)

// Hash the passwords before saving, whether it is new or changed
userSchema.pre('save', async function () {
    // Google-only accounts have no password to hash.
    if (!this.password || !this.isModified('password')) return
    
    // if it's not hashed? Hash it.
    this.password = await bcrypt.hash(this.password, 12)
})

// Validation of user authentiation using password
userSchema.methods.comparePassword = async function (plain) {
    // If user's password is not defined, return false. This is to prevent errors when comparing passwords for users who signed in with google
    if(!this.password) return false
    // Check if user's password is correct. If it is, return true, else return false
    return bcrypt.compare(plain, this.password)
}

module.exports = mongoose.model('User', userSchema)