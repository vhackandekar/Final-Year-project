const mongoose = require('mongoose');
const axios = require('axios');
const Order = require('../schema/Order');
const Medicine = require('../schema/Medicine');
const RefillAlert = require('../schema/RefillAlert');
const User = require('../schema/User');
const Notification = require('../schema/Notification');
const SystemConfig = require('../schema/SystemConfig');
const { emitToPharmacyAdmins } = require('../utils/geoHelper');

function parseUnitsPerDay(dosageStr) {
    const raw = String(dosageStr || '').trim().toLowerCase();
    if (!raw) return 1;

    // Dose amount per intake: e.g., "2 tablets", "2 goli", "2 doses", or leading number in "2 per day" / "2 daily"
    const unitQtyMatch = raw.match(/(\d+)\s*(?:tablet|tab|capsule|cap|goli|golya|ml|dose|unit|drop|pill)s?/i);
    const simpleDailyMatch = raw.match(/^(\d+)\s*(?:per\s*day|\/?\s*day|a\s*day|daily|once|twice|thrice)?$/i);
    const qtyPerIntake = unitQtyMatch
        ? parseInt(unitQtyMatch[1], 10)
        : (simpleDailyMatch ? parseInt(simpleDailyMatch[1], 10) : 1);

    // Frequency per day: BD/BID/TID/QID, "X times a day", "twice daily", "per day" with preceding qty handled above
    let frequency = 1;
    const freqNumMatch = raw.match(/(\d+)\s*(?:times?\s*(?:a\s*)?day|x\s*day)/i);
    if (freqNumMatch) {
        frequency = parseInt(freqNumMatch[1], 10) || 1;
    } else if (/\b(qid|four times)\b/i.test(raw)) {
        frequency = 4;
    } else if (/\b(tid|thrice|three times)\b/i.test(raw)) {
        frequency = 3;
    } else if (/\b(bd|bid|twice|two times|morning\s*(?:and|&|-)\s*(?:night|evening))\b/i.test(raw)) {
        frequency = 2;
    } else if (!unitQtyMatch && !simpleDailyMatch) {
        const perDayMatch = raw.match(/(\d+)\s*(?:per\s*day|\/\s*day|daily|a\s*day)/i);
        if (perDayMatch) return Math.max(1, parseInt(perDayMatch[1], 10));
    }

    return Math.max(1, (qtyPerIntake || 1) * frequency);
}

const langfuse = require('../utils/langfuseClient');

