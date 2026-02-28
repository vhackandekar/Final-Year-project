const Tesseract = require('tesseract.js');
const path = require('path');
const fs = require('fs');
const Medicine = require('../schema/Medicine');

/**
 * ────────────────────────────────────────────────────────────────────
 * SIMPLE PRESCRIPTION OCR SYSTEM
 * ────────────────────────────────────────────────────────────────────
 * Features:
 * 1. Basic Tesseract OCR
 * 2. Simple Medicine Dictionary Lookup
 */
class PrescriptionAgent {
    /**
     * MAIN ENTRY POINT: Performs OCR and extracts medicine matches
     */
    async analyzePrescription(imagePath) {
        console.log(`[OCR_SYSTEM] Processing prescription: ${imagePath}`);

        try {
            const absolutePath = path.resolve(imagePath);

            // 1. Perform OCR
            const result = await Tesseract.recognize(absolutePath, 'eng');
            const rawText = result.data.text.toLowerCase();
            const confidence = result.data.confidence;

            console.log(`[OCR_SYSTEM] Text extracted with ${confidence}% confidence`);

            // 2. Extract Key Parameters
            const detectedMeds = [];
            const inventory = await Medicine.find({}).select('name');
            for (const item of inventory) {
                if (rawText.includes(item.name.toLowerCase())) {
                    detectedMeds.push(item.name);
                }
            }

            const dateMatch = rawText.match(/(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/);
            const dosageMatch = rawText.match(/(\d+(?:\.\d+)?\s*(?:mg|ml|mcg|g|unit|tablet|cap))/i);
            const drNameMatch = rawText.match(/(?:dr\.|doctor|m\.d\.)\s+([a-z\s\.]+)/i);
            const addressMatch = rawText.match(/(?:clinic|hospital|at|street|road|pune|mumbai|delhi|india|address|location|near|opposite)\s*[:\-]?\s*([a-z0-9\s,]+)/i);

            const hasMedicine = detectedMeds.length > 0;
            const hasDate = !!dateMatch;
            const hasDosage = !!dosageMatch;
            const hasDoctor = !!drNameMatch;
            const hasAddress = !!addressMatch;

            // 3. Simple Parameter-Based Routing (User vs Admin)
            let decision = "REJECT";
            let status = "REJECTED";
            let reasons = [];

            // Detect if OCR is "Heavy Messy" (Low Confidence)
            const isMessy = confidence < 50;

            if (isMessy) {
                decision = "REVIEW";
                status = "PENDING_ADMIN_REVIEW";
                reasons = ["Handwriting appears messy or illegible. Sending for manual pharmacist verification."];
            } else if (!hasMedicine) {
                decision = "REJECT";
                status = "REJECTED";
                reasons = ["No recognizable medicines found on the prescription."];
            } else if (!hasDate || !hasDosage || !hasDoctor || !hasAddress) {
                decision = "REVIEW";
                status = "PENDING_ADMIN_REVIEW";
                reasons = [
                    !hasDate ? "Prescription date missing." : null,
                    !hasDosage ? "Dosage instructions missing." : null,
                    !hasDoctor ? "Doctor's name missing." : null,
                    !hasAddress ? "Clinic address missing." : null
                ].filter(Boolean);
            } else {
                decision = "APPROVE";
                status = "VERIFIED";
                reasons = ["Prescription verified automatically."];
            }

            return {
                status: status,
                decision: decision,
                detectedMedicines: detectedMeds,
                confidence: confidence,
                reasons: reasons,
                extractedData: {
                    detectedMedicines: detectedMeds,
                    date: dateMatch ? dateMatch[0] : null,
                    dosage: dosageMatch ? dosageMatch[0] : null,
                    doctorName: drNameMatch ? drNameMatch[0] : null,
                    address: addressMatch ? addressMatch[0] : null,
                    rawText: rawText.substring(0, 500)
                }
            };

        } catch (error) {
            console.error("[OCR_SYSTEM_ERROR]", error);
            return {
                status: "REJECTED",
                decision: "REJECT",
                reasons: [error.message],
                detectedMedicines: []
            };
        }
    }

    /**
     * Utility method used by controllers
     */
    async validateMedicineInPrescription(medicineId, detectedMedicines) {
        const requestedMed = await Medicine.findById(medicineId);
        if (!requestedMed) return { isValid: false, reason: 'MED_NOT_FOUND' };

        const checkName = requestedMed.name.toLowerCase();
        const isMatch = Array.isArray(detectedMedicines) && detectedMedicines.some(m => {
            const normalized = String(m).toLowerCase();
            return normalized.includes(checkName) || checkName.includes(normalized);
        });

        return isMatch ? { isValid: true, reason: 'VERIFIED_MATCH' } : { isValid: false, reason: 'MISMATCH' };
    }
}

module.exports = new PrescriptionAgent();
