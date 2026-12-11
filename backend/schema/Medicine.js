const mongoose = require('mongoose');

const medicineSchema = new mongoose.Schema({
    pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', index: true, default: null },
    productId: { type: String },
    name: { type: String, required: true },
    genericName: { type: String },
    therapeuticClass: { type: String },
    alternatives: [{ type: String }],
    pzn: { type: String },
    packageSize: { type: String },
    dosage: { type: String },
    unitType: { type: String }, // e.g., 'tablets', 'ml'
    description: { type: String },
    stock: { type: Number, required: true, default: 50, min: 0 },
    reorderLevel: { type: Number, default: 20 },
    lowStockNotified: { type: Boolean, default: false },
    price: { type: Number, required: true, default: 0 },
    costPrice: { type: Number, default: 0 },
    expiryDate: { type: Date },
    maxOrderQty: { type: Number },
    prescriptionRequired: { type: Boolean, default: false },
    isChronic: { type: Boolean, default: false }, // If true, prescription is reusable until expiry
    groundedGuidance: {
        indication: { type: String },
        standardAdultDose: { type: String },
        warnings: { type: String },
        nonDiagnosticNote: { type: String }
    }
}, { timestamps: true });

module.exports = mongoose.model('Medicine', medicineSchema);
