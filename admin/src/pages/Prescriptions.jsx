import { useState, useEffect } from 'react';
import {
    FileText, CheckCircle, XCircle, Clock, Eye,
    Search, Filter, User, Calendar, ExternalLink,
    ShieldCheck, AlertCircle, Info, X, AlertTriangle,
    Pill, Stethoscope, MapPin, Sparkles, Cloud, ZoomIn,
    Bot, ShieldAlert, ArrowRight, CornerDownRight
} from 'lucide-react';
import { getPrescriptions, reviewPrescription } from '../utils/api';
import toast from 'react-hot-toast';
import { createAdminSocket } from '../utils/socketHelper';

const getImageUrl = (url) => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';
    return `${backendUrl}${url.startsWith('/') ? '' : '/'}${url}`;
};

export default function Prescriptions() {
    const [prescriptions, setPrescriptions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('ALL');
    const [search, setSearch] = useState('');
    const [selectedItem, setSelectedItem] = useState(null);
    const [reason, setReason] = useState('');
    const [processing, setProcessing] = useState(false);
    const [imgError, setImgError] = useState(false);

    useEffect(() => {
        fetchPrescriptions();

        // Real-time socket listener for incoming prescriptions
        const socket = createAdminSocket();

        socket.on('prescription_review_needed', (newPresc) => {
            console.log('🔔 [ADMIN] New prescription flagged for review:', newPresc);
            toast.error('⚠️ New prescription flagged for manual verification!', { duration: 5000, id: 'new-presc-review' });
            fetchPrescriptions();
        });

        socket.on('prescription_updated', () => {
            fetchPrescriptions();
        });

        return () => {
            socket.disconnect();
        };
    }, []);

    const fetchPrescriptions = async () => {
        try {
            const { data } = await getPrescriptions();
            setPrescriptions(data);
        } catch (err) {
            toast.error('Failed to load prescriptions');
        } finally {
            setLoading(false);
        }
    };

    const handleReview = async (id, status, isOverride = false) => {
        if ((isOverride || status === 'REJECTED') && !reason.trim()) {
            toast.error(isOverride ? 'Please enter a clinical reason for overriding this prescription' : 'Please enter a rejection reason');
            return;
        }

        setProcessing(true);
        try {
            const res = await reviewPrescription(id, status, reason);
            if (isOverride) {
                toast.success('⚠️ AI Decision Overridden: Prescription approval cancelled & revoked');
            } else if (status === 'VERIFIED') {
                toast.success('✅ Prescription approved successfully');
            } else {
                toast.success('❌ Prescription rejected successfully');
            }
            setSelectedItem(null);
            setReason('');
            fetchPrescriptions();
        } catch (err) {
            console.error('Prescription review error:', err?.response?.status, err?.response?.data, err);
            const msg = err.response?.data?.error || err.message || 'Failed to update prescription status';
            toast.error(msg);
            if (err.response?.status === 404) {
                setPrescriptions(prev => prev.filter(p => p._id !== id));
                setSelectedItem(null);
            }
        } finally {
            setProcessing(false);
        }
    };

    // Filter computation
    const filteredData = prescriptions.filter(p => {
        let matchesFilter = true;
        if (filter === 'PENDING_ADMIN_REVIEW') {
            matchesFilter = p.status === 'PENDING_ADMIN_REVIEW';
        } else if (filter === 'AI_VERIFIED') {
            matchesFilter = p.status === 'VERIFIED' && (p.autoVerifiedByAgent || !p.adminVerifiedBy);
        } else if (filter === 'PHARMACIST_APPROVED') {
            matchesFilter = p.status === 'VERIFIED' && !p.autoVerifiedByAgent && !!p.adminVerifiedBy;
        } else if (filter === 'OVERRIDDEN') {
            matchesFilter = p.adminOverridden === true;
        } else if (filter === 'REJECTED') {
            matchesFilter = p.status === 'REJECTED';
        } else if (filter === 'EXPIRED') {
            matchesFilter = p.status === 'EXPIRED';
        }

        const searchLower = (search || '').trim().toLowerCase();
        if (!searchLower) return matchesFilter;

        const userName = (p.userId?.name || '').toLowerCase();
        const userEmail = (p.userId?.email || '').toLowerCase();
        const medName = (p.medicineId?.name || p.extractedData?.detectedMedicines?.[0] || '').toLowerCase();
        const drName = (p.extractedData?.doctorName || p.issuedBy || '').toLowerCase();

        const matchesSearch = userName.includes(searchLower) || userEmail.includes(searchLower) || medName.includes(searchLower) || drName.includes(searchLower);
        return matchesFilter && matchesSearch;
    });

    // Counts for tabs
    const counts = {
        ALL: prescriptions.length,
        PENDING: prescriptions.filter(p => p.status === 'PENDING_ADMIN_REVIEW').length,
        AI_VERIFIED: prescriptions.filter(p => p.status === 'VERIFIED' && (p.autoVerifiedByAgent || !p.adminVerifiedBy)).length,
        PHARMACIST_APPROVED: prescriptions.filter(p => p.status === 'VERIFIED' && !p.autoVerifiedByAgent && !!p.adminVerifiedBy).length,
        OVERRIDDEN: prescriptions.filter(p => p.adminOverridden === true).length,
        REJECTED: prescriptions.filter(p => p.status === 'REJECTED').length,
        EXPIRED: prescriptions.filter(p => p.status === 'EXPIRED').length
    };

    const getVerificationBadge = (item) => {
        if (item.adminOverridden) {
            return {
                label: 'Overridden by Admin',
                bg: 'rgba(239, 68, 68, 0.15)',
                color: '#f87171',
                border: 'rgba(239, 68, 68, 0.3)',
                icon: AlertTriangle
            };
        }
        if (item.status === 'VERIFIED') {
            if (item.autoVerifiedByAgent || !item.adminVerifiedBy) {
                return {
                    label: 'AI Auto-Verified',
                    bg: 'rgba(168, 85, 247, 0.15)',
                    color: '#c084fc',
                    border: 'rgba(168, 85, 247, 0.35)',
                    icon: Bot
                };
            }
            return {
                label: 'Pharmacist Approved',
                bg: 'rgba(34, 197, 94, 0.15)',
                color: '#4ade80',
                border: 'rgba(34, 197, 94, 0.3)',
                icon: ShieldCheck
            };
        }
        if (item.status === 'PENDING_ADMIN_REVIEW') {
            return {
                label: 'Needs Manual Review',
                bg: 'rgba(245, 158, 11, 0.15)',
                color: '#fbbf24',
                border: 'rgba(245, 158, 11, 0.3)',
                icon: Clock
            };
        }
        if (item.status === 'REJECTED') {
            return {
                label: 'Rejected',
                bg: 'rgba(239, 68, 68, 0.12)',
                color: '#ef4444',
                border: 'rgba(239, 68, 68, 0.25)',
                icon: XCircle
            };
        }
        if (item.status === 'EXPIRED') {
            return {
                label: 'Expired',
                bg: 'rgba(249, 115, 22, 0.14)',
                color: '#fb923c',
                border: 'rgba(249, 115, 22, 0.3)',
                icon: AlertCircle
            };
        }
        return {
            label: item.status,
            bg: 'rgba(107, 114, 128, 0.12)',
            color: '#9ca3af',
            border: 'rgba(107, 114, 128, 0.2)',
            icon: Info
        };
    };

    return (
        <div className="animate-fade-in" style={{ padding: '4px 0' }}>
            {/* Header */}
            <div className="page-header" style={{ marginBottom: 20 }}>
                <div>
                    <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 24, fontWeight: 800 }}>
                        <Stethoscope size={26} color="#38bdf8" /> Prescription Oversight & AI Audit
                    </h1>
                    <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 4 }}>
                        Inspect what the Multimodal Vision Agent extracted, examine validation rationale, and override AI decisions with full clinical authority.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: 12 }}>
                    <div className="search-box">
                        <Search size={18} />
                        <input
                            type="text"
                            placeholder="Search patient, doctor, medicine..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                    </div>
                </div>
            </div>

            {/* Filter Tabs with Badge Counters */}
            <div style={{ marginBottom: 20, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {[
                    { label: 'All Prescriptions', value: 'ALL', count: counts.ALL },
                    { label: 'Pending Review', value: 'PENDING_ADMIN_REVIEW', count: counts.PENDING, highlight: counts.PENDING > 0 },
                    { label: 'AI Auto-Verified', value: 'AI_VERIFIED', count: counts.AI_VERIFIED },
                    { label: 'Pharmacist Approved', value: 'PHARMACIST_APPROVED', count: counts.PHARMACIST_APPROVED },
                    { label: 'Overridden by Admin', value: 'OVERRIDDEN', count: counts.OVERRIDDEN, isDanger: counts.OVERRIDDEN > 0 },
                    { label: 'Rejected', value: 'REJECTED', count: counts.REJECTED },
                    { label: 'Expired', value: 'EXPIRED', count: counts.EXPIRED }
                ].map(tab => (
                    <button
                        key={tab.value}
                        onClick={() => setFilter(tab.value)}
                        className={`btn ${filter === tab.value ? 'btn-primary' : 'btn-secondary'}`}
                        style={{
                            padding: '8px 14px',
                            fontSize: 13,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 8,
                            position: 'relative'
                        }}
                    >
                        <span>{tab.label}</span>
                        <span style={{
                            padding: '2px 7px',
                            borderRadius: 10,
                            fontSize: 11,
                            fontWeight: 700,
                            background: filter === tab.value
                                ? 'rgba(255, 255, 255, 0.25)'
                                : tab.highlight
                                    ? 'rgba(245, 158, 11, 0.2)'
                                    : tab.isDanger
                                        ? 'rgba(239, 68, 68, 0.2)'
                                        : 'rgba(255, 255, 255, 0.08)',
                            color: filter === tab.value
                                ? '#ffffff'
                                : tab.highlight
                                    ? '#fbbf24'
                                    : tab.isDanger
                                        ? '#f87171'
                                        : 'inherit'
                        }}>
                            {tab.count}
                        </span>
                    </button>
                ))}
            </div>

            {/* Prescriptions Table */}
            <div className="card" style={{ padding: 0, overflow: 'hidden', border: '1px solid var(--border)' }}>
                <table className="data-table">
                    <thead>
                        <tr>
                            <th>Patient</th>
                            <th>Medicine & Match</th>
                            <th>Verification Source</th>
                            <th>Agent Extraction Summary</th>
                            <th>Date Uploaded</th>
                            <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            [1, 2, 3].map(i => (
                                <tr key={i}><td colSpan="6" style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Loading prescription data...</td></tr>
                            ))
                        ) : filteredData.length === 0 ? (
                            <tr><td colSpan="6" style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>No matching prescriptions found</td></tr>
                        ) : filteredData.map((item) => {
                            const badge = getVerificationBadge(item);
                            const BadgeIcon = badge.icon;
                            const detectedMeds = item.extractedData?.detectedMedicines || [];
                            const doctorName = item.extractedData?.doctorName || item.issuedBy;

                            return (
                                <tr key={item._id} style={{ transition: 'background 0.2s' }}>
                                    {/* Patient */}
                                    <td>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                            <div style={{
                                                width: 34, height: 34, borderRadius: 10,
                                                background: 'linear-gradient(135deg, rgba(56, 189, 248, 0.2), rgba(99, 102, 241, 0.2))',
                                                border: '1px solid rgba(56, 189, 248, 0.3)',
                                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                fontSize: 13, fontWeight: 'bold', color: '#38bdf8'
                                            }}>
                                                {item.userId?.name?.[0] || 'U'}
                                            </div>
                                            <div>
                                                <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.userId?.name || 'Unknown Patient'}</div>
                                                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{item.userId?.email}</div>
                                            </div>
                                        </div>
                                    </td>

                                    {/* Medicine */}
                                    <td>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                            <span style={{ fontWeight: 600, color: '#38bdf8', fontSize: 13 }}>
                                                {item.medicineId?.name || (detectedMeds[0] ? `${detectedMeds[0]} (Extracted)` : 'Manual Verification')}
                                            </span>
                                            {detectedMeds.length > 0 && (
                                                <span style={{ fontSize: 11, color: '#10b981' }}>
                                                    ✓ Matched in Rx: {detectedMeds.slice(0, 2).join(', ')}
                                                </span>
                                            )}
                                        </div>
                                    </td>

                                    {/* Verification Source Badge */}
                                    <td>
                                        <span style={{
                                            padding: '4px 10px',
                                            borderRadius: 8,
                                            fontSize: 11,
                                            fontWeight: 700,
                                            background: badge.bg,
                                            color: badge.color,
                                            border: `1px solid ${badge.border}`,
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 6
                                        }}>
                                            <BadgeIcon size={13} /> {badge.label}
                                        </span>
                                    </td>

                                    {/* Agent Extraction Summary */}
                                    <td>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 280 }}>
                                            {item.extractedData?.confidence ? (
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                    <span style={{ fontSize: 11, fontWeight: 700, color: item.extractedData.confidence >= 75 ? '#34d399' : '#fbbf24' }}>
                                                        {item.extractedData.confidence}% AI Confidence
                                                    </span>
                                                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>•</span>
                                                    <span style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {doctorName && doctorName !== 'Pending Extraction' ? doctorName : 'Doctor unlisted'}
                                                    </span>
                                                </div>
                                            ) : (
                                                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Extraction pending</span>
                                            )}
                                            {item.extractedData?.dosage && (
                                                <div style={{ fontSize: 11, color: '#94a3b8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                    💊 {item.extractedData.dosage}
                                                </div>
                                            )}
                                        </div>
                                    </td>

                                    {/* Uploaded Date */}
                                    <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                        {new Date(item.createdAt).toLocaleDateString()}
                                    </td>

                                    {/* Actions */}
                                    <td style={{ textAlign: 'right' }}>
                                        <button
                                            className="btn btn-secondary"
                                            style={{ padding: '6px 14px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                            onClick={() => {
                                                setSelectedItem(item);
                                                setImgError(false);
                                                setReason('');
                                            }}
                                        >
                                            <Eye size={14} /> Review & Audit
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {/* ========================================================================= */}
            {/* FULL AUDIT & OVERRIDE MODAL                                               */}
            {/* ========================================================================= */}
            {selectedItem && (
                <div style={{
                    position: 'fixed', inset: 0, background: 'rgba(5, 8, 16, 0.85)',
                    backdropFilter: 'blur(12px)', display: 'flex', alignItems: 'center',
                    justifyContent: 'center', zIndex: 1000, padding: 20
                }}>
                    <div className="animate-scale-in" style={{
                        maxWidth: 1180, width: '96vw', maxHeight: '92vh',
                        background: '#0e1626', border: '1px solid rgba(255, 255, 255, 0.1)',
                        borderRadius: 20, boxShadow: '0 25px 60px rgba(0, 0, 0, 0.85)',
                        display: 'flex', flexDirection: 'column', overflow: 'hidden'
                    }}>
                        {/* Modal Header */}
                        <div style={{
                            padding: '16px 24px', borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            background: 'rgba(255, 255, 255, 0.02)'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                                <div style={{
                                    width: 40, height: 40, borderRadius: 12,
                                    background: selectedItem.adminOverridden
                                        ? 'rgba(239, 68, 68, 0.15)'
                                        : selectedItem.status === 'VERIFIED'
                                            ? 'rgba(168, 85, 247, 0.15)'
                                            : 'rgba(245, 158, 11, 0.15)',
                                    border: `1px solid ${selectedItem.adminOverridden ? '#ef4444' : selectedItem.status === 'VERIFIED' ? '#a855f7' : '#f59e0b'}`,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    color: selectedItem.adminOverridden ? '#f87171' : selectedItem.status === 'VERIFIED' ? '#c084fc' : '#fbbf24'
                                }}>
                                    {selectedItem.adminOverridden ? <ShieldAlert size={22} /> : selectedItem.status === 'VERIFIED' ? <Bot size={22} /> : <Clock size={22} />}
                                </div>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#f8fafc' }}>
                                            Prescription Intelligence & Audit
                                        </h2>
                                        <span style={{
                                            padding: '2px 9px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                                            background: getVerificationBadge(selectedItem).bg,
                                            color: getVerificationBadge(selectedItem).color,
                                            border: `1px solid ${getVerificationBadge(selectedItem).border}`
                                        }}>
                                            {getVerificationBadge(selectedItem).label}
                                        </span>
                                    </div>
                                    <p style={{ margin: 0, fontSize: 12, color: '#94a3b8' }}>
                                        Prescription ID: <span style={{ fontFamily: 'monospace', color: '#cbd5e1' }}>{selectedItem._id}</span>
                                    </p>
                                </div>
                            </div>
                            <button
                                onClick={() => setSelectedItem(null)}
                                style={{
                                    background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.1)',
                                    color: '#94a3b8', width: 34, height: 34, borderRadius: '50%',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    cursor: 'pointer', transition: 'all 0.2s'
                                }}
                                onMouseEnter={(e) => e.currentTarget.style.color = '#fff'}
                                onMouseLeave={(e) => e.currentTarget.style.color = '#94a3b8'}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Split Body: Left Document Viewer / Right Clinical Analysis */}
                        <div style={{
                            display: 'grid', gridTemplateColumns: '1fr 1.15fr',
                            flex: 1, minHeight: 0, overflow: 'hidden'
                        }}>
                            {/* Left Pane: Document Viewer */}
                            <div style={{
                                background: '#070b14', padding: 24, position: 'relative',
                                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                                borderRight: '1px solid rgba(255, 255, 255, 0.08)'
                            }}>
                                {/* Floating Top Toolbar */}
                                <div style={{
                                    position: 'absolute', top: 16, left: 16, right: 16,
                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10
                                }}>
                                    {selectedItem.imageUrl?.includes('cloudinary.com') || selectedItem.imageUrl?.includes('res.cloudinary') ? (
                                        <span style={{
                                            background: 'rgba(16, 185, 129, 0.15)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.3)',
                                            padding: '4px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6
                                        }}>
                                            <Cloud size={13} /> Cloudinary Secured
                                        </span>
                                    ) : (
                                        <span style={{
                                            background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)',
                                            padding: '4px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6
                                        }}>
                                            <FileText size={13} /> Local Document
                                        </span>
                                    )}

                                    {selectedItem.imageUrl && !imgError && (
                                        <a
                                            href={getImageUrl(selectedItem.imageUrl)}
                                            target="_blank"
                                            rel="noreferrer"
                                            style={{
                                                background: 'rgba(255, 255, 255, 0.1)', color: '#f8fafc',
                                                border: '1px solid rgba(255, 255, 255, 0.15)', padding: '5px 12px',
                                                borderRadius: 8, fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6,
                                                textDecoration: 'none', transition: 'background 0.2s'
                                            }}
                                        >
                                            <ExternalLink size={13} /> Open Original Full-Res
                                        </a>
                                    )}
                                </div>

                                {/* Main Image Content */}
                                {selectedItem.imageUrl && !imgError ? (
                                    <div style={{
                                        width: '100%', height: '100%', display: 'flex', alignItems: 'center',
                                        justifyContent: 'center', paddingTop: 28
                                    }}>
                                        <img
                                            src={getImageUrl(selectedItem.imageUrl)}
                                            alt="Prescription Document"
                                            onError={() => setImgError(true)}
                                            style={{
                                                maxWidth: '100%', maxHeight: 'calc(90vh - 180px)',
                                                objectFit: 'contain', borderRadius: 12,
                                                boxShadow: '0 12px 36px rgba(0, 0, 0, 0.7)',
                                                border: '1px solid rgba(255, 255, 255, 0.08)'
                                            }}
                                        />
                                    </div>
                                ) : (
                                    <div style={{ textAlign: 'center', padding: '40px 24px', color: '#94a3b8' }}>
                                        <div style={{
                                            width: 72, height: 72, borderRadius: 20,
                                            background: 'rgba(255, 255, 255, 0.04)', border: '1px solid rgba(255, 255, 255, 0.08)',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px', color: '#64748b'
                                        }}>
                                            <FileText size={36} />
                                        </div>
                                        <h4 style={{ margin: '0 0 6px', color: '#e2e8f0', fontSize: 15 }}>Prescription Document Preview Unavailable</h4>
                                        <p style={{ margin: 0, fontSize: 12, color: '#64748b', maxWidth: 280, lineHeight: 1.5 }}>
                                            {selectedItem.imageUrl ? "The local temporary file is not present on disk or was unlinked." : "No image was uploaded or stored for this record."}
                                        </p>
                                    </div>
                                )}
                            </div>

                            {/* Right Pane: AI Intelligence, Extracted Data, and Override Actions */}
                            <div style={{
                                padding: '24px 28px', display: 'flex', flexDirection: 'column',
                                gap: 16, overflowY: 'auto', background: '#0e1626'
                            }}>
                                {/* OVERRIDE ALERT BANNER (If Previously Overridden) */}
                                {selectedItem.adminOverridden && (
                                    <div style={{
                                        background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.35)',
                                        borderRadius: 14, padding: '14px 18px', display: 'flex', gap: 12, alignItems: 'flex-start'
                                    }}>
                                        <AlertTriangle size={20} color="#f87171" style={{ flexShrink: 0, marginTop: 2 }} />
                                        <div>
                                            <div style={{ fontWeight: 700, color: '#f87171', fontSize: 13 }}>
                                                AI Decision Was Overridden & Cancelled by Pharmacist
                                            </div>
                                            <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 4 }}>
                                                Reason: <span style={{ fontStyle: 'italic', fontWeight: 600 }}>"{selectedItem.overriddenReason || selectedItem.rejectionReason || 'Pharmacist audit cancellation'}"</span>
                                            </div>
                                            {selectedItem.overriddenAt && (
                                                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                                                    Overridden on: {new Date(selectedItem.overriddenAt).toLocaleString()}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {/* AI AUTO-VERIFIED BANNER */}
                                {!selectedItem.adminOverridden && selectedItem.status === 'VERIFIED' && (selectedItem.autoVerifiedByAgent || !selectedItem.adminVerifiedBy) && (
                                    <div style={{
                                        background: 'linear-gradient(135deg, rgba(168, 85, 247, 0.12), rgba(59, 130, 246, 0.12))',
                                        border: '1px solid rgba(168, 85, 247, 0.3)',
                                        borderRadius: 14, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12
                                    }}>
                                        <Sparkles size={20} color="#c084fc" style={{ flexShrink: 0 }} />
                                        <div>
                                            <div style={{ fontSize: 13, fontWeight: 700, color: '#e9d5ff' }}>
                                                Deciphered & Verified Autonomously by AI Agent
                                            </div>
                                            <div style={{ fontSize: 11, color: '#94a3b8' }}>
                                                Multimodal Vision Model analyzed handwriting, validated clinical dates, and cross-matched inventory.
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* AI FINDINGS & REASON CARD */}
                                <div style={{
                                    background: 'rgba(59, 130, 246, 0.05)', border: '1px solid rgba(59, 130, 246, 0.15)',
                                    borderRadius: 14, padding: '16px 18px'
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#60a5fa' }}>
                                            <Bot size={16} />
                                            <span style={{ fontSize: 13, fontWeight: 700 }}>Why Agent Verified This (Clinical Rationale)</span>
                                        </div>
                                        <span style={{
                                            fontSize: 13, fontWeight: 800,
                                            color: (selectedItem.extractedData?.confidence || 0) >= 75 ? '#34d399' : '#fbbf24'
                                        }}>
                                            {selectedItem.extractedData?.confidence || 0}% Confidence
                                        </span>
                                    </div>

                                    <p style={{
                                        margin: '0 0 12px 0', fontSize: 13, color: '#cbd5e1', lineHeight: 1.6,
                                        fontStyle: 'italic', background: 'rgba(0,0,0,0.3)', padding: '10px 14px', borderRadius: 8,
                                        border: '1px solid rgba(255,255,255,0.05)'
                                    }}>
                                        "{selectedItem.extractedData?.validationNotes || selectedItem.rejectionReason || 'Prescription uploaded for automated vision inspection.'}"
                                    </p>

                                    {/* Confidence bar */}
                                    <div style={{ width: '100%', height: 6, background: 'rgba(255, 255, 255, 0.06)', borderRadius: 3, overflow: 'hidden', marginBottom: 12 }}>
                                        <div style={{
                                            width: `${Math.min(100, selectedItem.extractedData?.confidence || 0)}%`,
                                            height: '100%',
                                            background: (selectedItem.extractedData?.confidence || 0) >= 75
                                                ? 'linear-gradient(90deg, #10b981, #34d399)'
                                                : 'linear-gradient(90deg, #f59e0b, #fbbf24)'
                                        }} />
                                    </div>

                                    {/* Parameter Tags */}
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                        <span style={{
                                            padding: '4px 9px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                                            background: selectedItem.extractedData?.detectedMedicines?.length ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                            color: selectedItem.extractedData?.detectedMedicines?.length ? '#34d399' : '#f87171',
                                            border: '1px solid currentColor'
                                        }}>
                                            Medicines: {selectedItem.extractedData?.detectedMedicines?.length ? `${selectedItem.extractedData.detectedMedicines.length} Found` : 'Not Found'}
                                        </span>
                                        <span style={{
                                            padding: '4px 9px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                                            background: selectedItem.extractedData?.doctorName ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                                            color: selectedItem.extractedData?.doctorName ? '#34d399' : '#fbbf24',
                                            border: '1px solid currentColor'
                                        }}>
                                            Doctor: {selectedItem.extractedData?.doctorName ? 'Identified' : 'Unclear'}
                                        </span>
                                        <span style={{
                                            padding: '4px 9px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                                            background: selectedItem.extractedData?.dosage ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                                            color: selectedItem.extractedData?.dosage ? '#34d399' : '#fbbf24',
                                            border: '1px solid currentColor'
                                        }}>
                                            Dosage: {selectedItem.extractedData?.dosage ? 'Parsed' : 'Standard'}
                                        </span>
                                    </div>
                                </div>

                                {/* WHAT THE AGENT EXTRACTED (STRUCTURED DATA GRID) */}
                                <div style={{
                                    display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12,
                                    background: 'rgba(255, 255, 255, 0.02)', border: '1px solid rgba(255, 255, 255, 0.08)',
                                    borderRadius: 14, padding: 16
                                }}>
                                    <div>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Patient Name</label>
                                        <div style={{ fontWeight: 600, color: '#f1f5f9', fontSize: 13 }}>
                                            {selectedItem.extractedData?.patientName || selectedItem.userId?.name || 'Unknown Patient'}
                                        </div>
                                        <div style={{ fontSize: 11, color: '#94a3b8' }}>{selectedItem.userId?.email || ''}</div>
                                    </div>

                                    <div>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Prescribed Medicine</label>
                                        <div style={{ fontWeight: 600, color: '#38bdf8', fontSize: 13 }}>
                                            {selectedItem.medicineId?.name || (selectedItem.extractedData?.detectedMedicines?.[0] || 'Unassigned')}
                                        </div>
                                    </div>

                                    <div>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Doctor / Clinic</label>
                                        <div style={{ fontWeight: 600, color: '#e2e8f0', fontSize: 13 }}>
                                            {selectedItem.extractedData?.doctorName || selectedItem.issuedBy || 'Not detected'}
                                        </div>
                                    </div>

                                    <div>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Valid Till Date</label>
                                        <div style={{ fontWeight: 600, color: selectedItem.validTill ? '#34d399' : '#f87171', fontSize: 13 }}>
                                            {selectedItem.validTill ? new Date(selectedItem.validTill).toLocaleDateString() : 'Revoked / Expired'}
                                        </div>
                                    </div>

                                    <div style={{ gridColumn: 'span 2' }}>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Clinic / Hospital Location</label>
                                        <div style={{ fontWeight: 500, color: '#cbd5e1', fontSize: 13 }}>
                                            {selectedItem.extractedData?.hospitalAddress || 'Not detected in document'}
                                        </div>
                                    </div>

                                    {/* Detected Medicines List */}
                                    <div style={{ gridColumn: 'span 2' }}>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 4, display: 'block' }}>
                                            All Detected Medicines In Document
                                        </label>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                            {selectedItem.extractedData?.detectedMedicines?.length ? (
                                                selectedItem.extractedData.detectedMedicines.map((m, idx) => (
                                                    <span key={idx} style={{
                                                        padding: '4px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                                                        background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)'
                                                    }}>
                                                        💊 {m}
                                                    </span>
                                                ))
                                            ) : (
                                                <span style={{ fontSize: 12, color: '#94a3b8' }}>None detected</span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Extracted Dosage */}
                                    <div style={{ gridColumn: 'span 2' }}>
                                        <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Extracted Dosages & Regimen</label>
                                        <div style={{
                                            fontWeight: 500, color: '#a7f3d0', fontSize: 12,
                                            background: 'rgba(16, 185, 129, 0.08)', padding: '8px 12px',
                                            borderRadius: 8, border: '1px solid rgba(16, 185, 129, 0.15)',
                                            wordBreak: 'break-word', marginTop: 4
                                        }}>
                                            {selectedItem.extractedData?.dosage || 'Standard clinical dosing or as directed by physician.'}
                                        </div>
                                    </div>

                                    {/* Raw Handwriting Transcription */}
                                    {selectedItem.extractedData?.rawText && (
                                        <div style={{ gridColumn: 'span 2' }}>
                                            <label style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Deciphered Doctor Handwriting Transcript</label>
                                            <div style={{
                                                fontSize: 11, fontFamily: 'monospace', color: '#94a3b8',
                                                background: '#070b14', padding: '8px 12px', borderRadius: 8,
                                                border: '1px solid rgba(255, 255, 255, 0.06)', maxHeight: 80, overflowY: 'auto',
                                                whiteSpace: 'pre-wrap', marginTop: 4
                                            }}>
                                                {selectedItem.extractedData.rawText}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* ========================================================================= */}
                                {/* ADMIN OVERRIDE & DECISION SECTION                                         */}
                                {/* ========================================================================= */}
                                <div style={{
                                    marginTop: 'auto', paddingTop: 12, borderTop: '1px solid rgba(255, 255, 255, 0.08)'
                                }}>
                                    <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#cbd5e1', marginBottom: 6 }}>
                                        {selectedItem.status === 'VERIFIED'
                                            ? 'Pharmacist Override Reason (State why you are cancelling approval)'
                                            : 'Pharmacist Review Notes / Rejection Reason (Optional for Approve · Required for Reject)'}
                                    </label>
                                    <textarea
                                        rows="2"
                                        placeholder={selectedItem.status === 'VERIFIED'
                                            ? "E.g. Incomplete doctor signature, illegible dosage, expired clinic license, suspicious seal..."
                                            : "Add notes for the patient or state the clinical reason for rejection..."}
                                        value={reason}
                                        onChange={(e) => setReason(e.target.value)}
                                        style={{
                                            width: '100%', background: '#0b111e', border: '1px solid rgba(255, 255, 255, 0.15)',
                                            borderRadius: 10, padding: '10px 14px', color: '#f8fafc', fontSize: 13,
                                            resize: 'none', outline: 'none', boxSizing: 'border-box'
                                        }}
                                    />

                                    {/* DECISION BUTTONS */}
                                    <div style={{ display: 'flex', gap: 12, marginTop: 14 }}>
                                        {/* SCENARIO 1: Prescription is currently VERIFIED -> Give Admin Authority to OVERRIDE & CANCEL */}
                                        {selectedItem.status === 'VERIFIED' && (
                                            <button
                                                style={{
                                                    flex: 1, padding: '12px 18px', borderRadius: 10, border: '1px solid rgba(239, 68, 68, 0.4)',
                                                    background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.2), rgba(185, 28, 28, 0.3))',
                                                    color: '#f87171', fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center',
                                                    justifyContent: 'center', gap: 8, cursor: 'pointer', transition: 'all 0.2s',
                                                    boxShadow: '0 4px 15px rgba(239, 68, 68, 0.2)'
                                                }}
                                                onClick={() => handleReview(selectedItem._id, 'REJECTED', true)}
                                                disabled={processing}
                                            >
                                                <AlertTriangle size={17} /> Override AI & Cancel Approval
                                            </button>
                                        )}

                                        {/* SCENARIO 2: Prescription is PENDING_ADMIN_REVIEW -> Standard Approve / Reject */}
                                        {selectedItem.status === 'PENDING_ADMIN_REVIEW' && (
                                            <>
                                                <button
                                                    style={{
                                                        flex: 1, padding: '12px 18px', borderRadius: 10, border: '1px solid rgba(239, 68, 68, 0.35)',
                                                        background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', fontWeight: 700, fontSize: 13,
                                                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer',
                                                        transition: 'all 0.2s'
                                                    }}
                                                    onClick={() => handleReview(selectedItem._id, 'REJECTED')}
                                                    disabled={processing}
                                                >
                                                    <XCircle size={17} /> Reject Prescription
                                                </button>
                                                <button
                                                    style={{
                                                        flex: 1, padding: '12px 18px', borderRadius: 10, border: 'none',
                                                        background: 'linear-gradient(135deg, #10b981, #059669)', color: '#ffffff',
                                                        fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center',
                                                        justifyContent: 'center', gap: 8, cursor: 'pointer', boxShadow: '0 4px 15px rgba(16, 185, 129, 0.3)',
                                                        transition: 'all 0.2s'
                                                    }}
                                                    onClick={() => handleReview(selectedItem._id, 'VERIFIED')}
                                                    disabled={processing}
                                                >
                                                    <CheckCircle size={17} /> Approve Prescription
                                                </button>
                                            </>
                                        )}

                                        {/* SCENARIO 3: Prescription is REJECTED -> Admin can Reinstate if needed */}
                                        {selectedItem.status === 'REJECTED' && (
                                            <button
                                                style={{
                                                    flex: 1, padding: '12px 18px', borderRadius: 10, border: 'none',
                                                    background: 'linear-gradient(135deg, #10b981, #059669)', color: '#ffffff',
                                                    fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center',
                                                    justifyContent: 'center', gap: 8, cursor: 'pointer', boxShadow: '0 4px 15px rgba(16, 185, 129, 0.3)',
                                                    transition: 'all 0.2s'
                                                }}
                                                onClick={() => handleReview(selectedItem._id, 'VERIFIED')}
                                                disabled={processing}
                                            >
                                                <CheckCircle size={17} /> Reinstate & Approve Prescription
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <style>{`
        .animate-fade-in { animation: fadeIn 0.4s ease-out; }
        .animate-scale-in { animation: scaleIn 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes scaleIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
        
        .search-box {
          display: flex;
          align-items: center;
          gap: 10px;
          background: var(--bg-card);
          border: 1px solid var(--border);
          padding: 8px 16px;
          border-radius: 12px;
          min-width: 320px;
        }
        .search-box input {
          background: none;
          border: none;
          outline: none;
          color: var(--text-primary);
          width: 100%;
          font-size: 13px;
        }
        .data-table {
          width: 100%;
          border-collapse: collapse;
        }
        .data-table th {
          text-align: left;
          padding: 14px 20px;
          font-size: 11px;
          font-weight: 700;
          color: var(--text-muted);
          text-transform: uppercase;
          letter-spacing: 0.5px;
          border-bottom: 1px solid var(--border);
        }
        .data-table td {
          padding: 14px 20px;
          border-bottom: 1px solid var(--border);
        }
        .data-table tr:hover {
          background: rgba(255, 255, 255, 0.02);
        }
      `}</style>
        </div>
    );
}
