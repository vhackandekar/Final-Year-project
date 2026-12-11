const Tesseract = require('tesseract.js');
const path = require('path');
const fs = require('fs');
const Medicine = require('../schema/Medicine');
const SystemConfig = require('../schema/SystemConfig');
const {
    medicineMatchesCandidate,
    checkPatientNameConsistency,
    classifyDrugValidity,
    buildDispensingLedger
} = require('../utils/prescriptionMatcher');

/**
 * ────────────────────────────────────────────────────────────────────
 * CLINICAL PRESCRIPTION OCR & VALIDATION ENGINE
 * ────────────────────────────────────────────────────────────────────
 * Tier 1: Gemini 2.5 Flash Multimodal Vision
 * Tier 2: Tesseract OCR + Groq Clinical Reasoner (Fallback)
 */
class PrescriptionAgent {
    /**
     * MAIN ENTRY POINT: Performs High-Precision Multimodal Vision & OCR
     */
    async analyzePrescription(imagePath, options = {}) {
        const patientAccountName = options?.patientAccountName || '';
        console.log(`[OCR_SYSTEM] Processing prescription: ${imagePath}`);

        try {
            const config = await SystemConfig.findOne({ key: 'GLOBAL' }).lean();
            const ocrThreshold = config?.ocrAutoVerifyConfidence || 70;
            const absolutePath = path.resolve(imagePath);
            const inventory = await Medicine.find({}).select('name genericName therapeuticClass isChronic');
            const inventoryCatalog = [];
            const seenNames = new Set();
            for (const item of inventory) {
                const key = String(item.name || '').toLowerCase();
                if (key && !seenNames.has(key)) {
                    seenNames.add(key);
                    inventoryCatalog.push(item.name);
                }
            }

            // =========================================================================
            // TIER 1: MULTIMODAL VISION AI
            // =========================================================================
            if (process.env.GEMINI_API_KEY) {
                try {
                    const visionResult = await this._analyzeWithGeminiVision(absolutePath, inventoryCatalog, ocrThreshold, patientAccountName, inventory);
                    if (visionResult) {
                        console.log(`✅ [VISION_OCR] Gemini Vision processed prescription: ${visionResult.status} (${visionResult.confidence}% confidence, Meds: [${(visionResult.detectedMedicines || []).join(', ')}])`);
                        return visionResult;
                    }
                } catch (visionErr) {
                    console.warn("[VISION_OCR] Gemini Vision fallback triggered:", visionErr.message);
                }
            }

            // =========================================================================
            // TIER 2: TESSERACT CLASSICAL OCR + GROQ CLINICAL REASONER (FALLBACK)
            // =========================================================================
            const result = await Tesseract.recognize(absolutePath, 'eng');
            const rawOriginalText = String(result.data.text || '');
            const rawText = rawOriginalText.toLowerCase();
            let confidence = Number(result.data.confidence || 0);

            console.log(`[OCR_SYSTEM] Tesseract text extracted with ${confidence}% confidence`);

            const uniqueMedsMap = new Map();
            for (const item of inventory) {
                if (!uniqueMedsMap.has(item.name.toLowerCase())) {
                    uniqueMedsMap.set(item.name.toLowerCase(), item);
                }
            }
            let detectedMeds = [];
            for (const item of uniqueMedsMap.values()) {
                if (medicineMatchesCandidate(item, rawText)) {
                    detectedMeds.push(item.name);
                }
            }

            const dateMatch = rawOriginalText.match(/\b(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})\b/);
            const dosageMatch = rawOriginalText.match(/\b(\d+(?:\.\d+)?\s*(?:mg|ml|mcg|g|iu|tab(?:let)?s?|cap(?:sule)?s?)(?:\s*(?:1-0-1|1-1-1|0-0-1|od|bd|tds|twice|thrice|daily))?)\b/i);
            const drNameMatch = rawOriginalText.match(/(?:^|\n)\s*(?:dr\.?|doctor)\s+([a-z][a-z\s\.]{2,40})/i);
            const addressMatch = rawOriginalText.match(/(?:clinic|hospital|address)\s*[:\-]\s*([^\n]{5,80})/i);

            let doctorName = drNameMatch ? `Dr. ${drNameMatch[1].trim()}` : null;
            let rawDateStr = dateMatch ? dateMatch[1].trim() : null;
            let dosage = dosageMatch ? dosageMatch[1].trim() : null;
            let address = addressMatch ? addressMatch[1].trim() : null;
            let patientName = null;
            let medicationsDetailed = [];
            let isPrescription = Boolean(doctorName || /\b(rx|prescription|opd|reg\.?\s*no|mbbs|md)\b/i.test(rawOriginalText));

            const readableChars = rawOriginalText.replace(/[^a-z0-9]/gi, '').length;
            if (readableChars < 20) {
                confidence = Math.min(confidence, 45);
            }

            // 3. AI-Assisted Clinical Verification (Groq LPU)
            if (process.env.GROQ_API_KEY && readableChars >= 10) {
                try {
                    const Groq = require('groq-sdk');
                    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
                    const candidateModels = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"];

                    const prompt = `You are a clinical pharmacist AI. Analyze this OCR-extracted text from a medical prescription:
"${rawOriginalText.slice(0, 1500)}"

Pharmacy Available Inventory: ${JSON.stringify(inventoryCatalog)}

Task:
1. Is this a genuine medical prescription? (Yes ONLY if it shows doctor/clinic context, Rx symbol, or valid medical prescribing instructions)
2. Identify ALL prescribed medicines (matching Pharmacy Available Inventory names where equivalent, otherwise exact prescribed name).
3. Extract doctorName, patientName, dosage instructions, and issuedDate (YYYY-MM-DD or null). Never invent values absent from OCR text.

Respond strictly in JSON format:
{
  "isPrescription": true,
  "detectedMedicines": ["Medicine Name"],
  "medicationsDetailed": [{ "name": "Medicine Name", "genericName": "", "strength": "", "dosage": "" }],
  "doctorName": "Doctor or Clinic name or null",
  "patientName": "Patient name or null",
  "dosage": "dosage summary or null",
  "issuedDate": "YYYY-MM-DD or null",
  "confidenceScore": 0.85
}`;

                    for (const m of candidateModels) {
                        try {
                            const comp = await groq.chat.completions.create({
                                messages: [
                                    { role: "system", content: "You are a strict clinical OCR verifier. Never invent medicines, doctor names, or dates that are not clearly present in the OCR text." },
                                    { role: "user", content: prompt }
                                ],
                                model: m,
                                temperature: 0.1,
                                response_format: { type: "json_object" }
                            });
                            const parsed = JSON.parse(comp.choices[0].message.content);
                            if (parsed) {
                                isPrescription = Boolean(parsed.isPrescription);
                                if (Array.isArray(parsed.detectedMedicines) && parsed.detectedMedicines.length > 0) {
                                    detectedMeds = [...new Set([...detectedMeds, ...parsed.detectedMedicines.map(x => String(x).trim()).filter(Boolean)])];
                                }
                                if (Array.isArray(parsed.medicationsDetailed)) medicationsDetailed = parsed.medicationsDetailed;
                                if (parsed.doctorName && !doctorName) doctorName = parsed.doctorName;
                                if (parsed.patientName && !patientName) patientName = parsed.patientName;
                                if (parsed.dosage && !dosage) dosage = parsed.dosage;
                                if (parsed.issuedDate && !rawDateStr) rawDateStr = parsed.issuedDate;
                                if (parsed.isPrescription && detectedMeds.length > 0 && readableChars >= 20) {
                                    if (typeof parsed.confidenceScore === 'number') {
                                        const scaled = parsed.confidenceScore <= 1 ? Math.round(parsed.confidenceScore * 100) : Math.round(parsed.confidenceScore);
                                        confidence = Math.max(confidence, Math.min(95, scaled));
                                    }
                                }
                                break;
                            }
                        } catch (e) {}
                    }
                } catch (e) {
                    console.warn("[PRESCRIPTION_AI] Groq extraction skipped:", e.message);
                }
            }

            const matchedDocs = inventory.filter(m => detectedMeds.some(dm => medicineMatchesCandidate(m, dm)));
            const parsedIssuedDate = this.parsePrescriptionDate(rawDateStr);
            const verdict = this._evaluateClinicalValidity({
                isPrescription,
                detectedMedicines: detectedMeds,
                medicationsDetailed,
                doctorName,
                patientName,
                issuedDate: parsedIssuedDate,
                rawIssuedDate: rawDateStr,
                dosage,
                confidence,
                handwritingClarity: confidence >= 80 ? 'GOOD' : (confidence >= 60 ? 'AVERAGE' : 'POOR'),
                tamperOrInvalidFlags: readableChars < 20 ? ['Document text is nearly unreadable or blank'] : []
            }, { ocrThreshold, patientAccountName, matchedMedDocs: matchedDocs });

            const dispensingLedger = buildDispensingLedger(medicationsDetailed, detectedMeds, dosage, matchedDocs);

            console.log(`[OCR_SYSTEM] Result: Decision=${verdict.decision}, Status=${verdict.status}, Class=${verdict.drugClass}, Meds=[${detectedMeds.join(', ')}], Confidence=${Math.round(confidence)}%`);

            return {
                status: verdict.status,
                decision: verdict.decision,
                drugClass: verdict.drugClass,
                validityDays: verdict.validityDays,
                isReusable: verdict.isReusable,
                dispensingLedger,
                detectedMedicines: detectedMeds,
                medicationsDetailed,
                confidence: Math.round(confidence),
                reasons: verdict.reasons,
                doctorName,
                patientName,
                patientMismatch: verdict.patientMismatch,
                handwritingClarity: verdict.handwritingClarity,
                hospitalAddress: address,
                issuedDate: parsedIssuedDate,
                rawIssuedDate: rawDateStr,
                dosage,
                validationNotes: verdict.reasons.join('; '),
                extractedData: {
                    detectedMedicines: detectedMeds,
                    medicationsDetailed,
                    date: parsedIssuedDate,
                    rawDate: rawDateStr,
                    dosage,
                    doctorName,
                    patientName,
                    patientMismatch: verdict.patientMismatch,
                    handwritingClarity: verdict.handwritingClarity,
                    address,
                    rawText: rawOriginalText.substring(0, 500)
                }
            };

        } catch (error) {
            console.error("[OCR_SYSTEM_ERROR]", error);
            return {
                status: "REJECTED",
                decision: "REJECT",
                confidence: 0,
                reasons: [error.message],
                validationNotes: error.message,
                detectedMedicines: []
            };
        }
    }

    /**
     * Unified Clinical Validation Gate used by both Vision OCR and Tesseract OCR.
     */
    _evaluateClinicalValidity(extracted, { ocrThreshold = 70, patientAccountName = '', matchedMedDocs = [] } = {}) {
        const detectedMeds = Array.isArray(extracted.detectedMedicines) ? extracted.detectedMedicines.filter(Boolean) : [];
        const hasMedicine = detectedMeds.length > 0;
        const cleanDocName = String(extracted.doctorName || '').trim();
        const hasDoctor = cleanDocName.length >= 3 && !/^(null|none|unknown|n\/a|extracted via ocr)$/i.test(cleanDocName);
        const hasDosage = Boolean(
            (extracted.dosage && String(extracted.dosage).trim().length >= 2)
            || (Array.isArray(extracted.medicationsDetailed) && extracted.medicationsDetailed.some(m => m?.dosage))
        );
        const clarity = ['POOR', 'AVERAGE', 'GOOD'].includes(String(extracted.handwritingClarity || '').toUpperCase())
            ? String(extracted.handwritingClarity).toUpperCase()
            : 'N/A';
        const flags = Array.isArray(extracted.tamperOrInvalidFlags) ? extracted.tamperOrInvalidFlags.filter(Boolean) : [];
        const confidence = Number(extracted.confidence || 0);

        const validityProfile = classifyDrugValidity(detectedMeds, matchedMedDocs);
        const maxAgeMs = validityProfile.validityDays * 24 * 60 * 60 * 1000;
        const now = new Date();
        const oneDayAhead = new Date(now.getTime() + 24 * 60 * 60 * 1000);

        if (!extracted.isPrescription || !hasMedicine) {
            return {
                ...validityProfile,
                status: 'REJECTED',
                decision: 'REJECT',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [
                    !extracted.isPrescription
                        ? 'Uploaded image is not recognized as a valid medical prescription.'
                        : 'No recognizable medications could be extracted from the uploaded image.'
                ]
            };
        }

        if (extracted.issuedDate instanceof Date && !isNaN(extracted.issuedDate.getTime())) {
            if (extracted.issuedDate > oneDayAhead) {
                return {
                    ...validityProfile,
                    status: 'PENDING_ADMIN_REVIEW',
                    decision: 'REVIEW',
                    patientMismatch: false,
                    handwritingClarity: clarity,
                    reasons: [`Prescription carries a future issue date (${extracted.rawIssuedDate || extracted.issuedDate.toISOString().slice(0, 10)}); routed for pharmacist verification.`]
                };
            }
            if ((now.getTime() - extracted.issuedDate.getTime()) > maxAgeMs) {
                return {
                    ...validityProfile,
                    status: 'EXPIRED',
                    decision: 'REJECT',
                    patientMismatch: false,
                    handwritingClarity: clarity,
                    reasons: [`${validityProfile.drugClass} prescription expired (issued on ${extracted.issuedDate.toLocaleDateString('en-IN')}; max validity is ${validityProfile.validityDays} days). Please upload a recent prescription.`]
                };
            }
        }

        const nameCheck = checkPatientNameConsistency(patientAccountName, extracted.patientName);
        if (nameCheck.mismatch) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: true,
                handwritingClarity: clarity,
                reasons: [`${nameCheck.reason}; routed for manual pharmacist verification.`]
            };
        }

        if (validityProfile.requiresManualSignOff) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [`Controlled / Schedule H1 medication (${detectedMeds.join(', ')}) requires mandatory pharmacist verification.`]
            };
        }

        if (extracted.hasDoctorSignature === false && extracted.hasClinicLetterhead === false) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [`No physician signature or clinic letterhead stamp detected for ${detectedMeds.join(', ')}; routed for pharmacist verification.`]
            };
        }

        if (clarity === 'POOR' || flags.length > 0) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [
                    flags.length > 0
                        ? `Document flagged for review (${flags.join(', ')}) for ${detectedMeds.join(', ')}.`
                        : `Handwriting clarity is POOR for ${detectedMeds.join(', ')}. Routed for pharmacist review.`
                ]
            };
        }

        if (!hasDoctor) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [`Doctor or clinic name/signature missing for ${detectedMeds.join(', ')}; routed for pharmacist verification.`]
            };
        }

        if (confidence < ocrThreshold) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [`Low OCR confidence (${Math.round(confidence)}% < ${ocrThreshold}%) for ${detectedMeds.join(', ')}; routed for pharmacist review.`]
            };
        }

        if (!hasDosage && !extracted.issuedDate) {
            return {
                ...validityProfile,
                status: 'PENDING_ADMIN_REVIEW',
                decision: 'REVIEW',
                patientMismatch: false,
                handwritingClarity: clarity,
                reasons: [`Missing both dosage instructions and issue date for ${detectedMeds.join(', ')}; routed for pharmacist review.`]
            };
        }

        // Mandatory Pharmacist / Admin Verification Gate: valid OCR slips are sent to Admin for sign-off before ordering
        return {
            ...validityProfile,
            status: 'PENDING_ADMIN_REVIEW',
            decision: 'REVIEW',
            patientMismatch: false,
            handwritingClarity: clarity === 'N/A' ? 'GOOD' : clarity,
            reasons: [`AI OCR pre-check passed (${validityProfile.drugClass}, ${Math.round(confidence)}% confidence, valid ${validityProfile.validityDays}d) for ${detectedMeds.join(', ')} by ${cleanDocName}. Awaiting pharmacist admin verification before ordering.`]
        };
    }

    /**
     * Utility method used by controllers
     */
    async validateMedicineInPrescription(medicineId, detectedMedicines) {
        const requestedMed = await Medicine.findById(medicineId);
        if (!requestedMed) return { isValid: false, reason: 'MED_NOT_FOUND' };

        const isMatch = Array.isArray(detectedMedicines) && detectedMedicines.some(m =>
            medicineMatchesCandidate(requestedMed, m)
        );

        return isMatch ? { isValid: true, reason: 'VERIFIED_MATCH' } : { isValid: false, reason: 'MISMATCH' };
    }

    /**
     * Parse OCR date strings safely into a valid Date object or null
     */
    parsePrescriptionDate(dateStr) {
        if (!dateStr || typeof dateStr !== 'string') return null;
        dateStr = dateStr.trim();

        // 1. Try DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
        const parts = dateStr.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
        if (parts) {
            let day = parseInt(parts[1], 10);
            let month = parseInt(parts[2], 10) - 1;
            let year = parseInt(parts[3], 10);
            if (year < 100) year += 2000;

            if (day <= 12 && month >= 12) {
                const temp = day;
                day = month + 1;
                month = temp - 1;
            }

            const candidate = new Date(year, month, day);
            if (!isNaN(candidate.getTime())) {
                return candidate;
            }
        }

        // 2. Try standard JS parsing
        const standard = new Date(dateStr);
        if (!isNaN(standard.getTime())) {
            return standard;
        }

        return null;
    }

    /**
     * Tier 1: Multimodal Vision OCR powered by Google Gemini 2.5 Flash (100% Free)
     * Directly deciphers doctor handwriting, signatures, angles, and phone camera photos
     */
    async _analyzeWithGeminiVision(absolutePath, inventoryCatalog, ocrThreshold = 70, patientAccountName = '', inventoryDocs = []) {
        const { GoogleGenerativeAI } = require('@google/generative-ai');
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

        const ext = path.extname(absolutePath).toLowerCase();
        let mimeType = 'image/jpeg';
        if (ext === '.png') mimeType = 'image/png';
        else if (ext === '.webp') mimeType = 'image/webp';
        else if (ext === '.pdf') mimeType = 'application/pdf';

        const fileBuffer = fs.readFileSync(absolutePath);
        const base64Data = fileBuffer.toString('base64');

        const prompt = `You are an expert Clinical Pharmacist AI specializing in deciphering challenging doctor handwriting, handwritten prescriptions, clinic slips, and medical abbreviations.
Analyze this prescription image or medical document with extreme clinical precision.

Pharmacy Available Inventory:
${JSON.stringify(inventoryCatalog)}

Handwriting & Prescription Decoding Guidelines:
1. Verify first if this is genuinely a valid medical prescription / OPD slip (isPrescription: true). If it is a blank page, random non-medical photo, medicine box alone without doctor order, or unreadable blur, set isPrescription: false or flag it.
2. Doctors frequently write in cursive or heavy shorthand. Look for prefixes: 'Tab', 'Cap', 'Syp', 'Inj', 'Oint', 'Gel', 'Drops', and Rx symbols.
3. Recognize dosing shorthand: '1-0-1', '1-1-1', '1-0-0', '0-0-1', 'OD', 'BD'/'BID', 'TDS'/'TID', 'QID', 'SOS'/'PRN', 'AC', 'PC'.
4. Extract ALL prescribed medications (even if not in inventory!). If a prescribed drug matches or shares the exact generic salt & strength of a Pharmacy Available Inventory item (e.g. 'Emeset 4mg' -> 'Ondansetron 4mg', or 'Amox 500' -> 'Amoxicillin 500mg'), list the clean normalized medicine name (NO parenthetical tags) and populate medicationsDetailed (including durationDays as integer and prescribedQty as total tablets/units calculated from schedule x days, or null if not stated). NEVER invent medicines not written on the prescription!
5. Extract patientName, doctorName (or clinic name), doctorRegNo (if legible), hospitalAddress, and issuedDate (dates on Indian prescriptions like 10/12/2026 are DD/MM/YYYY — convert carefully to YYYY-MM-DD, or return null if absent — NEVER guess).
6. Check document authenticity: hasDoctorSignature (boolean — true if signed/stamped by doctor) and hasClinicLetterhead (boolean — true if clinic/hospital header is visible).
7. Score handwritingClarity honestly as "GOOD", "AVERAGE", or "POOR", and list any concerns in tamperOrInvalidFlags (e.g. "cropped signature", "no doctor stamp", "heavily blurred").
8. Score confidence honestly from 0 to 100 based strictly on image legibility and clinical completeness.

Return ONLY a valid JSON object matching this schema (no markdown formatting, no code fence):
{
  "isPrescription": true,
  "detectedMedicines": ["Exact matched name from inventory or prescribed medicine name"],
  "medicationsDetailed": [{ "name": "string", "genericName": "string", "strength": "string", "dosage": "string", "durationDays": 5, "prescribedQty": 10 }],
  "doctorName": "Doctor or Clinic name or null",
  "doctorRegNo": "Registration number or null",
  "hasDoctorSignature": true,
  "hasClinicLetterhead": true,
  "patientName": "Patient name or null",
  "hospitalAddress": "Clinic or Hospital address or null",
  "issuedDate": "YYYY-MM-DD or null",
  "dosage": "full dosage instructions summary or null",
  "handwritingClarity": "GOOD | AVERAGE | POOR",
  "tamperOrInvalidFlags": [],
  "confidence": 85,
  "rawTranscription": "transcription of all legible handwritten text and doctor instructions"
}`;

        const result = await model.generateContent({
            contents: [{
                role: 'user',
                parts: [
                    { text: prompt },
                    { inlineData: { data: base64Data, mimeType: mimeType } }
                ]
            }],
            generationConfig: { temperature: 0.1 }
        });

        const text = result.response.text();
        const startIdx = text.indexOf('{');
        const endIdx = text.lastIndexOf('}');
        if (startIdx === -1 || endIdx === -1) return null;

        const parsed = JSON.parse(text.substring(startIdx, endIdx + 1));
        const detailedMeds = Array.isArray(parsed.medicationsDetailed) ? parsed.medicationsDetailed : [];
        const detectedMedsRaw = Array.isArray(parsed.detectedMedicines) ? parsed.detectedMedicines : [];
        const detectedMeds = [...new Set([
            ...detectedMedsRaw.map(x => String(x || '').trim()),
            ...detailedMeds.map(m => String(m?.name || '').trim())
        ].filter(Boolean))];

        const hasMedicine = detectedMeds.length > 0;
        const parsedConf = Number(parsed.confidence);
        const confidence = Number.isFinite(parsedConf)
            ? Math.max(0, Math.min(100, parsedConf))
            : (hasMedicine ? 55 : 20);

        const parsedDate = parsed.issuedDate ? this.parsePrescriptionDate(parsed.issuedDate) : null;
        const validIssuedDate = (parsedDate instanceof Date && !isNaN(parsedDate.getTime())) ? parsedDate : null;
        const matchedDocs = Array.isArray(inventoryDocs)
            ? inventoryDocs.filter(m => detectedMeds.some(dm => medicineMatchesCandidate(m, dm)))
            : [];

        const verdict = this._evaluateClinicalValidity({
            isPrescription: Boolean(parsed.isPrescription),
            detectedMedicines: detectedMeds,
            medicationsDetailed: detailedMeds,
            doctorName: parsed.doctorName,
            hasDoctorSignature: parsed.hasDoctorSignature,
            hasClinicLetterhead: parsed.hasClinicLetterhead,
            patientName: parsed.patientName,
            issuedDate: validIssuedDate,
            rawIssuedDate: parsed.issuedDate,
            dosage: parsed.dosage,
            confidence,
            handwritingClarity: parsed.handwritingClarity,
            tamperOrInvalidFlags: parsed.tamperOrInvalidFlags
        }, { ocrThreshold, patientAccountName, matchedMedDocs: matchedDocs });

        const dispensingLedger = buildDispensingLedger(detailedMeds, detectedMeds, parsed.dosage, matchedDocs);

        return {
            status: verdict.status,
            decision: verdict.decision,
            drugClass: verdict.drugClass,
            validityDays: verdict.validityDays,
            isReusable: verdict.isReusable,
            dispensingLedger,
            hasDoctorSignature: Boolean(parsed.hasDoctorSignature),
            hasClinicLetterhead: Boolean(parsed.hasClinicLetterhead),
            detectedMedicines: detectedMeds,
            medicationsDetailed: detailedMeds,
            confidence,
            reasons: verdict.reasons,
            doctorName: parsed.doctorName || null,
            doctorRegNo: parsed.doctorRegNo || null,
            patientName: parsed.patientName || null,
            patientMismatch: verdict.patientMismatch,
            handwritingClarity: verdict.handwritingClarity,
            hospitalAddress: parsed.hospitalAddress || null,
            issuedDate: validIssuedDate,
            rawIssuedDate: parsed.issuedDate || null,
            dosage: parsed.dosage || null,
            validationNotes: verdict.reasons.join('; '),
            extractedData: {
                detectedMedicines: detectedMeds,
                medicationsDetailed: detailedMeds,
                date: validIssuedDate,
                rawDate: parsed.issuedDate || null,
                dosage: parsed.dosage || null,
                doctorName: parsed.doctorName || null,
                doctorRegNo: parsed.doctorRegNo || null,
                address: parsed.hospitalAddress || null,
                patientName: parsed.patientName || null,
                patientMismatch: verdict.patientMismatch,
                handwritingClarity: verdict.handwritingClarity,
                rawText: (parsed.rawTranscription || '').substring(0, 500)
            }
        };
    }
}

module.exports = new PrescriptionAgent();
