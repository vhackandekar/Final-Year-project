const mongoose = require('mongoose');

const pharmacySchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    address: { type: String, required: true },
    city: { type: String, default: 'Kopargaon' },
    phone: { type: String },
    rating: { type: Number, default: 4.5, min: 0, max: 5 },
    isOpen24x7: { type: Boolean, default: false },
    deliveryMinutes: { type: Number, default: 30 },
    location: {
        type: { type: String, enum: ['Point'], default: 'Point' },
        coordinates: { type: [Number], required: true } // [longitude, latitude]
    },
    rules: {
        maxOtcQtyPerOrder: { type: Number, default: 10 },
        maxControlledQtyPerOrder: { type: Number, default: 5 },
        requirePrescriptionAboveQty: { type: Number, default: 6 },
        blockOutOfStock: { type: Boolean, default: true }
    },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

pharmacySchema.index({ location: '2dsphere' });

module.exports = mongoose.model('Pharmacy', pharmacySchema);
