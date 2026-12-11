const Pharmacy = require('../schema/Pharmacy');
const Medicine = require('../schema/Medicine');
const HealthcareFacility = require('../schema/HealthcareFacility');
const AuditLog = require('../schema/AuditLog');
const { KOPARGAON_LANDMARKS } = require('../data/kopargaonLocations');

/**
 * Compute Haversine distance in kilometers between two coordinates.
 */
function calculateDistanceKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 100) / 100;
}

/**
 * Resolve user coordinates with Kopargaon landmark or Kopargaon center fallback.
 */
function resolveUserCoordinates(userLocation) {
    if (userLocation && typeof userLocation.lat === 'number' && typeof userLocation.lng === 'number') {
        return { lat: userLocation.lat, lng: userLocation.lng };
    }
    if (userLocation?.landmarkId) {
        const lm = KOPARGAON_LANDMARKS.find(l => l.id === userLocation.landmarkId);
        if (lm) return { lat: lm.lat, lng: lm.lng };
    }
    return { lat: 19.8885, lng: 74.4780 }; // Kopargaon Bus Stand / Town Center
}

/**
 * Find nearby Kopargaon hospitals and doctors sorted by distance (FR11, FR12).
 */
async function findNearbyHealthcareFacilities(userLocation, limit = 5) {
    const { lat, lng } = resolveUserCoordinates(userLocation);
    const facilities = await HealthcareFacility.find({ city: 'Kopargaon' }).lean();

    return facilities
        .map(f => {
            const [fLng, fLat] = f.location?.coordinates || [74.4780, 19.8885];
            return {
                ...f,
                lat: fLat,
                lng: fLng,
                distanceKm: calculateDistanceKm(lat, lng, fLat, fLng)
            };
        })
        .sort((a, b) => {
            // Prioritize 24x7 emergency hospitals slightly only if distances are nearly identical, otherwise strictly nearest first
            if (Math.abs(a.distanceKm - b.distanceKm) < 0.05 && a.emergency24x7 !== b.emergency24x7) {
                return a.emergency24x7 ? -1 : 1;
            }
            return a.distanceKm - b.distanceKm;
        })
        .slice(0, limit);
}

/**
 * Check stock across all connected Kopargaon pharmacies and rank in-stock pharmacies
 * strictly by: 1) Distance ASC, 2) Rating DESC, 3) Price ASC (FR21, FR22).
 * Supports logged ranking exceptions (FR25).
 */
async function rankPharmaciesForItems(items, userLocation, rankingException = null) {
    const { lat, lng } = resolveUserCoordinates(userLocation);
    const pharmacies = await Pharmacy.find({ isActive: true }).lean();
    const candidates = [];

    for (const pharm of pharmacies) {
        const [pLng, pLat] = pharm.location?.coordinates || [74.4780, 19.8885];
        const distanceKm = calculateDistanceKm(lat, lng, pLat, pLng);

        let allInStock = true;
        let totalPrice = 0;
        const matchedMedicines = [];
        const outOfStockItems = [];

        for (const reqItem of items) {
            const rawName = (reqItem.medicine_name || reqItem.medicineName || reqItem.name || '').trim();
            const qty = reqItem.quantity || 1;
            let med = null;

            if (reqItem.medicineId) {
                const refMed = await Medicine.findById(reqItem.medicineId).lean();
                const searchName = refMed?.name || rawName;
                if (searchName) {
                    const esc = searchName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    med = await Medicine.findOne({ pharmacyId: pharm._id, name: { $regex: new RegExp(`^${esc}$`, 'i') } }).lean();
                }
            }

            if (!med && rawName) {
                const esc = rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const firstWord = rawName.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                med = await Medicine.findOne({ pharmacyId: pharm._id, name: { $regex: new RegExp(`^${esc}$`, 'i') } }).lean();
                if (!med) med = await Medicine.findOne({ pharmacyId: pharm._id, name: { $regex: new RegExp(`\\b${esc}\\b`, 'i') } }).lean();
                if (!med && firstWord.length >= 3) med = await Medicine.findOne({ pharmacyId: pharm._id, name: { $regex: new RegExp(`\\b${firstWord}\\b`, 'i') } }).lean();
            }

            if (!med || med.stock < qty) {
                allInStock = false;
                outOfStockItems.push({
                    medicineName: rawName || med?.name || 'Unknown',
                    availableStock: med ? med.stock : 0,
                    requestedQty: qty,
                    alternatives: med?.alternatives || []
                });
            } else {
                totalPrice += (med.price || 0) * qty;
                matchedMedicines.push({
                    medicineId: med._id,
                    medicine_name: med.name,
                    quantity: qty,
                    dosage: reqItem.dosage || 'As prescribed',
                    price: med.price || 0,
                    stock: med.stock,
                    prescriptionRequired: med.prescriptionRequired,
                    alternatives: med.alternatives || [],
                    genericName: med.genericName
                });
            }
        }

        if (allInStock && matchedMedicines.length > 0) {
            candidates.push({
                pharmacyId: pharm._id,
                code: pharm.code,
                name: pharm.name,
                address: pharm.address,
                phone: pharm.phone,
                rating: pharm.rating || 4.5,
                isOpen24x7: pharm.isOpen24x7,
                deliveryMinutes: pharm.deliveryMinutes || 30,
                lat: pLat,
                lng: pLng,
                distanceKm,
                totalPrice,
                items: matchedMedicines
            });
        }
    }

    // Standard FR22 Ranking: Distance ASC -> Rating DESC -> Price ASC
    const standardSort = (a, b) => {
        if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
        if (a.rating !== b.rating) return b.rating - a.rating;
        return a.totalPrice - b.totalPrice;
    };

    const standardRanked = [...candidates].sort(standardSort);
    let finalRanked = [...standardRanked];

    // Optional FR25 Ranking Exception (e.g., CHEAPEST_FIRST, HIGHEST_RATED, OPEN_24X7, PREFERRED_PHARMACY)
    if (rankingException?.mode === 'CHEAPEST_FIRST' || rankingException?.mode === 'price') {
        finalRanked.sort((a, b) => a.totalPrice - b.totalPrice || standardSort(a, b));
    } else if (rankingException?.mode === 'HIGHEST_RATED' || rankingException?.mode === 'rating') {
        finalRanked.sort((a, b) => b.rating - a.rating || standardSort(a, b));
    } else if (rankingException?.mode === 'OPEN_24X7' || rankingException?.mode === '24x7') {
        finalRanked.sort((a, b) => (b.isOpen24x7 ? 1 : 0) - (a.isOpen24x7 ? 1 : 0) || standardSort(a, b));
    } else if (rankingException?.preferredPharmacyId) {
        finalRanked.sort((a, b) => {
            if (String(a.pharmacyId) === String(rankingException.preferredPharmacyId)) return -1;
            if (String(b.pharmacyId) === String(rankingException.preferredPharmacyId)) return 1;
            return standardSort(a, b);
        });
    }

    return {
        userCoordinates: { lat, lng },
        rankedPharmacies: finalRanked,
        topStandardPharmacyId: standardRanked[0]?.pharmacyId || null
    };
}

