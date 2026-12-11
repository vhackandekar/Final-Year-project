const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorRole: {
        type: String,
        enum: ['SYSTEM', 'USER', 'ADMIN', 'PLATFORM_MONITOR'],
        default: 'SYSTEM'
    },
    pharmacyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Pharmacy', default: null },
    gateName: { type: String, required: true },
    targetType: {
        type: String,
        enum: ['ORDER', 'PRESCRIPTION', 'PHARMACY', 'SYSTEM_CONFIG', 'REFILL', 'CHAT', 'MEDICINE'],
        required: true
    },
    targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    action: { type: String, required: true },
    reason: { type: String, default: '' },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    timestamp: { type: Date, default: Date.now }
}, { timestamps: true });

auditLogSchema.index({ pharmacyId: 1, timestamp: -1 });
auditLogSchema.index({ targetType: 1, targetId: 1, timestamp: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
