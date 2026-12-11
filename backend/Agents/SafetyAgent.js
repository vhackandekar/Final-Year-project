const Medicine = require('../schema/Medicine');
const Prescription = require('../schema/Prescription');
const Pharmacy = require('../schema/Pharmacy');
const Order = require('../schema/Order');
const SystemConfig = require('../schema/SystemConfig');
const Rules = require('../config/Rules');
const { DRUG_INTERACTIONS } = require('../data/clinicalKnowledge');
const { findInStockAlternatives, recordAuditLog } = require('../utils/geoHelper');
const { resolvePrescriptionForMedicine } = require('../utils/prescriptionMatcher');

class SafetyAgent {
    /**
     * Check drug-drug interactions across requested items and patient's active recent orders (FR19).
     */
    async checkDrugInteractions(userId, candidateMedicineNames) {
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const recentOrders = await Order.find({
            userId,
            status: { $nin: ['CANCELLED', 'REJECTED'] },
            createdAt: { $gte: thirtyDaysAgo }
        }).populate('items.medicineId', 'name genericName').lean();

        const activeMedNames = [];
        for (const o of recentOrders) {
            for (const it of (o.items || [])) {
                const nm = it.medicineName || it.medicineId?.name;
                if (nm) activeMedNames.push(nm);
            }
        }

        const allNames = [...new Set([...candidateMedicineNames, ...activeMedNames].map(n => String(n).toLowerCase()))];
        const findings = [];

        for (const rule of DRUG_INTERACTIONS) {
            const [d1, d2] = rule.drugs;
            const hasD1 = allNames.some(n => n.includes(d1));
            const hasD2 = allNames.some(n => n.includes(d2));
            if (hasD1 && hasD2) {
                findings.push({
                    pair: rule.drugs,
                    severity: rule.severity,
                    risk: rule.risk,
                    recommendation: rule.recommendation
                });
            }
        }

        return findings;
    }

