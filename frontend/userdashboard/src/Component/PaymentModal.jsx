import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    CreditCard, ShieldCheck, X, Loader2, CheckCircle2,
    Smartphone, Building2, Apple, Wallet, Info
} from 'lucide-react';

const PaymentModal = ({ isOpen, onClose, amount, onPaymentSuccess, orderId, order }) => {
    const [step, setStep] = useState('selection'); // selection, processing, success
    const [method, setMethod] = useState(null);
    const [cardDetails, setCardDetails] = useState({ number: '', expiry: '', cvv: '', name: '' });

    const resolvedAmount = Number(
        amount ||
        order?.totalAmount ||
        order?.total_price ||
        order?.amount ||
        order?.price ||
        order?.pendingOrderData?.totalAmount ||
        order?.items?.reduce((sum, item) => sum + ((item.price || 0) * (item.quantity || 1)), 0) ||
        0
    );

    const handlePayment = async (e) => {
        if (e) e.preventDefault();
        setStep('processing');
        try {
            await onPaymentSuccess({ method, orderId, amount: resolvedAmount });
            setStep('success');
            setTimeout(() => {
                onClose();
                setStep('selection');
                setMethod(null);
            }, 800);
        } catch {
            setStep('selection');
        }
    };

    const methods = [
        { id: 'card', name: 'Credit / Debit Card', icon: <CreditCard className="text-blue-500" />, desc: 'Visa, Mastercard, RuPay' },
        { id: 'upi', name: 'UPI / PhonePe / GooglePay', icon: <Smartphone className="text-purple-500" />, desc: 'Pay using any UPI App' },
        { id: 'netbanking', name: 'Net Banking', icon: <Building2 className="text-orange-500" />, desc: 'All Indian Banks' },
        { id: 'wallet', name: 'Wallets', icon: <Wallet className="text-green-500" />, desc: 'Paytm, Amazon Pay, Mobikwik' },
    ];

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            {/* Backdrop */}
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={onClose}
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            />

            {/* Modal */}
            <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="relative w-full max-w-lg bg-[#141225] border border-purple-500/20 rounded-[2.5rem] shadow-2xl overflow-hidden"
            >
                {/* Header */}
                <div className="p-6 border-b border-purple-500/10 flex items-center justify-between">
                    <div className="flex items-center space-x-3">
                        <div className="p-2 bg-purple-500/10 rounded-xl text-purple-400">
                            <ShieldCheck size={20} />
                        </div>
                        <div>
                            <h3 className="font-black text-white tracking-tight">Secure Payment</h3>
                            <p className="text-[10px] uppercase font-black tracking-widest text-purple-400 opacity-60">Order ID: {orderId || 'NEW_ORD'}</p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 hover:bg-white/5 rounded-full text-white/40 hover:text-white transition-all"
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Content */}
                <div className="p-8 min-h-[400px] flex flex-col">
                    <AnimatePresence mode="wait">
                        {step === 'selection' && (
                            <motion.div
                                key="selection"
                                initial={{ opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={{ opacity: 0, x: -20 }}
                                className="space-y-6"
                            >
                                <div className="bg-purple-500/5 p-6 rounded-2xl border border-purple-500/10 flex items-center justify-between">
                                    <span className="text-white/60 font-medium">Amount Payable</span>
                                    <span className="text-3xl font-black text-white">₹{resolvedAmount.toFixed(2)}</span>
                                </div>

                                <div className="space-y-3">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-white/30 ml-1">Select Payment Method</p>
                                    {methods.map((m) => (
                                        <button
                                            key={m.id}
                                            onClick={() => setMethod(m.id)}
                                            className={`w-full flex items-center p-4 rounded-2xl border transition-all ${method === m.id
                                                ? 'bg-purple-500/10 border-purple-500/50 shadow-lg shadow-purple-500/5'
                                                : 'bg-white/5 border-white/5 hover:bg-white/10 hover:border-white/10'
                                                }`}
                                        >
                                            <div className="p-3 bg-white/5 rounded-xl mr-4">
                                                {m.icon}
                                            </div>
                                            <div className="text-left flex-1">
                                                <p className="text-sm font-black text-white">{m.name}</p>
                                                <p className="text-[10px] font-bold text-white/30">{m.desc}</p>
                                            </div>
                                            <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${method === m.id ? 'border-purple-500 bg-purple-500' : 'border-white/10'}`}>
                                                {method === m.id && <CheckCircle2 size={12} className="text-white" strokeWidth={4} />}
                                            </div>
                                        </button>
                                    ))}
                                </div>

                                <button
                                    disabled={!method}
                                    onClick={() => method === 'card' ? setStep('card_details') : handlePayment()}
                                    className="w-full py-4 bg-brand-primary text-white rounded-2xl font-black uppercase tracking-widest text-sm shadow-xl shadow-brand-primary/20 hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-50 disabled:hover:scale-100"
                                >
                                    Proceed to Pay
                                </button>
                            </motion.div>
                        )}

                        {step === 'card_details' && (
                            <motion.div
                                key="card"
                                initial={{ opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={{ opacity: 0, x: -20 }}
                                className="space-y-6"
                            >
                                <div className="bg-gradient-to-br from-[#1C1730] to-[#120F24] p-6 rounded-3xl border border-white/5 shadow-2xl relative overflow-hidden">
                                    <div className="absolute top-0 right-0 p-4 opacity-20">
                                        <Apple size={40} />
                                    </div>
                                    <div className="space-y-8">
                                        <div className="flex justify-between items-center">
                                            <CreditCard size={32} className="text-white/60" />
                                            <div className="text-xs font-black uppercase tracking-widest text-white/30">Mock Gateway</div>
                                        </div>
                                        <div className="space-y-1">
                                            <p className="text-[10px] font-black uppercase tracking-widest text-white/30">Card Number</p>
                                            <p className="text-lg font-mono tracking-[0.2em] text-white">**** **** **** {cardDetails.number.slice(-4) || '0000'}</p>
                                        </div>
                                        <div className="flex justify-between items-end">
                                            <div className="space-y-1">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-white/30">Card Holder</p>
                                                <p className="text-xs font-bold uppercase tracking-widest text-white">{cardDetails.name || 'FULL NAME'}</p>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-white/30">Expiry</p>
                                                <p className="text-xs font-bold text-white">{cardDetails.expiry || 'MM/YY'}</p>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div className="col-span-2 space-y-2">
                                        <label className="text-[10px] font-black uppercase tracking-widest text-white/30 ml-1">Card Holder Name</label>
                                        <input
                                            type="text"
                                            value={cardDetails.name}
                                            onChange={e => setCardDetails({ ...cardDetails, name: e.target.value.toUpperCase() })}
                                            className="w-full bg-white/5 border border-white/5 rounded-2xl p-4 text-white focus:outline-none focus:border-purple-500/50"
                                            placeholder="JONATHAN DOE"
                                        />
                                    </div>
                                    <div className="col-span-2 space-y-2">
                                        <label className="text-[10px] font-black uppercase tracking-widest text-white/30 ml-1">Card Number</label>
                                        <input
                                            type="text"
                                            maxLength="16"
                                            value={cardDetails.number}
                                            onChange={e => setCardDetails({ ...cardDetails, number: e.target.value })}
                                            className="w-full bg-white/5 border border-white/5 rounded-2xl p-4 text-white focus:outline-none focus:border-purple-500/50"
                                            placeholder="1234 5678 1234 5678"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase tracking-widest text-white/30 ml-1">Expiry Date</label>
                                        <input
                                            type="text"
                                            maxLength="5"
                                            value={cardDetails.expiry}
                                            onChange={e => setCardDetails({ ...cardDetails, expiry: e.target.value })}
                                            className="w-full bg-white/5 border border-white/5 rounded-2xl p-4 text-white focus:outline-none focus:border-purple-500/50"
                                            placeholder="MM/YY"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black uppercase tracking-widest text-white/30 ml-1">CVV</label>
                                        <input
                                            type="password"
                                            maxLength="3"
                                            value={cardDetails.cvv}
                                            onChange={e => setCardDetails({ ...cardDetails, cvv: e.target.value })}
                                            className="w-full bg-white/5 border border-white/5 rounded-2xl p-4 text-white focus:outline-none focus:border-purple-500/50"
                                            placeholder="***"
                                        />
                                    </div>
                                </div>

                                <div className="flex gap-4">
                                    <button
                                        onClick={() => setStep('selection')}
                                        className="flex-1 py-4 bg-white/5 text-white rounded-2xl font-black uppercase tracking-widest text-sm hover:bg-white/10 transition-all"
                                    >
                                        Back
                                    </button>
                                    <button
                                        onClick={handlePayment}
                                        className="flex-[2] py-4 bg-purple-600 text-white rounded-2xl font-black uppercase tracking-widest text-sm shadow-xl shadow-purple-600/20 hover:scale-[1.02] transition-all"
                                    >
                                        Pay ₹{resolvedAmount.toFixed(2)}
                                    </button>
                                </div>
                            </motion.div>
                        )}

                        {step === 'processing' && (
                            <motion.div
                                key="processing"
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                className="flex flex-col items-center justify-center py-10 space-y-6 text-center"
                            >
                                <div className="relative">
                                    <div className="absolute inset-0 bg-purple-500/20 blur-3xl rounded-full" />
                                    <Loader2 size={64} className="text-purple-400 animate-spin relative" />
                                </div>
                                <div className="space-y-2">
                                    <h4 className="text-xl font-black text-white tracking-tight">Processing Payment</h4>
                                    <p className="text-sm text-white/40 font-medium">Please do not close the window or hit the back button.</p>
                                </div>
                                <div className="flex items-center space-x-2 text-[10px] font-black uppercase tracking-widest text-purple-400/60">
                                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce [animation-delay:-0.3s]" />
                                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce [animation-delay:-0.15s]" />
                                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" />
                                    <span>Connecting Securely</span>
                                </div>
                            </motion.div>
                        )}

                        {step === 'success' && (
                            <motion.div
                                key="success"
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                className="flex flex-col items-center justify-center py-10 space-y-6 text-center"
                            >
                                <div className="relative">
                                    <div className="absolute inset-0 bg-green-500/20 blur-3xl rounded-full" />
                                    <CheckCircle2 size={80} className="text-green-500 relative animate-in zoom-in-50 duration-500" />
                                </div>
                                <div className="space-y-2">
                                    <h4 className="text-2xl font-black text-white tracking-tight">Payment Successful!</h4>
                                    <p className="text-sm text-white/40 font-medium">Your order has been confirmed and placed with the pharmacy.</p>
                                </div>
                                <div className="bg-green-500/10 border border-green-500/20 p-4 rounded-2xl flex items-center space-x-3">
                                    <Info size={16} className="text-green-500" />
                                    <span className="text-[10px] font-black uppercase tracking-widest text-green-500/80">Transaction: #TXN-{Math.random().toString(36).substr(2, 9).toUpperCase()}</span>
                                </div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>

                {/* Footer */}
                <div className="p-6 bg-white/5 border-t border-white/5 flex items-center justify-center space-x-6">
                    <div className="flex items-center space-x-2 grayscale opacity-40">
                        <span className="text-[10px] font-black text-white uppercase tracking-tighter">PCI-DSS</span>
                    </div>
                    <div className="flex items-center space-x-2 grayscale opacity-40">
                        <span className="text-[10px] font-black text-white uppercase tracking-tighter">SSL</span>
                    </div>
                    <div className="flex items-center space-x-2 grayscale opacity-40">
                        <span className="text-[10px] font-black text-white uppercase tracking-tighter">256-BIT</span>
                    </div>
                </div>
            </motion.div>
        </div>
    );
};

export default PaymentModal;
