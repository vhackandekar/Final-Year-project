const crypto = require('crypto');
const fs = require('fs');
const Prescription = require('../schema/Prescription');

const FORM_PREFIXES = /\b(tab|tablet|tablets|cap|capsule|capsules|syp|syrup|inj|injection|oint|ointment|gel|drop|drops|cream|powder|suspension|susp)\b\.?/gi;
const STRENGTH_TOKEN_RE = /\b(\d+(?:\.\d+)?)\s*(mg|mcg|ug|g|ml|iu|%)\b/gi;

const ANTIBIOTIC_RE = /\b(amoxicillin|amoxiclav|augmentin|azithromycin|ciprofloxacin|cefixime|cefuroxime|cefpodoxime|levofloxacin|ofloxacin|doxycycline|metronidazole|clarithromycin|cephalexin|clindamycin|erythromycin)\b/i;
const CONTROLLED_RE = /\b(alprazolam|diazepam|clonazepam|lorazepam|zolpidem|tramadol|codeine|morphine|tapentadol|pregabalin|gabapentin|methylphenidate|modafinil|nitrazepam)\b/i;
const CHRONIC_RE = /\b(metformin|glimepiride|sitagliptin|insulin|amlodipine|telmisartan|losartan|enalapril|atenolol|metoprolol|atorvastatin|rosuvastatin|thyroxine|levothyroxine|montelukast|salbutamol|budesonide|ecosprin|clopidogrel|warfarin)\b/i;

/**
 * Compute deterministic SHA-256 hash of an uploaded prescription file for fraud/duplicate detection.
 */
function computeFileHash(filePath) {
    try {
        if (!filePath || !fs.existsSync(filePath)) return null;
        const buf = fs.readFileSync(filePath);
        return crypto.createHash('sha256').update(buf).digest('hex');
    } catch {
        return null;
    }
}

/**
 * Check if exact imageHash already exists across another account (fraud/sharing)
 * or is already an active verified prescription on this user's own account.
 */
async function inspectDuplicateImageHash(imageHash, userId) {
    if (!imageHash) return { crossAccountReuse: false, sameUserActive: null };

    const crossAccount = await Prescription.findOne({
        imageHash,
        userId: { $ne: userId },
        status: { $in: ['VERIFIED', 'PENDING_ADMIN_REVIEW', 'EXPIRED'] }
    }).lean();
    if (crossAccount) {
        return { crossAccountReuse: true, sameUserActive: null };
    }

    const sameUserActive = await Prescription.findOne({
        imageHash,
        userId,
        status: 'VERIFIED',
        validTill: { $gt: new Date() }
    }).sort({ createdAt: -1 });

    const sameUserPending = !sameUserActive
        ? await Prescription.findOne({
            imageHash,
            userId,
            status: 'PENDING_ADMIN_REVIEW'
        }).sort({ createdAt: -1 })
        : null;

    return {
        crossAccountReuse: false,
        sameUserActive: sameUserActive || null,
        sameUserPending: sameUserPending || null
    };
}

/**
 * Normalize medicine label for consistent matching across OCR, inventory, and generic names.
 */
