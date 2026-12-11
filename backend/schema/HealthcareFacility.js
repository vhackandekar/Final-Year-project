const mongoose = require('mongoose');

const healthcareFacilitySchema = new mongoose.Schema({
    name: { type: String, required: true },
    type: { type: String, enum: ['HOSPITAL', 'DOCTOR'], default: 'HOSPITAL' },
    specialty: { type: String },
    emergency24x7: { type: Boolean, default: false },
    phone: { type: String },
    alternatePhone: { type: String },
    ambulanceNumber: { type: String, default: '108' },
    address: { type: String, required: true },
    city: { type: String, default: 'Kopargaon' },
    location: {
        type: { type: String, enum: ['Point'], default: 'Point' },
        coordinates: { type: [Number], required: true } // [longitude, latitude]
    }
}, { timestamps: true });

healthcareFacilitySchema.index({ location: '2dsphere' });

module.exports = mongoose.model('HealthcareFacility', healthcareFacilitySchema);