    /**
     * Unified Safety Gate (FR17, FR18, FR19, FR20, FR21, FR24, FR36, FR37).
     * Runs on every order & refill, regardless of pharmacy.
     */
    async validateOrder(userId, items, options = {}, legacySessionId = null) {
        // Support both validateOrder(userId, items, { pharmacyId, userLocation, parentTrace, sessionId })
        // and legacy validateOrder(userId, items, trace, sessionId)
        const isLegacyTrace = options && typeof options.span === 'function';
        const pharmacyId = isLegacyTrace ? null : (options.pharmacyId || null);
        const userLocation = isLegacyTrace ? null : (options.userLocation || null);
        const parentTrace = isLegacyTrace ? options : (options.parentTrace || null);
        const sessionId = isLegacyTrace ? legacySessionId : (options.sessionId || null);

        const span = parentTrace ? parentTrace.span({
            name: "Safety-Validation-Agent",
            input: { items, userId, pharmacyId },
            metadata: { sessionId }
        }) : null;

        const config = await SystemConfig.findOne({ key: 'GLOBAL' }).lean();
        const pharmacy = pharmacyId ? await Pharmacy.findById(pharmacyId).lean() : null;

        const results = [];
        const decisionTrace = [];
        let isApproved = true;
        const reasons = [];
        const warnings = [];
        const alternativesSuggested = [];
        const resolvedMedNames = [];

        for (const item of items) {
            if (!item || (!item.medicine_name && !item.medicineId && !item.name)) {
                continue;
            }
            const rawName = (item.medicine_name || item.name || '').trim();
            const qty = Number(item.quantity || 1);

            let medicine = null;
            if (item.medicineId) {
                medicine = await Medicine.findById(item.medicineId);
                if (medicine && pharmacyId && String(medicine.pharmacyId) !== String(pharmacyId)) {
                    const esc = medicine.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    medicine = await Medicine.findOne({ pharmacyId, name: { $regex: new RegExp(`^${esc}$`, 'i') } });
                }
            }

            if (!medicine && rawName) {
                const escapedName = rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const firstWord = rawName.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const scope = pharmacyId ? { pharmacyId } : {};

                medicine = await Medicine.findOne({ ...scope, name: { $regex: new RegExp(`^${escapedName}$`, 'i') } });
                if (!medicine) medicine = await Medicine.findOne({ ...scope, name: { $regex: new RegExp(`\\b${escapedName}\\b`, 'i') } });
                if (!medicine && firstWord.length >= 3) medicine = await Medicine.findOne({ ...scope, name: { $regex: new RegExp(`\\b${firstWord}\\b`, 'i') } });
            }

            if (!medicine) {
                isApproved = false;
                const msg = `Medicine "${rawName || 'Unknown'}" not found in ${pharmacy ? pharmacy.name : 'connected pharmacy'} inventory.`;
                reasons.push(msg);
                results.push({ medicine_name: rawName, status: 'REJECTED', reason: 'NOT_FOUND' });
                decisionTrace.push({ step: 'INVENTORY_LOOKUP', status: 'REJECTED', reason: msg, actor: 'SafetyAgent', timestamp: new Date() });
                continue;
            }

            resolvedMedNames.push(medicine.name);

            // 1. Expiry Check (FR30)
            if (medicine.expiryDate && new Date(medicine.expiryDate) <= new Date()) {
                isApproved = false;
                const msg = `${medicine.name} batch at ${pharmacy?.name || 'pharmacy'} is expired (${new Date(medicine.expiryDate).toLocaleDateString()}).`;
                reasons.push(msg);
                results.push({ medicine_name: medicine.name, status: 'REJECTED', reason: 'EXPIRED_STOCK' });
                decisionTrace.push({ step: 'EXPIRY_CHECK', status: 'REJECTED', reason: msg, actor: 'SafetyAgent', timestamp: new Date() });
                continue;
            }

            // 2. Stock Check + Alternative Suggestions (FR21, FR24)
            if (medicine.stock < qty) {
                isApproved = false;
                const alts = await findInStockAlternatives(medicine.name, userLocation);
                if (alts.length > 0) alternativesSuggested.push({ forMedicine: medicine.name, alternatives: alts });
                const altNames = alts.map(a => `${a.name} (₹${a.price} at ${a.pharmacyName})`).join(', ');
                const msg = `Insufficient stock for ${medicine.name} (available: ${medicine.stock}, requested: ${qty}).${altNames ? ` Available alternatives: ${altNames}` : ''}`;
                reasons.push(msg);
                results.push({ medicine_name: medicine.name, status: 'REJECTED', reason: 'LOW_STOCK', alternatives: alts });
                decisionTrace.push({ step: 'STOCK_CHECK', status: 'REJECTED', reason: msg, actor: 'SafetyAgent', timestamp: new Date(), metadata: { stock: medicine.stock, requested: qty, alternatives: alts } });
                continue;
            }
            decisionTrace.push({ step: 'STOCK_CHECK', status: 'PASSED', reason: `In stock (${medicine.stock} available for ${qty} requested)`, actor: 'SafetyAgent', timestamp: new Date() });

            // 3. Pharmacy-Defined Rules & Max Quantity Checks (FR18)
            const maxDoloLimit = medicine.name.toLowerCase().includes('dolo 650')
                ? Rules.CLINICAL_SAFETY_PROTOCOLS.MAX_DOLO_650_QTY
                : null;
            const pharmacyMaxLimit = medicine.prescriptionRequired
                ? (pharmacy?.rules?.maxControlledQtyPerOrder || 5)
                : (pharmacy?.rules?.maxOtcQtyPerOrder || config?.maxOtcQtyDefault || 10);
            const effectiveMaxQty = Math.min(
                medicine.maxOrderQty || Infinity,
                maxDoloLimit || Infinity,
                pharmacyMaxLimit
            );

            if (qty > effectiveMaxQty) {
                isApproved = false;
                const msg = `Pharmacy safety rule violation: Maximum allowed quantity for ${medicine.name} per order is ${effectiveMaxQty} (requested: ${qty}).`;
                reasons.push(msg);
                results.push({ medicine_name: medicine.name, status: 'REJECTED', reason: 'PHARMACY_RULE_MAX_QTY' });
                decisionTrace.push({ step: 'PHARMACY_RULES_CHECK', status: 'REJECTED', reason: msg, actor: 'SafetyAgent', timestamp: new Date(), metadata: { effectiveMaxQty, requested: qty } });
                continue;
            }
            decisionTrace.push({ step: 'PHARMACY_RULES_CHECK', status: 'PASSED', reason: `Quantity ${qty} within pharmacy limit (${effectiveMaxQty})`, actor: 'SafetyAgent', timestamp: new Date() });

            // 4. Prescription Requirement Check (FR17 + Pharmacy Rx threshold + Per-Medicine Quota Ledger)
            const qtyTriggersRx = pharmacy?.rules?.requirePrescriptionAboveQty && qty > pharmacy.rules.requirePrescriptionAboveQty;
            if (medicine.prescriptionRequired || qtyTriggersRx) {
                const now = new Date();
                const prescResolution = await resolvePrescriptionForMedicine(userId, medicine, now, qty);

                if (prescResolution.state !== 'VALID') {
                    isApproved = false;
                    let msg = '';
                    let code = 'PRESCRIPTION_MISSING_OR_USED';

                    if (prescResolution.state === 'QUOTA_EXCEEDED') {
                        code = 'PRESCRIPTION_QUOTA_EXCEEDED';
                        msg = `Prescription quota exceeded for ${medicine.name}: only ${prescResolution.remainingQty} of ${prescResolution.prescribedQty} prescribed units remain (requested: ${qty}).`;
                    } else if (prescResolution.state === 'PENDING_REVIEW') {
                        code = 'PRESCRIPTION_PENDING_REVIEW';
                        msg = `Your prescription for ${medicine.name} is currently awaiting manual pharmacist review (${prescResolution.prescription.extractedData?.validationNotes || 'Verification in progress'}). You will be notified once approved.`;
                    } else if (prescResolution.state === 'EXPIRED') {
                        const dt = prescResolution.prescription?.validTill || prescResolution.prescription?.extractedData?.issuedDate;
                        msg = `Your prescription for ${medicine.name} has expired${dt ? ` (${new Date(dt).toLocaleDateString('en-IN')})` : ''}. Please upload a new recent prescription.`;
                    } else if (prescResolution.state === 'ALREADY_USED') {
                        msg = `All prescribed units for ${medicine.name} on your previous prescription have already been dispensed. Please upload a new prescription.`;
                    } else if (prescResolution.state === 'REJECTED_MATCH') {
                        msg = `Your previous prescription upload for ${medicine.name} was rejected (${prescResolution.prescription?.rejectionReason || prescResolution.prescription?.extractedData?.validationNotes || 'Validation failed'}). Please upload a clear valid prescription.`;
                    } else if (qtyTriggersRx && !medicine.prescriptionRequired) {
                        msg = `Pharmacy rule requires a verified prescription for ordering more than ${pharmacy.rules.requirePrescriptionAboveQty} units of ${medicine.name}.`;
                    } else {
                        const otherMeds = prescResolution.coveredByOtherPresc?.extractedData?.detectedMedicines?.filter(Boolean);
                        msg = otherMeds?.length
                            ? `A valid, verified prescription is required for ${medicine.name} (your latest verified prescription only covers: ${otherMeds.join(', ')}).`
                            : `A valid, verified prescription is required for ${medicine.name}.`;
                    }

                    reasons.push(msg);
                    results.push({ medicine_name: medicine.name, status: 'REJECTED', reason: code });
                    decisionTrace.push({ step: 'PRESCRIPTION_CHECK', status: 'REJECTED', reason: msg, actor: 'SafetyAgent', timestamp: new Date() });
                    continue;
                }
                const validPrescription = prescResolution.prescription;
                const quotaNote = prescResolution.ledgerEntry
                    ? ` (quota left: ${prescResolution.ledgerEntry.remainingQty}/${prescResolution.ledgerEntry.prescribedQty})`
                    : '';
                decisionTrace.push({ step: 'PRESCRIPTION_CHECK', status: 'PASSED', reason: `Verified prescription #${validPrescription._id.toString().slice(-6)} active${quotaNote}`, actor: 'SafetyAgent', timestamp: new Date() });
            } else {
                decisionTrace.push({ step: 'PRESCRIPTION_CHECK', status: 'PASSED', reason: 'OTC medicine; no prescription required', actor: 'SafetyAgent', timestamp: new Date() });
            }

            results.push({ medicine_name: medicine.name, status: 'APPROVED', medicineId: medicine._id });
        }

        // 5. Drug-Drug Interaction Gate (FR19)
        const interactions = await this.checkDrugInteractions(userId, resolvedMedNames);
        if (interactions.length > 0) {
            const highRisk = interactions.filter(i => i.severity === 'HIGH');
            const blockHigh = config?.blockHighSeverityInteractions !== false;

            if (highRisk.length > 0 && blockHigh) {
                isApproved = false;
                for (const hi of highRisk) {
                    const msg = `⚠️ High-Risk Drug Interaction (${hi.pair.join(' + ')}): ${hi.risk} ${hi.recommendation}`;
                    reasons.push(msg);
                    decisionTrace.push({ step: 'DRUG_INTERACTION_CHECK', status: 'REJECTED', reason: msg, actor: 'SafetyAgent', timestamp: new Date(), metadata: hi });
                }
            } else {
                for (const inter of interactions) {
                    const msg = `⚠️ Drug Interaction Warning (${inter.pair.join(' + ')}, ${inter.severity}): ${inter.risk}`;
                    warnings.push(msg);
                    decisionTrace.push({ step: 'DRUG_INTERACTION_CHECK', status: 'FLAGGED', reason: msg, actor: 'SafetyAgent', timestamp: new Date(), metadata: inter });
                }
            }
        } else {
            decisionTrace.push({ step: 'DRUG_INTERACTION_CHECK', status: 'PASSED', reason: 'No drug-drug interactions detected against current items or active 30-day orders.', actor: 'SafetyAgent', timestamp: new Date() });
        }

        const finalResult = {
            isApproved,
            reasons,
            warnings,
            interactions,
            alternativesSuggested,
            details: results,
            decisionTrace
        };

        // FR36: Log every safety gate decision
        await recordAuditLog({
            actorId: userId,
            actorRole: 'SYSTEM',
            pharmacyId,
            gateName: 'SAFETY_GATE',
            targetType: 'ORDER',
            action: isApproved ? 'APPROVED' : 'REJECTED',
            reason: isApproved ? (warnings.length ? warnings.join('; ') : 'All safety gates passed') : reasons.join('; '),
            details: { items: resolvedMedNames, interactions, details: results }
        });

        if (span) span.end({ output: finalResult });
        return finalResult;
    }
}

module.exports = new SafetyAgent();