function normalizeMedText(str) {
    return String(str || '')
        .toLowerCase()
        .replace(FORM_PREFIXES, ' ')
        .replace(/(\d+(?:\.\d+)?)\s+(mg|mcg|ug|g|ml|iu|%)\b/gi, '$1$2')
        .replace(/[^a-z0-9.\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractStrengthTokens(str) {
    const tokens = [];
    const text = String(str || '').toLowerCase();
    let m;
    const re = new RegExp(STRENGTH_TOKEN_RE.source, 'gi');
    while ((m = re.exec(text)) !== null) {
        tokens.push(`${m[1]}${m[2]}`);
    }
    // Common Indian brand bare strengths like "Dolo 650", "Calpol 500"
    if (tokens.length === 0) {
        const bareStrength = text.match(/\b(250|325|400|500|625|650|1000)\b/);
        if (bareStrength) tokens.push(`${bareStrength[1]}mg`);
    }
    return tokens;
}

function extractBaseNameTokens(str) {
    const norm = normalizeMedText(str).replace(STRENGTH_TOKEN_RE, ' ');
    return norm
        .split(/\s+/)
        .map(w => w.trim())
        .filter(w => w.length >= 4 && !/^\d+$/.test(w));
}

/**
 * Classify prescription drug class and realistic clinical lifetime (days).
 */
function classifyDrugValidity(medNames = [], matchedMedDocs = []) {
    const combined = [
        ...(Array.isArray(medNames) ? medNames : []),
        ...(Array.isArray(matchedMedDocs) ? matchedMedDocs.map(m => `${m?.name || ''} ${m?.genericName || ''} ${m?.therapeuticClass || ''}`) : [])
    ].join(' ');

    const anyChronicDoc = Array.isArray(matchedMedDocs) && matchedMedDocs.some(m => Boolean(m?.isChronic));

    if (CONTROLLED_RE.test(combined)) {
        return { drugClass: 'CONTROLLED', validityDays: 14, isReusable: false, requiresManualSignOff: true };
    }
    if (ANTIBIOTIC_RE.test(combined)) {
        return { drugClass: 'ANTIBIOTIC', validityDays: 14, isReusable: false, requiresManualSignOff: false };
    }
    if (anyChronicDoc || CHRONIC_RE.test(combined)) {
        return { drugClass: 'CHRONIC', validityDays: 180, isReusable: true, requiresManualSignOff: false };
    }
    return { drugClass: 'ACUTE', validityDays: 30, isReusable: false, requiresManualSignOff: false };
}

/**
 * Estimate daily frequency from dosage string (e.g. "1-1-1" -> 3, "1-0-1" -> 2, "twice" -> 2).
 */
function parseDailyFrequency(dosageStr) {
    const d = String(dosageStr || '').toLowerCase();
    const pattern = d.match(/\b([0-3])-([0-3])-([0-3])\b/);
    if (pattern) {
        const sum = Number(pattern[1]) + Number(pattern[2]) + Number(pattern[3]);
        if (sum > 0) return sum;
    }
    if (/\b(qid|four times|4 times)\b/i.test(d)) return 4;
    if (/\b(tds|tid|thrice|3 times|three times)\b/i.test(d)) return 3;
    if (/\b(bd|bid|twice|2 times|two times|morning and evening)\b/i.test(d)) return 2;
    if (/\b(od|once|1 per day|daily|bedtime|sos|prn)\b/i.test(d)) return 1;
    const perDay = d.match(/\b(\d+)\s*(?:times?\s*(?:a\s*)?day|per\s*day|\/\s*day)\b/i);
    if (perDay) return Math.max(1, Math.min(6, Number(perDay[1])));
    return 1;
}

function parseDurationDays(text, defaultDays = 5) {
    const m = String(text || '').match(/\b(?:for|x)?\s*(\d{1,2})\s*days?\b/i);
    if (m) return Math.max(1, Math.min(90, Number(m[1])));
    const wk = String(text || '').match(/\b(\d{1,2})\s*weeks?\b/i);
    if (wk) return Math.max(1, Math.min(90, Number(wk[1]) * 7));
    return defaultDays;
}

function findBestInventoryDoc(matchedMedDocs, rawMedName) {
    if (!Array.isArray(matchedMedDocs) || matchedMedDocs.length === 0) return null;
    // Prefer direct name match before genericName fallback
    return matchedMedDocs.find(m => medicineMatchesCandidate({ name: m.name }, rawMedName))
        || matchedMedDocs.find(m => medicineMatchesCandidate(m, rawMedName))
        || null;
}

/**
 * Build structured per-medicine dispensing quota ledger from extracted OCR details.
 */
function buildDispensingLedger(medicationsDetailed = [], detectedMedicines = [], fallbackDosage = '', matchedMedDocs = []) {
    const rows = [];
    const detailedList = Array.isArray(medicationsDetailed) ? medicationsDetailed : [];

    const addOrMergeRow = (rawName, dm = null) => {
        const cleanRaw = String(rawName || '').replace(/\(generic:[^)]*\)/gi, '').trim();
        if (!cleanRaw) return;
        const matchedDoc = findBestInventoryDoc(matchedMedDocs, cleanRaw);
        const resolvedName = matchedDoc?.name || cleanRaw;

        const alreadyIn = rows.some(r =>
            normalizeMedText(r.medicineName) === normalizeMedText(resolvedName)
            || medicineMatchesCandidate(r.medicineName, resolvedName)
        );
        if (alreadyIn) return;

        const dosage = String(dm?.dosage || fallbackDosage || 'As directed by doctor').trim();
        const durationDays = Number(dm?.durationDays) > 0
            ? Number(dm.durationDays)
            : parseDurationDays(dosage, matchedDoc?.isChronic ? 30 : 5);
        const dailyFreq = parseDailyFrequency(dosage);
        const explicitQty = Number(dm?.prescribedQty);
        const computedQty = Number.isFinite(explicitQty) && explicitQty > 0
            ? Math.round(explicitQty)
            : Math.max(2, Math.min(60, dailyFreq * durationDays));

        rows.push({
            medicineName: resolvedName,
            genericName: dm?.genericName || matchedDoc?.genericName || '',
            dosage,
            durationDays,
            prescribedQty: computedQty,
            dispensedQty: 0,
            remainingQty: computedQty
        });
    };

    for (const dm of detailedList) {
        addOrMergeRow(dm?.name, dm);
    }

    for (const rawName of (Array.isArray(detectedMedicines) ? detectedMedicines : [])) {
        addOrMergeRow(rawName, null);
    }

    return rows;
}

/**
 * Checks whether a Medicine record (or medicine name string) matches an OCR candidate name.
 * Matches exact/normalized names, space-insensitive strengths, and generic names while
 * guarding against conflicting strength mismatches (e.g. 500mg vs 650mg).
 */
function medicineMatchesCandidate(medicineOrName, candidateName) {
    if (!medicineOrName || !candidateName) return false;

    const candStr = typeof candidateName === 'object'
        ? [candidateName.medicineName, candidateName.name, candidateName.genericName, candidateName.strength].filter(Boolean).join(' ')
        : String(candidateName);

    const candNorm = normalizeMedText(candStr);
    if (!candNorm) return false;

    const targetNames = [];
    if (typeof medicineOrName === 'string') {
        targetNames.push(medicineOrName);
    } else {
        if (medicineOrName.name) targetNames.push(medicineOrName.name);
        if (medicineOrName.medicineName) targetNames.push(medicineOrName.medicineName);
        if (medicineOrName.genericName) targetNames.push(medicineOrName.genericName);
    }

    const candStrengths = extractStrengthTokens(candStr);
    const candBaseTokens = extractBaseNameTokens(candStr);
    const medWholeStrengths = typeof medicineOrName === 'string'
        ? extractStrengthTokens(medicineOrName)
        : extractStrengthTokens([medicineOrName.name, medicineOrName.medicineName, medicineOrName.dosage].filter(Boolean).join(' '));

    for (const target of targetNames) {
        const targetNorm = normalizeMedText(target);
        if (!targetNorm) continue;

        if (targetNorm === candNorm || targetNorm.includes(candNorm) || candNorm.includes(targetNorm)) {
            const targetStrengths = medWholeStrengths.length > 0 ? medWholeStrengths : extractStrengthTokens(target);
            if (targetStrengths.length > 0 && candStrengths.length > 0) {
                const overlap = targetStrengths.some(s => candStrengths.includes(s));
                if (!overlap) continue;
            }
            return true;
        }

        const targetBaseTokens = extractBaseNameTokens(target);
        if (targetBaseTokens.length > 0 && candBaseTokens.length > 0) {
            const sharedBase = targetBaseTokens.some(tb =>
                candBaseTokens.some(cb => cb === tb || (cb.length >= 5 && tb.length >= 5 && (cb.includes(tb) || tb.includes(cb))))
            );
            if (sharedBase) {
                const targetStrengths = medWholeStrengths.length > 0 ? medWholeStrengths : extractStrengthTokens(target);
                if (targetStrengths.length > 0 && candStrengths.length > 0) {
                    const overlap = targetStrengths.some(s => candStrengths.includes(s));
                    if (!overlap) continue;
                }
                return true;
            }
        }
    }

    return false;
}

/**
 * Find matching dispensing ledger item on a Prescription, if present.
 */
function findMatchingLedgerEntry(presc, medicine) {
    if (!Array.isArray(presc?.dispensingLedger) || presc.dispensingLedger.length === 0) return null;
    return presc.dispensingLedger.find(row => medicineMatchesCandidate(medicine, row)) || null;
}

/**
 * Checks whether a Prescription document covers a requested medicine.
 */
function prescriptionCoversMedicine(presc, medicine) {
    if (!presc || !medicine) return false;
    const medId = medicine._id ? String(medicine._id) : null;
    if (medId && presc.medicineId) {
        const prescMedId = presc.medicineId._id ? String(presc.medicineId._id) : String(presc.medicineId);
        if (prescMedId === medId) return true;
        if (presc.medicineId.name && medicineMatchesCandidate(medicine, presc.medicineId.name)) return true;
    }

    if (findMatchingLedgerEntry(presc, medicine)) return true;

    const detected = Array.isArray(presc.extractedData?.detectedMedicines)
        ? presc.extractedData.detectedMedicines
        : [];
    if (detected.some(dm => medicineMatchesCandidate(medicine, dm))) return true;

    const detailed = Array.isArray(presc.extractedData?.medicationsDetailed)
        ? presc.extractedData.medicationsDetailed
        : [];
    if (detailed.some(d => medicineMatchesCandidate(medicine, d))) return true;

    return false;
}

/**
 * Resolves the patient's authoritative prescription & per-medicine quota status for a given medicine.
 * Returns { state: 'VALID' | 'QUOTA_EXCEEDED' | 'PENDING_REVIEW' | 'EXPIRED' | 'ALREADY_USED' | 'REJECTED_MATCH' | 'MISSING', prescription, ledgerEntry, remainingQty, coveredByOtherPresc }
 */
async function resolvePrescriptionForMedicine(userId, medicine, now = new Date(), requestedQty = 1) {
    const allUserPrescs = await Prescription.find({ userId })
        .populate('medicineId', 'name genericName')
        .sort({ createdAt: -1 });

    const matching = allUserPrescs.filter(p => prescriptionCoversMedicine(p, medicine));
    const qtyNeeded = Math.max(1, Number(requestedQty) || 1);

    // 1. Active verified prescriptions with per-medicine quota check
    const activeVerifiedList = matching.filter(p =>
        p.status === 'VERIFIED'
        && (!p.validTill || new Date(p.validTill) > now)
    );

    let quotaExceededCandidate = null;
    let exhaustedCandidate = null;

    for (const p of activeVerifiedList) {
        const entry = findMatchingLedgerEntry(p, medicine);
        if (entry) {
            if (entry.remainingQty <= 0 && !p.isReusable) {
                exhaustedCandidate = exhaustedCandidate || p;
                continue;
            }
            if (!p.isReusable && qtyNeeded > entry.remainingQty) {
                quotaExceededCandidate = quotaExceededCandidate || { prescription: p, ledgerEntry: entry };
                continue;
            }
            return {
                state: 'VALID',
                prescription: p,
                ledgerEntry: entry,
                remainingQty: entry.remainingQty,
                coveredByOtherPresc: null
            };
        }

        // Legacy Rx without dispensingLedger
        if (p.isReusable || !p.isUsed) {
            return { state: 'VALID', prescription: p, ledgerEntry: null, remainingQty: null, coveredByOtherPresc: null };
        }
        exhaustedCandidate = exhaustedCandidate || p;
    }

    if (quotaExceededCandidate) {
        return {
            state: 'QUOTA_EXCEEDED',
            prescription: quotaExceededCandidate.prescription,
            ledgerEntry: quotaExceededCandidate.ledgerEntry,
            remainingQty: quotaExceededCandidate.ledgerEntry.remainingQty,
            prescribedQty: quotaExceededCandidate.ledgerEntry.prescribedQty,
            coveredByOtherPresc: null
        };
    }

    // 2. Pending pharmacist review / scanning
    const pending = matching.find(p =>
        ['UPLOADED', 'OCR_PARSED', 'PENDING_ADMIN_REVIEW'].includes(p.status)
    );
    if (pending) {
        return { state: 'PENDING_REVIEW', prescription: pending, coveredByOtherPresc: null };
    }

    // 3. Expired verified / EXPIRED record
    const expired = matching.find(p =>
        p.status === 'EXPIRED' || (p.status === 'VERIFIED' && p.validTill && new Date(p.validTill) <= now)
    );
    if (expired) {
        return { state: 'EXPIRED', prescription: expired, coveredByOtherPresc: null };
    }

    // 4. Acute prescription quota completely exhausted
    if (exhaustedCandidate || matching.find(p => p.status === 'VERIFIED' && !p.isReusable && p.isUsed)) {
        const used = exhaustedCandidate || matching.find(p => p.status === 'VERIFIED' && !p.isReusable && p.isUsed);
        return { state: 'ALREADY_USED', prescription: used, coveredByOtherPresc: null };
    }

    // 5. Latest matching upload was explicitly rejected
    const rejected = matching.find(p => p.status === 'REJECTED');
    if (rejected) {
        return { state: 'REJECTED_MATCH', prescription: rejected, coveredByOtherPresc: null };
    }

    // 6. None matched this medicine — check if user recently uploaded a valid Rx for OTHER medicines
    const latestOtherVerified = allUserPrescs.find(p =>
        p.status === 'VERIFIED' && (!p.validTill || new Date(p.validTill) > now)
    ) || null;

    return { state: 'MISSING', prescription: null, coveredByOtherPresc: latestOtherVerified };
}

/**
 * Checks whether OCR-extracted patientName matches the logged-in account name.
 */
function checkPatientNameConsistency(accountName, extractedPatientName) {
    const clean = (s) => String(s || '')
        .toLowerCase()
        .replace(/\b(mr|mrs|ms|miss|shri|smt|dr|master|baby)\b\.?/gi, ' ')
        .replace(/[^a-z\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length >= 2);

    const extTokens = clean(extractedPatientName);
    const accTokens = clean(accountName);
    if (extTokens.length === 0 || accTokens.length === 0) {
        return { mismatch: false, reason: null };
    }

    const hasOverlap = extTokens.some(et =>
        accTokens.some(at => at === et || (at.length >= 4 && et.length >= 4 && (at.includes(et) || et.includes(at))))
    );
    if (!hasOverlap) {
        return {
            mismatch: true,
            reason: `Patient name on prescription ("${extractedPatientName}") differs from account holder ("${accountName}")`
        };
    }
    return { mismatch: false, reason: null };
}

function buildPrescriptionChecklistPayload(prescriptionDoc, allMedicines = []) {
    if (!prescriptionDoc) return null;
    const rows = Array.isArray(prescriptionDoc.dispensingLedger) && prescriptionDoc.dispensingLedger.length > 0
        ? prescriptionDoc.dispensingLedger
        : (prescriptionDoc.extractedData?.detectedMedicines || []).map(name => ({
            medicineName: name,
            dosage: prescriptionDoc.extractedData?.dosage || 'As directed',
            durationDays: 5,
            prescribedQty: 10,
            dispensedQty: 0,
            remainingQty: 10
        }));

    return {
        prescriptionId: String(prescriptionDoc._id),
        status: prescriptionDoc.status,
        drugClass: prescriptionDoc.drugClass || 'GENERAL',
        isReusable: Boolean(prescriptionDoc.isReusable),
        validTill: prescriptionDoc.validTill,
        doctorName: prescriptionDoc.issuedBy || prescriptionDoc.extractedData?.doctorName || null,
        items: rows.map(row => {
            const stockMatches = allMedicines.filter(m => medicineMatchesCandidate(m, row.medicineName) && Number(m.stock || 0) > 0);
            const minPrice = stockMatches.length > 0 ? Math.min(...stockMatches.map(m => Number(m.price || 0))) : null;
            return {
                medicineName: row.medicineName,
                dosage: row.dosage || 'As directed',
                durationDays: row.durationDays || 5,
                prescribedQty: Number(row.prescribedQty || 10),
                remainingQty: Number(row.remainingQty ?? row.prescribedQty ?? 10),
                inStock: stockMatches.length > 0,
                minPrice
            };
        })
    };
}

module.exports = {
    computeFileHash,
    inspectDuplicateImageHash,
    normalizeMedText,
    classifyDrugValidity,
    buildDispensingLedger,
    buildPrescriptionChecklistPayload,
    medicineMatchesCandidate,
    findMatchingLedgerEntry,
    prescriptionCoversMedicine,
    resolvePrescriptionForMedicine,
    checkPatientNameConsistency
};
