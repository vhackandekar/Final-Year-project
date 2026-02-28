const User = require('../schema/User');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const twilio = require('twilio');

const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

exports.register = async (req, res) => {
    try {
        const { name, email, password, phone, role } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({ error: "Name, email and password are required." });
        }

        // Handle role from frontend if provided, default to USER
        const roleUpper = (role && role.toUpperCase() === 'ADMIN') ? 'ADMIN' : 'USER';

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
            role: roleUpper,
            isVerified: false
        });
        await user.save();
        res.status(201).json({ message: "User registered successfully", userId: user._id });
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

        const user = await User.findOne({ email });

        if (!user) return res.status(401).json({ error: "Invalid credentials" });

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(401).json({ error: "Invalid credentials" });

        // JWT for FR-16 session management
        const token = jwt.sign(
            { id: user._id, role: user.role },
            process.env.JWT_SECRET || 'fallback_secret',
            { expiresIn: '1d' }
        );

        res.json({
            message: "Login successful",
            token,
            user: { id: user._id, name: user.name, role: user.role }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.getProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const user = await User.findById(userId).select('-password');
        if (!user) return res.status(404).json({ error: "User not found" });
        res.json(user);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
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

            const token = jwt.sign(
                { id: user._id, role: user.role },
                process.env.JWT_SECRET || 'fallback_secret',
                { expiresIn: '1d' }
            );

            res.status(200).json({
                message: "Phone verified successfully",
                token,
                user: { id: user._id, name: user.name, email: user.email, role: user.role }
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
