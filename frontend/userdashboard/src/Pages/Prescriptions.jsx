import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    FileText, CheckCircle2, AlertCircle,
    Loader2, Sparkles, Search,
    Eye, ArrowRight, ShieldCheck, Trash2,
    FileSearch, AlertTriangle, RefreshCw, MessageSquare
} from 'lucide-react';
import { Card, Button, Badge, Toast } from '../Component/UI';
import { medicineAPI, prescriptionAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

import { useSocket } from '../context/SocketContext';

const PrescriptionsPage = () => {
    const { user } = useAuth();
    const { theme } = useTheme();
    const socket = useSocket();

    const [prescriptions, setPrescriptions] = useState([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [isLoading, setIsLoading] = useState(true);

    const [showToast, setShowToast] = useState(false);
    const [toastMsg, setToastMsg] = useState('');
    const [toastType, setToastType] = useState('success');

    const fetchPrescriptions = async () => {
        try {
            const { data } = await prescriptionAPI.getMy();
            setPrescriptions(data);
        } catch (err) {
            console.error("Failed to fetch prescriptions:", err);
        } finally {
            setIsLoading(false);
        }
    };


    useEffect(() => {
        fetchPrescriptions();

        if (socket) {
            socket.on('prescription_updated', (updatedPresc) => {
                setPrescriptions(prev =>
                    prev.map(p => p._id === updatedPresc._id ? updatedPresc : p)
                );
                setToastMsg(`Prescription for ${updatedPresc.medicineId?.name || 'Medication'} is now ${updatedPresc.status}`);
                setToastType('info');
                setShowToast(true);
            });

            return () => socket.off('prescription_updated');
        }
    }, [socket]);


    const getStatusBadge = (status) => {
        switch (status) {
            case 'VERIFIED': return <Badge variant="success">Verified</Badge>;
            case 'REJECTED': return <Badge variant="error">Rejected</Badge>;
            case 'PENDING_ADMIN_REVIEW': return <Badge variant="warning">Reviewing</Badge>;
            case 'UPLOADED': return <Badge variant="info">Scanning...</Badge>;
            default: return <Badge variant="info">Processing</Badge>;
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm("Remove this prescription record?")) return;
        try {
            await prescriptionAPI.delete(id);
            setToastMsg("Record removed");
            setToastType('success');
            setShowToast(true);
            fetchPrescriptions();
        } catch (err) {
            setToastMsg(err.response?.data?.error || "Delete failed");
            setToastType('error');
            setShowToast(true);
        }
    };

    return (
        <div className="p-8 max-w-6xl mx-auto space-y-10">
            {/* Minimal Header */}
            <div className="flex justify-between items-center">
                <div>
                    <h2 className="text-3xl font-black tracking-tight text-brand-text-primary">Clinical Verification</h2>
                    <p className="text-sm font-medium opacity-40 text-brand-text-secondary uppercase tracking-widest mt-1">AI-Powered Prescription Portal</p>
                </div>
                <button
                    onClick={fetchPrescriptions}
                    className="p-3 bg-brand-card border border-brand-border-color rounded-xl text-brand-text-secondary hover:text-brand-primary transition-all active:scale-95 shadow-sm"
                >
                    <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
                </button>
            </div>

            <div className="grid lg:grid-cols-3 gap-8">
                {/* 1. Chatbot Redirect Info - ALWAYS VISIBLE */}
                <div className="lg:col-span-3">
                    <Card className="bg-brand-primary/5 border-brand-primary/20 border-dashed p-6 flex flex-col md:flex-row items-center justify-between gap-6">
                        <div className="flex items-center space-x-4">
                            <div className="p-3 bg-brand-primary/10 rounded-2xl text-brand-primary">
                                <MessageSquare size={24} />
                            </div>
                            <div>
                                <h4 className="font-black text-lg text-brand-text-primary">New Upload Workflow</h4>
                                <p className="text-sm opacity-60 text-brand-text-secondary">To upload a new prescription, please use the 📎 icon in the <strong>AI Pharmacist Chatbot</strong>. Our AI will automatically identify the medication and verify it in real-time.</p>
                            </div>
                        </div>
                        <Button
                            onClick={() => window.location.href = '/chat'}
                            className="whitespace-nowrap flex items-center gap-2 group"
                        >
                            Open Chatbot <ArrowRight size={16} className="group-hover:translate-x-1 transition-transform" />
                        </Button>
                    </Card>
                </div>

                {/* 2. Verification History - Full Width */}
                <div className="lg:col-span-3 space-y-4">
                    {isLoading ? (
                        <div className="flex flex-col items-center justify-center py-20 space-y-4">
                            <Loader2 className="animate-spin text-brand-primary opacity-20" size={32} />
                            <p className="text-[10px] font-black uppercase tracking-widest opacity-20 italic">Synchronizing clinical data...</p>
                        </div>
                    ) : prescriptions.length === 0 ? (
                        <Card className="flex flex-col items-center justify-center py-24 text-center border-dashed bg-brand-hover-tint/10">
                            <div className="w-16 h-16 bg-brand-hover-tint rounded-2xl flex items-center justify-center mb-4 opacity-30">
                                <FileSearch size={32} />
                            </div>
                            <h4 className="font-bold text-lg mb-1 opacity-60">No Clinical Records Found</h4>
                            <p className="text-sm opacity-30 max-w-xs mx-auto">Upload your document to the left to begin autonomous safety verification.</p>
                        </Card>
                    ) : (
                        <div className="space-y-4">
                            <AnimatePresence mode="popLayout">
                                {prescriptions.map((presc) => (
                                    <motion.div
                                        key={presc._id}
                                        initial={{ opacity: 0, x: 20 }}
                                        animate={{ opacity: 1, x: 0 }}
                                        exit={{ opacity: 0, scale: 0.95 }}
                                        layout
                                    >
                                        <Card className="p-5 flex items-center gap-6 relative overflow-hidden group hover:border-brand-primary/30 transition-all duration-300 shadow-sm hover:shadow-xl">
                                            {/* Media Preview */}
                                            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-brand-background flex-shrink-0 border border-brand-border-color p-1">
                                                <img
                                                    src={`http://localhost:5000${presc.imageUrl}`}
                                                    className="w-full h-full object-cover rounded-xl opacity-80 group-hover:opacity-100 transition-opacity"
                                                />
                                            </div>

                                            {/* Identity & Status */}
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center justify-between mb-2">
                                                    <div className="flex flex-col">
                                                        <h4 className="font-black text-base truncate flex items-center">
                                                            {presc.medicineId?.name || 'Medication'}
                                                            {presc.status === 'VERIFIED' && <CheckCircle2 size={14} className="ml-2 text-emerald-500" />}
                                                        </h4>
                                                        <span className="text-[10px] font-bold opacity-30 uppercase flex items-center mt-0.5">
                                                            Uploaded {new Date(presc.createdAt).toLocaleDateString()}
                                                        </span>
                                                    </div>
                                                    {getStatusBadge(presc.status)}
                                                </div>

                                                {/* LIVE ANALYTICS SUITE */}
                                                <div className="flex flex-wrap items-center gap-2 mt-4">
                                                    <div className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-[8px] font-black uppercase tracking-tighter border transition-all ${presc.extractedData?.confidence > 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500' : 'bg-brand-hover-tint border-brand-border-color opacity-30'}`}>
                                                        <Sparkles size={10} /> <span>Extraction</span>
                                                    </div>
                                                    <div className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-[8px] font-black uppercase tracking-tighter border transition-all ${presc.extractedData?.detectedMedicines?.length > 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500' : 'bg-brand-hover-tint border-brand-border-color opacity-30'}`}>
                                                        <Search size={10} /> <span>Match</span>
                                                    </div>
                                                    <div className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-[8px] font-black uppercase tracking-tighter border transition-all ${presc.extractedData?.validationNotes?.includes('out of stock') ? 'bg-rose-500/10 border-rose-500/20 text-rose-500' : (presc.extractedData?.confidence > 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500' : 'bg-brand-hover-tint border-brand-border-color opacity-30')}`}>
                                                        <CheckCircle2 size={10} /> <span>Stock Check</span>
                                                    </div>
                                                    <div className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-[8px] font-black uppercase tracking-tighter border transition-all ${presc.extractedData?.validationNotes?.includes('OTC') ? 'bg-amber-500/10 border-amber-500/20 text-amber-500' : (presc.extractedData?.confidence > 0 ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500' : 'bg-brand-hover-tint border-brand-border-color opacity-30')}`}>
                                                        <ShieldCheck size={10} /> <span>Tag Verify</span>
                                                    </div>
                                                </div>

                                                {/* CLINICAL NOTES */}
                                                {presc.extractedData?.validationNotes && presc.status !== 'VERIFIED' && (
                                                    <p className="text-[9px] font-bold text-amber-500 mt-3 italic leading-tight flex items-center bg-amber-500/5 p-2 rounded-lg border border-amber-500/10">
                                                        <AlertTriangle size={12} className="mr-2 flex-shrink-0" />
                                                        {presc.extractedData.validationNotes}
                                                    </p>
                                                )}
                                            </div>

                                            {/* Actions */}
                                            <div className="flex flex-col gap-2">
                                                <a
                                                    href={`http://localhost:5000${presc.imageUrl}`}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="p-3 bg-brand-hover-tint text-brand-text-secondary rounded-xl hover:text-brand-primary transition-all hover:bg-brand-primary/10"
                                                    title="View Original"
                                                >
                                                    <Eye size={16} />
                                                </a>
                                                <button
                                                    onClick={() => handleDelete(presc._id)}
                                                    className="p-3 bg-brand-hover-tint text-rose-500 rounded-xl hover:bg-rose-500/10 transition-all"
                                                    title="Delete Record"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </div>
                                        </Card>
                                    </motion.div>
                                ))}
                            </AnimatePresence>
                        </div>
                    )}
                </div>
            </div>

            <Toast
                message={toastMsg}
                visible={showToast}
                type={toastType}
                onClose={() => setShowToast(false)}
            />
        </div>
    );
};

export default PrescriptionsPage;
