const Medicine = require('../schema/Medicine');
const Order = require('../schema/Order');
const RefillAlert = require('../schema/RefillAlert');
const Notification = require('../schema/Notification');
const User = require('../schema/User');
const AuditLog = require('../schema/AuditLog');
const SystemConfig = require('../schema/SystemConfig');
const Pharmacy = require('../schema/Pharmacy');
const { getPharmacyScope } = require('../middleware/auth');
const { recordAuditLog, emitToPharmacyAdmins } = require('../utils/geoHelper');
const { isStockCurrentlyDeducted, deductOrderStockAtomic, restockOrderStock } = require('../utils/orderStockHelper');

exports.getStats = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const totalMedicines = await Medicine.countDocuments(scope);
        const lowStock = await Medicine.find({ ...scope, stock: { $lt: 10 } });
        let pendingRefills = 0;
        if (Object.keys(scope).length > 0) {
            const scopedMedIds = await Medicine.find(scope).distinct('_id');
            pendingRefills = await RefillAlert.countDocuments({ notified: false, medicineId: { $in: scopedMedIds } });
        } else {
            pendingRefills = await RefillAlert.countDocuments({ notified: false });
        }
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        const ordersToday = await Order.countDocuments({
            ...scope,
            createdAt: { $gte: todayStart }
        });

        const pendingCount = await Order.countDocuments({ ...scope, status: 'PENDING' });
        const processingCount = await Order.countDocuments({ ...scope, status: 'PROCESSING' });
        const shippedCount = await Order.countDocuments({ ...scope, status: 'SHIPPED' });

        const deliveredOrders = await Order.find({ ...scope, status: 'DELIVERED' }).select('totalAmount');
        const totalRevenue = deliveredOrders.reduce((sum, order) => sum + (order.totalAmount || 0), 0);

        res.json({
            totalMedicines,
            lowStockCount: lowStock.length,
            pendingRefills,
            ordersToday,
            totalRevenue,
            processingCount,
            shippedCount,
            pendingOrders: pendingCount,
            inWarehouseCount: processingCount,
            deliveredCount: deliveredOrders.length
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getAllOrders = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const orders = await Order.find(scope)
            .populate('userId', 'name email')
            .populate('pharmacyId', 'name code')
            .populate('items.medicineId')
            .sort({ createdAt: -1 });
        res.json(orders);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.updateOrderStatus = async (req, res) => {
    try {
        const { status, reason } = req.body;
        const validStatuses = ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REJECTED'];

        if (!validStatuses.includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ error: 'Order not found' });

        // FR2: Strict pharmacy tenant isolation check
        if (req.user.role === 'ADMIN' && req.user.pharmacyId && order.pharmacyId && String(order.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: 'Access denied. Order belongs to another pharmacy.' });
        }

        if (order.status === 'DELIVERED') {
            return res.status(400).json({ error: 'Order is already delivered and cannot be modified.' });
        }

        const previousStatus = order.status;
        const actorLabel = `${req.user.role}:${req.user.id}`;

        // Restore stock if moving an already-deducted order to CANCELLED or REJECTED
        if (['CANCELLED', 'REJECTED'].includes(status)) {
            await restockOrderStock(order, actorLabel, reason || `Order marked ${status}; stock restored.`);
        }

        // Deduct stock atomically if moving into fulfillment/delivery and stock wasn't already deducted
        if (['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'].includes(status) && !isStockCurrentlyDeducted(order)) {
            try {
                await deductOrderStockAtomic(order, actorLabel, `Inventory deducted on status update to ${status}.`);
            } catch (stockErr) {
                return res.status(409).json({ error: stockErr.message });
            }
        }

        // Trigger low-stock check when order reaches DELIVERED
        if (status === 'DELIVERED' && previousStatus !== 'DELIVERED') {
            const axios = require('axios');
            for (const item of order.items) {
                const med = await Medicine.findById(item.medicineId);
                if (!med) continue;

                if (med.stock < (med.reorderLevel || 10) && !med.lowStockNotified) {
                    const adminNotif = new Notification({
                        pharmacyId: order.pharmacyId || null,
                        recipientRole: 'ADMIN',
                        type: 'stock_alert',
                        message: `⚠️ Inventory Alert: ${med.name} is running critically low (${med.stock} units left).`
                    });
                    await adminNotif.save();

                    emitToPharmacyAdmins(order.pharmacyId, 'stock_alert', adminNotif);
                    emitToPharmacyAdmins(order.pharmacyId, 'notification', adminNotif);

                    if (process.env.N8N_REFILL_WEBHOOK_URL) {
                        axios.post(process.env.N8N_REFILL_WEBHOOK_URL, {
                            type: 'STOCK_ALERT',
                            medicineName: med.name,
                            stockLeft: med.stock
                        }).catch(e => console.error('Webhook failed', e.message));
                    }

                    med.lowStockNotified = true;
                    await med.save();
                }
            }
        }

        order.status = status;
        if (reason) {
            if (status === 'REJECTED') order.rejectionReason = reason;
            order.overrideReason = reason;
            order.overriddenBy = req.user.id;
        }
        order.decisionTrace = order.decisionTrace || [];
        order.decisionTrace.push({
            step: 'ORDER_STATUS_UPDATE',
            status,
            reason: reason || `Status updated from ${previousStatus} to ${status}`,
            actor: `${req.user.role}:${req.user.id}`,
            timestamp: new Date()
        });
        await order.save();

        await recordAuditLog({
            actorId: req.user.id,
            actorRole: req.user.role,
            pharmacyId: order.pharmacyId || null,
            gateName: 'ORDER_QUEUE_UPDATE',
            targetType: 'ORDER',
            targetId: order._id,
            action: status,
            reason: reason || `Status changed from ${previousStatus} to ${status}`,
            details: { previousStatus, newStatus: status }
        });

        try {
            let msg = (status === 'REJECTED' || status === 'CANCELLED')
                ? `Your order ${order._id} was ${status.toLowerCase()}.${reason ? ' Reason: ' + reason : ''}`
                : `Your order ${order._id} has been updated to ${status.toLowerCase()}.`;

            if (status === 'DELIVERED' && order.estimatedEndDate) {
                msg = `✅ Your order has been delivered! Based on your dosage, we predict you will run out of medication around ${new Date(order.estimatedEndDate).toLocaleDateString()}. We'll notify you 3 days before then!`;
            }

            const userNotif = new Notification({ userId: order.userId, pharmacyId: order.pharmacyId || null, type: 'order', message: msg, orderId: order._id });
            await userNotif.save();

            if (global.io) {
                global.io.to(String(order.userId)).emit('order_status_updated', { order, message: msg });
                global.io.to(String(order.userId)).emit('notification', userNotif);
            }
            emitToPharmacyAdmins(order.pharmacyId, 'order_updated_admin', order);

            if (status === 'DELIVERED') {
                const PredictiveRefillAgent = require('../Agents/PredictiveRefillAgent');
                PredictiveRefillAgent.analyzeAndAlert(order.userId).catch(err => console.error('delivery refill analyze error', err));
            }
        } catch (e) { console.error('notify error', e); }

        res.json(order);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * FR35, FR36, FR37: Human Override on an Order Gate Decision (Admin or Platform Monitor)
 */
exports.overrideOrderDecision = async (req, res) => {
    try {
        const { action, reason } = req.body; // action: 'APPROVE' | 'REJECT'
        if (!['APPROVE', 'REJECT'].includes(action)) {
            return res.status(400).json({ error: 'action must be APPROVE or REJECT' });
        }
        if (!reason || !reason.trim()) {
            return res.status(400).json({ error: 'Override reason is required for audit logging.' });
        }

        const order = await Order.findById(req.params.id);
        if (!order) return res.status(404).json({ error: 'Order not found' });

        if (req.user.role === 'ADMIN' && req.user.pharmacyId && order.pharmacyId && String(order.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: 'Access denied. Cannot override another pharmacy order.' });
        }

        const previousStatus = order.status;
        const actorLabel = `${req.user.role}:${req.user.id}`;
        if (action === 'APPROVE') {
            try {
                await deductOrderStockAtomic(order, actorLabel, `Override approval: ${reason}`);
            } catch (stockErr) {
                return res.status(409).json({ error: stockErr.message });
            }
        } else {
            await restockOrderStock(order, actorLabel, `Override rejection: ${reason}`);
        }

        order.status = action === 'APPROVE' ? 'CONFIRMED' : 'REJECTED';
        if (action === 'REJECT') order.rejectionReason = reason;
        order.overriddenBy = req.user.id;
        order.overrideReason = reason;
        order.decisionTrace = order.decisionTrace || [];
        order.decisionTrace.push({
            step: 'HUMAN_OVERRIDE',
            status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            reason,
            actor: `${req.user.role}:${req.user.id}`,
            timestamp: new Date()
        });

        await order.save();

        await recordAuditLog({
            actorId: req.user.id,
            actorRole: req.user.role,
            pharmacyId: order.pharmacyId || null,
            gateName: 'HUMAN_OVERRIDE_GATE',
            targetType: 'ORDER',
            targetId: order._id,
            action: 'OVERRIDDEN',
            reason,
            details: { previousStatus, newStatus: order.status, overrideAction: action }
        });

        emitToPharmacyAdmins(order.pharmacyId, 'order_updated_admin', order);
        if (global.io) {
            global.io.to(String(order.userId)).emit('order_status_updated', { order, message: `Order ${order.status.toLowerCase()} by supervisor.` });
        }

        res.json({ success: true, order });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getAnalytics = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const medicines = await Medicine.find(scope).select('name stock price prescriptionRequired expiryDate');

        const totalOrders = await Order.countDocuments(scope);
        const pendingOrders = await Order.countDocuments({ ...scope, status: 'PENDING' });
        const shippedOrders = await Order.countDocuments({ ...scope, status: 'SHIPPED' });
        const deliveredOrders = await Order.countDocuments({ ...scope, status: 'DELIVERED' });

        const ordersWithAmount = await Order.find({ ...scope, status: 'DELIVERED' }).select('totalAmount');
        const totalRevenue = ordersWithAmount.reduce((sum, order) => sum + (order.totalAmount || 0), 0);

        const lowStockCount = await Medicine.countDocuments({ ...scope, stock: { $lt: 20 } });
        const outOfStockCount = await Medicine.countDocuments({ ...scope, stock: 0 });

        res.json({
            medicines,
            ordersStats: { total: totalOrders, pending: pendingOrders, shipped: shippedOrders, delivered: deliveredOrders },
            inventoryHealth: { totalItems: medicines.length, lowStock: lowStockCount, outOfStock: outOfStockCount },
            financials: { totalRevenue },
            timestamp: new Date()
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getActivity = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const recentOrders = await Order.find(scope)
            .populate('userId', 'name email phone')
            .sort({ createdAt: -1 })
            .limit(20)
            .select('_id userId totalAmount status createdAt pharmacyId');

        let recentUsers = [];
        if (Object.keys(scope).length > 0) {
            const customerIds = await Order.find(scope).distinct('userId');
            recentUsers = await User.find({ _id: { $in: customerIds }, role: 'USER' })
                .sort({ createdAt: -1 })
                .limit(10)
                .select('_id name email phone createdAt');
        } else {
            recentUsers = await User.find({ role: 'USER' })
                .sort({ createdAt: -1 })
                .limit(10)
                .select('_id name email phone createdAt');
        }

        const notifFilter = req.user.role === 'ADMIN' && req.user.pharmacyId
            ? { pharmacyId: req.user.pharmacyId, recipientRole: 'ADMIN' }
            : {};
        const recentNotifications = await Notification.find(notifFilter)
            .sort({ createdAt: -1 })
            .limit(20)
            .select('_id userId message type createdAt');

        res.json({ recentOrders, recentUsers, recentNotifications, timestamp: new Date() });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getInventoryDetails = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const allMedicines = await Medicine.find(scope).populate('pharmacyId', 'name code');

        const lowStock = allMedicines.filter(m => m.stock > 0 && m.stock < 20);
        const outOfStock = allMedicines.filter(m => m.stock === 0);
        const adequateStock = allMedicines.filter(m => m.stock >= 20);

        const totalValue = allMedicines.reduce((sum, m) => sum + (m.price * m.stock), 0);
        const averageStock = allMedicines.length > 0
            ? Math.round(allMedicines.reduce((sum, m) => sum + m.stock, 0) / allMedicines.length)
            : 0;

        res.json({
            medicines: allMedicines,
            categories: { adequate: adequateStock.length, lowStock: lowStock.length, outOfStock: outOfStock.length },
            analytics: {
                totalItems: allMedicines.length,
                totalValue,
                averageStockLevel: averageStock,
                prescriptionRequired: allMedicines.filter(m => m.prescriptionRequired).length
            },
            timestamp: new Date()
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getRefillAlerts = async (req, res) => {
    try {
        const alerts = await RefillAlert.find()
            .populate('userId', 'name email phone')
            .populate('medicineId', 'name stock price pharmacyId')
            .sort({ daysLeft: 1 });

        const scoped = (req.user.role === 'ADMIN' && req.user.pharmacyId)
            ? alerts.filter(a => !a.medicineId?.pharmacyId || String(a.medicineId.pharmacyId) === String(req.user.pharmacyId))
            : alerts;

        res.json(scoped);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.triggerRefillAnalysis = async (req, res) => {
    const PredictiveRefillAgent = require('../Agents/PredictiveRefillAgent');
    try {
        const scope = getPharmacyScope(req);
        let users = [];
        if (Object.keys(scope).length > 0) {
            const customerIds = await Order.find(scope).distinct('userId');
            users = await User.find({ _id: { $in: customerIds }, role: 'USER' });
        } else {
            users = await User.find({ role: 'USER' });
        }
        const results = [];
        for (const user of users) {
            const analysis = await PredictiveRefillAgent.analyzeAndAlert(user._id);
            results.push({
                userId: user._id,
                name: user.name,
                predictionsCount: Array.isArray(analysis) ? analysis.length : 0
            });
        }
        res.json({ success: true, message: 'Manual refill analysis completed.', results });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * FR35: Get & Modify Thresholds (OCR Confidence, Refill Lead Days, Low Stock, Pharmacy Rules)
 */
exports.getThresholds = async (req, res) => {
    try {
        let config = await SystemConfig.findOne({ key: 'GLOBAL' });
        if (!config) config = await SystemConfig.create({ key: 'GLOBAL' });

        let pharmacy = null;
        const pharmId = req.user.role === 'ADMIN' ? req.user.pharmacyId : req.query.pharmacyId;
        if (pharmId) {
            pharmacy = await Pharmacy.findById(pharmId).select('name code rules rating');
        }

        res.json({ config, pharmacy });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.updateThresholds = async (req, res) => {
    try {
        const {
            ocrAutoVerifyConfidence,
            refillAlertLeadDays,
            lowStockThreshold,
            maxOtcQtyDefault,
            blockHighSeverityInteractions,
            pharmacyRules,
            reason
        } = req.body;

        const globalFieldsProvided = [
            ocrAutoVerifyConfidence,
            refillAlertLeadDays,
            lowStockThreshold,
            maxOtcQtyDefault,
            blockHighSeverityInteractions
        ].some(v => v !== undefined);

        if (globalFieldsProvided && req.user.role !== 'PLATFORM_MONITOR') {
            return res.status(403).json({
                error: 'Access denied. Only Platform Monitor can modify global system thresholds; Pharmacy Admins may update their own pharmacyRules.'
            });
        }

        let config = await SystemConfig.findOne({ key: 'GLOBAL' });
        if (!config) config = new SystemConfig({ key: 'GLOBAL' });

        const previous = config.toObject();
        if (req.user.role === 'PLATFORM_MONITOR' && globalFieldsProvided) {
            if (ocrAutoVerifyConfidence !== undefined) config.ocrAutoVerifyConfidence = Number(ocrAutoVerifyConfidence);
            if (refillAlertLeadDays !== undefined) config.refillAlertLeadDays = Number(refillAlertLeadDays);
            if (lowStockThreshold !== undefined) config.lowStockThreshold = Number(lowStockThreshold);
            if (maxOtcQtyDefault !== undefined) config.maxOtcQtyDefault = Number(maxOtcQtyDefault);
            if (blockHighSeverityInteractions !== undefined) config.blockHighSeverityInteractions = Boolean(blockHighSeverityInteractions);
            config.updatedBy = req.user.id;
            await config.save();
        }

        let updatedPharmacy = null;
        if (pharmacyRules) {
            const targetPharmId = req.user.role === 'ADMIN' ? req.user.pharmacyId : (req.body.pharmacyId || null);
            if (targetPharmId) {
                updatedPharmacy = await Pharmacy.findByIdAndUpdate(
                    targetPharmId,
                    { $set: { rules: pharmacyRules } },
                    { new: true }
                );
            }
        }

        await recordAuditLog({
            actorId: req.user.id,
            actorRole: req.user.role,
            pharmacyId: req.user.pharmacyId || req.body.pharmacyId || null,
            gateName: 'THRESHOLD_CONFIG',
            targetType: 'SYSTEM_CONFIG',
            targetId: config._id,
            action: 'THRESHOLD_UPDATED',
            reason: reason || 'Safety / AI thresholds updated',
            details: { previous, updated: config.toObject(), pharmacyRules }
        });

        res.json({ success: true, config, pharmacy: updatedPharmacy });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * FR36: View Immutable Gate & Override Audit Logs (scoped for ADMIN, full for PLATFORM_MONITOR)
 */
exports.getAuditLogs = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const logs = await AuditLog.find(scope)
            .populate('actorId', 'name email role')
            .populate('pharmacyId', 'name code')
            .sort({ timestamp: -1 })
            .limit(100);
        res.json(logs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
