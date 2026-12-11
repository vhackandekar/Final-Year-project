const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String },
    password: { type: String, required: true },
    role: { type: String, enum: ['USER', 'ADMIN', 'PLATFORM_MONITOR'], default: 'USER' },
    pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', default: null },
    location: {
        lat: { type: Number, default: 19.8885 },
        lng: { type: Number, default: 74.4780 },
        landmarkId: { type: String, default: 'bus-stand' }
    },
    address1: { type: String },
    address2: { type: String },
    city: { type: String },
    state: { type: String },
    pin: { type: String },
    theme: { type: String, enum: ['light', 'dark'], default: 'light' },
    language: { type: String, default: 'English' },
    voiceMode: { type: Boolean, default: false },
    dob: { type: Date },
    gender: { type: String },
    emergencyContact: { type: String },
    alternateEmail: { type: String },
    twoFactorEnabled: { type: Boolean, default: false },
    otp: { type: String },
    otpExpires: { type: Date },
    isVerified: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
