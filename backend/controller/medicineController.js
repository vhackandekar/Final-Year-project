const Medicine = require('../schema/Medicine');
const StockAlert = require('../schema/StockAlert');
const stockAlertController = require('./stockAlertController');
const Notification = require('../schema/Notification');
const Pharmacy = require('../schema/Pharmacy');
const InventoryLog = require('../schema/InventoryLog');
const SystemConfig = require('../schema/SystemConfig');
const { recordAuditLog } = require('../utils/geoHelper');

exports.getAllMedicines = async (req, res) => {
    try {
        const filter = {};
        if (req.query.pharmacyId) {
            filter.pharmacyId = req.query.pharmacyId;
        }
        const medicines = await Medicine.find(filter).populate('pharmacyId', 'name code address rating location');
        res.json(medicines);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.subscribeToStock = async (req, res) => {
    return stockAlertController.subscribeToAlert(req, res);
};

exports.addMedicine = async (req, res) => {
    try {
        const {
            name, dosage, unitType, stock, price, costPrice,
            prescriptionRequired, expiryDate, genericName, therapeuticClass,
            alternatives, maxOrderQty, isChronic
        } = req.body;
        const trimmedName = String(name || '').trim();
        if (!trimmedName) {
            return res.status(400).json({ error: 'Medicine name is required' });
        }

        // Enforce strict pharmacyId scoping for Pharmacy Admins (FR2)
        let pharmacyId = req.user.role === 'ADMIN' ? req.user.pharmacyId : (req.body.pharmacyId || null);
        if (!pharmacyId) {
            const firstPharm = await Pharmacy.findOne().sort({ createdAt: 1 });
            pharmacyId = firstPharm?._id || null;
        }

        const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const duplicate = await Medicine.findOne({
            pharmacyId,
            name: new RegExp(`^${escapedName}$`, 'i')
        });
        if (duplicate) {
            return res.status(400).json({ error: `${trimmedName} already exists in this pharmacy's inventory. Edit the existing item instead.` });
        }

        const parsedAlternatives = Array.isArray(alternatives)
            ? alternatives.map(a => String(a).trim()).filter(Boolean)
            : typeof alternatives === 'string'
                ? alternatives.split(',').map(a => a.trim()).filter(Boolean)
                : [];

        const medicine = new Medicine({
            pharmacyId,
            name: trimmedName,
            genericName: genericName || '',
            therapeuticClass: therapeuticClass || '',
            alternatives: parsedAlternatives,
            dosage,
            unitType,
            stock: Number(stock) || 0,
            price: Number(price) || 0,
            costPrice: Number(costPrice) || 0,
            expiryDate: expiryDate ? new Date(expiryDate) : null,
            maxOrderQty: maxOrderQty ? Number(maxOrderQty) : undefined,
            prescriptionRequired: Boolean(prescriptionRequired),
            isChronic: Boolean(isChronic)
        });
        await medicine.save();
        await medicine.populate('pharmacyId', 'name code');
        if (medicine.stock > 0) {
            await new InventoryLog({ medicineId: medicine._id, change: medicine.stock, reason: 'RESTOCK' }).save();
        }
        await recordAuditLog({
            actorId: req.user.id,
            actorRole: req.user.role,
            pharmacyId: medicine.pharmacyId || null,
            gateName: 'INVENTORY_UPDATE',
            targetType: 'MEDICINE',
            targetId: medicine._id,
            action: 'APPROVED',
            reason: `Added medicine ${medicine.name} with initial stock ${medicine.stock}`,
            details: { stock: medicine.stock, price: medicine.price, prescriptionRequired: medicine.prescriptionRequired }
        });
        res.status(201).json(medicine);
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

exports.updateMedicine = async (req, res) => {
    try {
        const medicine = await Medicine.findById(req.params.id);

        if (!medicine) {
            return res.status(404).json({ error: 'Medicine not found' });
        }

        // Strict tenant check (FR2): Pharmacy A's admin cannot edit Pharmacy B's medicine
        if (req.user.role === 'ADMIN' && req.user.pharmacyId && medicine.pharmacyId && String(medicine.pharmacyId) !== String(req.user.pharmacyId)) {
            return res.status(403).json({ error: 'Access denied. Cannot modify inventory belonging to another pharmacy.' });
        }

        const oldStock = medicine.stock;

        if (req.body.name !== undefined) medicine.name = String(req.body.name).trim();
        if (req.body.genericName !== undefined) medicine.genericName = req.body.genericName;
        if (req.body.therapeuticClass !== undefined) medicine.therapeuticClass = req.body.therapeuticClass;
        if (req.body.alternatives !== undefined) {
            medicine.alternatives = Array.isArray(req.body.alternatives)
                ? req.body.alternatives.map(a => String(a).trim()).filter(Boolean)
                : typeof req.body.alternatives === 'string'
                    ? req.body.alternatives.split(',').map(a => a.trim()).filter(Boolean)
                    : [];
        }
        if (req.body.dosage !== undefined) medicine.dosage = req.body.dosage;
        if (req.body.unitType !== undefined) medicine.unitType = req.body.unitType;
        if (req.body.stock !== undefined) medicine.stock = Number(req.body.stock);
        if (req.body.price !== undefined) medicine.price = Number(req.body.price);
        if (req.body.costPrice !== undefined) medicine.costPrice = Number(req.body.costPrice);
        if (req.body.expiryDate !== undefined) medicine.expiryDate = req.body.expiryDate ? new Date(req.body.expiryDate) : null;
        if (req.body.maxOrderQty !== undefined) medicine.maxOrderQty = req.body.maxOrderQty ? Number(req.body.maxOrderQty) : undefined;
        if (req.body.prescriptionRequired !== undefined) {
            medicine.prescriptionRequired = Boolean(req.body.prescriptionRequired);
        }
        if (req.body.isChronic !== undefined) {
            medicine.isChronic = Boolean(req.body.isChronic);
        }

        const cfg = await SystemConfig.findOne({ key: 'GLOBAL' }).lean();
        const lowThreshold = medicine.reorderLevel || cfg?.lowStockThreshold || 10;
        if (medicine.stock >= lowThreshold) {
            medicine.lowStockNotified = false;
        }

        const updatedMedicine = await medicine.save();
        await updatedMedicine.populate('pharmacyId', 'name code');

        const stockDelta = updatedMedicine.stock - oldStock;
        if (stockDelta !== 0) {
            await new InventoryLog({
                medicineId: updatedMedicine._id,
                change: stockDelta,
                reason: stockDelta > 0 ? 'RESTOCK' : 'MANUAL_UPDATE'
            }).save();
        }

        await recordAuditLog({
            actorId: req.user.id,
            actorRole: req.user.role,
            pharmacyId: updatedMedicine.pharmacyId || null,
            gateName: 'INVENTORY_UPDATE',
            targetType: 'MEDICINE',
            targetId: updatedMedicine._id,
            action: 'OVERRIDDEN',
            reason: `Updated ${updatedMedicine.name} inventory (stock: ${oldStock} -> ${updatedMedicine.stock}, price: ₹${updatedMedicine.price}, Rx: ${updatedMedicine.prescriptionRequired})`,
            details: { oldStock, newStock: updatedMedicine.stock, price: updatedMedicine.price, prescriptionRequired: updatedMedicine.prescriptionRequired, expiryDate: updatedMedicine.expiryDate }
        });

        if (updatedMedicine.stock > oldStock && updatedMedicine.stock > 0) {
            await stockAlertController.notifyBackInStock(updatedMedicine._id);
        }

        res.json(updatedMedicine);
    } catch (error) {
        console.error(`[MED_UPDATE_CRASH]`, error);
        res.status(400).json({ error: error.message });
    }
};
