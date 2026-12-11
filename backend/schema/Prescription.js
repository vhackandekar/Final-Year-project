const mongoose = require('mongoose');

/**
 * Prescription Schema - Version 2.0 (Clinical Alignment)
 */
const prescriptionSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', index: true, default: null },
    medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine' }, // Not required so admin can manually link it

    // Core Clinical Data
    issuedBy: { type: String, default: 'Pending Extraction' },
    validTill: { type: Date },
    drugClass: {
        type: String,
        enum: ['ANTIBIOTIC', 'CONTROLLED', 'CHRONIC', 'ACUTE', 'GENERAL'],
        default: 'GENERAL'
    },
    imageHash: { type: String, index: true },
    imageUrl: { type: String, required: false, default: '' },
    cloudinaryPublicId: { type: String },

    // Status Lifecycle
    status: {
        type: String,
        enum: ['UPLOADED', 'OCR_PARSED', 'PENDING_ADMIN_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED'],
        default: 'UPLOADED'
    },

    // Usage Tracking (Acute vs Chronic + Per-Medicine Quota Ledger)
    isReusable: { type: Boolean, default: false },
    usedCount: { type: Number, default: 0 },
    isUsed: { type: Boolean, default: false },
    dispensingLedger: [{
        medicineName: { type: String, required: true },
        genericName: { type: String, default: '' },
        dosage: { type: String, default: '' },
        durationDays: { type: Number, default: 5 },
        prescribedQty: { type: Number, default: 10 },
        dispensedQty: { type: Number, default: 0 },
        remainingQty: { type: Number, default: 10 }
    }],

    // Admin Controls & Override Tracking
    adminVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    adminVerifiedAt: { type: Date },
    rejectionReason: { type: String },
    adminOverridden: { type: Boolean, default: false },
    overriddenReason: { type: String },
    overriddenAt: { type: Date },
    autoVerifiedByAgent: { type: Boolean, default: false },

    // Deep OCR Analysis & Clinical Validation Results
    extractedData: {
        confidence: { type: Number },
        handwritingClarity: { type: String, enum: ['POOR', 'AVERAGE', 'GOOD', 'N/A'] },
        detectedMedicines: [{ type: String }],
        medicationsDetailed: { type: mongoose.Schema.Types.Mixed },
        patientName: { type: String },
        patientMismatch: { type: Boolean, default: false },
        doctorName: { type: String },
        doctorRegNo: { type: String },
        hospitalAddress: { type: String },
        hospitalMobile: { type: String },
        issuedDate: { type: Date },
        dosage: { type: String },
        validationNotes: { type: String },
        rawText: { type: String },
        medicineValidation: { type: mongoose.Schema.Types.Mixed } // Stores match reason and logic
    }
}, { timestamps: true });

module.exports = mongoose.model('Prescription', prescriptionSchema);
