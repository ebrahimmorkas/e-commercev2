const mongoose = require('mongoose');

const userSchema = mongoose.Schema({
    vendorId: {
        type: mongoose.Types.ObjectId,
        required: true,
        index: true
    },
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 50,
    },
    username: {
        type: String,
        required: true,
        lowercase: true
    },
    password: {
        type: String,
        required: false,
        default: null
    },
    // --- Fields added for future "Continue with Google" support ---
    authProvider: {
        type: String,
        enum: ['local', 'google'],
        default: 'local',
        required: true
    },
    googleId: {
        type: String,
        default: null,
        index: true,
        sparse: true // allows multiple docs with googleId: null without violating uniqueness if you later add unique: true
    },
    // ----------------------------------------------------------------
    phone_no: {
        type: String,
        required: true,
        trim: true,
        minlength: 10,
        maxlength: 14
    },
    whatsapp_no: {
        type: String,
        required: false,
        trim: true,
        minlength: 10,
        maxlength: 14
    },
    email: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
    },
    role: {
        type: String,
        enum: ["user", "vendor", "admin", "deliveryAgent"],
        default: "user",
        required: true,
    },
    // country/state/city hold CountryMaster/StateMaster/CityMaster ids (as
    // strings), picked from the vendor's allowed countries - see
    // services/userLocationService.js. Older accounts held typed names;
    // scripts/migrateUserLocationsToIds.js converts those. Optional for a
    // delivery agent (vendor staff, not a shopper).
    country: {
        type: String,
        required: function () { return this.role !== 'deliveryAgent'; },
    },
    // Not required at the schema level: whether it may be empty is the
    // vendor's CompanySettings.isCityOptional choice, enforced in
    // services/userLocationService.js.
    city: {
        type: String,
    },  
    state: {
        type: String,
        required: function () { return this.role !== 'deliveryAgent'; },
    },  
    // Optional tax registration details captured at signup (only when the vendor has
    // CompanySettings.isTaxRegistrationOnSignupEnabled on). businessFullName/trn are
    // only stored when isTaxRegistered is true. trn is deliberately NOT unique - more
    // than one person at the same business may register under one TRN.
    isTaxRegistered: {
        type: Boolean,
        default: false
    },
    businessFullName: {
        type: String,
        trim: true,
        maxlength: 100
    },
    trn: {
        type: String,
        trim: true,
        maxlength: 15
    },
    // Current marketing consent per channel (opt-in: all default to false, never pre-granted).
    // This is only a quick-lookup snapshot for sending; the source of truth and the history
    // live in the ConsentRecord ledger (services/consentService.js updates both together).
    marketingConsent: {
        email: { type: Boolean, default: false },
        sms: { type: Boolean, default: false },
        whatsapp: { type: Boolean, default: false }
    },
    // When the customer last signed in, signed up, or came back with a still
    // logged-in session (authService.refreshAccessToken, at most once per
    // LAST_LOGIN_TOUCH_INTERVAL_MS). null = never logged in (an account the
    // admin created, or one that hasn't logged in since this field was added).
    lastLoginAt: {
        type: Date,
        default: null
    },
    updated_by: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    status: {
        type: String,
        enum: ['I', 'A', 'D'],
        default: 'A',
        required: true
    },
    deletedBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    createdBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    activeMarkedBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    inActiveMarkedBy: {
        type: mongoose.Types.ObjectId,
        index: true
    },
    activeMarkedDate: {
        type: Date,
        default: null
    },
    inactiveMarkedDate: {
        type: Date,
        default: null
    }
}, {
    timestamps: true
});

userSchema.index(
    { vendorId: 1, username: 1 },
    { unique: true }
);

userSchema.index(
    { vendorId: 1, email: 1 },
    { unique: true }
);

userSchema.index(
    { vendorId: 1, phone_no: 1 },
    { unique: true }
);

userSchema.index(
    { vendorId: 1, whatsapp_no: 1 },
    {
        unique: true,
        partialFilterExpression: {
            whatsapp_no: { $exists: true, $type: "string" }
        }
    }
);

module.exports = mongoose.model('User', userSchema);