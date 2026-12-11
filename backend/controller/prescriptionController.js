const Prescription = require('../schema/Prescription');
const Notification = require('../schema/Notification');
const Medicine = require('../schema/Medicine');
const User = require('../schema/User');
const PrescriptionAgent = require('../Agents/PrescriptionAgent');
const { uploadPrescriptionImage, deletePrescriptionImage } = require('../utils/cloudinary');
const { getPharmacyScope } = require('../middleware/auth');
const { recordAuditLog, emitToPharmacyAdmins } = require('../utils/geoHelper');
const {
    resolvePrescriptionForMedicine,
    computeFileHash,
    inspectDuplicateImageHash,
    classifyDrugValidity,
    buildDispensingLedger,
    buildPrescriptionChecklistPayload
} = require('../utils/prescriptionMatcher');
const fs = require('fs');

/**
 * Validates if a user has a valid prescription for a specific medicine at checkout
 */
exports.validatePrescription = async (req, res) => {
    try {
        const targetUserId = (['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role) && req.query.userId) ? req.query.userId : req.user.id;
        const medicineId = req.query.medicineId;
        const now = new Date();

        const medicine = await Medicine.findById(medicineId);
        if (!medicine) {
            return res.status(404).json({ valid: false, status: 'MISSING', message: 'Medicine not found.' });
        }

        const resolution = await resolvePrescriptionForMedicine(targetUserId, medicine, now);
        if (resolution.state === 'VALID') {
            return res.json({ valid: true, status: 'VERIFIED', prescription: resolution.prescription });
        }
        if (resolution.state === 'PENDING_REVIEW') {
            return res.json({ valid: false, status: resolution.prescription.status, message: 'Verification in progress / awaiting pharmacist review.' });
        }
        if (resolution.state === 'EXPIRED') {
            const dt = resolution.prescription?.validTill || resolution.prescription?.extractedData?.issuedDate;
            return res.json({
                valid: false,
                status: 'EXPIRED',
                message: `Prescription expired${dt ? ` on ${new Date(dt).toLocaleDateString('en-IN')}` : ''}. Please upload a new prescription.`
            });
        }
        if (resolution.state === 'ALREADY_USED') {
            return res.json({
                valid: false,
                status: 'USED',
                message: 'Your previous acute prescription was already used for an order. Please upload a new prescription.'
            });
        }
        if (resolution.state === 'REJECTED_MATCH') {
            return res.json({
                valid: false,
                status: 'REJECTED',
                message: resolution.prescription?.rejectionReason || resolution.prescription?.extractedData?.validationNotes || 'Last uploaded prescription was rejected.'
            });
        }

        const otherMeds = resolution.coveredByOtherPresc?.extractedData?.detectedMedicines?.filter(Boolean);
        return res.json({
            valid: false,
            status: 'MISSING',
            message: otherMeds?.length
                ? `No valid prescription found for ${medicine.name} (existing verified prescription only covers: ${otherMeds.join(', ')}).`
                : 'No valid prescription found.'
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * Fetch all prescriptions for the logged-in user
 */
exports.getUserPrescriptions = async (req, res) => {
    try {
        const list = await Prescription.find({ userId: req.user.id })
            .populate('medicineId', 'name dosage')
            .sort({ createdAt: -1 });
        res.json(list);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * Handle Prescription Upload & Initiate Autonomous OCR Task
 */
exports.uploadPrescription = async (req, res) => {
    try {
        let { userId, medicineId } = req.body;

        // --- SECURITY FIX: IDOR PROTECTION ---
        // If the user is not an ADMIN, force the userId to be their own authenticated ID
        if (!['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role)) {
            userId = req.user.id;
        }

        if (!userId || !medicineId || !req.file) {
            if (req.file) fs.unlink(req.file.path, () => { });
            return res.status(400).json({ error: 'Missing required fields or file' });
        }

        const medicine = await Medicine.findById(medicineId);
        if (!medicine) {
            if (req.file.path) fs.unlink(req.file.path, () => { });
            return res.status(404).json({ error: 'Medicine not found' });
        }

        const imageHash = computeFileHash(req.file.path);
        const dupCheck = await inspectDuplicateImageHash(imageHash, userId);
        if (dupCheck.crossAccountReuse) {
            if (req.file.path) fs.unlink(req.file.path, () => { });
            return res.status(409).json({
                error: 'Duplicate fraud alert: this exact prescription image is already registered under another patient account.'
            });
        }

        const prescription = new Prescription({
            userId,
            pharmacyId: medicine.pharmacyId || null,
            medicineId,
            imageHash,
            imageUrl: '', // Will be populated with Cloudinary URL once validated
            status: 'UPLOADED'
        });

        await prescription.save();

        // RUN BACKGROUND OCR TASK (Non-Blocking)
        processOCRTask(prescription._id, req.file.path).catch(e => console.error("BG OCR Fail:", e));

        res.status(201).json({ success: true, message: "Upload successful. Verification started.", prescription });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * Autonomous Background OCR Processing Task
 * NOTE: Images are uploaded to Cloudinary ONLY if validated (VERIFIED) or flagged for admin review (PENDING_ADMIN_REVIEW)
 */
async function processOCRTask(id, filePath) {
    const presc = await Prescription.findById(id).populate('medicineId');
    if (!presc) {
        if (fs.existsSync(filePath)) {
            try { fs.unlinkSync(filePath); } catch (e) { }
        }
        return;
    }

    try {
        const user = await User.findById(presc.userId).select('name').lean();
        const result = await PrescriptionAgent.analyzePrescription(filePath, {
            patientAccountName: user?.name || ''
        });

        // Validate that requested medicine is present in the prescription
        const medicineValidation = await PrescriptionAgent.validateMedicineInPrescription(
            presc.medicineId._id,
            result.detectedMedicines
        );

        const validIssuedDate = (result.issuedDate instanceof Date && !isNaN(result.issuedDate.getTime()))
            ? result.issuedDate
            : (typeof result.issuedDate === 'string' ? PrescriptionAgent.parsePrescriptionDate(result.issuedDate) : null);

        presc.extractedData = {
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
            validationNotes: result.validationNotes,
            rawText: result.extractedData?.rawText || '',
            medicineValidation: medicineValidation
        };
        presc.autoVerifiedByAgent = (result.status === 'VERIFIED');

        // 1. REJECT / EXPIRED if medicine mismatch, non-prescription, or > 180 days old
        if (!medicineValidation.isValid || result.status === 'REJECTED' || result.status === 'EXPIRED') {
            const isExpiredMatch = result.status === 'EXPIRED' && medicineValidation.isValid;
            presc.status = isExpiredMatch ? 'EXPIRED' : 'REJECTED';
            presc.extractedData.validationNotes = isExpiredMatch
                ? result.validationNotes
                : `${!medicineValidation.isValid ? `MEDICINE MISMATCH (${medicineValidation.reason})` : result.validationNotes}. ` +
                  `Requested: ${presc.medicineId?.name || 'Unknown'}. ` +
                  `Found in prescription: ${result.detectedMedicines?.length ? result.detectedMedicines.join(', ') : 'None'}`;
            presc.rejectionReason = presc.extractedData.validationNotes;

            // Clean up temporary local file without uploading to Cloudinary
            if (fs.existsSync(filePath)) {
                try { fs.unlinkSync(filePath); } catch (e) { }
            }
            presc.imageUrl = '';
            await presc.save();

            const userNotif = await new Notification({
                userId: presc.userId,
                recipientRole: 'USER',
                type: 'prescription',
                message: isExpiredMatch
                    ? `⏰ Prescription for ${presc.medicineId?.name || 'your medicine'} is expired (> 180 days old). Please upload a recent prescription.`
                    : `❌ Prescription for ${presc.medicineId?.name || 'your medicine'} was rejected: ${!medicineValidation.isValid ? `Document lists ${result.detectedMedicines?.join(', ') || 'no matching medicine'}, not ${presc.medicineId?.name}` : result.validationNotes}.`,
                medicineId: presc.medicineId?._id
            }).save();

            if (global.io) {
                global.io.to(String(presc.userId)).emit('notification', userNotif);
                global.io.to(String(presc.userId)).emit('prescription_updated', presc);
            }
            emitToPharmacyAdmins(presc.pharmacyId || presc.medicineId?.pharmacyId, 'prescription_updated', presc);
            return;
        }

        // 2. Prescription is either VERIFIED or PENDING_ADMIN_REVIEW -> Store in Cloudinary with drug-class lifetime & quota ledger!
        presc.status = result.status;
        presc.issuedBy = result.doctorName || 'Extracted via OCR';
        presc.drugClass = result.drugClass || (presc.medicineId?.isChronic ? 'CHRONIC' : 'ACUTE');
        presc.dispensingLedger = Array.isArray(result.dispensingLedger) ? result.dispensingLedger : [];

        const validityDays = Number(result.validityDays || (presc.medicineId?.isChronic ? 180 : 30));
        const now = new Date();
        const minExpiry = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);
        let expiry = validIssuedDate ? new Date(validIssuedDate.getTime() + validityDays * 24 * 60 * 60 * 1000) : minExpiry;
        if (validIssuedDate && expiry <= now) {
            presc.status = 'EXPIRED';
            presc.extractedData.validationNotes = `${presc.extractedData.validationNotes || ''} Prescription exceeded ${validityDays}-day ${presc.drugClass} validity window.`.trim();
        }
        presc.validTill = expiry;
        presc.isReusable = Boolean(presc.medicineId?.isChronic || result.isReusable);

        // Upload to Cloudinary (removes local temp file upon success)
        const uploadResult = await uploadPrescriptionImage(filePath);
        presc.imageUrl = uploadResult.url;
        presc.cloudinaryPublicId = uploadResult.publicId;

        await presc.save();

        // 3. Routing notifications
        if (presc.status === 'PENDING_ADMIN_REVIEW') {
            console.log(`⚠️ [PRESCRIPTION_REVIEW] Lower score / missing details. Sending prescription ${presc._id} to admin for verification.`);

            // Create persistent Admin Notification in MongoDB scoped to pharmacy
            const prescPharmId = presc.pharmacyId || presc.medicineId?.pharmacyId || null;
            const adminNotif = await new Notification({
                userId: presc.userId,
                pharmacyId: prescPharmId,
                recipientRole: 'ADMIN',
                type: 'prescription_alert',
                message: `⚠️ Prescription for ${presc.medicineId?.name || 'Patient'} flagged for manual review: ${result.validationNotes}`,
                medicineId: presc.medicineId?._id
            }).save();

            const userNotif = await new Notification({
                userId: presc.userId,
                recipientRole: 'USER',
                type: 'prescription',
                message: `📋 Your prescription for ${presc.medicineId?.name} has been submitted for pharmacist manual verification.`,
                medicineId: presc.medicineId?._id
            }).save();

            if (global.io) {
                global.io.to(String(presc.userId)).emit('notification', userNotif);
                global.io.to(String(presc.userId)).emit('prescription_updated', presc);
            }
            emitToPharmacyAdmins(prescPharmId, 'notification', adminNotif);
            emitToPharmacyAdmins(prescPharmId, 'prescription_review_needed', presc);
            emitToPharmacyAdmins(prescPharmId, 'prescription_updated', presc);
        } else {
            // VERIFIED
            const prescPharmId = presc.pharmacyId || presc.medicineId?.pharmacyId || null;
            console.log(`✅ [PRESCRIPTION_VERIFIED] Auto-verified prescription ${presc._id} for ${presc.medicineId?.name}`);
            const userNotif = await new Notification({
                userId: presc.userId,
                recipientRole: 'USER',
                type: 'prescription',
                message: `✅ Prescription for ${presc.medicineId?.name} has been verified successfully.`,
                medicineId: presc.medicineId?._id
            }).save();

            if (global.io) {
                global.io.to(String(presc.userId)).emit('notification', userNotif);
                global.io.to(String(presc.userId)).emit('prescription_updated', presc);
            }
            emitToPharmacyAdmins(prescPharmId, 'prescription_updated', presc);
        }

    } catch (err) {
        console.error("OCR Process Fatal Error:", err);
        if (fs.existsSync(filePath)) {
            try { fs.unlinkSync(filePath); } catch (e) { }
        }
        presc.status = 'REJECTED';
        presc.imageUrl = '';
        presc.extractedData = { validationNotes: `Extraction Failed: ${err.message}` };
        await presc.save();

        if (global.io) {
            global.io.to(String(presc.userId)).emit('prescription_updated', presc);
        }
    }
}

/**
 * Admin Panel: Review and Approve/Reject Prescription
 */
exports.adminReviewPrescription = async (req, res) => {
    try {
        const status = req.body.status;
        const rejectionReason = req.body.rejectionReason || req.body.reason || '';
        const presc = await Prescription.findById(req.params.id).populate('medicineId');
        if (!presc) return res.status(404).json({ error: "Record not found" });

        // FR2: Only enforce cross-pharmacy block when prescription explicitly belongs to a pharmacy (presc.pharmacyId).
        // Unassigned chat uploads (presc.pharmacyId === null) can be reviewed & claimed by a connected pharmacy admin.
        if (req.user.role === 'ADMIN' && req.user.pharmacyId && presc.pharmacyId && String(presc.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: "Access denied. This prescription belongs to another pharmacy." });
        }
        if (!presc.pharmacyId && req.user.role === 'ADMIN' && req.user.pharmacyId) {
            presc.pharmacyId = req.user.pharmacyId;
        }
        const prescPharmId = presc.pharmacyId || presc.medicineId?.pharmacyId;

        const previousStatus = presc.status;
        const wasVerified = (previousStatus === 'VERIFIED');
        presc.status = status;
        presc.rejectionReason = rejectionReason;
        presc.adminVerifiedBy = req.user.id;
        presc.adminVerifiedAt = Date.now();

        if (status === 'VERIFIED') {
            const now = new Date();
            const detected = presc.extractedData?.detectedMedicines || (presc.medicineId?.name ? [presc.medicineId.name] : []);
            const validityProfile = classifyDrugValidity(detected, presc.medicineId ? [presc.medicineId] : []);
            presc.drugClass = presc.drugClass && presc.drugClass !== 'GENERAL' ? presc.drugClass : validityProfile.drugClass;
            presc.isReusable = Boolean(presc.medicineId?.isChronic || validityProfile.isReusable);

            const days = validityProfile.validityDays || 30;
            if (!presc.validTill || presc.validTill <= now) {
                presc.validTill = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
            }
            if (!Array.isArray(presc.dispensingLedger) || presc.dispensingLedger.length === 0) {
                presc.dispensingLedger = buildDispensingLedger(
                    presc.extractedData?.medicationsDetailed || [],
                    detected,
                    presc.extractedData?.dosage || '',
                    presc.medicineId ? [presc.medicineId] : []
                );
            }
            if (previousStatus !== 'PENDING_ADMIN_REVIEW') {
                presc.adminOverridden = true;
                presc.overriddenAt = new Date();
                presc.overriddenReason = rejectionReason || 'Manually approved/reinstated by Pharmacist/Monitor';
                presc.isUsed = false;
                if (Array.isArray(presc.dispensingLedger)) {
                    presc.dispensingLedger.forEach(row => {
                        if (Number(row.remainingQty || 0) <= 0) {
                            row.remainingQty = Math.max(1, Number(row.prescribedQty || 5));
                        }
                    });
                    presc.markModified('dispensingLedger');
                }
            } else {
                presc.adminOverridden = false;
            }
        } else if (status === 'REJECTED') {
            presc.validTill = null;
            if (wasVerified || presc.autoVerifiedByAgent) {
                presc.adminOverridden = true;
                presc.overriddenAt = new Date();
                presc.overriddenReason = rejectionReason || 'Overridden and revoked by Pharmacist';
            }
        }

        await presc.save();

        await recordAuditLog({
            actorId: req.user.id,
            actorRole: req.user.role,
            pharmacyId: prescPharmId || null,
            gateName: 'PRESCRIPTION_GATE',
            targetType: 'PRESCRIPTION',
            targetId: presc._id,
            action: presc.adminOverridden ? 'OVERRIDDEN' : status,
            reason: rejectionReason || `Prescription marked ${status}`,
            details: {
                previousStatus,
                newStatus: status,
                confidence: presc.extractedData?.confidence,
                medicineName: presc.medicineId?.name
            }
        });

        let notifMessage = '';
        if (status === 'VERIFIED') {
            notifMessage = `✅ Prescription for ${presc.medicineId?.name || 'Medication'} has been verified by the pharmacist.`;
        } else if (wasVerified) {
            notifMessage = `⚠️ Previously approved prescription for ${presc.medicineId?.name || 'Medication'} was cancelled/revoked by the pharmacist: ${rejectionReason || 'Manual audit override'}.`;
        } else {
            notifMessage = `❌ Prescription for ${presc.medicineId?.name || 'Medication'} was rejected by the pharmacist: ${rejectionReason || 'Invalid document'}.`;
        }

        const notif = await new Notification({
            userId: presc.userId,
            recipientRole: 'USER',
            type: 'prescription',
            message: notifMessage,
            medicineId: presc.medicineId?._id
        }).save();

        let prescriptionChecklist = null;
        if (status === 'VERIFIED') {
            const allMeds = await Medicine.find().select('_id name genericName unitType isChronic pharmacyId stock price');
            prescriptionChecklist = buildPrescriptionChecklistPayload(presc, allMeds);
        }

        const socketPayload = prescriptionChecklist
            ? { ...presc.toObject(), prescriptionChecklist }
            : presc;

        if (global.io) {
            global.io.to(String(presc.userId)).emit('notification', notif);
            global.io.to(String(presc.userId)).emit('prescription_updated', socketPayload);
        }
        emitToPharmacyAdmins(prescPharmId, 'prescription_updated', socketPayload);

        res.json({ success: true, presc, prescriptionChecklist, overridden: presc.adminOverridden });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

/**
 * Delete Prescription (User Action)
 */
exports.deletePrescription = async (req, res) => {
    try {
        const presc = await Prescription.findOne({ _id: req.params.id, userId: req.user.id });
        if (!presc) return res.status(404).json({ error: 'Not found' });

        // Clean up from Cloudinary or local disk
        await deletePrescriptionImage(presc.cloudinaryPublicId, presc.imageUrl);

        await Prescription.findByIdAndDelete(req.params.id);
        res.json({ success: true, message: 'Deleted' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getAllPrescriptions = async (req, res) => {
    try {
        const scope = getPharmacyScope(req);
        const query = scope.pharmacyId
            ? { $or: [{ pharmacyId: scope.pharmacyId }, { pharmacyId: null }] }
            : scope;
        const list = await Prescription.find(query)
            .populate('userId', 'name email')
            .populate('medicineId', 'name pharmacyId')
            .sort({ createdAt: -1 });
        res.json(list);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};