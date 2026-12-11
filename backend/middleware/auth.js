const jwt = require('jsonwebtoken');

exports.verifyToken = (req, res, next) => {
    const token = req.header('Authorization')?.split(' ')[1];
    console.log('🔐 Token auth check. Token present:', !!token);

    if (!token) {
        return res.status(401).json({ error: "Access denied. No token provided." });
    }

    try {
        const secret = process.env.JWT_SECRET;
        if (!secret) {
            console.error('❌ CRITICAL: JWT_SECRET environment variable is not defined.');
            return res.status(500).json({ error: 'Server authentication configuration error.' });
        }

        const decoded = jwt.verify(token, secret);
        req.user = decoded;
        next();
    } catch (error) {
        console.error('❌ JWT verification failed:', error.message);
        res.status(401).json({ error: "Invalid or expired token." });
    }
};

exports.isAdmin = (req, res, next) => {
    if (!['ADMIN', 'PLATFORM_MONITOR'].includes(req.user.role)) {
        return res.status(403).json({ error: "Access denied. Admin or Platform Monitor only." });
    }
    next();
};

exports.isPlatformMonitor = (req, res, next) => {
    if (req.user.role !== 'PLATFORM_MONITOR') {
        return res.status(403).json({ error: "Access denied. Platform Monitor only." });
    }
    next();
};

/**
 * Returns strict MongoDB query filter for pharmacy tenant isolation (FR2).
 * - Pharmacy ADMIN: strictly locked to req.user.pharmacyId (cannot access another pharmacy's data).
 * - PLATFORM_MONITOR: can view all pharmacies or filter by query.pharmacyId.
 */
exports.getPharmacyScope = (req) => {
    if (req.user.role === 'PLATFORM_MONITOR') {
        return req.query?.pharmacyId ? { pharmacyId: req.query.pharmacyId } : {};
    }
    if (req.user.role === 'ADMIN') {
        return req.user.pharmacyId ? { pharmacyId: req.user.pharmacyId } : { _id: null }; // fail-closed if no pharmacyId
    }
    return { _id: null };
};
