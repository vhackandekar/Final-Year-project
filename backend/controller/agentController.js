const ConversationalAgent = require('../Agents/ConversationalAgent');
const SafetyAgent = require('../Agents/SafetyAgent');
const OrderPlacementAgent = require('../Agents/OrderPlacementAgent');
const PrescriptionAgent = require('../Agents/PrescriptionAgent');
const Order = require('../schema/Order');
const Medicine = require('../schema/Medicine');
const Prescription = require('../schema/Prescription');
const Cart = require('../schema/Cart');
const User = require('../schema/User');
const OrderConfirmation = require('../schema/OrderConfirmation');
const AgentLog = require('../schema/AgentLog');
const Notification = require('../schema/Notification');
const StockAlert = require('../schema/StockAlert');
const Pharmacy = require('../schema/Pharmacy');
const langfuse = require('../utils/langfuseClient');
const { uploadPrescriptionImage } = require('../utils/cloudinary');
const {
    calculateDistanceKm,
    findNearbyHealthcareFacilities,
    rankPharmaciesForItems,
    findInStockAlternatives,
    resolveUserCoordinates,
    recordAuditLog,
    emitToPharmacyAdmins
} = require('../utils/geoHelper');
const { searchLocationsOnline } = require('../utils/webSearchHelper');
const {
    medicineMatchesCandidate,
    computeFileHash,
    inspectDuplicateImageHash,
    buildPrescriptionChecklistPayload
} = require('../utils/prescriptionMatcher');
const { getProductFormPromptMeta } = require('../utils/productFormHelper');
const fs = require('fs');

function clearOrderUiPrompts(agentResult) {
    if (!agentResult) return;
    agentResult.requiresDosage = false;
    delete agentResult.dosageOptions;
    delete agentResult.rankedPharmacies;
    delete agentResult.mapData;
}

/**
 * Deterministically extract unit quantity and dosage schedule from a user reply,
 * ignoring medicine strength numbers like "Dolo 650" or "500mg".
 */
