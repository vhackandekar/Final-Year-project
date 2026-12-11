const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const cron = require('node-cron');
const { initCronJobs } = require('./utils/cronJobs');
const PredictiveRefillAgent = require('./Agents/PredictiveRefillAgent');
const User = require('./schema/User');

const fs = require('fs');

// Load env vars immediately
dotenv.config();

// Ensure uploads directory exists
if (!fs.existsSync('uploads')) {
    fs.mkdirSync('uploads', { recursive: true });
}

const app = express();
const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const authRoutes = require('./routes/authRoutes');
const agentRoutes = require('./routes/agentRoutes');
const cartRoutes = require('./routes/cartRoutes');
const orderRoutes = require('./routes/orderRoutes');
const medicineRoutes = require('./routes/medicineRoutes');
const prescriptionRoutes = require('./routes/prescriptionRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const webhookRoutes = require('./routes/webhookRoutes');
const adminRoutes = require('./routes/adminRoutes');
const vendorRoutes = require('./routes/vendorRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const voiceRoutes = require('./routes/voiceRoutes');
const stockAlertRoutes = require('./routes/stockAlertRoutes');

//midlewares
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
    console.log(`${req.method} ${req.url}`);
    next();
});
app.use('/uploads', express.static('uploads'));
app.use(cors({
    origin: ['http://localhost:3000', 'http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'], // Allowed origins
    methods: ['GET', 'POST', 'PUT', 'DELETE'], // Allowed HTTP methods
    allowedHeaders: ['Content-Type', 'Authorization'], // Allowed headers
    credentials: true // Allow cookies/auth headers
}));

app.use('/api/auth', authRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/order', orderRoutes);
app.use('/api/medicine', medicineRoutes);
app.use('/api/prescription', prescriptionRoutes);
app.use('/api/notify', notificationRoutes);
app.use('/webhook/n8n', webhookRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/vendor', vendorRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/voice', voiceRoutes);
app.use('/api/webhook', webhookRoutes);
app.use('/api/stock-alert', stockAlertRoutes);

const port = process.env.PORT || 5000;
//database connection – normalize URL (trim + strip quotes so .env parsing is robust)
const rawUrl = process.env.MONGODB_URL || '';
const MONGODB_URL = rawUrl.trim().replace(/^["']|["']$/g, '');
if (!MONGODB_URL.startsWith('mongodb://') && !MONGODB_URL.startsWith('mongodb+srv://')) {
    console.error('Invalid MONGODB_URL: must start with mongodb:// or mongodb+srv://');
}

const main = async () => {
    try {
        console.log("Connecting to MongoDB...");
        await mongoose.connect(MONGODB_URL, {
            serverSelectionTimeoutMS: 20000, // Increase timeout to 20s
            family: 4 // Use IPv4
        });
        console.log("Connected successfully to the database");

        // Ensure legacy destructive TTL index on prescriptions is removed from database
        try {
            await mongoose.connection.db.collection('prescriptions').dropIndex('validTill_1');
        } catch (e) {
            // Index already dropped
        }
        const server = http.createServer(app);
        const io = new Server(server, {
            cors: {
                origin: ['http://localhost:3000', 'http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'],
                methods: ['GET', 'POST']
            }
        });

        // Expose io on global so controllers can emit events without circular imports
        global.io = io;

        io.on('connection', (socket) => {
            console.log('socket connected:', socket.id);
            // Authenticate handshake JWT if provided, otherwise verify join claims against DB
            socket.on('join', async ({ role, userId } = {}) => {
                try {
                    let trustedUser = null;
                    const handshakeToken = socket.handshake?.auth?.token;
                    if (handshakeToken && process.env.JWT_SECRET) {
                        try {
                            const decoded = jwt.verify(handshakeToken, process.env.JWT_SECRET);
                            trustedUser = await User.findById(decoded.id).select('role pharmacyId').lean();
                        } catch {
                            trustedUser = null;
                        }
                    } else if (userId) {
                        trustedUser = await User.findById(userId).select('role pharmacyId').lean();
                    }

                    const effectiveRole = trustedUser?.role || (role === 'USER' ? 'USER' : null);
                    const effectivePharmacyId = trustedUser?.pharmacyId || null;
                    const effectiveUserId = trustedUser?._id ? String(trustedUser._id) : (userId ? String(userId) : null);

                    if (effectiveRole === 'PLATFORM_MONITOR') {
                        socket.join('monitor');
                        socket.join('admin');
                    } else if (effectiveRole === 'ADMIN') {
                        if (effectivePharmacyId) {
                            socket.join(`pharmacy_${String(effectivePharmacyId)}`);
                            socket.join('admin_unassigned');
                        } else {
                            socket.join('admin');
                        }
                    }
                    if (effectiveUserId) {
                        socket.join(effectiveUserId);
                    }
                } catch (e) { console.error(e); }
            });
            socket.on('disconnect', () => { console.log('socket disconnected:', socket.id); });
        });

        // Seed Kopargaon pharmacies, hospitals, and catalog if missing
        try {
            const { seedKopargaonData } = require('./utils/seedKopargaon');
            const seedSummary = await seedKopargaonData();
            console.log("🏥 Kopargaon geospatial & clinical data ready:", seedSummary);
        } catch (seedErr) {
            console.warn("Kopargaon seed notice:", seedErr.message);
        }

        // Initialize Automated Background Tasks
        initCronJobs();

        server.listen(port, () => {
            console.log(`🚀 Server and Socket.IO running on port ${port}`);
        });
    } catch (err) {
        console.error("Critical: Database connection failed!");
        console.error(err);
        process.exit(1); // Exit if DB connection fails on startup
    }
};

main();
