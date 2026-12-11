const Medicine = require('../schema/Medicine');
const InventoryLog = require('../schema/InventoryLog');

/**
 * Determine whether inventory stock is currently deducted for this order
 * by walking its immutable decisionTrace history.
 */
function isStockCurrentlyDeducted(order) {
    let deducted = false;
    for (const entry of (order?.decisionTrace || [])) {
        if (['ORDER_CONFIRMED_AND_STOCK_REDUCED', 'STOCK_DEDUCTED'].includes(entry.step)) {
            deducted = true;
        } else if (entry.step === 'ORDER_RESTOCKED') {
            deducted = false;
        }
    }
    return deducted;
}

/**
 * Atomically deduct stock for every item in an order, rolling back all deducted
 * items in the same order if any item has insufficient stock.
 */
async function deductOrderStockAtomic(
    order,
    actor = 'SYSTEM',
    traceReason = 'Inventory stock deducted.',
    traceStep = 'STOCK_DEDUCTED'
) {
    if (isStockCurrentlyDeducted(order)) {
        return { alreadyDeducted: true, deductedItems: [] };
    }

    const deductedItems = [];
    try {
        for (const item of (order.items || [])) {
            const medId = item.medicineId?._id || item.medicineId;
            const qty = Number(item.quantity || 1);
            const updatedMed = await Medicine.findOneAndUpdate(
                { _id: medId, stock: { $gte: qty } },
                { $inc: { stock: -qty }, $set: { lowStockNotified: false } },
                { returnDocument: 'after' }
            );
            if (!updatedMed) {
                const medLabel = item.medicineName || item.medicineId?.name || 'requested medicine';
                throw new Error(`Insufficient stock for ${medLabel}`);
            }
            deductedItems.push({ med: updatedMed, qty });
        }
    } catch (stockErr) {
        for (const d of deductedItems) {
            await Medicine.updateOne({ _id: d.med._id }, { $inc: { stock: d.qty } });
        }
        throw stockErr;
    }

    for (const { med, qty } of deductedItems) {
        await new InventoryLog({
            medicineId: med._id,
            change: -qty,
            reason: 'ORDER'
        }).save();
    }

    order.decisionTrace = order.decisionTrace || [];
    order.decisionTrace.push({
        step: traceStep,
        status: 'APPROVED',
        reason: traceReason,
        actor,
        timestamp: new Date()
    });

    return { alreadyDeducted: false, deductedItems };
}

/**
 * Restore inventory stock when an already-deducted order is cancelled or rejected.
 */
async function restockOrderStock(
    order,
    actor = 'SYSTEM',
    traceReason = 'Order cancelled or rejected; inventory stock restored.'
) {
    if (!isStockCurrentlyDeducted(order)) {
        return { restocked: false, items: [] };
    }

    const restoredItems = [];
    for (const item of (order.items || [])) {
        const medId = item.medicineId?._id || item.medicineId;
        const qty = Number(item.quantity || 1);
        const updatedMed = await Medicine.findByIdAndUpdate(
            medId,
            { $inc: { stock: qty } },
            { returnDocument: 'after' }
        );
        if (updatedMed) {
            await new InventoryLog({
                medicineId: updatedMed._id,
                change: qty,
                reason: 'RESTOCK'
            }).save();
            restoredItems.push({ med: updatedMed, qty });
        }
    }

    order.decisionTrace = order.decisionTrace || [];
    order.decisionTrace.push({
        step: 'ORDER_RESTOCKED',
        status: 'APPROVED',
        reason: traceReason,
        actor,
        timestamp: new Date()
    });

    return { restocked: true, items: restoredItems };
}

module.exports = {
    isStockCurrentlyDeducted,
    deductOrderStockAtomic,
    restockOrderStock
};
