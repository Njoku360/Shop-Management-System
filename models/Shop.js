const mongoose = require('mongoose');

// Create schema/pattern for the shop model to connect to mongodb
const shopSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true},
        phone: { type: String, trim: true},
        address: {type: String, trim: true},
        currency: {type: String, trim: true},

        // Set after the owner account is created. The shop will be linked to the owner account
        owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

        // A shop is swtched off when the owner account is deleted. This is to prevent the shop from being used by other users
        active: { type: Boolean, default: true },
    },
    // To know when the shop was created and updated, we can use timestamps. This will automatically add createdAt and updatedAt fields to the schema
    { timestamps: true }
)

module.exports = mongoose.model('Shop', shopSchema)