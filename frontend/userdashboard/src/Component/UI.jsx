import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useTheme } from '../context/ThemeContext';
import { ChevronDown, X, Check, Bell, CreditCard, Loader2 as LucideLoader, ShieldCheck, Pill, Volume2, MapPin, PhoneCall, AlertTriangle, Star, Building2 } from 'lucide-react';
import { useChat, speakText } from '../context/ChatContext';
import KopargaonMap from './KopargaonMap';

export const Loader2 = ({ size = 24, className = "" }) => (
  <LucideLoader size={size} className={`animate-spin ${className}`} />
);

const renderInlineMarkdown = (text) => {
  if (!text) return null;
  const parts = String(text).split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-bold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx} className="italic opacity-90">{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
};

export const Button = ({ children, variant = 'primary', size = 'md', className = '', loading = false, disabled = false, ...props }) => {
  const { theme } = useTheme();

  const baseStyles = "inline-flex items-center justify-center font-bold rounded-xl transition-all duration-300 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed";

  const variants = {
    primary: "bg-brand-primary text-white shadow-lg shadow-brand-primary/20 hover:bg-brand-secondary hover:shadow-brand-secondary/30",
    secondary: "bg-brand-card border-2 border-brand-border-color text-brand-primary hover:bg-brand-hover-tint shadow-sm typography-body",
    accent: "bg-brand-accent text-white shadow-lg shadow-brand-accent/20 hover:opacity-90",
    ghost: "bg-transparent hover:bg-brand-hover-tint text-brand-primary typography-body"
  };

  const sizes = {
    sm: "px-4 py-2 typography-small opacity-100 uppercase-none",
    md: "px-6 py-3 typography-body opacity-100",
    lg: "px-8 py-4 text-base font-black tracking-tight"
  };

  return (
    <button
      className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={loading || disabled}
      {...props}
    >
      {loading ? (
        <>
          <svg className="animate-spin -ml-1 mr-3 h-4 w-4 text-current" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Processing...
        </>
      ) : children}
    </button>
  );
};

export const Card = ({ children, className = '', hover = false }) => {
  const { theme } = useTheme();

  return (
    <div className={`
      rounded-[2rem] p-8 transition-all duration-500 border transition-all
      ${theme === 'dark' ? 'glass-card border-white/5' : 'bg-white border-slate-100 shadow-xl shadow-slate-200/50'}
      ${hover ? 'hover:-translate-y-2 hover:shadow-2xl' : ''}
      ${className}
    `}>
      {children}
    </div>
  );
};

