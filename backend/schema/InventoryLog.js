const mongoose = require('mongoose');

const inventoryLogSchema = new mongoose.Schema({
    medicineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Medicine', required: true },
    change: { type: Number, required: true }, // Positive or negative
    reason: {
        type: String,
        enum: ['ORDER', 'ORDER_PLACED', 'ORDER_DELIVERED', 'REFILL', 'MANUAL_UPDATE', 'ORDER_FULFILLED', 'RESTOCK', 'ADMIN_OVERRIDE'],
        required: true
    },
}, { timestamps: true });

module.exports = mongoose.model('InventoryLog', inventoryLogSchema);
