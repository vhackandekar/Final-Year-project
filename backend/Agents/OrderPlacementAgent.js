const Order = require('../schema/Order');
const Medicine = require('../schema/Medicine');
const InventoryLog = require('../schema/InventoryLog');
const User = require('../schema/User');
const Notification = require('../schema/Notification');
const Prescription = require('../schema/Prescription');
const axios = require('axios');
const { GoogleGenerativeAI } = require("@google/generative-ai");
const Groq = require("groq-sdk");
const { recordAuditLog, emitToPharmacyAdmins } = require('../utils/geoHelper');
const { isStockCurrentlyDeducted, deductOrderStockAtomic } = require('../utils/orderStockHelper');
const {
    resolvePrescriptionForMedicine,
    findMatchingLedgerEntry
} = require('../utils/prescriptionMatcher');

const langfuse = require('../utils/langfuseClient');

class OrderPlacementAgent {
    constructor() {
        if (process.env.GEMINI_API_KEY) {
            this.genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
            this.geminiModel = this.genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
            this.geminiBackupModel = this.genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
        }
        if (process.env.GROQ_API_KEY) {
            this.groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
        }
        this.langfuse = langfuse;
    }

    async processOrder(userId, items, providedTotalAmount, parentTrace = null, sessionId = null, orderMeta = {}) {
        const {
            pharmacyId = null,
            pharmacySelectionLog = null,
            decisionTrace = [],
            isRefillOrder = false
        } = orderMeta || {};
        const trace = parentTrace || (this.langfuse ? this.langfuse.trace({
            name: "order-placement-process",
            userId: userId.toString(),
            sessionId: sessionId || "untracked-session",
            metadata: { itemsCount: items.length }
        }) : null);

        try {
            let totalAmount = 0;
            const itemsWithPrices = [];

            for (const item of items) {
                const medicine = await Medicine.findById(item.medicineId);
                // 1. Stock check
                if (!medicine || medicine.stock < (item.quantity || 1)) {
                    throw new Error(`Insufficient stock for ${medicine?.name || 'requested medicine'}`);
                }

                // 2. Prescription & per-medicine quota check
                if (medicine.prescriptionRequired) {
                    const now = new Date();
                    const reqQty = Number(item.quantity || 1);
                    const prescResolution = await resolvePrescriptionForMedicine(userId, medicine, now, reqQty);
                    if (prescResolution.state !== 'VALID') {
                        if (prescResolution.state === 'QUOTA_EXCEEDED') {
                            throw new Error(`Prescription quota exceeded for ${medicine.name}: only ${prescResolution.remainingQty} of ${prescResolution.prescribedQty} prescribed units remain.`);
                        }
                        if (prescResolution.state === 'PENDING_REVIEW') {
                            throw new Error(`Your prescription for ${medicine.name} is awaiting pharmacist verification. Please wait for approval.`);
                        }
                        if (prescResolution.state === 'EXPIRED') {
                            const dt = prescResolution.prescription?.validTill;
                            throw new Error(`Your prescription for ${medicine.name} has expired${dt ? ` (${new Date(dt).toLocaleDateString('en-IN')})` : ''}. Please upload a new valid prescription.`);
                        }
                        if (prescResolution.state === 'ALREADY_USED') {
                            throw new Error(`All prescribed units for ${medicine.name} on your previous prescription were already dispensed. Please upload a new prescription.`);
                        }
                        throw new Error(`A verified prescription is required for ${medicine.name}. Please upload one and wait for verification.`);
                    }
                }

                const price = medicine.price || 0;
                const cost = price * (item.quantity || 1);
                totalAmount += cost;

                itemsWithPrices.push({
                    medicineId: item.medicineId,
                    medicineName: medicine.name,
                    quantity: item.quantity || 1,
                    dosagePerDay: item.dosage || "As prescribed",
                    price: price
                });
            }

            const finalTotal = totalAmount > 0 ? totalAmount : (providedTotalAmount || 0);

            // --- SPEED OPTIMIZATION: Use default date initially, predict real one in finalizeOrder ---
            let estimatedEndDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

            // --- DE-DUPLICATION: Reuse an existing PENDING order ONLY if same pharmacy AND exact matching items ---
            const recentPending = await Order.find({
                userId,
                pharmacyId: pharmacyId || null,
                status: 'PENDING',
                totalAmount: finalTotal,
                createdAt: { $gt: new Date(Date.now() - 30 * 60 * 1000) }
            }).sort({ createdAt: -1 });

            const targetSignature = itemsWithPrices
                .map(i => `${String(i.medicineId)}:${Number(i.quantity || 1)}`)
                .sort()
                .join('|');
            const existingOrder = recentPending.find(o => {
                const sig = (o.items || [])
                    .map(i => `${String(i.medicineId)}:${Number(i.quantity || 1)}`)
                    .sort()
                    .join('|');
                return sig === targetSignature;
            });

            if (existingOrder) {
                console.log("[ORDER_PLACEMENT] Reusing existing PENDING order:", existingOrder._id);
                if (trace) trace.update({ metadata: { reused: true, orderId: existingOrder._id } });
                return { success: true, orderId: existingOrder._id, order: existingOrder, message: "Reusing existing order record." };
            }

            const newOrder = new Order({
                userId,
                pharmacyId: pharmacyId || null,
                items: itemsWithPrices,
                totalAmount: finalTotal,
                status: 'PENDING',
                paymentStatus: 'Pending',
                paymentMethod: 'AI Assistant',
                estimatedEndDate: estimatedEndDate,
                pharmacySelectionLog: pharmacySelectionLog || undefined,
                decisionTrace: [
                    ...decisionTrace,
                    {
                        step: 'ORDER_CREATED',
                        status: 'APPROVED',
                        reason: 'Safety, prescription, and stock gates passed.',
                        actor: 'OrderPlacementAgent',
                        timestamp: new Date()
                    }
                ],
                isRefillOrder
            });

            const savedOrder = await newOrder.save();

            await recordAuditLog({
                actorId: userId,
                actorRole: 'USER',
                pharmacyId: savedOrder.pharmacyId,
                gateName: 'ORDER_CREATION',
                targetType: 'ORDER',
                targetId: savedOrder._id,
                action: 'APPROVED',
                reason: isRefillOrder ? 'Refill order passed gates and created' : 'Order passed safety gates and created',
                details: { totalAmount: finalTotal, pharmacySelectionLog }
            });

            const user = await User.findById(userId);
            if (process.env.N8N_ORDER_WEBHOOK_URL) {
                axios.post(process.env.N8N_ORDER_WEBHOOK_URL, {
                    orderId: savedOrder._id,
                    userId,
                    phone: user?.phone,
                    status: 'FULFILLMENT_REQUESTED'
                }).catch(err => console.error("n8n Trigger Failed:", err.message));
            }

            // Create notification in DB
            const notif = await new Notification({
                userId,
                pharmacyId: savedOrder.pharmacyId || null,
                recipientRole: 'USER',
                orderId: savedOrder._id,
                type: 'order',
                message: `Your order for ${itemsWithPrices.map(i => i.medicineName).join(', ')} is awaiting payment! Order ID: ${savedOrder._id}`
            }).save();

            // --- REAL-TIME NOTIFICATION (scoped per pharmacy) ---
            if (global.io) {
                global.io.to(String(userId)).emit('notification', notif);
            }
            emitToPharmacyAdmins(savedOrder.pharmacyId, 'order_created', savedOrder);

            if (trace) await this.langfuse.flushAsync();
            return { success: true, orderId: savedOrder._id, order: savedOrder, message: "Order placed successfully." };
        } catch (error) {
            if (trace) {
                trace.update({ statusMessage: error.message, metadata: { error: true } });
                await this.langfuse.flushAsync();
            }
            console.error("OrderPlacementAgent Error:", error);
            return { success: false, error: error.message };
        }
    }