function extractOrderSlotsFromText(text, knownMedNames = [], awaitingField = null) {
    const raw = String(text || '').trim();
    if (!raw) return { quantity: null, dosage: '' };

    // Remove matched medicine names & dosage strengths so strength digits aren't mistaken for quantities
    let cleaned = raw;
    for (const nm of knownMedNames) {
        if (!nm) continue;
        cleaned = cleaned.replace(new RegExp(nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
    }
    cleaned = cleaned.replace(/\b\d+(?:\.\d+)?\s*(?:mg|ml|mcg|g|iu)\b/gi, ' ');

    // Remove dosage frequency patterns before reading standalone unit counts
    const dosageRegex = /(?:1-0-1|1-1-1|0-0-1|1-0-0|\b(?:od|bd|tds|bid|tid|qid)\b|\d+(?:\s*-\s*\d+)?\s*(?:tablet|tablets|tab|tabs|capsule|capsules|cap|caps|drop|drops|ml|puff|puffs|goli|golya)?\s*(?:per\s*day|\/\s*day|a\s*day|times?\s*(?:a\s*)?day|daily)|apply\s+(?:thinly\s+)?(?:once|twice|thrice|\d+\s*times?)|twice\s*(?:a\s*day|daily)?|thrice\s*(?:a\s*day|daily)?|once\s*(?:a\s*day|daily)?|morning\s*(?:and|&)\s*(?:evening|night)|before\s*bed|after\s*food|before\s*food|as\s*(?:prescribed|directed))/i;
    const dosageMatch = cleaned.match(dosageRegex);
    let dosage = dosageMatch ? dosageMatch[0].trim() : '';

    const forQty = cleaned.replace(dosageRegex, ' ');
    const unitQtyMatch = forQty.match(/\b(\d+)\s*(?:tablet|tablets|tab|tabs|capsule|capsules|cap|caps|unit|units|goli|golya|strip|strips|bottle|bottles|tube|tubes|vial|vials|inhaler|inhalers|pack|packs)\b/i);
    let quantity = unitQtyMatch ? parseInt(unitQtyMatch[1], 10) : null;
    if (!quantity && (awaitingField === 'quantity' || awaitingField === 'quantity_and_dosage')) {
        const bareNum = forQty.match(/^\s*(\d+)\s*$/);
        if (bareNum) quantity = parseInt(bareNum[1], 10);
    }
    if (quantity !== null && quantity <= 0) quantity = null;

    if (!dosage && awaitingField === 'dosage') {
        const stripped = raw.replace(/^my dosage is:\s*/i, '').trim();
        if (stripped && !/^\d+$/.test(stripped)) {
            dosage = stripped;
        }
    }

    return { quantity, dosage };
}

function buildMissingOrderQuestion(items, lang = 'English', availableMedicines = []) {
    const names = items.map(i => i.medicine_name).filter(Boolean).join(', ') || 'your medicine';
    const missingMed = items.some(i => !i.medicine_name);
    const missingQty = items.some(i => !i.quantity || Number(i.quantity) <= 0);
    const missingDosage = items.some(i => !String(i.dosage || '').trim());
    const lowerLang = String(lang || '').toLowerCase();

    const firstName = items[0]?.medicine_name || '';
    const matchedMedDoc = Array.isArray(availableMedicines)
        ? availableMedicines.find(m => m?.name && firstName && m.name.toLowerCase() === firstName.toLowerCase())
        : null;
    const formMeta = getProductFormPromptMeta(firstName, matchedMedDoc?.unitType || '', lang);

    if (missingMed) {
        return lowerLang.includes('marathi')
            ? 'तुम्हाला कोणते औषध (medicine) आणि किती युनिट ऑर्डर करायचे आहेत?'
            : (lowerLang.includes('hindi')
                ? 'आपको कौन सी दवा और कितनी यूनिट ऑर्डर करनी है?'
                : 'Which medicine would you like to order, how many units, and what is your dosage?');
    }

    if (lowerLang.includes('marathi')) {
        if (missingQty && missingDosage) {
            return `हो नक्की! **${names}** साठी ऑर्डर पुढे नेण्यापूर्वी कृपया 2 गोष्टी सांगा:\n1) तुम्हाला **किती ${formMeta.qtyLabel}** हव्या आहेत?\n2) तुमचा **वापर / डोस** काय आहे? (उदा. ${formMeta.dosageExample})`;
        }
        if (missingQty) {
            return `**${names}** च्या **किती ${formMeta.qtyLabel}** ऑर्डर करायच्या आहेत?`;
        }
        return `समजले — **${items[0].quantity}x ${names}**. ऑर्डर पूर्ण करण्यापूर्वी कृपया तुमचा **वापर / डोस** सांगा (उदा. ${formMeta.dosageExample}).`;
    }

    if (lowerLang.includes('hindi')) {
        if (missingQty && missingDosage) {
            return `बिल्कुल! **${names}** का ऑर्डर आगे बढ़ाने से पहले कृपया बताएं:\n1) आपको **कितनी ${formMeta.qtyLabel}** चाहिए?\n2) आपकी **खुराक / उपयोग विधि** क्या है? (जैसे: ${formMeta.dosageExample})`;
        }
        if (missingQty) {
            return `आपको **${names}** की **कितनी ${formMeta.qtyLabel}** ऑर्डर करनी हैं?`;
        }
        return `ठीक है — **${items[0].quantity}x ${names}**। ऑर्डर पूरा करने से पहले कृपया अपनी **खुराक / उपयोग विधि** बताएं (जैसे: ${formMeta.dosageExample})।`;
    }

    if (missingQty && missingDosage) {
        return `Sure, I can help you order **${names}**. Before I check pharmacy stock and place your order, please tell me:\n1) **How many ${formMeta.qtyLabel}** would you like?\n2) What is your **dosage / usage schedule** (for example: ${formMeta.dosageExample})?`;
    }
    if (missingQty) {
        return `How many **${formMeta.qtyLabel} of ${names}** would you like to order?`;
    }
    return `Got it — **${items[0].quantity}x ${names}**. Before we check Kopargaon pharmacy stock and continue, what is your **dosage / usage schedule** (for example: ${formMeta.dosageExample})?`;
}

async function persistAgentLog({ userId, sessionId = null, userMessage, agentResult, workflowStatus, relatedOrderId = null }) {
    try {
        await new AgentLog({
            userId,
            sessionId: sessionId || null,
            agentName: 'ConversationalAgent',
            userMessage,
            agentResponse: agentResult?.answer || '',
            intent: agentResult?.intent || 'GENERAL_QUERY',
            detectedLanguage: agentResult?.detectedLanguage || null,
            severity: agentResult?.severity || null,
            confidence: agentResult?.confidence || 0.9,
            workflowStatus,
            action: agentResult?.intent,
            decision: agentResult?.thought_process || '',
            relatedOrderId
        }).save();
    } catch (e) {
        console.error('[AGENT_LOG_ERR]', e.message);
    }
}

/**
 * Helper: Finalize pharmacy choice and create the PENDING order ready for checkout (FR23, FR25, FR26).
 */
async function createOrderForChosenPharmacy({
    userId,
    chosenPharmObj,
    itemsInput,
    topStandardPharmacyId,
    rankingException,
    safetyDecisionTrace = [],
    safetyWarnings = [],
    isRefillOrder = false,
    trace = null,
    sessionId = null
}) {
    const finalItems = [];
    let totalAmount = 0;

    for (const pi of chosenPharmObj.items) {
        const matchInput = itemsInput.find(x => (x.medicine_name || x.name || '').toLowerCase() === pi.medicine_name.toLowerCase()) || {};
        finalItems.push({
            medicineId: pi.medicineId,
            medicine_name: pi.medicine_name,
            quantity: pi.quantity,
            dosage: matchInput.dosage || matchInput.dosagePerDay || pi.dosage || 'As prescribed',
            price: pi.price
        });
        totalAmount += pi.price * pi.quantity;
    }

    const wasTopRanked = !topStandardPharmacyId || String(chosenPharmObj.pharmacyId) === String(topStandardPharmacyId);
    const exceptionReason = rankingException?.reason || (!wasTopRanked ? 'Patient selected non-top-ranked pharmacy from list' : '');
    const pharmacySelectionLog = {
        selectedPharmacyId: chosenPharmObj.pharmacyId,
        selectedPharmacyName: chosenPharmObj.name,
        topRankedPharmacyId: topStandardPharmacyId || chosenPharmObj.pharmacyId,
        wasTopRanked,
        rankingExceptionReason: exceptionReason,
        distanceKm: chosenPharmObj.distanceKm
    };

    const selectionTraceEntry = {
        step: 'PHARMACY_SELECTION',
        status: wasTopRanked && !rankingException ? 'STANDARD_RANKING' : 'RANKING_EXCEPTION',
        reason: exceptionReason || `Patient confirmed pharmacy ${chosenPharmObj.name} (${chosenPharmObj.distanceKm} km, ★${chosenPharmObj.rating})`,
        actor: `USER:${userId}`,
        timestamp: new Date()
    };

    await recordAuditLog({
        actorId: userId,
        actorRole: 'USER',
        pharmacyId: chosenPharmObj.pharmacyId,
        gateName: wasTopRanked && !rankingException ? 'PHARMACY_SELECTION' : 'RANKING_EXCEPTION',
        targetType: 'PHARMACY',
        targetId: chosenPharmObj.pharmacyId,
        action: wasTopRanked && !rankingException ? 'SELECTED' : 'EXCEPTION_LOGGED',
        reason: selectionTraceEntry.reason,
        details: pharmacySelectionLog
    });

    const orderResult = await OrderPlacementAgent.processOrder(
        userId,
        finalItems,
        totalAmount,
        trace,
        sessionId,
        {
            pharmacyId: chosenPharmObj.pharmacyId,
            pharmacySelectionLog,
            decisionTrace: [...safetyDecisionTrace, selectionTraceEntry],
            isRefillOrder
        }
    );

    if (!orderResult.success) {
        return { success: false, error: orderResult.error };
    }

    const finalOrder = orderResult.order;
    const resolvedFinalAmount = finalOrder.totalAmount > 0 ? finalOrder.totalAmount : totalAmount;

    const orderPayload = {
        ...finalOrder.toObject(),
        _id: finalOrder._id.toString(),
        totalAmount: resolvedFinalAmount,
        total_price: resolvedFinalAmount,
        amount: resolvedFinalAmount,
        price: resolvedFinalAmount,
        pendingOrderData: {
            items: finalOrder.items,
            totalAmount: resolvedFinalAmount
        }
    };

    let answerText = `✅ **Pharmacy Confirmed:** ${chosenPharmObj.name} (${chosenPharmObj.distanceKm} km away · ⭐ ${chosenPharmObj.rating})\n`;
    answerText += finalItems.map(i => `• ${i.quantity}x ${i.medicine_name} (${i.dosage}) — ₹${i.price * i.quantity}`).join('\n');
    if (safetyWarnings?.length) {
        answerText += `\n\n${safetyWarnings.join('\n')}`;
    }
    answerText += `\n\nTotal is **₹${resolvedFinalAmount}**. Please click **Secure Checkout** below to complete your order.`;

    return {
        success: true,
        orderPayload,
        agentResponse: {
            intent: 'PROCESS_PAYMENT',
            answer: answerText,
            items: finalItems,
            total_price: resolvedFinalAmount,
            totalAmount: resolvedFinalAmount,
            amount: resolvedFinalAmount,
            price: resolvedFinalAmount,
            selectedPharmacyId: String(chosenPharmObj.pharmacyId),
            pharmacyName: chosenPharmObj.name,
            decisionTrace: finalOrder.decisionTrace,
            warnings: safetyWarnings || [],
            order: orderPayload
        }
    };
}

/**
 * Helper: Parse natural language pharmacy selection when user replies via text/voice.
 */
function matchPharmacyChoiceFromText(userMessage, rankedPharmacies) {
    const msg = (userMessage || '').toLowerCase().trim();
    if (!msg || !rankedPharmacies?.length) return null;

    // Never treat a new medicine/order/dosage message as a pharmacy choice
    if (/(buy|order|refill|pahije|chahiye|tablet|tablets|goli|golya|capsule|per day|paracetamol|dolo|ibuprofen|amoxicillin|metformin|warfarin|aspirin|ondansetron|omeprazole|pantoprazole|cetirizine|azithromycin|lisinopril)/i.test(msg)) {
        return null;
    }

    // 1. Cheapest / highest-rated / 24x7 / auto-select exception requests
    if (/(cheapest|lowest price|least price|सस्ता|स्वस्त)/i.test(msg)) {
        const cheapest = [...rankedPharmacies].sort((a, b) => a.totalPrice - b.totalPrice)[0];
        return {
            pharmacy: cheapest,
            rankingException: { mode: 'CHEAPEST_FIRST', reason: 'Patient requested lowest-price pharmacy' }
        };
    }
    if (/(highest rated|best rating|top rated)/i.test(msg)) {
        const rated = [...rankedPharmacies].sort((a, b) => b.rating - a.rating)[0];
        return {
            pharmacy: rated,
            rankingException: { mode: 'HIGHEST_RATED', reason: 'Patient requested highest-rated pharmacy' }
        };
    }
    if (/(24x7|24\*7|night|open now)/i.test(msg)) {
        const open24 = [...rankedPharmacies].sort((a, b) => (b.isOpen24x7 ? 1 : 0) - (a.isOpen24x7 ? 1 : 0))[0];
        return {
            pharmacy: open24,
            rankingException: { mode: 'OPEN_24X7', reason: 'Patient requested 24x7 pharmacy' }
        };
    }
    if (/^(auto\s*select|auto)$/i.test(msg)) {
        return {
            pharmacy: rankedPharmacies[0],
            rankingException: null
        };
    }

    // 2. Explicit pharmacy name match
    for (const p of rankedPharmacies) {
        const firstTwoWords = p.name.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
        const firstWord = p.name.toLowerCase().split(/\s+/)[0];
        if (msg.includes(p.name.toLowerCase()) || msg.includes(firstTwoWords) || (firstWord.length >= 4 && msg.includes(firstWord))) {
            return { pharmacy: p, rankingException: null };
        }
    }

    // 3. Explicit rank / confirmation match (standalone or prefixed with #/option/pharmacy)
    const ordinals = [
        { idx: 0, re: /^(#?1|1st|first|one|best|recommended|nearest|closest|yes|ok|okay|confirm|proceed|option\s*1|pharmacy\s*1)$/i },
        { idx: 1, re: /^(#?2|2nd|second|two|option\s*2|pharmacy\s*2)$/i },
        { idx: 2, re: /^(#?3|3rd|third|three|option\s*3|pharmacy\s*3)$/i },
        { idx: 3, re: /^(#?4|4th|fourth|four|option\s*4|pharmacy\s*4)$/i }
    ];
    for (const o of ordinals) {
        if (o.re.test(msg) && rankedPharmacies[o.idx]) {
            return { pharmacy: rankedPharmacies[o.idx], rankingException: null };
        }
    }

    if (/^(हो|चालेल|ठीक है|हाँ)$/i.test(msg)) {
        return { pharmacy: rankedPharmacies[0], rankingException: null };
    }

    return null;
}

exports.chat = async (req, res) => {
    const {
        userMessage,
        userHistory,
        orderHistory,
        userLanguage,
        userCart,
        sessionId,
        userLocation,
        selectedPharmacyId,
        rankingException,
        pharmacyPreference = 'best',
        autoSelectPharmacy = false,
        prefilledItems = null
    } = req.body;
    const userId = req.user.id;

    let effectiveException = rankingException || null;
    if (!effectiveException && pharmacyPreference && pharmacyPreference !== 'best') {
        const modeMap = { price: 'CHEAPEST_FIRST', rating: 'HIGHEST_RATED', '24x7': 'OPEN_24X7' };
        if (modeMap[pharmacyPreference]) {
            effectiveException = {
                mode: modeMap[pharmacyPreference],
                reason: `Patient preference: ${pharmacyPreference}`
            };
        }
    }

    const trace = langfuse ? langfuse.trace({
        name: "agentic-pharmacy-interaction",
        userId: userId.toString(),
        sessionId: sessionId || "untracked-session",
        metadata: { userMessage, userName: req.user.name }
    }) : null;

    try {
        const user = await User.findById(userId);
        const resolvedLoc = resolveUserCoordinates(userLocation || user?.location);

        // --- PRE-CHECK: Handle active (non-expired) WAITING OrderConfirmation (dosage or pharmacy selection) ---
        const waitingConf = await OrderConfirmation.findOne({
            userId,
            status: 'WAITING',
            expiresAt: { $gt: new Date() }
        }).sort({ createdAt: -1 });

        if (waitingConf?.pendingOrderData?.awaitingPharmacySelection) {
            // Always prioritize emergency triage even mid-checkout
            const preTriage = ConversationalAgent.evaluateTriage(userMessage);
            if (!preTriage.isEmergency) {
                const rankedList = waitingConf.pendingOrderData.rankedPharmacies || [];
                let chosenObj = null;
                let appliedException = effectiveException || null;

                if (selectedPharmacyId) {
                    chosenObj = rankedList.find(p => String(p.pharmacyId) === String(selectedPharmacyId));
                } else {
                    const textMatch = matchPharmacyChoiceFromText(userMessage, rankedList);
                    if (textMatch) {
                        chosenObj = textMatch.pharmacy;
                        appliedException = textMatch.rankingException || appliedException;
                    }
                }

                if (chosenObj) {
                    const safetyCheck = await SafetyAgent.validateOrder(userId, waitingConf.pendingOrderData.items, {
                        pharmacyId: chosenObj.pharmacyId,
                        userLocation: resolvedLoc,
                        parentTrace: trace,
                        sessionId
                    });

                    if (!safetyCheck.isApproved) {
                        const errResp = {
                            intent: 'GENERAL_QUERY',
                            answer: `❌ **Order Rejected at ${chosenObj.name}:**\n- ${safetyCheck.reasons.join('\n- ')}`,
                            decisionTrace: safetyCheck.decisionTrace
                        };
                        await persistAgentLog({ userId, sessionId, userMessage, agentResult: errResp, workflowStatus: 'REJECTED_BY_SAFETY' });
                        return res.json({ agentResponse: errResp, workflowStatus: 'REJECTED_BY_SAFETY' });
                    }

                    const created = await createOrderForChosenPharmacy({
                        userId,
                        chosenPharmObj: chosenObj,
                        itemsInput: waitingConf.pendingOrderData.items,
                        topStandardPharmacyId: waitingConf.pendingOrderData.topStandardPharmacyId,
                        rankingException: appliedException,
                        safetyDecisionTrace: safetyCheck.decisionTrace,
                        safetyWarnings: safetyCheck.warnings,
                        isRefillOrder: Boolean(waitingConf.pendingOrderData.isRefillOrder),
                        trace,
                        sessionId
                    });

                    if (!created.success) {
                        const failResp = { intent: 'GENERAL_QUERY', answer: `Could not create order: ${created.error}` };
                        return res.json({ agentResponse: failResp, workflowStatus: 'FAILED_ORDER_CREATION' });
                    }

                    waitingConf.status = 'CONFIRMED';
                    await waitingConf.save();

                    await persistAgentLog({
                        userId,
                        sessionId,
                        userMessage,
                        agentResult: created.agentResponse,
                        workflowStatus: 'AWAITING_CONFIRMATION',
                        relatedOrderId: created.orderPayload._id
                    });
                    if (langfuse) langfuse.flushAsync();
                    return res.json({
                        agentResponse: created.agentResponse,
                        orderConfirmation: created.orderPayload,
                        workflowStatus: 'AWAITING_CONFIRMATION'
                    });
                }
            }
        }

        // Merge pending orderDraft across turns (medicine -> quantity -> dosage) without losing prior items
        const activeDraft = (waitingConf?.pendingOrderData?.orderDraft || waitingConf?.pendingOrderData?.awaitingDosage)
            ? waitingConf.pendingOrderData
            : null;
        let activeDraftItems = null;
        if (activeDraft) {
            const preTriage = ConversationalAgent.evaluateTriage(userMessage);
            const cleanMsg = (userMessage || '').trim();
            const isTopicSwitch = preTriage.isEmergency
                || /^(cancel|never mind|stop|forget it)\b/i.test(cleanMsg)
                || /\b(order history|my orders|my cart|show cart|view cart|nearby hospital)\b/i.test(cleanMsg);
            if (isTopicSwitch) {
                waitingConf.status = 'CANCELLED';
                await waitingConf.save();
            } else {
                activeDraftItems = activeDraft.items || [];
            }
        }

        const availableMedicines = await Medicine.find().select('name stock price prescriptionRequired dosage unitType pharmacyId genericName alternatives');
        const now = new Date();
        const userPrescriptions = await Prescription.find({
            userId,
            status: 'VERIFIED',
            validTill: { $gt: now }
        }).populate('medicineId', 'name');

        // Hydrate persistent conversation memory from MongoDB AgentLog (session-first, fallback recent user logs)
        const dbLogs = await AgentLog.find(sessionId ? { userId, sessionId } : { userId })
            .sort({ timestamp: -1 })
            .limit(8)
            .lean();
        const dbHistory = [];
        for (const lg of dbLogs.reverse()) {
            if (lg.userMessage && !lg.userMessage.startsWith('[SYSTEM:')) {
                dbHistory.push({ role: 'user', content: lg.userMessage });
            }
            if (lg.agentResponse) {
                dbHistory.push({ role: 'ai', content: lg.agentResponse });
            }
        }
        const clientHist = Array.isArray(userHistory)
            ? userHistory.filter(h => h && (h.content || h.message)).map(h => ({ role: h.role || 'user', content: h.content || h.message }))
            : [];
        const effectiveHistory = (clientHist.length >= dbHistory.length ? clientHist : dbHistory).slice(-14);

        // --- PHASE 1: Language Detection, Triage & Conversational Intent ---
        const agentResult = (Array.isArray(prefilledItems) && prefilledItems.length > 0)
            ? {
                intent: 'ORDER_MEDICINE',
                detectedLanguage: userLanguage || user?.language || 'English',
                severity: 'LOW',
                symptoms: [],
                items: prefilledItems.map(it => ({
                    medicine_name: it.medicine_name || it.medicineName || it.name,
                    quantity: Math.max(1, Number(it.quantity) || 1),
                    dosage: it.dosage || 'As directed by doctor'
                })),
                requiresDosage: false,
                answer: 'Checking Kopargaon pharmacy availability and prescription quota...'
            }
            : await ConversationalAgent.processMessage(
                userMessage,
                effectiveHistory,
                orderHistory || [],
                availableMedicines,
                userPrescriptions,
                userCart || { items: [] },
                user?.name || "User",
                userLanguage || user?.language || "English",
                trace,
                sessionId,
                activeDraftItems ? { items: activeDraftItems, awaitingField: activeDraft.awaitingField } : null
            );

        // Ensure multi-turn draft continuity: if user replied with missing qty/dosage/medicine, merge deterministically
        if (waitingConf?.pendingOrderData?.awaitingPrescription
            && !['ORDER_MEDICINE', 'REFILL'].includes(agentResult.intent)
            && !/\b(upload|prescrip|rx|slip|attach)\b/i.test(userMessage || '')) {
            await OrderConfirmation.deleteMany({ userId, status: 'WAITING', 'pendingOrderData.awaitingPrescription': true });
        }

        if (activeDraftItems?.length && !['EMERGENCY_TRIAGE', 'HISTORY_QUERY', 'VIEW_CART'].includes(agentResult.intent)) {
            const slotUpdates = extractOrderSlotsFromText(
                userMessage,
                activeDraftItems.map(i => i.medicine_name),
                activeDraft?.awaitingField
            );
            const hasNewMedInTurn = Array.isArray(agentResult.items) && agentResult.items.some(i => i?.medicine_name);
            if (!hasNewMedInTurn) {
                agentResult.intent = activeDraft.isRefillOrder ? 'REFILL' : 'ORDER_MEDICINE';
                agentResult.items = activeDraftItems.map(prev => ({
                    medicine_name: prev.medicine_name,
                    quantity: prev.quantity || slotUpdates.quantity || null,
                    dosage: prev.dosage || slotUpdates.dosage || ''
                }));
            } else {
                agentResult.items = agentResult.items.map((it, idx) => {
                    const prev = activeDraftItems[idx] || activeDraftItems[0] || {};
                    const parsedQ = (it.quantity !== null && it.quantity !== undefined && Number(it.quantity) > 0) ? Number(it.quantity) : null;
                    return {
                        medicine_name: it.medicine_name || prev.medicine_name,
                        quantity: parsedQ || prev.quantity || slotUpdates.quantity || null,
                        dosage: (it.dosage && String(it.dosage).trim()) || prev.dosage || slotUpdates.dosage || ''
                    };
                });
            }
        }

        const logicSpan = trace ? trace.span({
            name: "Intent-Execution-Phase",
            input: { intent: agentResult.intent, severity: agentResult.severity }
        }) : null;

        // 0. HIGH SEVERITY / EMERGENCY TRIAGE (FR9, FR11, FR12, FR4 Map)
        if (agentResult.intent === 'EMERGENCY_TRIAGE' || agentResult.severity === 'HIGH') {
            const facilities = await findNearbyHealthcareFacilities(resolvedLoc, 5);
            agentResult.intent = 'EMERGENCY_TRIAGE';
            agentResult.severity = 'HIGH';
            agentResult.triage = {
                severity: 'HIGH',
                ambulanceNumber: '108',
                facilities
            };
            agentResult.mapData = {
                type: 'HOSPITALS',
                center: resolvedLoc,
                markers: facilities.map(f => ({
                    id: f._id,
                    name: f.name,
                    category: f.type,
                    specialty: f.specialty,
                    phone: f.phone,
                    address: f.address,
                    distanceKm: f.distanceKm,
                    emergency24x7: f.emergency24x7,
                    lat: f.lat,
                    lng: f.lng
                }))
            };

            const facilitySummary = facilities
                .slice(0, 3)
                .map((f, i) => `${i + 1}. **${f.name}** (${f.distanceKm} km) — 📞 ${f.phone || '108'}${f.emergency24x7 ? ' [24x7 Emergency]' : ''}`)
                .join('\n');
            agentResult.answer += `\n\n🏥 **Nearest Hospitals & Doctors in Kopargaon:**\n${facilitySummary}\n\n🚑 **Ambulance Helpline:** **108**`;

            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'EMERGENCY_TRIAGE' });
            await recordAuditLog({
                actorId: userId,
                actorRole: 'SYSTEM',
                gateName: 'EMERGENCY_TRIAGE_GATE',
                targetType: 'CHAT',
                action: 'ESCALATED_EMERGENCY',
                reason: `High severity symptoms: ${(agentResult.symptoms || []).join(', ')}`,
                details: { facilitiesCount: facilities.length, coordinates: resolvedLoc }
            });

            if (logicSpan) logicSpan.end({ output: "EMERGENCY_TRIAGE_COMPLETED" });
            if (langfuse) await langfuse.flushAsync();
            return res.json({ agentResponse: agentResult, workflowStatus: 'EMERGENCY_TRIAGE' });
        }

        // 0B. LOCATION / MAP DISCOVERY QUERY (FR4 Map, FR12 Nearby Hospitals/Doctors/Pharmacies)
        if (agentResult.intent === 'LOCATION_QUERY') {
            clearOrderUiPrompts(agentResult);
            const rawLower = String(userMessage || '').toLowerCase();
            const isPharmacySearch = /(pharmacy|medical|chemist|vilas|sanket|om jay|aaradhya)/i.test(rawLower)
                && !/(hospital|doctor|clinic|govt|government|rural|atma malik|saijyoti|kulkarni|mulay)/i.test(rawLower);

            const stopWords = new Set(['where', 'is', 'are', 'the', 'can', 'you', 'show', 'me', 'a', 'an', 'on', 'in', 'at', 'of', 'to', 'for', 'map', 'location', 'address', 'directions', 'kopargaon', 'near', 'nearby', 'nearest', 'find', 'hospital', 'doctor', 'clinic', 'pharmacy', 'medical', 'stores']);
            const queryTokens = rawLower
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter(w => w.length >= 3 && !stopWords.has(w));

            const scoreMatch = (item) => {
                if (queryTokens.length === 0) return 0;
                const hay = `${item.name || ''} ${item.address || ''} ${item.specialty || ''}`.toLowerCase();
                const hayWords = hay.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
                let hits = 0;
                for (const tok of queryTokens) {
                    if (hayWords.some(w => w === tok || (tok.length >= 5 && w.includes(tok)))) {
                        hits += 1;
                    }
                }
                const mentionsOtherCity = /\b(shirdi|nashik|pune|mumbai|shrirampur|ahmednagar|ahilyanagar|sangamner|sinnar|yeola|vaijapur|rahata)\b/i.test(rawLower);
                if (mentionsOtherCity || (queryTokens.length >= 2 && hits < Math.ceil(queryTokens.length * 0.5))) {
                    return 0;
                }
                return hits;
            };

            if (isPharmacySearch) {
                const pharmacies = await Pharmacy.find({ isActive: true }).lean();
                const withDist = pharmacies.map(p => {
                    const [pLng, pLat] = p.location?.coordinates || [74.4780, 19.8885];
                    const dist = calculateDistanceKm(resolvedLoc.lat, resolvedLoc.lng, pLat, pLng);
                    return { ...p, lat: pLat, lng: pLng, distanceKm: dist, _matchScore: scoreMatch(p) };
                }).sort((a, b) => b._matchScore - a._matchScore || a.distanceKm - b.distanceKm);

                const primary = withDist[0];
                if (queryTokens.length > 0 && (primary?._matchScore || 0) === 0) {
                    const onlineLoc = await searchLocationsOnline(userMessage, resolvedLoc);
                    if (onlineLoc.pins.length > 0 || onlineLoc.webSummary) {
                        if (onlineLoc.pins.length > 0) {
                            agentResult.mapData = {
                                type: 'PHARMACIES',
                                title: '🗺️ Live Online Pharmacy Search Map',
                                center: resolvedLoc,
                                markers: onlineLoc.pins.map((p, idx) => ({
                                    id: `live-pharm-${idx}`,
                                    rank: idx + 1,
                                    name: p.name,
                                    address: p.address,
                                    phone: 'N/A',
                                    rating: 4.5,
                                    distanceKm: p.distanceKm,
                                    lat: p.lat,
                                    lng: p.lng,
                                    isSelected: idx === 0
                                }))
                            };
                        } else {
                            agentResult.mapData = {
                                type: 'PHARMACIES',
                                center: resolvedLoc,
                                markers: withDist.map((p, idx) => ({
                                    id: String(p._id),
                                    rank: idx + 1,
                                    name: p.name,
                                    address: p.address,
                                    phone: p.phone,
                                    rating: p.rating || 4.5,
                                    distanceKm: p.distanceKm,
                                    lat: p.lat,
                                    lng: p.lng,
                                    isSelected: false
                                }))
                            };
                        }
                        if (onlineLoc.sources?.length) {
                            agentResult.sources = onlineLoc.sources;
                        }
                        const topPin = onlineLoc.pins[0];
                        let ans = topPin
                            ? `📍 **${topPin.name}** (${topPin.distanceKm} km away)\n• **Address:** ${topPin.address}\n\n🗺️ Pinned from live OpenStreetMap search.`
                            : '';
                        if (onlineLoc.webSummary) {
                            ans += `${ans ? '\n\n' : ''}🌐 **Web Search Summary:** ${onlineLoc.webSummary}`;
                        }
                        if (primary) {
                            ans += `\n\n**Connected Kopargaon Partner Nearby:** ${primary.name} (${primary.distanceKm} km · ${primary.address})`;
                        }
                        agentResult.answer = ans;
                    }
                }
                if (!agentResult.mapData) {
                    agentResult.mapData = {
                        type: 'PHARMACIES',
                        center: resolvedLoc,
                        markers: withDist.map((p, idx) => ({
                            id: String(p._id),
                            rank: idx + 1,
                            name: p.name,
                            address: p.address,
                            phone: p.phone,
                            rating: p.rating || 4.5,
                            distanceKm: p.distanceKm,
                            lat: p.lat,
                            lng: p.lng,
                            isSelected: idx === 0 && (primary?._matchScore > 0)
                        }))
                    };
                    agentResult.answer = primary
                        ? `📍 **${primary.name}** (${primary.distanceKm} km away)\n• **Address:** ${primary.address}\n• **Phone:** ${primary.phone || 'N/A'}\n• **Rating:** ⭐ ${primary.rating || 4.5}${primary.isOpen24x7 ? ' · 24x7 Open' : ''}\n\nPinned on the interactive Kopargaon map below along with connected nearby pharmacies.`
                        : 'No connected Kopargaon pharmacies found.';
                }
            } else {
                const facilities = await findNearbyHealthcareFacilities(resolvedLoc, 10);
                const sorted = [...facilities]
                    .map(f => ({ ...f, _matchScore: scoreMatch(f) }))
                    .sort((a, b) => b._matchScore - a._matchScore || a.distanceKm - b.distanceKm);
                const topList = sorted.slice(0, 6);
                const primary = topList[0];

                if (queryTokens.length > 0 && (primary?._matchScore || 0) === 0) {
                    const onlineLoc = await searchLocationsOnline(userMessage, resolvedLoc);
                    if (onlineLoc.pins.length > 0 || onlineLoc.webSummary) {
                        if (onlineLoc.pins.length > 0) {
                            agentResult.mapData = {
                                type: 'HOSPITALS',
                                title: '🗺️ Live Online Healthcare Map',
                                center: resolvedLoc,
                                markers: onlineLoc.pins.map((p, idx) => ({
                                    id: `live-hosp-${idx}`,
                                    name: p.name,
                                    category: 'HOSPITAL',
                                    specialty: 'Live OpenStreetMap / Web Search Result',
                                    phone: '108',
                                    address: p.address,
                                    distanceKm: p.distanceKm,
                                    emergency24x7: false,
                                    lat: p.lat,
                                    lng: p.lng,
                                    isSelected: idx === 0
                                }))
                            };
                        } else {
                            agentResult.mapData = {
                                type: 'HOSPITALS',
                                center: resolvedLoc,
                                markers: topList.map((f, idx) => ({
                                    id: String(f._id),
                                    name: f.name,
                                    category: f.type,
                                    specialty: f.specialty,
                                    phone: f.phone,
                                    address: f.address,
                                    distanceKm: f.distanceKm,
                                    emergency24x7: f.emergency24x7,
                                    lat: f.lat,
                                    lng: f.lng,
                                    isSelected: idx === 0
                                }))
                            };
                        }
                        if (onlineLoc.sources?.length) {
                            agentResult.sources = onlineLoc.sources;
                        }
                        const topPin = onlineLoc.pins[0];
                        let ans = topPin
                            ? `🏥 **${topPin.name}** (${topPin.distanceKm} km from your location)\n• **Address:** ${topPin.address}\n\n🗺️ Pinned from live OpenStreetMap search.`
                            : '';
                        if (onlineLoc.webSummary) {
                            ans += `${ans ? '\n\n' : ''}🌐 **Web Search Summary:** ${onlineLoc.webSummary}`;
                        }
                        if (primary) {
                            ans += `\n\n**Nearest Seeded Kopargaon Hospital:** ${primary.name} (${primary.distanceKm} km · 📞 ${primary.phone || '108'})`;
                        }
                        agentResult.answer = ans;
                    }
                }

                if (!agentResult.mapData) {
                    agentResult.mapData = {
                        type: 'HOSPITALS',
                        center: resolvedLoc,
                        markers: topList.map((f, idx) => ({
                            id: String(f._id),
                            name: f.name,
                            category: f.type,
                            specialty: f.specialty,
                            phone: f.phone,
                            address: f.address,
                            distanceKm: f.distanceKm,
                            emergency24x7: f.emergency24x7,
                            lat: f.lat,
                            lng: f.lng,
                            isSelected: idx === 0
                        }))
                    };

                    if (primary) {
                        const others = topList.slice(1, 3)
                            .map(f => `- **${f.name}** (${f.distanceKm} km · 📞 ${f.phone || '108'})`)
                            .join('\n');
                        agentResult.answer = `🏥 **${primary.name}** (${primary.distanceKm} km from your location)\n• **Address:** ${primary.address}\n• **Specialty:** ${primary.specialty}\n• **Phone:** ${primary.phone || '108'}${primary.emergency24x7 ? ' · **24x7 Emergency**' : ''}\n\n🗺️ Pinned on the interactive **Kopargaon Map** below.${others ? `\n\n**Other Nearby Hospitals/Doctors:**\n${others}` : ''}`;
                    } else {
                        agentResult.answer = 'No Kopargaon healthcare facilities found in the directory.';
                    }
                }
            }

            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'LOCATION_MAP_SHOWN' });
            if (logicSpan) logicSpan.end({ output: "LOCATION_QUERY_COMPLETED" });
            if (langfuse) await langfuse.flushAsync();
            return res.json({ agentResponse: agentResult, workflowStatus: 'LOCATION_MAP_SHOWN' });
        }

        // A. Live Cart View (query real Cart instead of LLM text alone)
        if (agentResult.intent === 'VIEW_CART') {
            const cart = await Cart.findOne({ userId, status: 'PENDING' }).populate({
                path: 'items.medicineId',
                select: 'name price pharmacyId',
                populate: { path: 'pharmacyId', select: 'name' }
            });
            const validCartItems = (cart?.items || []).filter(i => i.medicineId);
            if (validCartItems.length === 0) {
                agentResult.answer = "🛒 Your cart is currently empty. Ask me for any medicine to check Kopargaon pharmacy stock and prices.";
            } else {
                const lines = validCartItems.map(i =>
                    `• **${i.medicineId.name}** × ${i.quantity} — ₹${(i.medicineId.price || 0) * i.quantity}${i.medicineId.pharmacyId?.name ? ` (${i.medicineId.pharmacyId.name})` : ''}`
                );
                const subtotal = validCartItems.reduce((s, i) => s + (i.medicineId.price || 0) * i.quantity, 0);
                agentResult.answer = `🛒 **Your Current Cart:**\n${lines.join('\n')}\n\n**Subtotal:** ₹${subtotal}`;
            }
            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
            if (logicSpan) logicSpan.end({ output: "CART_VIEW_COMPLETED" });
            if (langfuse) await langfuse.flushAsync();
            return res.json({ agentResponse: agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
        }

        // Promote FALLBACK to ORDER_MEDICINE whenever a medicine entity was already extracted so orderDraft persists
        if (agentResult.intent === 'FALLBACK' && Array.isArray(agentResult.items) && agentResult.items.some(i => i?.medicine_name || i?.name)) {
            agentResult.intent = 'ORDER_MEDICINE';
        }

        // B. Informational / Symptom Intents (FR8, FR10)
        const informationalIntents = ['GENERAL_QUERY', 'SYMPTOM_QUERY', 'FALLBACK'];
        if (informationalIntents.includes(agentResult.intent)) {
            if (agentResult.intent === 'SYMPTOM_QUERY') {
                agentResult.triage = {
                    severity: agentResult.severity || 'LOW',
                    symptoms: agentResult.symptoms || []
                };
            }
            clearOrderUiPrompts(agentResult);
            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
            if (logicSpan) logicSpan.end({ output: "INFORMATIONAL_PHASE_COMPLETED" });
            if (langfuse) await langfuse.flushAsync();
            return res.json({ agentResponse: agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
        }

        // C. History Query (always built from DB Orders so LLM never hallucinates IDs/statuses)
        if (agentResult.intent === 'HISTORY_QUERY') {
            const recentOrders = await Order.find({ userId }).sort({ orderDate: -1 }).limit(3).populate('items.medicineId').populate('pharmacyId', 'name');
            clearOrderUiPrompts(agentResult);
            agentResult.answer = recentOrders.length > 0
                ? "📦 **Your recent orders:**\n" + recentOrders.map(o => `- **#${o._id.toString().slice(-6).toUpperCase()}**: ${o.items.map(i => i.medicineId?.name || i.medicineName || 'Medication').join(', ')} (${o.pharmacyId?.name || 'Pharmacy'}) — Status: **${o.status}**`).join('\n')
                : "I couldn't find any order history for you yet.";
            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
            if (logicSpan) logicSpan.end({ output: "HISTORY_PHASE_COMPLETED" });
            if (langfuse) await langfuse.flushAsync();
            return res.json({ agentResponse: agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
        }

        // D. Order & Refill Actionable Intents (FR7, FR17-FR29, FR39)
        const actionableIntents = ['ORDER_MEDICINE', 'ADD_TO_CART', 'REFILL', 'CONFIRM_ORDER', 'PROCESS_PAYMENT'];
        if (actionableIntents.includes(agentResult.intent)) {
            const turnSlotFallback = extractOrderSlotsFromText(
                userMessage,
                (agentResult.items || []).map(i => i?.medicine_name),
                activeDraft?.awaitingField
            );
            let itemsToValidate = (agentResult.items && agentResult.items.length > 0)
                ? agentResult.items
                    .filter(item => item && (item.medicine_name || item.name))
                    .map(item => {
                        const rawQty = Number(item.quantity);
                        const qty = (Number.isFinite(rawQty) && rawQty > 0) ? Math.floor(rawQty) : (turnSlotFallback.quantity || null);
                        const dos = String(item.dosage || '').trim() || turnSlotFallback.dosage || '';
                        return {
                            medicine_name: (item.medicine_name || item.name || '').trim(),
                            quantity: qty,
                            dosage: dos
                        };
                    })
                : [];

            if (itemsToValidate.length === 0 && activeDraftItems?.length) {
                itemsToValidate = activeDraftItems;
            }

            // Handle REFILL intent with empty items: pull from user's most recent order (FR39)
            if (agentResult.intent === 'REFILL' && itemsToValidate.length === 0) {
                const lastOrder = await Order.findOne({ userId, status: { $in: ['DELIVERED', 'CONFIRMED', 'SHIPPED', 'PROCESSING'] } })
                    .sort({ orderDate: -1 })
                    .populate('items.medicineId');
                if (lastOrder?.items?.length) {
                    itemsToValidate = lastOrder.items.map(i => ({
                        medicine_name: i.medicineId?.name || i.medicineName,
                        quantity: i.quantity || 1,
                        dosage: i.dosagePerDay || 'As prescribed'
                    }));
                    agentResult.items = itemsToValidate;
                    agentResult.requiresDosage = false;
                }
            }

            // --- PHASE 2A: Multi-Pharmacy Stock Check & Ranking (FR21, FR22, FR24, FR25) ---
            let rankedPharmacies = [];
            let topStandardPharmacyId = null;

            // Check stock with qty >= 1 when checking availability; preserve original quantity (may be null) in itemsToValidate
            if (itemsToValidate.length > 0) {
                const stockCheckItems = itemsToValidate.map(i => ({ ...i, quantity: i.quantity || 1 }));
                const rankingResult = await rankPharmaciesForItems(stockCheckItems, resolvedLoc, effectiveException);
                rankedPharmacies = rankingResult.rankedPharmacies;
                topStandardPharmacyId = rankingResult.topStandardPharmacyId;

                if (rankedPharmacies.length === 0) {
                    const altMap = [];
                    for (const it of itemsToValidate) {
                        const alts = await findInStockAlternatives(it.medicine_name, resolvedLoc);
                        if (alts.length > 0) altMap.push({ requested: it.medicine_name, alternatives: alts });
                    }

                    const altText = altMap.length > 0
                        ? '\n\n💡 **Available In-Stock Alternatives in Kopargaon:**\n' + altMap.map(a =>
                            `- Instead of **${a.requested}**: ` + a.alternatives.slice(0, 3).map(alt => `**${alt.name}** (₹${alt.price} at ${alt.pharmacyName}, ${alt.distanceKm} km)`).join(' | ')
                        ).join('\n')
                        : '';

                    agentResult.intent = 'GENERAL_QUERY';
                    clearOrderUiPrompts(agentResult);
                    agentResult.alternatives = altMap;
                    agentResult.answer = `❌ **Order Rejected (Out of Stock):** "${itemsToValidate.map(i => i.medicine_name).join(', ')}" is currently out of stock across all connected Kopargaon pharmacies.${altText}`;

                    await recordAuditLog({
                        actorId: userId,
                        actorRole: 'SYSTEM',
                        gateName: 'STOCK_AVAILABILITY_GATE',
                        targetType: 'ORDER',
                        action: 'REJECTED',
                        reason: 'Requested medicine out of stock across all connected Kopargaon pharmacies.',
                        details: { items: itemsToValidate, alternatives: altMap }
                    });
                    await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'REJECTED_BY_STOCK' });
                    if (logicSpan) logicSpan.end({ output: "STOCK_REJECTION" });
                    if (langfuse) await langfuse.flushAsync();
                    return res.json({ agentResponse: agentResult, workflowStatus: 'REJECTED_BY_STOCK' });
                }
            }

            // --- PHASE 2B: Immediate Prescription / Safety Check when medicine is identified ---
            const candidatePharmacyId = selectedPharmacyId || rankedPharmacies[0]?.pharmacyId || null;
            let safetyResult = { isApproved: true, reasons: [], warnings: [], interactions: [], decisionTrace: [] };
            if (itemsToValidate.length > 0) {
                const safetyCheckItems = itemsToValidate.map(i => ({ ...i, quantity: i.quantity || 1 }));
                safetyResult = await SafetyAgent.validateOrder(userId, safetyCheckItems, {
                    pharmacyId: candidatePharmacyId,
                    userLocation: resolvedLoc,
                    parentTrace: trace,
                    sessionId
                });

                if (!safetyResult.isApproved) {
                    const hasPrescIssue = safetyResult.details.some(d =>
                        d.reason === 'PRESCRIPTION_MISSING_OR_USED' || d.reason === 'PRESCRIPTION_PENDING_REVIEW'
                    );
                    const hasPendingReview = safetyResult.details.some(d => d.reason === 'PRESCRIPTION_PENDING_REVIEW');
                    agentResult.intent = 'GENERAL_QUERY';
                    clearOrderUiPrompts(agentResult);
                    await OrderConfirmation.deleteMany({ userId, status: 'WAITING' });

                    if (hasPrescIssue && !hasPendingReview) {
                        const requiredMeds = safetyResult.details
                            .filter(d => d.reason === 'PRESCRIPTION_MISSING_OR_USED')
                            .map(d => d.medicine_name);
                        await new OrderConfirmation({
                            userId,
                            status: 'WAITING',
                            pendingOrderData: {
                                awaitingPrescription: true,
                                sessionId: sessionId || null,
                                requiredMedicines: requiredMeds,
                                items: itemsToValidate,
                                isRefillOrder: agentResult.intent === 'REFILL',
                                pharmacyId: selectedPharmacyId || null,
                                detectedLanguage: agentResult.detectedLanguage || 'English',
                                userLocation: resolvedLoc
                            }
                        }).save();
                    }

                    agentResult.decisionTrace = safetyResult.decisionTrace;
                    agentResult.interactions = safetyResult.interactions;
                    agentResult.alternatives = safetyResult.alternativesSuggested;
                    if (hasPrescIssue && safetyResult.reasons.length === 1) {
                        agentResult.answer = hasPendingReview
                            ? `⏳ **Order On Hold:** ${safetyResult.reasons[0]}`
                            : `❌ **Order Rejected:** ${safetyResult.reasons[0]} Please upload a valid prescription using the attachment button or Prescriptions page.`;
                    } else {
                        agentResult.answer = `❌ **Order Rejected by Safety Gate:**\n- ${safetyResult.reasons.join('\n- ')}`;
                    }
                    await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'REJECTED_BY_SAFETY' });
                    if (logicSpan) logicSpan.end({ output: "SAFETY_PHASE_REJECTION" });
                    if (langfuse) await langfuse.flushAsync();
                    return res.json({ agentResponse: agentResult, workflowStatus: 'REJECTED_BY_SAFETY' });
                }
            }

            // --- PHASE 3: Conversational Slot-Filling for Missing Quantity / Dosage (FR7, no popup!) ---
            const hasMissingMed = itemsToValidate.length === 0 || itemsToValidate.some(i => !i.medicine_name);
            const hasMissingQty = itemsToValidate.some(i => !i.quantity || Number(i.quantity) <= 0);
            const hasMissingDosage = itemsToValidate.some(i => !String(i.dosage || '').trim());

            if (agentResult.intent !== 'CONFIRM_ORDER' && agentResult.intent !== 'PROCESS_PAYMENT' && (hasMissingMed || hasMissingQty || hasMissingDosage)) {
                const awaitingField = hasMissingMed
                    ? 'medicine'
                    : (hasMissingQty && hasMissingDosage ? 'quantity_and_dosage' : (hasMissingQty ? 'quantity' : 'dosage'));

                clearOrderUiPrompts(agentResult);
                agentResult.intent = 'AWAITING_ORDER_DETAILS';
                agentResult.awaitingOrderDetails = true;
                if (itemsToValidate.length > 0) {
                    await OrderConfirmation.deleteMany({ userId, status: 'WAITING' });
                    await new OrderConfirmation({
                        userId,
                        status: 'WAITING',
                        pendingOrderData: {
                            orderDraft: true,
                            awaitingField,
                            items: itemsToValidate,
                            isRefillOrder: agentResult.intent === 'REFILL',
                            detectedLanguage: agentResult.detectedLanguage || 'English'
                        }
                    }).save();
                }

                agentResult.answer = buildMissingOrderQuestion(itemsToValidate, agentResult.detectedLanguage || 'English', availableMedicines);
                await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'AWAITING_ORDER_DETAILS' });
                if (logicSpan) logicSpan.end({ output: "ORDER_DETAILS_AWAITING" });
                if (langfuse) await langfuse.flushAsync();
                return res.json({ agentResponse: agentResult, workflowStatus: 'AWAITING_ORDER_DETAILS' });
            }

            // Clear any consumed orderDraft before proceeding to pharmacy selection
            await OrderConfirmation.deleteMany({ userId, status: 'WAITING', 'pendingOrderData.orderDraft': true });

            // --- PHASE 3B / 4: Auto-select if enabled OR Ask User to Choose Pharmacy BEFORE Creating Order ---
            if (['ORDER_MEDICINE', 'REFILL', 'CONFIRM_ORDER', 'PROCESS_PAYMENT'].includes(agentResult.intent)) {
                const isRefill = agentResult.intent === 'REFILL';

                if ((selectedPharmacyId || autoSelectPharmacy) && rankedPharmacies.length > 0) {
                    const explicitPharm = selectedPharmacyId
                        ? (rankedPharmacies.find(p => String(p.pharmacyId) === String(selectedPharmacyId)) || rankedPharmacies[0])
                        : rankedPharmacies[0];
                    const created = await createOrderForChosenPharmacy({
                        userId,
                        chosenPharmObj: explicitPharm,
                        itemsInput: itemsToValidate,
                        topStandardPharmacyId,
                        rankingException: effectiveException,
                        safetyDecisionTrace: safetyResult.decisionTrace,
                        safetyWarnings: safetyResult.warnings,
                        isRefillOrder: isRefill,
                        trace,
                        sessionId
                    });
                    if (!created.success) {
                        agentResult.intent = 'GENERAL_QUERY';
                        clearOrderUiPrompts(agentResult);
                        agentResult.answer = `I apologize, but I couldn't finalize your order: ${created.error}.`;
                        await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'FAILED_ORDER_CREATION' });
                        return res.json({ agentResponse: agentResult, workflowStatus: 'FAILED_ORDER_CREATION' });
                    }
                    await OrderConfirmation.deleteMany({ userId, status: 'WAITING' });
                    await persistAgentLog({ userId, sessionId, userMessage, agentResult: created.agentResponse, workflowStatus: 'AWAITING_CONFIRMATION', relatedOrderId: created.orderPayload._id });
                    return res.json({ agentResponse: created.agentResponse, orderConfirmation: created.orderPayload, workflowStatus: 'AWAITING_CONFIRMATION' });
                }

                // Store pending selection state WITHOUT creating an Order yet!
                await OrderConfirmation.deleteMany({ userId, status: 'WAITING' });
                const newConf = await new OrderConfirmation({
                    userId,
                    status: 'WAITING',
                    pendingOrderData: {
                        awaitingPharmacySelection: true,
                        items: itemsToValidate,
                        rankedPharmacies,
                        topStandardPharmacyId,
                        safetyDecisionTrace: safetyResult.decisionTrace,
                        warnings: safetyResult.warnings,
                        isRefillOrder: isRefill,
                        userLocation: resolvedLoc
                    }
                }).save();

                const best = rankedPharmacies[0];
                if (!best) {
                    agentResult.intent = 'GENERAL_QUERY';
                    clearOrderUiPrompts(agentResult);
                    if (!agentResult.answer || agentResult.answer.trim().length < 5) {
                        agentResult.answer = 'Please tell me which medicine and quantity you would like to order so I can check Kopargaon pharmacies.';
                    }
                    await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
                    return res.json({ agentResponse: agentResult, workflowStatus: 'COMPLETED_CONVERSATION' });
                }
                const lang = (agentResult.detectedLanguage || '').toLowerCase();
                const basisLabelMap = {
                    CHEAPEST_FIRST: 'Lowest Price',
                    HIGHEST_RATED: 'Top Rating',
                    OPEN_24X7: '24x7 Open'
                };
                const rankingBasis = basisLabelMap[effectiveException?.mode] || 'Distance → Rating → Price';
                let promptMsg = '';
                if (lang.includes('marathi')) {
                    promptMsg = `✅ सर्व सुरक्षा तपासण्या यशस्वी झाल्या आहेत!\n\nकोपरगावमधील खालील **${rankedPharmacies.length} फार्मसीमध्ये** औषध उपलब्ध आहे. **सर्वोत्तम शिफारस (#1 — ${rankingBasis}):** **${best.name}** (${best.distanceKm} km · ⭐ ${best.rating} · **₹${best.totalPrice}**).\n\nकृपया तुमची पसंतीची फार्मसी निवडा किंवा **Auto Select Best (#1)** वर क्लिक करा — त्यानंतरच ऑर्डर तयार केली जाईल.`;
                } else if (lang.includes('hindi')) {
                    promptMsg = `✅ सभी सुरक्षा जांच पूरी हो गई हैं!\n\nकोपरगांव की **${rankedPharmacies.length} फार्मेसी** में दवा उपलब्ध है। **सर्वश्रेष्ठ सुझाव (#1 — ${rankingBasis}):** **${best.name}** (${best.distanceKm} km · ⭐ ${best.rating} · **₹${best.totalPrice}**).\n\nकृपया अपनी पसंदीदा फार्मेसी चुनें या **Auto Select Best (#1)** पर क्लिक करें — उसके बाद ही ऑर्डर बनाया जाएगा।`;
                } else {
                    promptMsg = `✅ Safety and stock checks passed!\n\nThis medication is in stock at **${rankedPharmacies.length} Kopargaon pharmacies**. **Best Recommended (#1 by ${rankingBasis}):** **${best.name}** (${best.distanceKm} km · ⭐ ${best.rating} · **₹${best.totalPrice}**).\n\nPlease **choose which pharmacy you want to order from** below (or click **Auto Select Best (#1)**) to place the order.`;
                }

                if (safetyResult.warnings?.length) {
                    promptMsg += `\n\n${safetyResult.warnings.join('\n')}`;
                }

                const selectionResponse = {
                    ...agentResult,
                    intent: 'SELECT_PHARMACY',
                    awaitingPharmacySelection: true,
                    pharmacyPreference,
                    confirmationId: newConf._id.toString(),
                    recommendedPharmacyId: best ? String(best.pharmacyId) : null,
                    selectedPharmacyId: null,
                    rankedPharmacies,
                    items: itemsToValidate,
                    warnings: safetyResult.warnings || [],
                    decisionTrace: safetyResult.decisionTrace || [],
                    answer: promptMsg,
                    mapData: {
                        type: 'PHARMACIES',
                        center: resolvedLoc,
                        markers: rankedPharmacies.map((p, idx) => ({
                            id: String(p.pharmacyId),
                            rank: idx + 1,
                            name: p.name,
                            address: p.address,
                            phone: p.phone,
                            rating: p.rating,
                            distanceKm: p.distanceKm,
                            totalPrice: p.totalPrice,
                            deliveryMinutes: p.deliveryMinutes,
                            lat: p.lat,
                            lng: p.lng,
                            isSelected: false
                        }))
                    }
                };

                await persistAgentLog({ userId, sessionId, userMessage, agentResult: selectionResponse, workflowStatus: 'AWAITING_PHARMACY_SELECTION' });
                if (logicSpan) logicSpan.end({ output: "AWAITING_PHARMACY_SELECTION" });
                if (langfuse) langfuse.flushAsync();
                return res.json({
                    agentResponse: selectionResponse,
                    confirmationId: newConf._id.toString(),
                    workflowStatus: 'AWAITING_PHARMACY_SELECTION'
                });
            }

            // D. Add to Cart special logic
            if (agentResult.intent === 'ADD_TO_CART') {
                let cart = await Cart.findOne({ userId, status: 'PENDING' });
                if (!cart) cart = new Cart({ userId, items: [], status: 'PENDING' });
                const pharmScope = candidatePharmacyId ? { pharmacyId: candidatePharmacyId } : {};
                for (const item of itemsToValidate) {
                    const medicine = await Medicine.findOne({ ...pharmScope, name: new RegExp(item.medicine_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
                    if (medicine) {
                        const existingIdx = cart.items.findIndex(i => i.medicineId.toString() === medicine._id.toString());
                        if (existingIdx > -1) cart.items[existingIdx].quantity += item.quantity;
                        else cart.items.push({ medicineId: medicine._id, quantity: item.quantity });
                    }
                }
                await cart.save();
                await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'ADDED_TO_CART' });
                if (logicSpan) logicSpan.end({ output: "CART_PHASE_COMPLETED" });
                if (langfuse) await langfuse.flushAsync();
                return res.json({ agentResponse: agentResult, workflowStatus: 'ADDED_TO_CART' });
            }

            // E. Remove from Cart / Empty Cart logic
            if (agentResult.intent === 'REMOVE_FROM_CART' || agentResult.intent === 'EMPTY_CART') {
                const cart = await Cart.findOne({ userId, status: 'PENDING' });
                if (!cart || cart.items.length === 0) {
                    agentResult.answer = "Your cart is already empty!";
                    await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'CART_ALREADY_EMPTY' });
                    return res.json({ agentResponse: agentResult, workflowStatus: 'CART_ALREADY_EMPTY' });
                }

                if (agentResult.intent === 'EMPTY_CART') {
                    cart.items = [];
                    await cart.save();
                    await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'CART_EMPTIED' });
                    return res.json({ agentResponse: agentResult, workflowStatus: 'CART_EMPTIED' });
                }

                if (agentResult.intent === 'REMOVE_FROM_CART') {
                    const toRemove = agentResult.items?.[0]?.medicine_name;
                    if (toRemove) {
                        const med = await Medicine.findOne({ name: new RegExp(toRemove.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
                        if (med) {
                            cart.items = cart.items.filter(item => item.medicineId.toString() !== med._id.toString());
                            await cart.save();
                            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'ITEM_REMOVED' });
                            return res.json({ agentResponse: agentResult, workflowStatus: 'ITEM_REMOVED' });
                        }
                    }
                }
            }
        }

        // G. Stock Notification logic
        if (agentResult.intent === 'NOTIFY_STOCK') {
            const medicineName = agentResult.items?.[0]?.medicine_name || '';
            const medicine = await Medicine.findOne({ name: new RegExp(medicineName, 'i') });
            if (medicine) {
                await StockAlert.findOneAndUpdate({ userId, medicineId: medicine._id, notified: false }, { userId, medicineId: medicine._id, notified: false }, { upsert: true });
                agentResult.answer = `Ok, I will notify you once ${medicine.name} is in stock!`;
            }
            await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'NOTIFY_STOCK_ADDED' });
            if (langfuse) await langfuse.flushAsync();
            return res.json({ agentResponse: agentResult, workflowStatus: 'NOTIFY_STOCK_ADDED' });
        }

        await persistAgentLog({ userId, sessionId, userMessage, agentResult, workflowStatus: 'PROCESSED' });
        if (langfuse) await langfuse.flushAsync();
        return res.json({ agentResponse: agentResult, workflowStatus: 'PROCESSED' });

    } catch (error) {
        if (trace) trace.update({ statusMessage: error.message, metadata: { error: true } });
        console.error("Agentic Flow Error:", error);
        res.status(500).json({ error: error.message });
    }
};