export const Badge = ({ children, variant = 'info', className = '' }) => {
  const { theme } = useTheme();

  const variants = {
    info: theme === 'dark' ? "bg-blue-500/20 text-blue-400 border border-blue-500/20" : "bg-blue-50 text-blue-600 border border-blue-100",
    success: theme === 'dark' ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/20" : "bg-emerald-50 text-emerald-600 border border-emerald-100",
    warning: theme === 'dark' ? "bg-amber-500/20 text-amber-400 border border-amber-500/20" : "bg-amber-50 text-amber-600 border border-amber-100",
    error: theme === 'dark' ? "bg-rose-500/20 text-rose-400 border border-rose-500/20" : "bg-rose-50 text-rose-600 border border-rose-100",
    purple: theme === 'dark' ? "bg-violet-500/20 text-violet-400 border border-violet-500/20" : "bg-violet-50 text-violet-600 border border-violet-100",
    teal: theme === 'dark' ? "bg-teal-500/20 text-teal-400 border border-teal-500/20" : "bg-teal-50 text-teal-600 border border-teal-100"
  };

  return (
    <span className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest shadow-sm ${variants[variant]} ${className}`}>
      {children}
    </span>
  );
};


export const Toggle = ({ enabled, onChange }) => {
  const { theme } = useTheme();

  return (
    <button
      onClick={() => onChange(!enabled)}
      className={`
        relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none
        ${enabled ? 'bg-brand-primary' : theme === 'dark' ? 'bg-white/10' : 'bg-slate-300'}
      `}
    >
      <span
        aria-hidden="true"
        className={`
          pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out
          ${enabled ? 'translate-x-5' : 'translate-x-0'}
        `}
      />
    </button>
  );
};

export const Dropdown = ({ trigger, children, className = '' }) => {
  const [isOpen, setIsOpen] = useState(false);
  const { theme } = useTheme();

  return (
    <div className="relative inline-block text-left">
      <div onClick={() => setIsOpen(!isOpen)} className="cursor-pointer">{trigger}</div>
      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)}></div>
          <div className={`
            absolute right-0 mt-2 origin-top-right rounded-2xl border border-brand-border-color p-2 z-50 shadow-2xl transition-all duration-300
            bg-brand-card text-brand-text-primary
            ${className || 'w-56'}
          `}>
            {children}
          </div>
        </>
      )}
    </div>
  );
};

export const Toast = ({ message, type = 'success', visible, onClose }) => {
  if (!visible) return null;

  const variants = {
    success: "bg-brand-success text-white",
    info: "bg-brand-primary text-white",
    error: "bg-brand-error text-white"
  };

  return (
    <div className={`
      fixed bottom-6 right-6 z-[100] flex items-center space-x-4 px-6 py-4 rounded-2xl shadow-2xl animate-in slide-in-from-right-10
      ${variants[type]}
    `}>
      {type === 'success' ? <Check size={20} /> : <Bell size={20} />}
      <span className="font-bold text-sm tracking-wide">{message}</span>
      <button onClick={onClose} className="p-1 hover:bg-black/10 rounded-lg transition-colors">
        <X size={16} />
      </button>
    </div>
  );
};

export const ChatBubble = ({ messageId, role, content, timestamp, metadata, onAction }) => {
  const isUser = role === 'user';
  const { theme, language } = useTheme();
  const { selectPharmacyForMessage, pharmacyPreference } = useChat() || {};
  const [paymentState, setPaymentState] = useState('idle'); // idle, processing
  const [switchingPharm, setSwitchingPharm] = useState(false);
  const [exceptionReason, setExceptionReason] = useState('');
  const [selectedDropdownPharmacyId, setSelectedDropdownPharmacyId] = useState('');
  const [activePref, setActivePref] = useState(metadata?.pharmacyPreference || pharmacyPreference || 'best');
  const checklistItems = metadata?.prescriptionChecklist?.items || [];
  const [rxSelection, setRxSelection] = useState(() =>
    checklistItems.map(it => ({
      checked: Boolean(it.inStock && Number(it.remainingQty || 0) > 0),
      qty: Math.max(1, Math.min(Number(it.remainingQty || 1), Number(it.prescribedQty || 1)))
    }))
  );
  const [rxSubmitted, setRxSubmitted] = useState(false);

  const handlePay = () => {
    setPaymentState('processing');
    const resolvedTotal = Number(
      metadata?.totalAmount ||
      metadata?.total_price ||
      metadata?.amount ||
      metadata?.price ||
      metadata?.order?.totalAmount ||
      metadata?.order?.total_price ||
      metadata?.order?.amount ||
      metadata?.order?.price ||
      metadata?.order?.pendingOrderData?.totalAmount ||
      metadata?.order?.items?.reduce((sum, item) => sum + ((item.price || 0) * (item.quantity || 1)), 0) ||
      0
    );

    if (onAction) {
      onAction('PAY', {
        ...metadata,
        ...(metadata?.order || {}),
        totalAmount: resolvedTotal,
        total_price: resolvedTotal,
        amount: resolvedTotal,
        price: resolvedTotal,
        order: {
          ...(metadata?.order || {}),
          totalAmount: resolvedTotal,
          total_price: resolvedTotal,
          amount: resolvedTotal
        }
      });
    }
    // Auto-reset state after popup should have appeared
    setTimeout(() => {
      setPaymentState('idle');
    }, 1200);
  };

  const displayedPrice = Number(
    metadata?.totalAmount ||
    metadata?.total_price ||
    metadata?.amount ||
    metadata?.price ||
    metadata?.order?.totalAmount ||
    metadata?.order?.total_price ||
    metadata?.order?.amount ||
    metadata?.order?.pendingOrderData?.totalAmount ||
    0
  );

  const displayedPharmacies = React.useMemo(() => {
    const list = [...(metadata?.rankedPharmacies || [])];
    if (activePref === 'price') {
      list.sort((a, b) => a.totalPrice - b.totalPrice || a.distanceKm - b.distanceKm);
    } else if (activePref === 'rating') {
      list.sort((a, b) => b.rating - a.rating || a.distanceKm - b.distanceKm);
    } else if (activePref === '24x7') {
      list.sort((a, b) => (b.isOpen24x7 ? 1 : 0) - (a.isOpen24x7 ? 1 : 0) || a.distanceKm - b.distanceKm);
    }
    return list;
  }, [metadata?.rankedPharmacies, activePref]);

  const canPickPharmacy = !metadata?.pharmacyChosen && !metadata?.superseded && displayedPharmacies.length > 0 && Boolean(metadata?.confirmationId || metadata?.order?._id || metadata?.items?.length);

  const handleSelectPharmacy = async (pharmacyId, customReason = '') => {
    if (!pharmacyId || !selectPharmacyForMessage || metadata?.pharmacyChosen || metadata?.superseded) return;
    const confirmationId = metadata?.confirmationId || null;
    const orderId = metadata?.order?._id || null;
    setSwitchingPharm(true);
    try {
      const prefReason = customReason || exceptionReason || (activePref !== 'best' ? `Selected by preference: ${activePref}` : '');
      await selectPharmacyForMessage(messageId, {
        confirmationId,
        orderId,
        pharmacyId,
        items: metadata?.items || [],
        reason: prefReason
      });
    } catch (e) {
      setSelectedDropdownPharmacyId('');
      alert(e?.response?.data?.error || 'Could not select pharmacy');
    } finally {
      setSwitchingPharm(false);
    }
  };

  return (
    <div className={`flex w-full ${isUser ? 'justify-end' : 'justify-start'} mb-8 group animate-in slide-in-from-bottom-4 duration-500`}>
      <div className={`
        relative max-w-[85%] rounded-[2rem] p-6 transition-all duration-500
        ${isUser
          ? 'bg-brand-primary text-white shadow-2xl shadow-brand-primary/20 rounded-tr-sm'
          : 'bg-brand-card border border-brand-border-color text-brand-text-primary shadow-2xl shadow-brand-primary/5 rounded-tl-sm backdrop-blur-md'
        }
      `}>
        <div className="flex flex-col space-y-4">
          {!isUser && (metadata?.detectedLanguage || metadata?.severity) && (
            <div className="flex flex-wrap items-center gap-2">
              {metadata?.detectedLanguage && (
                <span className="text-[9px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary border border-brand-primary/20">
                  🌐 {metadata.detectedLanguage}
                </span>
              )}
              {metadata?.severity && (
                <span className={`text-[9px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full border ${metadata.severity === 'HIGH'
                    ? 'bg-rose-500/15 text-rose-500 border-rose-500/30'
                    : metadata.severity === 'MEDIUM'
                      ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                      : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  }`}>
                  Triage: {metadata.severity}
                </span>
              )}
            </div>
          )}

          <p className="text-[15px] font-medium leading-relaxed whitespace-pre-wrap opacity-90">{renderInlineMarkdown(content)}</p>

          {/* 🌐 Grounded Web Sources (Tavily / OpenStreetMap) */}
          {!isUser && Array.isArray(metadata?.sources) && metadata.sources.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] font-black uppercase tracking-wider opacity-50 mr-1">Sources:</span>
              {metadata.sources.map((src, sIdx) => (
                <a
                  key={sIdx}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-brand-primary/10 border border-brand-primary/25 text-brand-primary hover:bg-brand-primary hover:text-white transition-all truncate max-w-[240px]"
                  title={src.title || src.url}
                >
                  {src.title || src.url}
                </a>
              ))}
            </div>
          )}

          {/* 🚨 Emergency Triage Card (FR11, FR12) */}
          {!isUser && metadata?.intent === 'EMERGENCY_TRIAGE' && metadata?.triage?.facilities && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center space-x-2 text-rose-500 font-black text-xs uppercase tracking-wider">
                  <AlertTriangle size={16} />
                  <span>Emergency Medical Referral — Kopargaon</span>
                </div>
                <a
                  href="tel:108"
                  className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md hover:bg-rose-700 transition-all"
                >
                  <PhoneCall size={13} />
                  <span>Call 108 Ambulance</span>
                </a>
              </div>
              <div className="space-y-2">
                {metadata.triage.facilities.slice(0, 4).map((f, idx) => (
                  <div key={f._id || idx} className="p-3 rounded-xl bg-black/10 border border-white/10 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-bold">{f.name} {f.emergency24x7 && <span className="text-[10px] text-rose-400 font-black ml-1">[24x7]</span>}</p>
                      <p className="text-[11px] opacity-70">{f.specialty} · {f.address}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-black text-brand-primary">{f.distanceKm} km</p>
                      {f.phone && <a href={`tel:${f.phone}`} className="text-[11px] underline opacity-80">{f.phone}</a>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 📋 Interactive Verified Prescription Checklist (#1 + #2 Quota Ledger) */}
          {!isUser && metadata?.status === 'VERIFIED' && checklistItems.length > 0 && (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-emerald-400">
                    📋 Verified Prescription Checklist
                  </span>
                  {metadata?.prescriptionChecklist?.drugClass && (
                    <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded bg-brand-primary/20 text-brand-primary border border-brand-primary/30">
                      {metadata.prescriptionChecklist.drugClass}
                      {metadata.prescriptionChecklist.isReusable ? ' · Reusable' : ''}
                    </span>
                  )}
                </div>
                {metadata?.prescriptionChecklist?.validTill && (
                  <span className="text-[10px] opacity-70">
                    Valid till {new Date(metadata.prescriptionChecklist.validTill).toLocaleDateString('en-IN')}
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {checklistItems.map((it, idx) => {
                  const sel = rxSelection[idx] || { checked: false, qty: 1 };
                  const maxAllowed = Math.max(1, Number(it.remainingQty || 0));
                  const canSelect = Boolean(it.inStock && Number(it.remainingQty || 0) > 0 && !rxSubmitted);
                  return (
                    <div
                      key={`${it.medicineName}-${idx}`}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs ${sel.checked ? 'bg-brand-primary/10 border-brand-primary/40' : 'bg-black/15 border-white/10'}`}
                    >
                      <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          disabled={!canSelect}
                          checked={Boolean(sel.checked && canSelect)}
                          onChange={(e) => {
                            const next = [...rxSelection];
                            next[idx] = { ...(next[idx] || { qty: 1 }), checked: e.target.checked };
                            setRxSelection(next);
                          }}
                          className="mt-0.5 w-4 h-4 accent-emerald-500 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <p className="font-bold truncate">
                            {it.medicineName}
                            {!it.inStock && <span className="ml-2 text-[10px] text-rose-400 font-black">[Out of Inventory]</span>}
                          </p>
                          <p className="text-[11px] opacity-70 truncate">
                            {it.dosage} · Quota: {it.remainingQty}/{it.prescribedQty} left
                            {it.minPrice !== null && ` · From ₹${it.minPrice}/unit`}
                          </p>
                        </div>
                      </label>

                      {it.inStock && Number(it.remainingQty || 0) > 0 && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={rxSubmitted || sel.qty <= 1}
                            onClick={() => {
                              const next = [...rxSelection];
                              next[idx] = { ...sel, qty: Math.max(1, (sel.qty || 1) - 1) };
                              setRxSelection(next);
                            }}
                            className="w-6 h-6 rounded-md bg-white/10 hover:bg-white/20 font-black disabled:opacity-40"
                          >-</button>
                          <span className="w-7 text-center font-black">{sel.qty || 1}</span>
                          <button
                            type="button"
                            disabled={rxSubmitted || (sel.qty || 1) >= maxAllowed}
                            onClick={() => {
                              const next = [...rxSelection];
                              next[idx] = { ...sel, qty: Math.min(maxAllowed, (sel.qty || 1) + 1) };
                              setRxSelection(next);
                            }}
                            className="w-6 h-6 rounded-md bg-white/10 hover:bg-white/20 font-black disabled:opacity-40"
                          >+</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {onAction && checklistItems.some(it => it.inStock && Number(it.remainingQty || 0) > 0) && (
                <button
                  type="button"
                  disabled={rxSubmitted || !rxSelection.some((s, i) => s?.checked && checklistItems[i]?.inStock && Number(checklistItems[i]?.remainingQty || 0) > 0)}
                  onClick={() => {
                    const selected = checklistItems
                      .map((it, idx) => ({ it, sel: rxSelection[idx] }))
                      .filter(({ it, sel }) => sel?.checked && it.inStock && Number(it.remainingQty || 0) > 0)
                      .map(({ it, sel }) => ({
                        medicine_name: it.medicineName,
                        quantity: Math.max(1, Math.min(Number(it.remainingQty || 1), Number(sel.qty || 1))),
                        dosage: it.dosage || 'As directed'
                      }));
                    if (selected.length > 0) {
                      setRxSubmitted(true);
                      onAction('ORDER_FROM_PRESCRIPTION', selected);
                    }
                  }}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider transition-all shadow-md"
                >
                  {rxSubmitted ? '✓ Sent to Kopargaon Pharmacies' : `Check Kopargaon Pharmacies (${rxSelection.filter((s, i) => s?.checked && checklistItems[i]?.inStock).length} Selected)`}
                </button>
              )}
            </div>
          )}

          {/* 🗺️ Map View (FR4, FR12, FR22) */}
          {!isUser && metadata?.mapData && (
            <KopargaonMap
              mapData={metadata.mapData}
              onSelectPharmacy={canPickPharmacy ? handleSelectPharmacy : null}
            />
          )}

          {/* 🏪 Ranked Connected Pharmacies Selector BEFORE Order Creation (FR22, FR23, FR25) */}
          {!isUser && displayedPharmacies.length > 0 && (
            <div className="p-4 rounded-2xl bg-black/5 border border-brand-border-color space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-brand-primary">
                  <Building2 size={15} />
                  <span>Choose Kopargaon Pharmacy</span>
                </div>
                {switchingPharm && <Loader2 size={14} />}
              </div>

              {/* Preference Filter Pills */}
              {!metadata?.pharmacyChosen && !metadata?.superseded && (
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'best', label: '⭐ Nearest / Best' },
                    { id: 'price', label: '💰 Lowest Price' },
                    { id: 'rating', label: '🏆 Top Rated' },
                    { id: '24x7', label: '🕒 24x7 Open' }
                  ].map(pref => (
                    <button
                      key={pref.id}
                      type="button"
                      onClick={() => setActivePref(pref.id)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all ${activePref === pref.id
                          ? 'bg-brand-primary text-white border-brand-primary shadow-sm'
                          : 'bg-black/10 border-white/10 opacity-75 hover:opacity-100'
                        }`}
                    >
                      {pref.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Dropdown Selection + Auto-Select Best Option */}
              {!metadata?.pharmacyChosen && !metadata?.superseded && (
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <select
                      className="w-full appearance-none px-4 py-2.5 rounded-xl text-xs font-bold border border-brand-border-color bg-brand-card text-brand-text-primary focus:ring-2 focus:ring-brand-primary/20 outline-none pr-10 cursor-pointer"
                      value={selectedDropdownPharmacyId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedDropdownPharmacyId(val);
                        if (val) handleSelectPharmacy(val);
                      }}
                      disabled={switchingPharm}
                    >
                      <option value="">Select pharmacy from dropdown...</option>
                      {displayedPharmacies.map((p, idx) => (
                        <option key={p.pharmacyId} value={p.pharmacyId}>
                          #{idx + 1} {p.name} — ₹{p.totalPrice} · {p.distanceKm} km · ★{p.rating}{p.isOpen24x7 ? ' (24x7)' : ''}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-40" />
                  </div>
                  {displayedPharmacies[0] && (
                    <button
                      type="button"
                      disabled={switchingPharm}
                      onClick={() => handleSelectPharmacy(displayedPharmacies[0].pharmacyId, `Auto-selected #1 (${activePref})`)}
                      className="px-4 py-2.5 rounded-xl bg-brand-primary text-white text-[10px] font-black uppercase tracking-wider hover:bg-brand-secondary transition-all shadow-md flex items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
                    >
                      <Star size={13} />
                      <span>Auto Select Best (#1)</span>
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2">
                {displayedPharmacies.map((p, idx) => {
                  const isSelected = String(p.pharmacyId) === String(metadata.selectedPharmacyId);
                  const isRecommended = idx === 0;
                  return (
                    <div
                      key={p.pharmacyId}
                      onClick={() => canPickPharmacy && handleSelectPharmacy(p.pharmacyId)}
                      className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 text-xs ${canPickPharmacy ? 'cursor-pointer hover:border-brand-primary/50 hover:bg-brand-primary/5' : 'opacity-80'
                        } ${isSelected
                          ? 'bg-emerald-500/15 border-emerald-500/40'
                          : 'bg-black/5 border-white/10'
                        }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold flex items-center gap-1.5 flex-wrap">
                          <span className="px-1.5 py-0.5 rounded bg-brand-primary/20 text-brand-primary text-[10px] font-black">#{idx + 1}</span>
                          <span className="truncate">{p.name}</span>
                          {p.isOpen24x7 && (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                              24x7
                            </span>
                          )}
                          {isRecommended && !isSelected && (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                              Best Match
                            </span>
                          )}
                          {isSelected && <span className="text-[10px] font-black text-emerald-500">✓ Selected</span>}
                        </p>
                        <p className="text-[11px] opacity-60 truncate">{p.address}</p>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right">
                          <p className="font-black text-brand-primary">₹{p.totalPrice}</p>
                          <p className="text-[10px] opacity-70 flex items-center justify-end gap-1">
                            <span>{p.distanceKm} km</span> · <Star size={10} className="inline text-amber-400" /> <span>{p.rating}</span>
                          </p>
                        </div>
                        {canPickPharmacy && (
                          <button
                            type="button"
                            disabled={switchingPharm}
                            onClick={(e) => { e.stopPropagation(); handleSelectPharmacy(p.pharmacyId); }}
                            className="px-3 py-1.5 rounded-lg bg-brand-primary/15 hover:bg-brand-primary hover:text-white text-brand-primary font-black text-[10px] uppercase tracking-wider transition-all"
                          >
                            Select
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {!metadata?.pharmacyChosen && !metadata?.superseded && displayedPharmacies.length > 1 && (
                <input
                  type="text"
                  value={exceptionReason}
                  onChange={(e) => setExceptionReason(e.target.value)}
                  placeholder="Optional reason if picking a non-#1 pharmacy (logged)..."
                  className="w-full px-3 py-1.5 rounded-lg text-[11px] bg-black/10 border border-white/10 outline-none focus:border-brand-primary"
                />
              )}
            </div>
          )}

          {/* 💳 Interactive Transaction Card (only when a real pending Order with _id & price exists) */}
          {!isUser && Boolean(metadata?.order?._id || metadata?.orderId) && ['PROCESS_PAYMENT', 'PAYMENT'].includes(metadata?.intent) && (
            <div className={`mt-2 p-5 rounded-[1.5rem] border transition-all duration-500 bg-black/5 border-white/10`}>
              <div className="flex justify-between items-start mb-4">
                <div className="flex-1">
                  <p className="text-[10px] font-black uppercase tracking-widest opacity-40 mb-1">ORDER SUMMARY</p>
                  <div className="flex flex-wrap gap-1">
                    {metadata.items ? (
                      metadata.items.map((i, idx) => (
                        <span key={idx} className="text-[10px] font-bold bg-white/5 px-2 py-0.5 rounded-md border border-white/5">
                          {i.quantity}x {i.medicine_name || i.medicineName || i.name || 'Medication'}
                        </span>
                      ))
                    ) : <span className="text-xs font-bold">Prescription Order</span>}
                  </div>
                </div>
                <div className="text-right ml-4">
                  <p className="text-[10px] font-black uppercase tracking-widest opacity-40 mb-1">PRICE</p>
                  <p className="text-xl font-black text-brand-primary tracking-tight">₹{displayedPrice.toFixed(2)}</p>
                </div>
              </div>

              {Boolean(metadata?.isPaid || metadata?.order?.paymentStatus === 'Paid' || (metadata?.order?.status && metadata.order.status !== 'PENDING')) ? (
                <div className="w-full py-3.5 px-4 bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 rounded-2xl font-black uppercase tracking-widest text-[11px] flex items-center justify-center space-x-2">
                  <Check size={16} />
                  <span>Payment Completed</span>
                </div>
              ) : paymentState === 'idle' ? (
                <button
                  onClick={handlePay}
                  className="w-full py-4 bg-brand-primary text-white rounded-2xl font-black uppercase tracking-widest text-[11px] shadow-xl shadow-brand-primary/30 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center space-x-3 group/btn relative overflow-hidden"
                >
                  <div className="absolute inset-0 bg-white/10 translate-x-[-100%] group-hover/btn:translate-x-[100%] transition-transform duration-1000" />
                  <CreditCard size={18} />
                  <span>Secure Checkout</span>
                </button>
              ) : (
                <div className="flex flex-row items-center justify-center py-2 space-x-3 bg-white/5 rounded-2xl">
                  <Loader2 className="w-5 h-5 animate-spin text-brand-primary" />
                  <span className="text-[10px] font-black uppercase tracking-widest text-brand-primary animate-pulse tracking-tighter">Finishing Checkout...</span>
                </div>
              )}
            </div>
          )}

          <div className={`flex items-center justify-between space-x-3 mt-2 pt-4 border-t border-white/5 ${isUser ? 'justify-end' : 'justify-start'}`}>
            <div className="flex items-center space-x-3">
              <span className="text-[10px] font-black uppercase tracking-widest opacity-30">
                {timestamp || 'Now'}
              </span>
              {!isUser && (
                <span className="flex items-center text-[9px] font-black uppercase tracking-widest text-brand-primary/60">
                  <ShieldCheck size={12} className="mr-1.5" /> 256-BIT ENCRYPTION
                </span>
              )}
            </div>
            {!isUser && (
              <button
                type="button"
                onClick={() => speakText(content, metadata?.detectedLanguage || language)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-primary/10 hover:bg-brand-primary/20 text-brand-primary text-[10px] font-bold transition-all"
                title="Listen to voice reply"
              >
                <Volume2 size={12} />
                <span>Speak</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
