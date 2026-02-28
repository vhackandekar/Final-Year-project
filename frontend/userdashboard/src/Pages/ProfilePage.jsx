import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    User, Mail, Phone, MapPin, Shield, Activity,
    Lock, LogOut, Trash2, CheckCircle2, Loader2,
    ChevronRight, Calendar, Smartphone, Info, Save,
    CreditCard, Globe, Bell, Fingerprint, ExternalLink
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { Card, Button, Badge, Toggle, Toast } from '../Component/UI';
import { authAPI } from '../services/api';

const ProfilePage = () => {
    const { user, login } = useAuth();
    const { theme } = useTheme();

    const [loading, setLoading] = useState(false);
    const [showToast, setShowToast] = useState(false);
    const [toastMsg, setToastMsg] = useState('');

    const [profile, setProfile] = useState({
        name: user?.name || '',
        email: user?.email || '',
        phone: user?.phone || '',
        dob: user?.dob ? new Date(user.dob).toISOString().split('T')[0] : '',
        gender: user?.gender || '',
        emergencyContact: user?.emergencyContact || '',
        alternateEmail: user?.alternateEmail || '',
        twoFactorEnabled: user?.twoFactorEnabled || false,
        newPassword: '',
        confirmPassword: ''
    });

    useEffect(() => {
        const fetchProfile = async () => {
            try {
                const response = await authAPI.getProfile();
                const data = response.data;
                setProfile({
                    name: data.name || '',
                    email: data.email || '',
                    phone: data.phone || '',
                    dob: data.dob ? new Date(data.dob).toISOString().split('T')[0] : '',
                    gender: data.gender || '',
                    emergencyContact: data.emergencyContact || '',
                    alternateEmail: data.alternateEmail || '',
                    twoFactorEnabled: !!data.twoFactorEnabled,
                    newPassword: '',
                    confirmPassword: ''
                });
            } catch (error) {
                console.error("Failed to fetch profile:", error);
            }
        };
        fetchProfile();
    }, []);

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        setProfile(prev => ({ ...prev, [name]: value }));
    };

    const saveProfile = async (updates) => {
        setLoading(true);
        try {
            const response = await authAPI.updateProfile(updates);
            setToastMsg("Profile updated successfully");
            setShowToast(true);
        } catch (error) {
            setToastMsg(error.response?.data?.error || "Failed to update profile");
            setShowToast(true);
        } finally {
            setLoading(false);
        }
    };

    const inputStyles = `
    w-full px-4 py-3 rounded-xl border transition-all duration-200 text-sm font-medium outline-none
    ${theme === 'dark'
            ? 'bg-slate-900/40 border-slate-800 text-slate-200 focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/10 placeholder:text-slate-600'
            : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-brand-primary focus:ring-4 focus:ring-brand-primary/5 placeholder:text-slate-400'}
  `;

    const labelStyles = `text-xs font-semibold uppercase tracking-wider mb-2 block ${theme === 'dark' ? 'text-slate-500' : 'text-slate-500'}`;

    return (
        <div className="min-h-screen bg-transparent p-6 lg:p-10 max-w-4xl mx-auto font-sans pb-20">
            {/* Upper Header Section */}
            <div className="flex flex-col md:flex-row md:items-end justify-between mb-10 gap-6">
                <div className="space-y-1">
                    <h1 className="text-3xl lg:text-4xl font-bold tracking-tight text-brand-text-primary">
                        Account <span className="text-brand-primary">Settings</span>
                    </h1>
                    <p className="text-sm font-medium text-slate-500 max-w-md">
                        Manage your personal verification, communication, and security preferences in one place.
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-brand-primary flex items-center justify-center text-white shadow-xl shadow-brand-primary/20 overflow-hidden">
                        {profile.name ? profile.name.charAt(0).toUpperCase() : <User size={24} />}
                    </div>
                </div>
            </div>

            <div className="space-y-10">
                {/* Personal Details Section */}
                <section>
                    <Card className="p-8 lg:p-10 border-none shadow-xl dark:bg-slate-900 ring-1 ring-slate-200 dark:ring-slate-800">
                        <div className="flex items-center gap-3 mb-8">
                            <div className="p-2.5 bg-brand-primary/10 text-brand-primary rounded-lg">
                                <User size={20} />
                            </div>
                            <div>
                                <h3 className="text-xl font-bold tracking-tight">Personal Details</h3>
                                <p className="text-xs text-slate-500 font-medium">Verify your identity for prescription orders.</p>
                            </div>
                        </div>

                        <div className="grid md:grid-cols-2 gap-8 mb-10">
                            <div className="space-y-1">
                                <label className={labelStyles}>Legal Full Name</label>
                                <input name="name" value={profile.name} onChange={handleInputChange} className={inputStyles} placeholder="Enter your full name" />
                            </div>
                            <div className="space-y-1">
                                <label className={labelStyles}>Date of Birth</label>
                                <input type="date" name="dob" value={profile.dob} onChange={handleInputChange} className={inputStyles} />
                            </div>
                            <div className="space-y-1">
                                <label className={labelStyles}>Gender</label>
                                <select name="gender" value={profile.gender} onChange={handleInputChange} className={inputStyles}>
                                    <option value="">Select Gender</option>
                                    <option value="Male">Male</option>
                                    <option value="Female">Female</option>
                                    <option value="Other">Other</option>
                                    <option value="Prefer not to say">Prefer not to say</option>
                                </select>
                            </div>
                        </div>

                        <div className="pt-8 border-t dark:border-slate-800 flex justify-end">
                            <Button onClick={() => saveProfile({ name: profile.name, dob: profile.dob, gender: profile.gender })} disabled={loading} className="px-8 h-12 rounded-xl bg-brand-primary shadow-lg shadow-brand-primary/20">
                                {loading ? <Loader2 className="animate-spin" size={18} /> : 'Save Personal Details'}
                            </Button>
                        </div>
                    </Card>
                </section>

                {/* Contact & Communication Section */}
                <section>
                    <Card className="p-8 lg:p-10 border-none shadow-xl dark:bg-slate-900 ring-1 ring-slate-200 dark:ring-slate-800">
                        <div className="flex items-center gap-3 mb-8">
                            <div className="p-2.5 bg-blue-500/10 text-blue-500 rounded-lg">
                                <Smartphone size={20} />
                            </div>
                            <div>
                                <h3 className="text-xl font-bold tracking-tight">Contact & Communication</h3>
                                <p className="text-xs text-slate-500 font-medium">Manage how we reach you for delivery status.</p>
                            </div>
                        </div>

                        <div className="grid md:grid-cols-2 gap-8 mb-10">
                            <div className="space-y-1">
                                <label className={labelStyles}>Primary Email</label>
                                <input value={profile.email} disabled className={`${inputStyles} opacity-60 cursor-not-allowed`} />
                            </div>
                            <div className="space-y-1">
                                <label className={labelStyles}>Mobile Number</label>
                                <input name="phone" value={profile.phone} onChange={handleInputChange} className={inputStyles} placeholder="+91 XXXX-XXXXXX" />
                            </div>
                            <div className="space-y-1">
                                <label className={labelStyles}>Emergency Contact Number</label>
                                <input name="emergencyContact" value={profile.emergencyContact} onChange={handleInputChange} className={inputStyles} placeholder="+91 XXXX-XXXXXX" />
                            </div>
                            <div className="space-y-1">
                                <label className={labelStyles}>Alternate Email Address</label>
                                <input
                                    name="alternateEmail"
                                    value={profile.alternateEmail}
                                    onChange={handleInputChange}
                                    className={inputStyles}
                                    placeholder="e.g. secondary@example.com"
                                    autoComplete="off"
                                />
                            </div>
                        </div>

                        <div className="pt-8 border-t dark:border-slate-800 flex justify-end">
                            <Button onClick={() => saveProfile({ phone: profile.phone, emergencyContact: profile.emergencyContact, alternateEmail: profile.alternateEmail })} disabled={loading} className="px-8 h-12 rounded-xl bg-brand-primary shadow-lg shadow-brand-primary/20">
                                {loading ? <Loader2 className="animate-spin" size={18} /> : 'Update Communication'}
                            </Button>
                        </div>
                    </Card>
                </section>

                {/* Security Section */}
                <section className="space-y-10">
                    <Card className="p-8 lg:p-10 border-none shadow-xl dark:bg-slate-900 ring-1 ring-slate-200 dark:ring-slate-800 bg-gradient-to-br from-slate-900/50 to-slate-900/10">
                        <div className="flex items-center gap-3 mb-8">
                            <div className="p-2.5 bg-brand-primary/10 text-brand-primary rounded-lg">
                                <Lock size={20} />
                            </div>
                            <div>
                                <h3 className="text-xl font-bold tracking-tight">Login & Security</h3>
                                <p className="text-xs text-slate-500 font-medium">Update your access credentials and protect your account.</p>
                            </div>
                        </div>

                        <div className="grid md:grid-cols-2 gap-8 mb-8">
                            <div className="space-y-1">
                                <label className={labelStyles}>New Password</label>
                                <input type="password" name="newPassword" value={profile.newPassword} onChange={handleInputChange} className={inputStyles} />
                            </div>
                            <div className="space-y-1">
                                <label className={labelStyles}>Confirm Selection</label>
                                <input type="password" name="confirmPassword" value={profile.confirmPassword} onChange={handleInputChange} className={inputStyles} />
                            </div>
                        </div>

                        <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/30 border dark:border-slate-800 grid sm:grid-cols-2 gap-4">
                            {['Minimum 8 characters', 'Uppercase & Lowercase', 'At least one number', 'Symbol (!@#$)'].map((rule, i) => (
                                <div key={i} className="flex items-center gap-2 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                                    <div className="w-1.5 h-1.5 rounded-full bg-brand-primary" /> {rule}
                                </div>
                            ))}
                        </div>

                        <div className="mt-8 pt-8 border-t dark:border-slate-800 flex justify-end">
                            <Button onClick={() => saveProfile({ password: profile.newPassword })} className="px-8 h-12 rounded-xl bg-brand-primary shadow-lg shadow-brand-primary/20">
                                Securely Update Credentials
                            </Button>
                        </div>
                    </Card>

                    <Card className="p-8 lg:p-10 border-none shadow-xl dark:bg-slate-900 ring-1 ring-slate-200 dark:ring-slate-800">
                        <h3 className="text-lg font-bold mb-6">Advanced Controls</h3>
                        <div className="space-y-4">
                            <div className="p-5 rounded-xl border dark:border-slate-800 flex items-center justify-between group hover:border-brand-primary/30 transition-all">
                                <div className="space-y-1">
                                    <p className="text-sm font-bold">Two-Factor Authentication</p>
                                    <p className="text-[10px] font-medium text-slate-500 uppercase tracking-widest">Extra layer for clinical access</p>
                                </div>
                                <Toggle enabled={profile.twoFactorEnabled} onChange={(val) => { setProfile(p => ({ ...p, twoFactorEnabled: val })); saveProfile({ twoFactorEnabled: val }); }} />
                            </div>

                            <button className="w-full p-5 rounded-xl border border-brand-error/20 bg-brand-error/[0.02] flex items-center justify-between group hover:bg-brand-error/5 transition-all text-brand-error">
                                <div className="text-left space-y-1">
                                    <p className="text-sm font-bold">Terminate Account</p>
                                    <p className="text-[10px] font-medium opacity-60 uppercase tracking-widest italic">Permanently erase medical logs</p>
                                </div>
                                <Trash2 size={20} className="group-hover:rotate-12 transition-transform" />
                            </button>
                        </div>
                    </Card>
                </section>
            </div>

            <Toast
                message={toastMsg}
                visible={showToast}
                onClose={() => setShowToast(false)}
            />
        </div>
    );
};

export default ProfilePage;