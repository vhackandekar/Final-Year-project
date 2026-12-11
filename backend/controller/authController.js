const User = require('../schema/User');
const Pharmacy = require('../schema/Pharmacy');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const twilio = require('twilio');

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

exports.register = async (req, res) => {
    try {
        const { name, email, password, phone, role: requestedRole, pharmacyId, pharmacyCode, pharmacyName, pharmacyAddress } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({ error: "Name, email and password are required." });
        }

        // --- VALIDATION: Email Format ---
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({ error: "Please enter a valid email address." });
        }

        // --- VALIDATION: Password Strength (Basic) ---
        if (password.length < 6) {
            return res.status(400).json({ error: "Password must be at least 6 characters long." });
        }

        // --- ROLE RESOLUTION (FR1): Supports Patient (USER), Pharmacy Admin (ADMIN), Platform Monitor (PLATFORM_MONITOR) ---
        const normalizedRole = String(requestedRole || 'USER').toUpperCase();
        const allowedRoles = ['USER', 'ADMIN', 'PLATFORM_MONITOR'];
        const role = allowedRoles.includes(normalizedRole) ? normalizedRole : 'USER';

        let resolvedPharmacyId = null;
        if (role === 'ADMIN') {
            if (pharmacyId) {
                const foundPharm = await Pharmacy.findById(pharmacyId);
                if (!foundPharm) return res.status(400).json({ error: "Selected pharmacy not found." });
                resolvedPharmacyId = foundPharm._id;
            } else if (pharmacyCode) {
                const foundPharm = await Pharmacy.findOne({ code: pharmacyCode });
                if (!foundPharm) return res.status(400).json({ error: "Pharmacy code not found." });
                resolvedPharmacyId = foundPharm._id;
            } else if (pharmacyName) {
                const code = 'PHARM-' + Date.now().toString(36).toUpperCase();
                const createdPharm = await Pharmacy.create({
                    code,
                    name: pharmacyName.trim(),
                    address: pharmacyAddress || 'Kopargaon, Maharashtra 423601',
                    city: 'Kopargaon',
                    location: { type: 'Point', coordinates: [74.4780, 19.8885] }
                });
                resolvedPharmacyId = createdPharm._id;
            } else {
                // Default to first Kopargaon pharmacy if none passed explicitly
                const firstPharm = await Pharmacy.findOne().sort({ createdAt: 1 });
                if (!firstPharm) {
                    return res.status(400).json({ error: "pharmacyId or pharmacyName is required for Pharmacy Admin registration." });
                }
                resolvedPharmacyId = firstPharm._id;
            }
        }

        const emailNorm = email.trim().toLowerCase();
        const existing = await User.findOne({ email: new RegExp(`^${emailNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
        if (existing) {
            return res.status(400).json({ error: "This email is already registered. Please login or use a different email." });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const user = new User({
            name: name.trim(),
            email: email.trim().toLowerCase(),
            password: hashedPassword,
            phone: phone || '',
            role: role,
            pharmacyId: resolvedPharmacyId,
            isVerified: false
        });
        await user.save();
        res.status(201).json({
            message: "User registered successfully",
            userId: user._id,
            role: user.role,
            pharmacyId: user.pharmacyId
        });
    } catch (error) {
        console.error("Registration Error:", error);
        if (error.code === 11000) {
            return res.status(400).json({ error: "This email is already registered. Please login or use a different email." });
        }
        if (error.name === 'ValidationError') {
            return res.status(400).json({ error: error.message || "Validation failed." });
        }
        res.status(400).json({ error: error.message || "Registration failed." });
    }
};

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: "Email and password are required" });
        }

        const user = await User.findOne({ email: email.trim().toLowerCase() }).populate('pharmacyId', 'name code address');

        if (!user) return res.status(401).json({ error: "Invalid credentials" });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(401).json({ error: "Invalid credentials" });

        // JWT for session management
        const secret = process.env.JWT_SECRET;
        if (!secret) {
            console.error('❌ CRITICAL: JWT_SECRET environment variable is not defined.');
            return res.status(500).json({ error: 'Server authentication configuration error.' });
        }

        const pharmacyIdStr = user.pharmacyId?._id ? user.pharmacyId._id.toString() : (user.pharmacyId ? user.pharmacyId.toString() : null);

        const token = jwt.sign(
            { id: user._id, role: user.role, pharmacyId: pharmacyIdStr },
            secret,
            { expiresIn: '1d' }
        );

        res.json({
            message: "Login successful",
            token,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                pharmacyId: pharmacyIdStr,
                pharmacyName: user.pharmacyId?.name || null,
                location: user.location
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const user = await User.findById(userId).select('-password').populate('pharmacyId', 'name code address');
        if (!user) return res.status(404).json({ error: "User not found" });
        res.json(user);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getPharmacies = async (req, res) => {
    try {
        const pharmacies = await Pharmacy.find({ isActive: true }).select('code name address city phone rating isOpen24x7 deliveryMinutes location rules');
        res.json(pharmacies);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getLandmarks = async (req, res) => {
    const { KOPARGAON_LANDMARKS } = require('../data/kopargaonLocations');
    res.json(KOPARGAON_LANDMARKS);
};

exports.updateProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const updates = { ...req.body };

        // Handle password update separately with hashing
        if (updates.password) {
            const salt = await bcrypt.genSalt(10);
            updates.password = await bcrypt.hash(updates.password, salt);
        } else {
            delete updates.password; // Don't wipe if not provided
        }

        // Protect critical fields
        delete updates.role;
        delete updates.email;
        delete updates._id;
        delete updates.pharmacyId;

        const user = await User.findByIdAndUpdate(userId, { $set: updates }, { new: true }).select('-password');
        if (!user) return res.status(404).json({ error: "User not found" });
        res.json(user);
    } catch (error) {
        console.error("Update Profile Error:", error);
        res.status(500).json({ error: error.message });
    }
};

exports.sendOTP = async (req, res) => {
    let { phone } = req.body;
    if (!phone) return res.status(400).json({ error: "Phone number is required" });

    // Clean phone number (remove +91 if present) and normalize to 10 digits
    const cleanedPhone = phone.replace(/^\+91/, '').replace(/\s+/g, '');

    try {
        await client.verify.v2
            .services(process.env.TWILIO_SERVICE_SID)
            .verifications.create({
                to: `+91${cleanedPhone}`,
                channel: "sms",
            });

        res.status(200).json({ message: "OTP sent successfully" });
    } catch (error) {
        console.error("Twilio Send OTP Error:", error);
        res.status(500).json({ error: error.message });
    }
};

exports.verifyOTP = async (req, res) => {
    let { phone, otp } = req.body;
    if (!phone || !otp) return res.status(400).json({ error: "Phone and OTP are required" });

    const cleanedPhone = phone.replace(/^\+91/, '').replace(/\s+/g, '');

    try {
        const verificationCheck = await client.verify.v2
            .services(process.env.TWILIO_SERVICE_SID)
            .verificationChecks.create({
                to: `+91${cleanedPhone}`,
                code: otp,
            });

        if (verificationCheck.status === "approved") {
            // Find user by either phone or +91phone
            let user = await User.findOne({
                $or: [
                    { phone: cleanedPhone },
                    { phone: `+91${cleanedPhone}` }
                ]
            });

            if (!user) {
                return res.status(200).json({
                    message: "Phone verified successfully",
                    verified: true,
                    isNewUser: true
                });
            }

            // Update user's verification status
            user.isVerified = true;
            await user.save();

            const secret = process.env.JWT_SECRET;
            if (!secret) {
                console.error('❌ CRITICAL: JWT_SECRET environment variable is not defined.');
                return res.status(500).json({ error: 'Server authentication configuration error.' });
            }

            const pharmacyIdStr = user.pharmacyId ? user.pharmacyId.toString() : null;
            const token = jwt.sign(
                { id: user._id, role: user.role, pharmacyId: pharmacyIdStr },
                secret,
                { expiresIn: '1d' }
            );

            res.status(200).json({
                message: "Phone verified successfully",
                token,
                user: { id: user._id, name: user.name, email: user.email, role: user.role, pharmacyId: pharmacyIdStr }
            });
        } else {
            res.status(400).json({ error: "Invalid OTP" });
        }
    } catch (error) {
        console.error("Twilio Verify OTP Error:", error);
        res.status(500).json({ error: error.message });
    }
};

exports.forgotPassword = async (req, res) => {
    try {
        const { email } = req.body;
        const user = await User.findOne({ email: email.toLowerCase() });

        // Even if user not found, we return success for security (don't leak registered emails)
        res.json({ message: "If an account exists with this email, a reset link has been sent." });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