    async finalizeOrder(orderId, parentTrace = null, sessionId = null) {
        const trace = parentTrace || (this.langfuse ? this.langfuse.trace({
            name: "order-finalization",
            userId: orderId.toString(), // Usually order IDs aren't user IDs but good fallback
            sessionId: sessionId || "untracked-session",
            metadata: { orderId: orderId.toString() }
        }) : null);

        try {
            const order = await Order.findById(orderId).populate('items.medicineId');
            if (!order) throw new Error("Order not found");

            // Idempotency guard: never deduct stock twice if already finalized
            if (isStockCurrentlyDeducted(order)) {
                return { success: true, alreadyFinalized: true };
            }

            // 1. AI PREDICTION: Estimated End Date
            const prompt = `Based on these medications and current date (${new Date().toISOString()}), 
            predict the SINGLE date when the user will run out of ALL these items. 
            Return ONLY the ISO date string.
            Items: ${JSON.stringify(order.items)}`;

            const generation = trace ? trace.generation({
                name: "FinalEndDatePrediction",
                model: this.geminiModel ? "gemini-2.5-flash" : "llama-3.3-70b-versatile",
                input: prompt
            }) : null;

            let estimatedEndDate = null;

            // 1. Try Primary: Groq LPU (Ultra-fast response)
            if (this.groq) {
                const groqModels = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"];
                for (const gm of groqModels) {
                    try {
                        const comp = await this.groq.chat.completions.create({
                            messages: [{ role: "user", content: prompt }],
                            model: gm,
                            temperature: 0
                        });
                        const isoMatch = (comp.choices[0].message.content || '').match(/\d{4}-\d{2}-\d{2}/);
                        const parsedDate = isoMatch ? new Date(isoMatch[0]) : null;
                        if (parsedDate && !isNaN(parsedDate.getTime()) && parsedDate > new Date()) {
                            estimatedEndDate = parsedDate;
                            break;
                        }
                    } catch (groqErr) {
                        // Cascade to next model
                    }
                }
            }

            // 2. Secondary: Gemini 3.8 / 2.5 Flash Fallback
            if ((!estimatedEndDate || isNaN(estimatedEndDate.getTime())) && this.geminiModel) {
                try {
                    const result = await this.geminiModel.generateContent(prompt);
                    estimatedEndDate = new Date(result.response.text().trim());
                } catch (e) {
                    console.warn("Gemini 3.8 Finalize Notice:", e.message);
                    if (this.geminiBackupModel) {
                        try {
                            const res2 = await this.geminiBackupModel.generateContent(prompt);
                            estimatedEndDate = new Date(res2.response.text().trim());
                        } catch (backupErr) {
                            console.warn("Gemini 2.5 Finalize Backup Failed:", backupErr.message);
                        }
                    }
                }
            }

            if (!estimatedEndDate || isNaN(estimatedEndDate.getTime())) {
                estimatedEndDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
            }

            if (generation) generation.end({ output: estimatedEndDate.toISOString() });

            // 2A. Re-verify prescription validity & quota BEFORE deducting stock (prevents concurrent pending order race)
            for (const item of order.items) {
                const med = item.medicineId;
                const qty = Number(item.quantity || 1);
                if (med && med.prescriptionRequired) {
                    const preCheck = await resolvePrescriptionForMedicine(order.userId, med, new Date(), qty);
                    if (preCheck.state !== 'VALID') {
                        if (preCheck.state === 'QUOTA_EXCEEDED') {
                            throw new Error(`Prescription quota exceeded for ${med.name}: only ${preCheck.remainingQty} of ${preCheck.prescribedQty} prescribed units remain.`);
                        }
                        if (preCheck.state === 'EXPIRED') {
                            throw new Error(`Your prescription for ${med.name} has expired. Please upload a recent valid prescription.`);
                        }
                        if (preCheck.state === 'ALREADY_USED') {
                            throw new Error(`Your prescription quota for ${med.name} has already been used by another completed order.`);
                        }
                        throw new Error(`A valid verified prescription is required for ${med.name}.`);
                    }
                }
            }

            // 2B. ATOMIC STOCK DEDUCTION (with rollback on multi-item partial failure) & PRESCRIPTION USAGE
            const { deductedItems } = await deductOrderStockAtomic(
                order,
                'OrderPlacementAgent',
                'Payment confirmed; inventory stock deducted and prescription usage updated.',
                'ORDER_CONFIRMED_AND_STOCK_REDUCED'
            );

            order.estimatedEndDate = estimatedEndDate;
            order.status = 'CONFIRMED'; // Move to CONFIRMED after success
            await order.save();

            for (const { med, qty } of deductedItems) {
                // Update Per-Medicine Quota Ledger & Prescription Usage
                if (med.prescriptionRequired) {
                    const prescRes = await resolvePrescriptionForMedicine(order.userId, med, new Date(), qty);
                    const presc = prescRes.state === 'VALID' ? prescRes.prescription : null;
                    if (presc) {
                        presc.usedCount = (presc.usedCount || 0) + qty;
                        if (Array.isArray(presc.dispensingLedger) && presc.dispensingLedger.length > 0) {
                            const row = findMatchingLedgerEntry(presc, med);
                            if (row) {
                                row.dispensedQty = (row.dispensedQty || 0) + qty;
                                row.remainingQty = Math.max(0, Number(row.remainingQty ?? row.prescribedQty ?? qty) - qty);
                                presc.markModified('dispensingLedger');
                            }
                            if (!presc.isReusable) {
                                presc.isUsed = presc.dispensingLedger.every(r => Number(r.remainingQty || 0) <= 0);
                            }
                        } else if (!presc.isReusable) {
                            presc.isUsed = true;
                        }
                        await presc.save();
                    }
                }
            }

            // 3. TRIGGER N8N FULFILLMENT WEBHOOK
            const user = await User.findById(order.userId);
            if (process.env.N8N_ORDER_WEBHOOK_URL) {
                axios.post(process.env.N8N_ORDER_WEBHOOK_URL, {
                    orderId: order._id,
                    userId: order.userId,
                    phone: user.phone,
                    status: 'FULFILLMENT_REQUESTED'
                }).catch(err => console.error("n8n Order Trigger Failed:", err.message));
            }

            // 4. NOTIFICATIONS & POST-ORDER ANALYSIS
            const medicineNames = order.items.map(i => i.medicineId.name).join(', ');

            // Trigger Predictive Refill Analysis immediately to update their health dashboard
            const PredictiveRefillAgent = require('./PredictiveRefillAgent');
            await PredictiveRefillAgent.analyzeAndAlert(order.userId, trace, sessionId);

            // For User (Confirmation & Predicted Outcome)
            const userNotif = await new Notification({
                userId: order.userId,
                type: 'payment',
                recipientRole: 'USER',
                orderId: order._id,
                message: `Payment Successful! Your order for ${medicineNames} has been confirmed and is being prepared for delivery (30-45 mins).`
            }).save();

            // For Admin (New Paid Order Alert — scoped per pharmacy)
            const adminNotif = await new Notification({
                pharmacyId: order.pharmacyId || null,
                recipientRole: 'ADMIN',
                type: 'order',
                orderId: order._id,
                message: `New Paid Order! Order #${order._id.toString().slice(-6)} for ${medicineNames} (User: ${user?.name || 'Patient'}) requires fulfillment.`
            }).save();

            // --- REAL-TIME BROADCAST ---
            if (global.io) {
                global.io.to(String(order.userId)).emit('notification', userNotif);
            }
            emitToPharmacyAdmins(order.pharmacyId, 'notification', adminNotif);
            emitToPharmacyAdmins(order.pharmacyId, 'order_confirmed', order);
            emitToPharmacyAdmins(order.pharmacyId, 'order_updated_admin', order);

            if (trace) await this.langfuse.flushAsync();
            return { success: true };
        } catch (error) {
            if (trace) {
                trace.update({ statusMessage: error.message, metadata: { error: true } });
                await this.langfuse.flushAsync();
            }
            console.error("finalizeOrder Error:", error);
            return { success: false, error: error.message };
        }
    }
}

module.exports = new OrderPlacementAgent();
