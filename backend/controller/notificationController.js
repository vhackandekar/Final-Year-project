const Notification = require('../schema/Notification');
const { getPharmacyScope } = require('../middleware/auth');

exports.sendRefillNotification = async (req, res) => {
    try {
        const { userId, message } = req.body;
        if (!userId || !message) {
            return res.status(400).json({ error: 'userId and message are required' });
        }
        const notification = new Notification({ userId, type: 'refill', message });
        await notification.save();
        try {
            const NotificationModel = require('../schema/Notification');
            const populated = await NotificationModel.findById(notification._id).populate('userId', 'name email phone');
            if (global.io) {
                global.io.to('monitor').emit('refill_alert_admin', populated);
                if (userId) global.io.to(String(userId)).emit('refill_message', { message: populated.message, notification: populated });
            }
        } catch (e) { console.error('socket emit error', e); }
        res.status(201).json(notification);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};
exports.getUserNotifications = async (req, res) => {
    try {
        const targetUserId = req.params.userId;

        // --- SECURITY FIX: IDOR PROTECTION ---
        if (req.user && req.user.id !== targetUserId && !['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role)) {
            return res.status(403).json({ error: "Access denied. You can only view your own notifications." });
        }

        const notifications = await Notification.find({
            userId: targetUserId,
            recipientRole: 'USER'
        }).sort({ createdAt: -1 }).limit(20);
        res.json(notifications);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getAdminNotifications = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const query = scope.pharmacyId
            ? { recipientRole: 'ADMIN', $or: [{ pharmacyId: scope.pharmacyId }, { pharmacyId: null, type: 'prescription_alert' }] }
            : { recipientRole: 'ADMIN', ...scope };
        const notifications = await Notification.find(query).sort({ sentAt: -1 }).limit(50);
        res.json(notifications);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.markAsRead = async (req, res) => {
    try {
        const notification = await Notification.findById(req.params.id);
        if (!notification) return res.status(404).json({ error: "Notification not found" });

        // --- SECURITY FIX: IDOR PROTECTION ---
        if (notification.userId && notification.userId.toString() !== req.user.id && !['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role)) {
            return res.status(403).json({ error: "Access denied." });
        }

        if (req.user.role === 'ADMIN' && req.user.pharmacyId && notification.pharmacyId && String(notification.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: "Access denied. This notification belongs to another pharmacy." });
        }

        notification.isRead = true;
        await notification.save();
        res.json(notification);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.markAllAsRead = async (req, res) => {
    try {
        const userId = req.user.id;
        const role = req.user.role;
        const scope = ['ADMIN', 'PLATFORM_MONITOR'].includes(role) ? getPharmacyScope(req) : {};
        const query = ['ADMIN', 'PLATFORM_MONITOR'].includes(role)
            ? (scope.pharmacyId
                ? { recipientRole: 'ADMIN', $or: [{ pharmacyId: scope.pharmacyId }, { pharmacyId: null, type: 'prescription_alert' }] }
                : { recipientRole: 'ADMIN', ...scope })
            : { userId, recipientRole: 'USER' };
        await Notification.updateMany(query, { isRead: true });
        res.json({ message: "All notifications marked as read" });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
