
const bcrypt = require('bcryptjs');
const Pharmacy = require('../schema/Pharmacy');
const HealthcareFacility = require('../schema/HealthcareFacility');
const Medicine = require('../schema/Medicine');
const SystemConfig = require('../schema/SystemConfig');
const User = require('../schema/User');
const { KOPARGAON_HOSPITALS, KOPARGAON_PHARMACIES } = require('../data/kopargaonLocations');
const { MEDICINE_CATALOG } = require('../data/clinicalKnowledge');

async function seedKopargaonData() {
    // 1. Seed Global System Config
    await SystemConfig.findOneAndUpdate(
        { key: 'GLOBAL' },
        {
            $setOnInsert: {
                key: 'GLOBAL',
                ocrAutoVerifyConfidence: 70,
                refillAlertLeadDays: 3,
                lowStockThreshold: 20,
                maxOtcQtyDefault: 10,
                blockHighSeverityInteractions: true
            }
        },
        { upsert: true, new: true }
    );

    // 2. Seed Kopargaon Connected Pharmacies
    const pharmacyMap = {};
    for (const pData of KOPARGAON_PHARMACIES) {
        const doc = await Pharmacy.findOneAndUpdate(
            { code: pData.code },
            { $set: pData },
            { upsert: true, new: true }
        );
        pharmacyMap[pData.code] = doc;
    }

    // 3. Seed Kopargaon Hospitals & Doctors
    for (const hData of KOPARGAON_HOSPITALS) {
        await HealthcareFacility.findOneAndUpdate(
            { name: hData.name, city: hData.city },
            { $set: hData },
            { upsert: true, new: true }
        );
    }

    // 4. Attach any legacy unscoped medicines to primary pharmacy PHARM-KPG-A
    const primaryPharmacy = pharmacyMap['PHARM-KPG-A'];
    if (primaryPharmacy) {
        await Medicine.updateMany(
            { $or: [{ pharmacyId: null }, { pharmacyId: { $exists: false } }] },
            { $set: { pharmacyId: primaryPharmacy._id } }
        );
    }

    // 5. Seed Per-Pharmacy Medicines from MEDICINE_CATALOG (only insert if missing for that pharmacy)
    for (const med of MEDICINE_CATALOG) {
        for (const [pharmCode, inv] of Object.entries(med.pharmacyInventory)) {
            const pharm = pharmacyMap[pharmCode];
            if (!pharm) continue;

            const existing = await Medicine.findOne({
                pharmacyId: pharm._id,
                name: med.name
            });

            const expiryDate = new Date(Date.now() + (inv.daysToExpiry || 240) * 24 * 60 * 60 * 1000);

            if (!existing) {
                await Medicine.create({
                    pharmacyId: pharm._id,
                    productId: `${med.key}-${pharmCode}`,
                    name: med.name,
                    genericName: med.genericName,
                    therapeuticClass: med.therapeuticClass,
                    alternatives: med.alternatives,
                    dosage: med.dosage,
                    unitType: med.unitType,
                    description: `${med.groundedGuidance.indication} (${med.therapeuticClass})`,
                    stock: inv.stock,
                    price: inv.price,
                    costPrice: inv.costPrice,
                    expiryDate,
                    maxOrderQty: med.maxOrderQty,
                    prescriptionRequired: med.prescriptionRequired,
                    isChronic: med.isChronic,
                    groundedGuidance: med.groundedGuidance
                });
            } else {
                // Enrich missing clinical metadata without overwriting admin-edited stock/price
                let changed = false;
                if (!existing.genericName) { existing.genericName = med.genericName; changed = true; }
                if (!existing.therapeuticClass) { existing.therapeuticClass = med.therapeuticClass; changed = true; }
                if (!existing.alternatives?.length && med.alternatives?.length) { existing.alternatives = med.alternatives; changed = true; }
                if (!existing.groundedGuidance?.indication) { existing.groundedGuidance = med.groundedGuidance; changed = true; }
                if (!existing.expiryDate) { existing.expiryDate = expiryDate; changed = true; }
                if (!existing.maxOrderQty) { existing.maxOrderQty = med.maxOrderQty; changed = true; }
                if (changed) await existing.save();
            }
        }
    }

    // 6. Assign existing unscoped ADMIN users to Pharmacy A so multi-tenant isolation works immediately
    if (primaryPharmacy) {
        await User.updateMany(
            { role: 'ADMIN', $or: [{ pharmacyId: null }, { pharmacyId: { $exists: false } }] },
            { $set: { pharmacyId: primaryPharmacy._id } }
        );
    }

    // 7. Seed Admins for all Kopargaon Pharmacies + Platform Monitor if missing
    const salt = await bcrypt.genSalt(10);
    const defaultAdminHash = await bcrypt.hash('admin123', salt);
    const defaultMonitorHash = await bcrypt.hash('monitor123', salt);

    const seedAccounts = [
        {
            name: 'Vilas Pharmacy Admin (Kopargaon A)',
            email: 'admin.vilas@pharmacy.com',
            phone: '9800000001',
            password: defaultAdminHash,
            role: 'ADMIN',
            pharmacyId: pharmacyMap['PHARM-KPG-A']?._id,
            isVerified: true
        },
        {
            name: 'Sanket Pharmacy Admin (Kopargaon B)',
            email: 'admin.sanket@pharmacy.com',
            phone: '9800000002',
            password: defaultAdminHash,
            role: 'ADMIN',
            pharmacyId: pharmacyMap['PHARM-KPG-B']?._id,
            isVerified: true
        },
        {
            name: 'Om Jay Janardhan Pharmacy Admin (Kopargaon C)',
            email: 'admin.omjay@pharmacy.com',
            phone: '9800000004',
            password: defaultAdminHash,
            role: 'ADMIN',
            pharmacyId: pharmacyMap['PHARM-KPG-C']?._id,
            isVerified: true
        },
        {
            name: 'Aaradhya Pharmacy Admin (Kopargaon D)',
            email: 'admin.aaradhya@pharmacy.com',
            phone: '9800000005',
            password: defaultAdminHash,
            role: 'ADMIN',
            pharmacyId: pharmacyMap['PHARM-KPG-D']?._id,
            isVerified: true
        },
        {
            name: 'Platform Safety Monitor',
            email: 'monitor@pharmacy.com',
            phone: '9800000003',
            password: defaultMonitorHash,
            role: 'PLATFORM_MONITOR',
            pharmacyId: null,
            isVerified: true
        }
    ];

    for (const acc of seedAccounts) {
        const exists = await User.findOne({ email: acc.email });
        if (!exists) {
            await User.create(acc);
        }
    }

    // Ensure EVERY pharmacy in the database has at least one ADMIN user
    const allPharmacies = await Pharmacy.find().lean();
    for (const pharm of allPharmacies) {
        const hasAdmin = await User.findOne({ role: 'ADMIN', pharmacyId: pharm._id });
        if (!hasAdmin) {
            const slug = String(pharm.code || pharm.name || pharm._id)
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '.')
                .replace(/^\.+|\.+$/g, '');
            const autoEmail = `admin.${slug}@pharmacy.com`;
            const emailTaken = await User.findOne({ email: autoEmail });
            if (!emailTaken) {
                await User.create({
                    name: `${pharm.name} Admin`,
                    email: autoEmail,
                    phone: pharm.phone || '9800000099',
                    password: defaultAdminHash,
                    role: 'ADMIN',
                    pharmacyId: pharm._id,
                    isVerified: true
                });
            }
        }
    }

    return {
        pharmaciesCount: Object.keys(pharmacyMap).length,
        hospitalsCount: KOPARGAON_HOSPITALS.length
    };
}

module.exports = { seedKopargaonData };

if (require.main === module) {
    const mongoose = require('mongoose');
    const dotenv = require('dotenv');
    const path = require('path');
    dotenv.config({ path: path.join(__dirname, '../.env') });
    const rawUrl = process.env.MONGODB_URL || '';
    const mongoUrl = rawUrl.trim().replace(/^["']|["']$/g, '');
    mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 20000, family: 4 })
        .then(async () => {
            const summary = await seedKopargaonData();
            console.log('✅ Kopargaon seed completed:', summary);
            process.exit(0);
        })
        .catch(err => {
            console.error('❌ Kopargaon seed failed:', err);
            process.exit(1);
        });
}
