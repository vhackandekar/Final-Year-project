const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', index: true, default: null },
    items: [{
        medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
        medicineName: { type: String },
        quantity: { type: Number, required: true },
        dosagePerDay: { type: String, required: true }, // e.g., '2 tablets' or '10ml per day'
        price: { type: Number }
    }],
    totalAmount: { type: Number, required: true },
    status: {
        type: String,
        enum: ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REJECTED'],
        default: 'PENDING'
    },
    paymentStatus: {
        type: String,
        enum: ['Pending', 'Paid', 'Failed', 'PENDING', 'PAID', 'FAILED'],
        default: 'Pending'
    },
    paymentMethod: { type: String },
    transactionId: { type: String },
    orderDate: { type: Date, default: Date.now },
    estimatedEndDate: { type: Date }, // Automatically calculated based on dosage & quantity
    pharmacySelectionLog: {
        selectedPharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy' },
        selectedPharmacyName: { type: String },
        topRankedPharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy' },
        wasTopRanked: { type: Boolean, default: true },
        rankingExceptionReason: { type: String },
        distanceKm: { type: Number }
    },
    decisionTrace: [{
        step: { type: String },
        status: { type: String },
        reason: { type: String },
        actor: { type: String },
        timestamp: { type: Date, default: Date.now },
        metadata: { type: mongoose.Schema.Types.Mixed }
    }],
    rejectionReason: { type: String },
    isRefillOrder: { type: Boolean, default: false },
    overriddenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    overrideReason: { type: String }
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);
