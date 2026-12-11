const Order = require('../schema/Order');
const Cart = require('../schema/Cart');
const Medicine = require('../schema/Medicine');
const Notification = require('../schema/Notification');
const SafetyAgent = require('../Agents/SafetyAgent');
const OrderPlacementAgent = require('../Agents/OrderPlacementAgent');
const PredictiveRefillAgent = require('../Agents/PredictiveRefillAgent');
const { recordAuditLog, emitToPharmacyAdmins } = require('../utils/geoHelper');
const { restockOrderStock } = require('../utils/orderStockHelper');

exports.placeOrder = async (req, res) => {
    try {
        const { userId, items, totalAmount, cartId, paymentMethod, pharmacyId, isRefillOrder, userLocation } = req.body;

        if (!['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role) && req.user.id !== userId) {
            return res.status(403).json({ error: 'Access denied. You can only place orders for yourself.' });
        }

        if (!userId || (!items?.length && !cartId)) {
            return res.status(400).json({ error: 'userId and items are required' });
        }

        let orderItems = items || [];
        let finalAmount = totalAmount || 0;

        if (cartId && orderItems.length === 0) {
            const cart = await Cart.findById(cartId).populate('items.medicineId');
            if (cart) {
                orderItems = cart.items.map(item => ({
                    medicineId: item.medicineId._id,
                    medicine_name: item.medicineId.name,
                    quantity: item.quantity,
                    dosagePerDay: "As directed"
                }));
                finalAmount = cart.items.reduce((sum, item) => sum + (item.medicineId.price * item.quantity), 0);
            }
        }

        // Resolve & enforce single-pharmacy consistency across all order items
        let resolvedPharmacyId = pharmacyId || null;
        const enrichedItems = [];
        for (const item of orderItems) {
            const med = await Medicine.findById(item.medicineId);
            if (!med) return res.status(404).json({ error: 'Medicine not found' });
            if (!resolvedPharmacyId && med.pharmacyId) resolvedPharmacyId = med.pharmacyId;
            if (resolvedPharmacyId && med.pharmacyId && String(med.pharmacyId) !== String(resolvedPharmacyId)) {
                return res.status(400).json({
                    error: 'All items in a single order must belong to the same pharmacy.'
                });
            }
            enrichedItems.push({
                medicineId: med._id,
                medicine_name: med.name,
                medicineName: med.name,
                quantity: item.quantity || 1,
                dosage: item.dosagePerDay || item.dosage || 'As directed',
                dosagePerDay: item.dosagePerDay || item.dosage || 'As directed',
                price: med.price
            });
        }

        if (finalAmount <= 0) {
            finalAmount = enrichedItems.reduce((s, i) => s + (i.price * i.quantity), 0);
        }

        // Unified Safety Gate (FR17, FR18, FR19, FR20, FR39)
        const safetyResult = await SafetyAgent.validateOrder(userId, enrichedItems, {
            pharmacyId: resolvedPharmacyId,
            userLocation
        });

        if (!safetyResult.isApproved) {
            const hasRxIssue = safetyResult.details.some(d => d.reason === 'PRESCRIPTION_MISSING_OR_USED');
            return res.status(hasRxIssue ? 403 : 400).json({
                error: safetyResult.reasons.join(' '),
                requiresPrescription: hasRxIssue,
                interactions: safetyResult.interactions,
                alternatives: safetyResult.alternativesSuggested,
                decisionTrace: safetyResult.decisionTrace
            });
        }

        const order = new Order({
            userId,
            pharmacyId: resolvedPharmacyId,
            items: enrichedItems,
            totalAmount: finalAmount,
            status: 'PENDING',
            paymentStatus: paymentMethod === 'COD' ? 'Pending' : 'Paid',
            paymentMethod: paymentMethod || 'COD',
            decisionTrace: safetyResult.decisionTrace,
            isRefillOrder: Boolean(isRefillOrder)
        });

        await order.save();

        await recordAuditLog({
            actorId: userId,
            actorRole: req.user.role,
            pharmacyId: resolvedPharmacyId,
            gateName: 'MANUAL_ORDER_GATE',
            targetType: 'ORDER',
            targetId: order._id,
            action: 'APPROVED',
            reason: 'Order passed unified SafetyAgent gate',
            details: { totalAmount: finalAmount, isRefillOrder: Boolean(isRefillOrder) }
        });

        if (userId) {
            const pendingCart = await Cart.findOne({ userId, status: 'PENDING' });
            if (pendingCart) {
                const orderedMedIds = enrichedItems.map(i => i.medicineId.toString());
                pendingCart.items = pendingCart.items.filter(
                    cartItem => !orderedMedIds.includes(cartItem.medicineId.toString())
                );
                await pendingCart.save();
            }
        }

        try {
            const adminNotif = new Notification({
                pharmacyId: resolvedPharmacyId,
                recipientRole: 'ADMIN',
                type: 'order',
                message: `New order placed: ${order._id}`
            });
            await adminNotif.save();
            emitToPharmacyAdmins(resolvedPharmacyId, 'order_created', order);
            emitToPharmacyAdmins(resolvedPharmacyId, 'notification', adminNotif);
        } catch (e) { console.error('notif/socket error', e); }

        try {
            await OrderPlacementAgent.finalizeOrder(order._id);
        } catch (e) { console.error('Agent finalization error', e); }

        PredictiveRefillAgent.analyzeAndAlert(userId).catch(err => console.error('predictive analyze error', err));

        const updatedOrder = await Order.findById(order._id);
        res.status(201).json(updatedOrder || order);
    } catch (error) {
        console.error("Manual Order Placement Error:", error);
        res.status(500).json({ error: error.message });
    }
};

exports.getHistory = async (req, res) => {
    try {
        const targetUserId = req.params.userId;

        if (!['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role) && req.user.id !== targetUserId) {
            return res.status(403).json({ error: 'Access denied. You can only view your own order history.' });
        }

        const orders = await Order.find({ userId: targetUserId })
            .populate('items.medicineId')
            .populate('pharmacyId', 'name address rating')
            .sort({ createdAt: -1 });
        res.json(orders);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getOrderById = async (req, res) => {
    try {
        const order = await Order.findById(req.params.id)
            .populate('items.medicineId')
            .populate('userId', 'name email phone address city state')
            .populate('pharmacyId', 'name address phone rating');
        if (!order) return res.status(404).json({ error: 'Order not found' });

        const orderOwnerId = order.userId?._id ? order.userId._id.toString() : order.userId?.toString();
        if (req.user.role === 'USER' && req.user.id !== orderOwnerId) {
            return res.status(403).json({ error: 'Access denied.' });
        }
        if (req.user.role === 'ADMIN' && req.user.pharmacyId && order.pharmacyId && String(order.pharmacyId._id || order.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: 'Access denied. Order belongs to another pharmacy.' });
        }

        res.json(order);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.cancelOrder = async (req, res) => {
    try {
        const orderId = req.params.id;
        const order = await Order.findById(orderId);
        if (!order) return res.status(404).json({ error: 'Order not found' });

        if (req.user.id !== order.userId.toString() && !['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Access denied. You can only cancel your own orders.' });
        }
        if (req.user.role === 'ADMIN' && req.user.pharmacyId && order.pharmacyId && String(order.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: 'Access denied. Order belongs to another pharmacy.' });
        }

        const status = order.status.toUpperCase();
        if (['SHIPPED', 'DELIVERED'].includes(status)) {
            return res.status(400).json({ error: 'Cannot cancel an order that is already shipped or delivered.' });
        }
        if (['CANCELLED', 'REJECTED'].includes(status)) {
            return res.status(400).json({ error: `Order is already ${status.toLowerCase()}.` });
        }

        await restockOrderStock(
            order,
            `${req.user.role}:${req.user.id}`,
            'Order cancelled before shipment; inventory stock restored.'
        );

        order.status = 'CANCELLED';
        order.decisionTrace = order.decisionTrace || [];
        order.decisionTrace.push({
            step: 'ORDER_CANCELLED',
            status: 'CANCELLED',
            reason: 'Cancelled by user/admin before shipment',
            actor: `${req.user.role}:${req.user.id}`,
            timestamp: new Date()
        });
        await order.save();

        try {
            const msg = `Your order ${order._id} was cancelled.`;
            const userNotif = new Notification({
                userId: order.userId,
                pharmacyId: order.pharmacyId || null,
                recipientRole: 'USER',
                type: 'order',
                message: msg,
                orderId: order._id
            });
            await userNotif.save();

            if (global.io) {
                global.io.to(String(order.userId)).emit('order_status_updated', { order, message: msg });
                global.io.to(String(order.userId)).emit('notification', userNotif);
            }
            emitToPharmacyAdmins(order.pharmacyId, 'order_updated_admin', order);
        } catch (e) { console.error('Cancellation notify error', e); }

        res.json({ message: 'Order cancelled successfully', order });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