class PredictiveRefillAgent {
    async analyzeAndAlert(userId, parentTrace = null, sessionId = null) {
        let trace = parentTrace;
        if (!trace && langfuse) {
            trace = langfuse.trace({
                name: 'refill-prediction-analysis',
                userId: String(userId),
                sessionId: sessionId || "untracked-session",
                metadata: { userId: String(userId) }
            });
        }

        try {
            console.log(`[PredictiveRefillAgent] 🔎 Analyzing User: ${userId}`);

            // Find orders for the user
            let history = await Order.find({ userId });

            if (!history || history.length === 0) {
                console.log(`[PredictiveRefillAgent] ❌ No orders found for user ${userId}`);
                if (trace) trace.update({ output: "No orders found" });
                return [];
            }

            history.sort((a, b) => new Date(b.orderDate || b.createdAt) - new Date(a.orderDate || a.createdAt));

            const predictions = [];
            const processedMedicineKeys = new Set();
            const now = new Date();

            for (const order of history) {
                if (order.status !== 'DELIVERED') continue;

                for (const item of order.items) {
                    const medId = String(item.medicineId?._id || item.medicineId);
                    const medicine = await Medicine.findById(medId);
                    const medicineName = medicine ? medicine.name : (item.medicineName || 'Medication');
                    // Deduplicate across Kopargaon pharmacies by normalized medicine name (newest order wins)
                    const dedupKey = medicineName.toLowerCase().trim() || medId;
                    if (processedMedicineKeys.has(dedupKey)) {
                        console.log(`[PredictiveRefillAgent] ⏭️  Skipping older order for ${dedupKey}, already have newest order`);
                        continue;
                    }

                    let span;
                    if (trace) {
                        span = trace.span({
                            name: `predict-${medicineName}`,
                            input: { dosage: item.dosagePerDay, quantity: item.quantity, orderDate: order.orderDate || order.createdAt }
                        });
                    }

                    const orderDate = new Date(order.orderDate || order.createdAt);
                    const diffMs = now - orderDate;
                    const daysPassed = Math.floor(diffMs / (1000 * 60 * 60 * 24));
                    const unitsPerDay = parseUnitsPerDay(item.dosagePerDay);

                    const totalConsumable = item.quantity;
                    const consumed = daysPassed * unitsPerDay;
                    const remaining = totalConsumable - consumed;

                    let daysLeft = 0;
                    let isOverdue = false;

                    if (remaining > 0) {
                        daysLeft = Math.round(remaining / unitsPerDay);
                        // FIX #3: Track both daysLeft AND isOverdue
                    } else {
                        daysLeft = 0;
                        isOverdue = true;
                    }

                    const refillDate = new Date(now.getTime() + (daysLeft * 24 * 60 * 60 * 1000));

                    const prediction = {
                        medicineId: medId,
                        pharmacyId: order.pharmacyId || medicine?.pharmacyId || null,
                        medicineName,
                        daysLeft,
                        isOverdue,
                        refillDate: refillDate.toISOString(),
                        predictionReason: `Calculated from Q=${totalConsumable} minus consumed=${consumed} (${unitsPerDay} units/day)`
                    };

                    predictions.push(prediction);

                    if (span) {
                        span.end({
                            output: prediction
                        });
                    }

                    processedMedicineKeys.add(dedupKey);
                }
            }

            const userObj = await User.findById(userId);
            const medicineMap = new Map();
            for (const pred of predictions) {
                if (!medicineMap.has(pred.medicineId) || pred.daysLeft < medicineMap.get(pred.medicineId).daysLeft) {
                    medicineMap.set(pred.medicineId, pred);
                }
            }

            const config = await SystemConfig.findOne({ key: 'GLOBAL' }).lean();
            const leadDays = config?.refillAlertLeadDays ?? 3; // FR38: ~3 days earlier by default

            for (const [medId, pred] of medicineMap) {
                const existingAlert = await RefillAlert.findOne({ userId, medicineId: medId });

                if (existingAlert && existingAlert.notified && pred.daysLeft > leadDays) {
                    await RefillAlert.findOneAndUpdate(
                        { userId, medicineId: medId },
                        { notified: false, daysLeft: pred.daysLeft }
                    );
                    continue;
                }

                if (existingAlert && existingAlert.notified) continue;

                if (pred.daysLeft <= leadDays || pred.isOverdue) {
                    const medicine = await Medicine.findById(medId);
                    const isChronic = medicine?.isChronic || false;
                    const isBPorSugar = medicine?.name?.toLowerCase().match(/bp|sugar|diabet|hyper|blood pressure/i);

                    await RefillAlert.findOneAndUpdate(
                        { userId, medicineId: medId },
                        { daysLeft: pred.daysLeft, notified: true, isOverdue: pred.isOverdue },
                        { upsert: true }
                    );

                    const webhookUrl = process.env.N8N_REFILL_WEBHOOK_URL;
                    if (webhookUrl) {
                        axios.post(webhookUrl, {
                            userId: userId.toString(),
                            phone: userObj?.phone || 'N/A',
                            medicineName: pred.medicineName,
                            daysLeft: pred.daysLeft,
                            isOverdue: pred.isOverdue,
                            predictedRefillDate: pred.refillDate
                        }).catch(err => console.error(`[PredictiveRefillAgent] Webhook failed: ${err.message}`));
                    }

                    const personalizedHeader = isBPorSugar ? "🩺 Vital Health Reminder: " : (isChronic ? "💊 Regular Refill Alert: " : "");
                    const urgency = pred.isOverdue ? "⚠️ URGENT - " : personalizedHeader;

                    const notif = await new Notification({
                        userId,
                        pharmacyId: pred.pharmacyId || medicine?.pharmacyId || null,
                        recipientRole: 'USER',
                        type: 'refill',
                        message: `${urgency}You have ${pred.daysLeft} days of ${pred.medicineName} left. Based on your history, it's time to refill!`
                    }).save();

                    emitToPharmacyAdmins(pred.pharmacyId || medicine?.pharmacyId || null, 'refill_alert_admin', { ...notif.toObject(), userId: userObj });
                    if (global.io) {
                        global.io.to(String(userId)).emit('refill_message', { message: notif.message, notification: notif });
                    }
                }
            }

            if (trace) trace.update({ output: predictions });
            return Array.from(medicineMap.values());
        } catch (error) {
            console.error("PredictiveRefillAgent Critical Failure:", error);
            if (trace) trace.update({ output: error.message, level: "ERROR" });
            return [];
        } finally {
            if (trace) {
                // Langfuse node client needs a bit of time to flush if it doesn't have an explicit flush
                // But we don't want to block the whole app. The client usually handles background sending.
            }
        }
    }
}

module.exports = new PredictiveRefillAgent();
