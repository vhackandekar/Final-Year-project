const Order = require('../schema/Order');

exports.processPayment = async (req, res) => {
    try {
        const { orderId, paymentMethod, sessionId } = req.body;
        if (!orderId) return res.status(400).json({ error: "orderId is required" });

        const existingOrder = await Order.findById(orderId);
        if (!existingOrder) return res.status(404).json({ error: "Order not found" });

        // Ownership & IDOR guard
        if (String(existingOrder.userId) !== String(req.user.id) && req.user.role !== 'PLATFORM_MONITOR') {
            return res.status(403).json({ error: "Access denied. You can only pay for your own orders." });
        }

        // Idempotency guard before processing payment
        if (existingOrder.paymentStatus === 'Paid' || existingOrder.status !== 'PENDING') {
            return res.status(409).json({ error: "This order has already been paid or processed." });
        }

        const txnId = "TXN_" + Math.random().toString(36).substr(2, 9).toUpperCase();

        // Atomically transition PENDING -> CONFIRMED so concurrent calls cannot double-charge or double-deduct stock
        const order = await Order.findOneAndUpdate(
            { _id: orderId, status: 'PENDING', paymentStatus: { $ne: 'Paid' } },
            {
                $set: {
                    paymentStatus: 'Paid',
                    status: 'CONFIRMED',
                    transactionId: txnId,
                    paymentMethod: paymentMethod || existingOrder.paymentMethod
                }
            },
            { new: true }
        );

        if (!order) {
            return res.status(409).json({ error: "This order has already been paid or processed." });
        }

        const langfuse = require('../utils/langfuseClient');
        const trace = langfuse ? langfuse.trace({
            name: "Payment-Process",
            userId: order.userId.toString(),
            sessionId: sessionId || "untracked-session",
            metadata: { orderId: order._id, paymentMethod }
        }) : null;

        console.log(`Processing ${paymentMethod} for Order ${orderId}...`);

        const OrderPlacementAgent = require('../Agents/OrderPlacementAgent');
        const finalizeResult = await OrderPlacementAgent.finalizeOrder(order._id, trace, sessionId);
        if (!finalizeResult?.success) {
            // Rollback payment mark if atomic stock deduction failed during finalization
            await Order.updateOne(
                { _id: order._id },
                { $set: { paymentStatus: 'Pending', status: 'PENDING', transactionId: null } }
            );
            return res.status(409).json({ error: finalizeResult?.error || "Order finalization failed due to inventory changes." });
        }

        const updatedOrder = await Order.findById(order._id);
        res.json({
            success: true,
            message: "Payment successful. Your order has been placed.",
            order: updatedOrder || order,
            transactionId: order.transactionId
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
