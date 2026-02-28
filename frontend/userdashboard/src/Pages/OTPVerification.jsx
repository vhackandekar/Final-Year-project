import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck, Activity, ArrowRight, RefreshCw, Mail, CheckCircle2 } from 'lucide-react';
import { authAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

const OTPVerification = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login: setAuthData } = useAuth();
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState('');
  const inputRefs = useRef([]);

  const phone = location.state?.phone || '';

  useEffect(() => {
    if (!phone) {
      navigate('/register');
    }
  }, [phone, navigate]);

  const handleChange = (index, value) => {
    if (isNaN(value)) return;
    const newOtp = [...otp];
    newOtp[index] = value.substring(value.length - 1);
    setOtp(newOtp);

    // Move to next input if value is entered
    if (value && index < 5) {
      inputRefs.current[index + 1].focus();
    }
  };

  const handleKeyDown = (index, e) => {
    // Focus previous input on backspace
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      inputRefs.current[index - 1].focus();
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      const otpString = otp.join('');
      const response = await authAPI.verifyOTP(phone, otpString);

      if (response.data.verified || response.data.token) {
        setIsSuccess(true);
        console.log("OTP Verified successfully. Redirecting to Login page...");
        // Redirect to login after success. User must login manually.
        setTimeout(() => navigate('/'), 2000);
      }
    } catch (err) {
      console.error("Verification failed:", err);
      setError(err.response?.data?.error || err.response?.data?.message || "Invalid OTP. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleResend = async () => {
    setIsLoading(true);
    setError('');
    try {
      await authAPI.sendOTP(phone);
      alert("OTP Resent!");
    } catch (err) {
      setError("Failed to resend OTP.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0B0A14] p-8 overflow-hidden relative">
      {/* Background Glows */}
      <div className="absolute top-[-10%] left-[-10%] w-[500px] h-[500px] bg-purple-900/10 blur-[120px] rounded-full"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[500px] h-[500px] bg-indigo-900/10 blur-[120px] rounded-full"></div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="w-full max-w-[400px] bg-[#11121e] backdrop-blur-xl p-6 md:p-7 rounded-[2rem] border border-white/5 shadow-2xl space-y-5 relative z-10 text-center"
      >
        <AnimatePresence mode="wait">
          {!isSuccess ? (
            <motion.div
              key="verification-form"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="space-y-5"
            >
              <div className="space-y-1.5 text-center">
                <div className="inline-flex items-center justify-center p-2.5 mb-1 rounded-2xl bg-[#1c1d2b] border border-white/5 shadow-lg group">
                  <Mail className="w-5 h-5 text-purple-500 transition-transform group-hover:scale-110" />
                </div>
                <h1 className="text-xl font-black tracking-tight text-white">
                  Verify Identity
                </h1>
                <p className="text-white/40 font-bold uppercase tracking-[0.2em] text-[8px]">
                  6-Digit OTP Sent to +91{phone}
                </p>
              </div>

              {error && (
                <div className="p-2 bg-red-500/10 border border-red-500/20 rounded-lg text-red-500 text-[10px] font-bold">
                  {error}
                </div>
              )}

              <form onSubmit={handleVerify} className="space-y-6">
                <div className="flex justify-center gap-2">
                  {otp.map((digit, index) => (
                    <input
                      key={index}
                      ref={(el) => (inputRefs.current[index] = el)}
                      type="text"
                      maxLength="1"
                      value={digit}
                      autoComplete="off"
                      onChange={(e) => handleChange(index, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      className="w-10 h-11 md:w-11 md:h-12 bg-[#1c1d2b]/50 border border-white/5 text-white rounded-xl text-center text-lg font-black focus:outline-none focus:border-purple-500/50 focus:ring-4 focus:ring-purple-500/10 transition-all shadow-inner"
                    />
                  ))}
                </div>

                <div className="space-y-3">
                  <motion.button
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.99 }}
                    type="submit"
                    disabled={isLoading || otp.some(d => !d)}
                    className="w-full bg-purple-600 hover:bg-purple-500 text-white text-xs font-black py-3 rounded-xl flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-xl shadow-purple-900/10 uppercase tracking-widest"
                  >
                    {isLoading ? (
                      <Activity className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <span>Validate Code</span>
                        <ArrowRight size={14} />
                      </>
                    )}
                  </motion.button>

                  <button
                    type="button"
                    onClick={handleResend}
                    className="flex items-center justify-center space-x-2 w-full text-[9px] font-black text-white/50 hover:text-purple-400 transition-colors uppercase tracking-widest"
                  >
                    <RefreshCw size={10} />
                    <span>Resend OTP Code</span>
                  </button>
                </div>
              </form>
            </motion.div>
          ) : (
            <motion.div
              key="success-message"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="py-6 space-y-4"
            >
              <div className="relative inline-flex items-center justify-center">
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1.2, opacity: 0 }}
                  transition={{ duration: 1, repeat: Infinity }}
                  className="absolute inset-0 bg-green-500/20 rounded-full"
                />
                <div className="relative bg-green-500/20 p-4 rounded-full border border-green-500/30">
                  <CheckCircle2 className="w-8 h-8 text-green-500" />
                </div>
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-black text-white">Verified</h2>
                <p className="text-white/40 text-[10px] font-medium">
                  {location.state?.phone ? 'Authentication successful...' : 'Redirecting to login...'}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="pt-4 border-t border-white/5 mt-1">
          <button
            onClick={() => navigate('/register')}
            className="text-[9px] font-black uppercase tracking-[0.2em] text-white/40 hover:text-white transition-colors"
          >
            ← Back to Registration
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default OTPVerification;