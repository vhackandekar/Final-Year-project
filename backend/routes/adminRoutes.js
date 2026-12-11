const express = require('express');
const router = express.Router();
const adminController = require('../controller/adminController');
const aiAdminController = require('../controller/aiAdminController');
const { verifyToken, isAdmin } = require('../middleware/auth');

router.get('/dashboard', verifyToken, isAdmin, adminController.getStats);
router.get('/orders', verifyToken, isAdmin, adminController.getAllOrders);
router.put('/orders/:id', verifyToken, isAdmin, adminController.updateOrderStatus);
router.post('/orders/:id/override', verifyToken, isAdmin, adminController.overrideOrderDecision);
router.get('/analytics', verifyToken, isAdmin, adminController.getAnalytics);
router.get('/activity', verifyToken, isAdmin, adminController.getActivity);
router.get('/inventory', verifyToken, isAdmin, adminController.getInventoryDetails);
router.get('/refill-alerts', verifyToken, isAdmin, adminController.getRefillAlerts);
router.post('/refill-trigger', verifyToken, isAdmin, adminController.triggerRefillAnalysis);
router.get('/thresholds', verifyToken, isAdmin, adminController.getThresholds);
router.put('/thresholds', verifyToken, isAdmin, adminController.updateThresholds);
router.get('/audit-logs', verifyToken, isAdmin, adminController.getAuditLogs);
router.post('/ai-chat', verifyToken, isAdmin, aiAdminController.processAIChat);

module.exports = router;