/**
 * Find in-stock alternative medicines across connected pharmacies when requested item is out of stock (FR24).
 */
async function findInStockAlternatives(medicineName, userLocation = null) {
    const { lat, lng } = resolveUserCoordinates(userLocation);
    const esc = String(medicineName || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!esc) return [];

    const sourceMed = await Medicine.findOne({ name: { $regex: new RegExp(esc, 'i') } }).lean();
    if (!sourceMed) return [];

    const altNames = sourceMed.alternatives || [];
    const altQuery = [];
    if (altNames.length > 0) {
        altQuery.push({ name: { $in: altNames.map(n => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) } });
    }
    if (sourceMed.genericName) {
        altQuery.push({ genericName: { $regex: new RegExp(`^${sourceMed.genericName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
    }
    if (sourceMed.therapeuticClass) {
        altQuery.push({ therapeuticClass: sourceMed.therapeuticClass });
    }
    if (altQuery.length === 0) return [];

    const altMeds = await Medicine.find({
        stock: { $gt: 0 },
        name: { $not: new RegExp(`^${esc}$`, 'i') },
        $or: altQuery
    }).populate('pharmacyId', 'name address rating location').lean();

    const grouped = new Map();
    for (const m of altMeds) {
        const [pLng, pLat] = m.pharmacyId?.location?.coordinates || [74.4780, 19.8885];
        const dist = calculateDistanceKm(lat, lng, pLat, pLng);
        const key = m.name;
        if (!grouped.has(key) || dist < grouped.get(key).distanceKm) {
            grouped.set(key, {
                name: m.name,
                genericName: m.genericName,
                therapeuticClass: m.therapeuticClass,
                price: m.price,
                stock: m.stock,
                prescriptionRequired: m.prescriptionRequired,
                pharmacyName: m.pharmacyId?.name || 'Connected Pharmacy',
                pharmacyId: m.pharmacyId?._id,
                distanceKm: dist
            });
        }
    }

    return Array.from(grouped.values()).sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Helper to write an immutable AuditLog entry (FR36).
 */
async function recordAuditLog({
    actorId = null,
    actorRole = 'SYSTEM',
    pharmacyId = null,
    gateName,
    targetType,
    targetId = null,
    action,
    reason = '',
    details = {}
}) {
    try {
        return await AuditLog.create({
            actorId,
            actorRole,
            pharmacyId,
            gateName,
            targetType,
            targetId,
            action,
            reason,
            details,
            timestamp: new Date()
        });
    } catch (err) {
        console.error('[AUDIT_LOG_ERROR]', err.message);
        return null;
    }
}

/**
 * Emit a real-time admin event scoped strictly to the owning pharmacy room and platform monitor (FR2).
 * When pharmacyId is null (e.g. proactive chat prescription upload before pharmacy selection),
 * emit to monitor + unassigned-review room so any pharmacist can pick it up for review.
 */
function emitToPharmacyAdmins(pharmacyId, event, payload) {
    if (!global.io) return;
    global.io.to('monitor').emit(event, payload);
    if (pharmacyId) {
        global.io.to(`pharmacy_${String(pharmacyId)}`).emit(event, payload);
    } else {
        global.io.to('admin').emit(event, payload);
        global.io.to('admin_unassigned').emit(event, payload);
    }
}

module.exports = {
    calculateDistanceKm,
    resolveUserCoordinates,
    findNearbyHealthcareFacilities,
    rankPharmaciesForItems,
    findInStockAlternatives,
    recordAuditLog,
    emitToPharmacyAdmins
};