/**
 * FR23 & FR25: Patient chooses a pharmacy BEFORE order creation (confirmationId)
 * OR updates an existing PENDING order (orderId).
 */
exports.selectPharmacy = async (req, res) => {
    try {
        const userId = req.user.id;
        const { confirmationId, orderId, pharmacyId, items: fallbackItems, reason, userLocation, rankingException } = req.body;
        if (!pharmacyId) {
            return res.status(400).json({ error: 'pharmacyId is required' });
        }

        // MODE 1: Pre-order selection from WAITING OrderConfirmation (or fallback items from UI)
        if (confirmationId || !orderId) {
            let conf = null;
            if (confirmationId) {
                const existingConf = await OrderConfirmation.findOne({ _id: confirmationId, userId });
                if (existingConf?.status === 'CONFIRMED') {
                    return res.status(400).json({ error: 'A pharmacy has already been confirmed for this request.' });
                }
                if (existingConf?.status === 'WAITING') conf = existingConf;
            } else {
                conf = await OrderConfirmation.findOne({ userId, status: 'WAITING' }).sort({ createdAt: -1 });
            }

            const resolvedLoc = resolveUserCoordinates(userLocation || conf?.pendingOrderData?.userLocation);
            let itemsToUse = conf?.pendingOrderData?.items;
            let rankedList = conf?.pendingOrderData?.rankedPharmacies;
            let topStandardId = conf?.pendingOrderData?.topStandardPharmacyId || null;
            let isRefill = Boolean(conf?.pendingOrderData?.isRefillOrder);

            // Fallback if confirmation expired or wasn't stored (e.g. direct retry from UI card)
            if ((!itemsToUse || !itemsToUse.length) && Array.isArray(fallbackItems) && fallbackItems.length > 0) {
                itemsToUse = fallbackItems;
                const rankRes = await rankPharmaciesForItems(itemsToUse, resolvedLoc, rankingException);
                rankedList = rankRes.rankedPharmacies;
                topStandardId = rankRes.topStandardPharmacyId;
            }

            if (!itemsToUse?.length || !rankedList?.length) {
                return res.status(404).json({ error: 'No pending pharmacy selection found. Please start a new medicine request.' });
            }

            const chosenObj = rankedList.find(p => String(p.pharmacyId) === String(pharmacyId));
            if (!chosenObj) {
                return res.status(400).json({ error: 'Selected pharmacy does not have the requested items in stock.' });
            }

            const safety = await SafetyAgent.validateOrder(userId, itemsToUse, {
                pharmacyId: chosenObj.pharmacyId,
                userLocation: resolvedLoc
            });
            if (!safety.isApproved) {
                return res.status(400).json({ error: safety.reasons.join(' '), decisionTrace: safety.decisionTrace });
            }

            const appliedEx = rankingException || (reason ? { reason } : null);
            const created = await createOrderForChosenPharmacy({
                userId,
                chosenPharmObj: chosenObj,
                itemsInput: itemsToUse,
                topStandardPharmacyId: topStandardId,
                rankingException: appliedEx,
                safetyDecisionTrace: safety.decisionTrace,
                safetyWarnings: safety.warnings,
                isRefillOrder: isRefill
            });

            if (!created.success) {
                return res.status(400).json({ error: created.error });
            }

            if (conf) {
                conf.status = 'CONFIRMED';
                await conf.save();
            }

            return res.json({
                success: true,
                order: created.orderPayload,
                totalAmount: created.orderPayload.totalAmount,
                pharmacy: chosenObj,
                agentResponse: created.agentResponse
            });
        }

        // MODE 2: Legacy switch on an existing PENDING order
        const order = await Order.findOne({ _id: orderId, userId });
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (order.status !== 'PENDING') {
            return res.status(400).json({ error: 'Pharmacy can only be changed while order is PENDING.' });
        }

        const pharmacy = await Pharmacy.findById(pharmacyId);
        if (!pharmacy) return res.status(404).json({ error: 'Pharmacy not found' });

        const itemsCheck = order.items.map(i => ({
            medicine_name: i.medicineName,
            quantity: i.quantity,
            dosage: i.dosagePerDay
        }));

        const safety = await SafetyAgent.validateOrder(userId, itemsCheck, { pharmacyId: pharmacy._id, userLocation });
        if (!safety.isApproved) {
            return res.status(400).json({ error: safety.reasons.join(' '), decisionTrace: safety.decisionTrace });
        }

        const updatedItems = [];
        let newTotal = 0;
        for (const it of order.items) {
            const esc = (it.medicineName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const pharmMed = await Medicine.findOne({ pharmacyId: pharmacy._id, name: { $regex: new RegExp(`^${esc}$`, 'i') } });
            if (!pharmMed) return res.status(400).json({ error: `${it.medicineName} not found at ${pharmacy.name}` });
            updatedItems.push({
                medicineId: pharmMed._id,
                medicineName: pharmMed.name,
                quantity: it.quantity,
                dosagePerDay: it.dosagePerDay,
                price: pharmMed.price
            });
            newTotal += pharmMed.price * it.quantity;
        }

        const topRankedId = order.pharmacySelectionLog?.topRankedPharmacyId || pharmacy._id;
        const wasTopRanked = String(topRankedId) === String(pharmacy._id);

        order.pharmacyId = pharmacy._id;
        order.items = updatedItems;
        order.totalAmount = newTotal;
        order.pharmacySelectionLog = {
            selectedPharmacyId: pharmacy._id,
            selectedPharmacyName: pharmacy.name,
            topRankedPharmacyId: topRankedId,
            wasTopRanked,
            rankingExceptionReason: reason || (!wasTopRanked ? 'Patient selected alternative pharmacy from list' : ''),
            distanceKm: order.pharmacySelectionLog?.distanceKm || 0
        };
        order.decisionTrace = order.decisionTrace || [];
        order.decisionTrace.push({
            step: 'PHARMACY_SELECTION',
            status: wasTopRanked ? 'STANDARD_RANKING' : 'RANKING_EXCEPTION',
            reason: order.pharmacySelectionLog.rankingExceptionReason || `Selected ${pharmacy.name}`,
            actor: `USER:${userId}`,
            timestamp: new Date()
        });
        await order.save();

        await recordAuditLog({
            actorId: userId,
            actorRole: 'USER',
            pharmacyId: pharmacy._id,
            gateName: wasTopRanked ? 'PHARMACY_SELECTION' : 'RANKING_EXCEPTION',
            targetType: 'ORDER',
            targetId: order._id,
            action: wasTopRanked ? 'SELECTED' : 'EXCEPTION_LOGGED',
            reason: order.pharmacySelectionLog.rankingExceptionReason || `Patient selected ${pharmacy.name}`,
            details: { orderId: order._id, pharmacyId: pharmacy._id, newTotal }
        });

        res.json({ success: true, order, totalAmount: newTotal, pharmacy });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getNearbyHospitals = async (req, res) => {
    try {
        const lat = req.query.lat ? parseFloat(req.query.lat) : null;
        const lng = req.query.lng ? parseFloat(req.query.lng) : null;
        const landmarkId = req.query.landmarkId || null;
        const facilities = await findNearbyHealthcareFacilities({ lat, lng, landmarkId }, 10);
        res.json({ facilities });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.chatAction = async (req, res) => {
    const { actionType, actionData, sessionId = null } = req.body;
    try {
        const user = await User.findById(req.user.id);
        const aiResponse = await ConversationalAgent.processAction(actionType, actionData, user.name, user.language || 'English');
        await persistAgentLog({
            userId: req.user.id,
            sessionId,
            userMessage: `[SYSTEM: ${actionType}]`,
            agentResult: aiResponse,
            workflowStatus: 'COMPLETED_CONVERSATION',
            relatedOrderId: actionData?.order?._id || null
        });
        res.json({ agentResponse: aiResponse });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
};

exports.getLogs = async (req, res) => {
    try {
        const filter = req.user.role === 'USER' ? { userId: req.user.id } : {};
        const logs = await AgentLog.find(filter).sort({ timestamp: -1 }).limit(100);
        res.json(logs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

async function tryResumePendingOrderFromPrescription({ userId, user, pendingConf, detectedMedicines = [], medicationsDetailed = [], availableMedicines = [], sessionId = null }) {
    if (!pendingConf?.pendingOrderData?.items?.length) return null;
    const pendingItems = pendingConf.pendingOrderData.items;
    const pendingMedNames = pendingItems.map(i => i.medicine_name || i.name).filter(Boolean);
    const resolvedLoc = resolveUserCoordinates(pendingConf.pendingOrderData.userLocation || user?.location);
    const enrichedItems = pendingItems.map(it => {
        const matchedDetail = (medicationsDetailed || []).find(md => medicineMatchesCandidate(it.medicine_name, md));
        return {
            ...it,
            dosage: String(it.dosage || '').trim() || matchedDetail?.dosage || ''
        };
    });

    const rankingRes = await rankPharmaciesForItems(enrichedItems, resolvedLoc);
    const rankedPharmacies = Array.isArray(rankingRes) ? rankingRes : (rankingRes?.rankedPharmacies || []);
    if (rankedPharmacies.length === 0) return null;

    const topStandardPharmacyId = rankingRes?.topStandardPharmacyId || String(rankedPharmacies[0].pharmacyId);
    const safetyResult = await SafetyAgent.validateOrder(userId, enrichedItems.map(i => ({ ...i, quantity: i.quantity || 1 })), {
        pharmacyId: topStandardPharmacyId,
        userLocation: resolvedLoc,
        sessionId
    });

    const hasMissingQtyOrDosage = enrichedItems.some(i => !i.quantity || Number(i.quantity) <= 0 || !String(i.dosage || '').trim());
    if (safetyResult.isApproved && !hasMissingQtyOrDosage) {
        await OrderConfirmation.deleteMany({ userId, status: 'WAITING' });
        const selConf = await new OrderConfirmation({
            userId,
            status: 'WAITING',
            pendingOrderData: {
                awaitingPharmacySelection: true,
                items: enrichedItems,
                rankedPharmacies,
                topStandardPharmacyId,
                safetyDecisionTrace: safetyResult.decisionTrace,
                warnings: safetyResult.warnings,
                isRefillOrder: Boolean(pendingConf.pendingOrderData.isRefillOrder),
                userLocation: resolvedLoc
            }
        }).save();

        const best = rankedPharmacies[0];
        return {
            intent: 'SELECT_PHARMACY',
            awaitingPharmacySelection: true,
            confirmationId: selConf._id.toString(),
            recommendedPharmacyId: String(best.pharmacyId),
            selectedPharmacyId: null,
            rankedPharmacies,
            items: enrichedItems,
            warnings: safetyResult.warnings || [],
            decisionTrace: safetyResult.decisionTrace || [],
            answer: `✅ **Prescription matched & verified for ${pendingMedNames.join(', ')}!** Resuming your order:\n\nBest Recommended (#1 by Distance → Rating → Price): **${best.name}** (${best.distanceKm} km · ⭐ ${best.rating} · **₹${best.totalPrice}**). Please choose your preferred pharmacy below.`,
            mapData: {
                type: 'PHARMACIES',
                center: resolvedLoc,
                markers: rankedPharmacies.map((p, idx) => ({
                    id: String(p.pharmacyId),
                    rank: idx + 1,
                    name: p.name,
                    address: p.address,
                    phone: p.phone,
                    rating: p.rating,
                    distanceKm: p.distanceKm,
                    totalPrice: p.totalPrice,
                    lat: p.lat,
                    lng: p.lng,
                    isSelected: false
                }))
            }
        };
    }

    if (safetyResult.isApproved && hasMissingQtyOrDosage) {
        await OrderConfirmation.deleteMany({ userId, status: 'WAITING' });
        const firstItem = enrichedItems[0];
        const needQty = !firstItem.quantity || Number(firstItem.quantity) <= 0;
        const needDosage = !String(firstItem.dosage || '').trim();
        await new OrderConfirmation({
            userId,
            status: 'WAITING',
            pendingOrderData: {
                orderDraft: true,
                awaitingField: needQty && needDosage ? 'quantity_and_dosage' : (needQty ? 'quantity' : 'dosage'),
                items: enrichedItems,
                isRefillOrder: Boolean(pendingConf.pendingOrderData.isRefillOrder),
                detectedLanguage: pendingConf.pendingOrderData.detectedLanguage || 'English'
            }
        }).save();
        return {
            intent: 'AWAITING_ORDER_DETAILS',
            awaitingOrderDetails: true,
            items: enrichedItems,
            answer: `✅ **Prescription matched for ${pendingMedNames.join(', ')}!** ${buildMissingOrderQuestion(enrichedItems, pendingConf.pendingOrderData.detectedLanguage || 'English', availableMedicines)}`
        };
    }

    return null;
}

exports.chatUpload = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const userId = req.user.id;
        const reqSessionId = req.body?.sessionId || null;
        const user = await User.findById(userId).select('name location').lean();
        const allMeds = await Medicine.find().select('_id name genericName unitType isChronic pharmacyId stock price');

        const pendingConfQuery = {
            userId,
            status: 'WAITING',
            expiresAt: { $gt: new Date() },
            $or: [
                { 'pendingOrderData.awaitingPrescription': true },
                { 'pendingOrderData.orderDraft': true }
            ]
        };
        if (reqSessionId) {
            pendingConfQuery.$and = [{
                $or: [
                    { 'pendingOrderData.sessionId': reqSessionId },
                    { 'pendingOrderData.sessionId': null },
                    { 'pendingOrderData.sessionId': { $exists: false } }
                ]
            }];
        }
        const pendingConf = await OrderConfirmation.findOne(pendingConfQuery).sort({ createdAt: -1 });
        const pendingItems = pendingConf?.pendingOrderData?.items || [];
        const pendingMedNames = pendingItems.map(i => i.medicine_name || i.name).filter(Boolean);

        // 1. Fraud / Duplicate SHA-256 Image Hash Check
        const imageHash = computeFileHash(req.file.path);
        const dupCheck = await inspectDuplicateImageHash(imageHash, userId);
        if (dupCheck.crossAccountReuse) {
            if (fs.existsSync(req.file.path)) {
                try { fs.unlinkSync(req.file.path); } catch (e) { }
            }
            return res.status(409).json({
                error: 'Duplicate fraud alert: this exact prescription image is already registered under another patient account.'
            });
        }

        if (dupCheck.sameUserPending) {
            if (fs.existsSync(req.file.path)) {
                try { fs.unlinkSync(req.file.path); } catch (e) { }
            }
            const existingPend = dupCheck.sameUserPending;
            const pendMeds = existingPend.extractedData?.detectedMedicines || [];
            const pendDetailed = existingPend.extractedData?.medicationsDetailed || [];

            if (pendingMedNames.length > 0) {
                const allMatched = pendingMedNames.every(pm =>
                    pendMeds.some(dm => medicineMatchesCandidate(pm, dm))
                    || pendDetailed.some(md => medicineMatchesCandidate(pm, md))
                );
                if (!allMatched) {
                    const rejectReason = `Requested medicine(s) (${pendingMedNames.join(', ')}) not present on this prescription. Uploaded document only contains: ${pendMeds.join(', ') || 'None'}.`;
                    return res.json({
                        message: 'Prescription rejected due to medicine mismatch',
                        prescriptionId: existingPend._id,
                        prescriptionChecklist: null,
                        resumedOrder: null,
                        analysis: {
                            status: 'REJECTED',
                            decision: 'REJECT',
                            confidence: existingPend.extractedData?.confidence || 90,
                            detectedMedicines: pendMeds,
                            doctorName: existingPend.issuedBy || existingPend.extractedData?.doctorName,
                            dosage: existingPend.extractedData?.dosage,
                            validationNotes: rejectReason
                        }
                    });
                }
            }

            return res.json({
                message: 'Prescription already queued for pharmacist verification',
                prescriptionId: existingPend._id,
                prescriptionChecklist: null,
                resumedOrder: null,
                analysis: {
                    status: 'PENDING_ADMIN_REVIEW',
                    decision: 'REVIEW',
                    drugClass: existingPend.drugClass,
                    confidence: existingPend.extractedData?.confidence || 90,
                    detectedMedicines: pendMeds,
                    doctorName: existingPend.issuedBy || existingPend.extractedData?.doctorName,
                    dosage: existingPend.extractedData?.dosage,
                    validationNotes: 'This prescription is already submitted and awaiting Pharmacy Admin approval before ordering.'
                }
            });
        }

        if (dupCheck.sameUserActive) {
            if (fs.existsSync(req.file.path)) {
                try { fs.unlinkSync(req.file.path); } catch (e) { }
            }
            const existing = dupCheck.sameUserActive;
            const existingMeds = existing.extractedData?.detectedMedicines || [];
            const existingDetailed = existing.extractedData?.medicationsDetailed || [];

            if (pendingMedNames.length > 0) {
                const allMatched = pendingMedNames.every(pm =>
                    existingMeds.some(dm => medicineMatchesCandidate(pm, dm))
                    || existingDetailed.some(md => medicineMatchesCandidate(pm, md))
                );
                if (!allMatched) {
                    const rejectReason = `Requested medicine(s) (${pendingMedNames.join(', ')}) not present on this prescription. Uploaded document only contains: ${existingMeds.join(', ') || 'None'}.`;
                    await recordAuditLog({
                        actorId: userId,
                        actorRole: 'SYSTEM',
                        pharmacyId: req.body?.pharmacyId || pendingConf?.pendingOrderData?.pharmacyId || null,
                        gateName: 'PRESCRIPTION_OCR_GATE',
                        targetType: 'PRESCRIPTION',
                        targetId: existing._id,
                        action: 'REJECTED',
                        reason: rejectReason,
                        details: { pendingMedNames, detectedMedicines: existingMeds }
                    });
                    await persistAgentLog({
                        userId,
                        sessionId: reqSessionId,
                        userMessage: `Uploaded prescription: ${req.file.originalname || 'document'}`,
                        agentResult: { intent: 'PRESCRIPTION_UPLOAD', answer: rejectReason },
                        workflowStatus: 'PRESCRIPTION_REJECTED'
                    });
                    return res.json({
                        message: 'Prescription rejected due to medicine mismatch',
                        prescriptionId: existing._id,
                        prescriptionChecklist: null,
                        resumedOrder: null,
                        analysis: {
                            status: 'REJECTED',
                            decision: 'REJECT',
                            confidence: existing.extractedData?.confidence || 95,
                            detectedMedicines: existingMeds,
                            doctorName: existing.issuedBy || existing.extractedData?.doctorName,
                            dosage: existing.extractedData?.dosage,
                            validationNotes: rejectReason
                        }
                    });
                }
            }

            const resumedOrder = await tryResumePendingOrderFromPrescription({
                userId,
                user,
                pendingConf,
                detectedMedicines: existingMeds,
                medicationsDetailed: existingDetailed,
                availableMedicines: allMeds,
                sessionId: reqSessionId
            });
            const checklist = resumedOrder ? null : buildPrescriptionChecklistPayload(existing, allMeds);

            return res.json({
                message: 'Active verified prescription already on file',
                prescriptionId: existing._id,
                prescriptionChecklist: checklist,
                resumedOrder,
                analysis: {
                    status: existing.status,
                    drugClass: existing.drugClass,
                    validTill: existing.validTill,
                    confidence: existing.extractedData?.confidence || 95,
                    detectedMedicines: existingMeds,
                    doctorName: existing.issuedBy || existing.extractedData?.doctorName,
                    dosage: existing.extractedData?.dosage,
                    validationNotes: 'This prescription is already verified on your account. Remaining dispensing quota is shown below.'
                }
            });
        }

        const result = await PrescriptionAgent.analyzePrescription(req.file.path, {
            patientAccountName: user?.name || ''
        });

        let medicineId = null;
        let matchedMedDoc = null;
        let pharmacyId = req.body?.pharmacyId || pendingConf?.pendingOrderData?.pharmacyId || null;

        if (result.detectedMedicines && result.detectedMedicines.length > 0) {
            for (const cand of result.detectedMedicines) {
                matchedMedDoc = allMeds.find(m => medicineMatchesCandidate(m, cand));
                if (matchedMedDoc) {
                    medicineId = matchedMedDoc._id;
                    break;
                }
            }
        }

        if (result.status === 'REJECTED') {
            if (fs.existsSync(req.file.path)) {
                try { fs.unlinkSync(req.file.path); } catch (e) { }
            }
            return res.status(422).json({
                error: result.validationNotes || 'Uploaded document could not be validated as a medical prescription.',
                analysis: result
            });
        }

        // Direct agent rejection if patient has a pending required medicine that is NOT in this prescription
        if (pendingMedNames.length > 0) {
            const allPendingMatched = pendingMedNames.every(pm =>
                (result.detectedMedicines || []).some(dm => medicineMatchesCandidate(pm, dm))
                || (result.medicationsDetailed || []).some(md => medicineMatchesCandidate(pm, md))
            );
            if (!allPendingMatched) {
                if (fs.existsSync(req.file.path)) {
                    try { fs.unlinkSync(req.file.path); } catch (e) { }
                }
                const mismatchReason = `Requested medicine(s) (${pendingMedNames.join(', ')}) not present on this prescription. Uploaded document only contains: ${(result.detectedMedicines || []).join(', ') || 'None'}.`;
                const rejectedPresc = await new Prescription({
                    userId,
                    pharmacyId,
                    medicineId,
                    imageUrl: '',
                    status: 'REJECTED',
                    rejectionReason: mismatchReason,
                    issuedBy: result.doctorName || 'Extracted via OCR',
                    extractedData: {
                        confidence: result.confidence,
                        handwritingClarity: result.handwritingClarity || 'N/A',
                        detectedMedicines: result.detectedMedicines,
                        medicationsDetailed: result.medicationsDetailed || [],
                        doctorName: result.doctorName,
                        patientName: result.patientName,
                        dosage: result.dosage,
                        validationNotes: mismatchReason,
                        rawText: result.extractedData?.rawText || ''
                    }
                }).save();

                await recordAuditLog({
                    actorId: userId,
                    actorRole: 'SYSTEM',
                    pharmacyId,
                    gateName: 'PRESCRIPTION_OCR_GATE',
                    targetType: 'PRESCRIPTION',
                    targetId: rejectedPresc._id,
                    action: 'REJECTED',
                    reason: mismatchReason,
                    details: { pendingMedNames, detectedMedicines: result.detectedMedicines }
                });
                await persistAgentLog({
                    userId,
                    sessionId: reqSessionId,
                    userMessage: `Uploaded prescription: ${req.file.originalname || 'document'}`,
                    agentResult: { intent: 'PRESCRIPTION_UPLOAD', answer: mismatchReason },
                    workflowStatus: 'PRESCRIPTION_REJECTED'
                });

                return res.json({
                    message: 'Prescription rejected due to medicine mismatch',
                    prescriptionId: rejectedPresc._id,
                    prescriptionChecklist: null,
                    resumedOrder: null,
                    analysis: {
                        ...result,
                        status: 'REJECTED',
                        decision: 'REJECT',
                        validationNotes: mismatchReason
                    }
                });
            }
        }

        let imageUrl = '';
        let cloudinaryPublicId = null;

        if (result.status === 'VERIFIED' || result.status === 'PENDING_ADMIN_REVIEW') {
            const uploadResult = await uploadPrescriptionImage(req.file.path);
            imageUrl = uploadResult.url;
            cloudinaryPublicId = uploadResult.publicId;
        } else {
            if (fs.existsSync(req.file.path)) {
                try { fs.unlinkSync(req.file.path); } catch (e) { }
            }
        }

        const validIssuedDate = (result.issuedDate instanceof Date && !isNaN(result.issuedDate.getTime()))
            ? result.issuedDate
            : (typeof result.issuedDate === 'string' ? PrescriptionAgent.parsePrescriptionDate(result.issuedDate) : null);

        const validityDays = Number(result.validityDays || (matchedMedDoc?.isChronic ? 180 : 30));
        const now = new Date();
        const minExpiry = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);
        const validTill = validIssuedDate
            ? new Date(validIssuedDate.getTime() + validityDays * 24 * 60 * 60 * 1000)
            : minExpiry;
        if (validIssuedDate && validTill <= now && result.status !== 'EXPIRED') {
            result.status = 'EXPIRED';
            result.decision = 'REJECT';
            result.validationNotes = `${result.validationNotes ? result.validationNotes + '; ' : ''}${result.drugClass || 'ACUTE'} prescription exceeded ${validityDays}-day validity window.`;
        }

        const prescription = new Prescription({
            userId,
            pharmacyId,
            medicineId,
            imageHash,
            imageUrl,
            cloudinaryPublicId,
            status: result.status,
            drugClass: result.drugClass || (matchedMedDoc?.isChronic ? 'CHRONIC' : 'ACUTE'),
            issuedBy: result.doctorName || 'Pending Extraction',
            validTill,
            isReusable: Boolean(matchedMedDoc?.isChronic || result.isReusable),
            dispensingLedger: Array.isArray(result.dispensingLedger) ? result.dispensingLedger : [],
            autoVerifiedByAgent: (result.status === 'VERIFIED'),
            extractedData: {
                confidence: result.confidence,
                handwritingClarity: result.handwritingClarity || 'N/A',
                detectedMedicines: result.detectedMedicines,
                medicationsDetailed: result.medicationsDetailed || [],
                doctorName: result.doctorName,
                doctorRegNo: result.doctorRegNo || null,
                patientName: result.patientName,
                patientMismatch: Boolean(result.patientMismatch),
                hospitalAddress: result.hospitalAddress,
                issuedDate: validIssuedDate,
                dosage: result.dosage,
                validationNotes: result.validationNotes || (result.reasons ? result.reasons.join(', ') : ''),
                rawText: result.extractedData?.rawText || ''
            }
        });
        await prescription.save();
        const prescriptionChecklist = result.status === 'VERIFIED'
            ? buildPrescriptionChecklistPayload(prescription, allMeds)
            : null;

        await recordAuditLog({
            actorId: userId,
            actorRole: 'SYSTEM',
            pharmacyId,
            gateName: 'PRESCRIPTION_OCR_GATE',
            targetType: 'PRESCRIPTION',
            targetId: prescription._id,
            action: result.status,
            reason: prescription.extractedData.validationNotes,
            details: {
                confidence: result.confidence,
                detectedMedicines: result.detectedMedicines,
                patientMismatch: Boolean(result.patientMismatch)
            }
        });

        if (result.status === 'PENDING_ADMIN_REVIEW') {
            const adminNotif = await new Notification({
                userId,
                pharmacyId,
                recipientRole: 'ADMIN',
                type: 'prescription_alert',
                message: `⚠️ Prescription uploaded via AI chat requires review: ${result.reasons ? result.reasons.join(', ') : 'Low confidence score'}`,
                medicineId
            }).save();

            if (global.io) {
                global.io.to(String(userId)).emit('prescription_updated', prescription);
            }
            emitToPharmacyAdmins(pharmacyId, 'notification', adminNotif);
            emitToPharmacyAdmins(pharmacyId, 'prescription_review_needed', prescription);
            emitToPharmacyAdmins(pharmacyId, 'prescription_updated', prescription);
        } else {
            if (global.io) {
                global.io.to(String(userId)).emit('prescription_updated', prescription);
            }
            emitToPharmacyAdmins(pharmacyId, 'prescription_updated', prescription);
        }

        // If matched & verified against a pending order, immediately execute/resume the following workflow
        let resumedOrder = null;
        if (pendingConf?.pendingOrderData?.items?.length && result.status === 'VERIFIED') {
            resumedOrder = await tryResumePendingOrderFromPrescription({
                userId,
                user,
                pendingConf,
                detectedMedicines: result.detectedMedicines,
                medicationsDetailed: result.medicationsDetailed,
                availableMedicines: allMeds,
                sessionId: reqSessionId
            });
        }

        await persistAgentLog({
            userId,
            sessionId: reqSessionId,
            userMessage: `Uploaded prescription: ${req.file.originalname || 'document'}`,
            agentResult: {
                intent: 'PRESCRIPTION_UPLOAD',
                answer: `Prescription status: ${result.status} (${result.confidence || 0}% confidence). Detected: ${(result.detectedMedicines || []).join(', ') || 'None'}.`
            },
            workflowStatus: resumedOrder ? 'AWAITING_PHARMACY_SELECTION' : `PRESCRIPTION_${result.status}`
        });

        res.json({
            message: 'Prescription uploaded and analyzed',
            analysis: {
                ...result,
                drugClass: prescription.drugClass,
                validTill: prescription.validTill
            },
            prescriptionId: prescription._id,
            prescriptionChecklist: resumedOrder ? null : prescriptionChecklist,
            resumedOrder
        });
    } catch (error) {
        if (req.file?.path && fs.existsSync(req.file.path)) {
            try { fs.unlinkSync(req.file.path); } catch (e) { }
        }
        console.error("Prescription Upload Error:", error);
        res.status(500).json({ error: error.message });
    }
};
