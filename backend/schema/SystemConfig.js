const mongoose = require('mongoose');

const systemConfigSchema = new mongoose.Schema({
    key: { type: String, unique: true, default: 'GLOBAL' },
    ocrAutoVerifyConfidence: { type: Number, default: 70, min: 10, max: 100 },
    refillAlertLeadDays: { type: Number, default: 3, min: 1, max: 30 },
    lowStockThreshold: { type: Number, default: 20, min: 1, max: 500 },
    maxOtcQtyDefault: { type: Number, default: 10, min: 1, max: 100 },
    blockHighSeverityInteractions: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

module.exports = mongoose.model('SystemConfig', systemConfigSchema);
