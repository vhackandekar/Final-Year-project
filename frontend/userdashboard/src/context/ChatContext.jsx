import React, { createContext, useContext, useState, useEffect } from 'react';
import api, { agentAPI } from '../services/api';
import { useAuth } from './AuthContext';
import { useOrders } from './OrderContext';
import { useTheme } from './ThemeContext';
import { useSocket } from './SocketContext';

const ChatContext = createContext();

export const useChat = () => useContext(ChatContext);

export const speakText = (text, lang = 'English') => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const cleaned = String(text).replace(/[*#`_]/g, '').replace(/\n+/g, '. ');
    const utterance = new SpeechSynthesisUtterance(cleaned);
    const lowerLang = String(lang).toLowerCase();
    if (lowerLang.includes('marathi')) utterance.lang = 'mr-IN';
    else if (lowerLang.includes('hindi')) utterance.lang = 'hi-IN';
    else utterance.lang = 'en-IN';
    utterance.rate = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch (e) {
    console.warn('TTS playback skipped:', e.message);
  }
};

export const ChatProvider = ({ children }) => {
  const { user } = useAuth();
  const { fetchCart, fetchOrders, fetchNotifications, cart, orders } = useOrders();
  const { language, voiceMode } = useTheme();
  const socket = useSocket();

  const HISTORY_KEY = user ? `chat-history-${user.id}` : null;
  const ACTIVE_CHAT_KEY = user ? `active-chat-${user.id}` : null;
  const ACTIVE_SESSION_KEY = user ? `active-session-id-${user.id}` : null;

  const defaultMessages = [
    { id: 1, role: 'ai', content: "Hello! I'm Dr. Saahil, your personal AI Pharmacist in Kopargaon. I can check medicine availability across local Kopargaon pharmacies, verify prescriptions, and assist with urgent triage. How can I help today?", timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }
  ];

  const [sessions, setSessions] = useState([]);
  const [currentMessages, setCurrentMessages] = useState(defaultMessages);
  const [currentSessionId, setCurrentSessionId] = useState(null);
  const [isTyping, setIsTyping] = useState(false);

  // Pharmacy preference & Auto-select mode (FR22, FR23, FR25) — default to FR22 Distance -> Rating -> Price
  const [pharmacyPreference, setPharmacyPreference] = useState('best');
  const [autoSelectPharmacy, setAutoSelectPharmacy] = useState(false);

  useEffect(() => {
    localStorage.removeItem('pharmacy-pref');
    localStorage.removeItem('pharmacy-autoselect');
  }, []);

  // Kopargaon location state (GPS with Kopargaon fallback / area selector)
  const [userLocation, setUserLocation] = useState({
    lat: 19.8885,
    lng: 74.4780,
    landmarkId: 'bus-stand',
    label: 'Kopargaon Bus Stand (Town Center)',
    source: 'preset'
  });

  const detectGPSLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        // Keep within Kopargaon bounding box if user is testing from Kopargaon; otherwise store GPS
        const inKopargaon = latitude >= 19.80 && latitude <= 19.95 && longitude >= 74.40 && longitude <= 74.56;
        if (inKopargaon) {
          setUserLocation({
            lat: latitude,
            lng: longitude,
            landmarkId: 'gps',
            label: `Live GPS (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
            source: 'gps'
          });
        }
      },
      () => {}
    );
  };

  useEffect(() => {
    detectGPSLocation();
  }, []);

  useEffect(() => {
    if (user && HISTORY_KEY) {
      const savedHistory = localStorage.getItem(HISTORY_KEY);
      const parsedHistory = savedHistory ? JSON.parse(savedHistory) : [];
      setSessions(parsedHistory);
      const savedActive = localStorage.getItem(ACTIVE_CHAT_KEY);
      setCurrentMessages(savedActive ? JSON.parse(savedActive) : defaultMessages);
      const savedSessionId = localStorage.getItem(ACTIVE_SESSION_KEY);
      setCurrentSessionId(savedSessionId || null);

      // Hydrate cross-device chat history from MongoDB AgentLog when local storage has no saved sessions
      if (parsedHistory.length === 0) {
        agentAPI.getLogs()
          .then(({ data }) => {
            if (!Array.isArray(data) || data.length === 0) return;
            const grouped = new Map();
            // API returns newest-first; sort oldest-first when rebuilding threads
            const chronological = [...data].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
            for (const log of chronological) {
              if (!log.userMessage && !log.agentResponse) continue;
              const sid = log.sessionId || `db-${new Date(log.timestamp).toISOString().slice(0, 10)}`;
              if (!grouped.has(sid)) {
                grouped.set(sid, {
                  id: sid,
                  title: (log.userMessage || 'Conversation').substring(0, 30) + ((log.userMessage || '').length > 30 ? '...' : ''),
                  messages: [],
                  timestamp: log.timestamp
                });
              }
              const s = grouped.get(sid);
              const ts = new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              if (log.userMessage) {
                s.messages.push({ id: `${log._id}-u`, role: 'user', content: log.userMessage, timestamp: ts });
              }
              if (log.agentResponse) {
                s.messages.push({
                  id: `${log._id}-a`,
                  role: 'ai',
                  content: log.agentResponse,
                  metadata: {
                    detectedLanguage: log.detectedLanguage,
                    severity: log.severity,
                    intent: log.intent
                  },
                  timestamp: ts
                });
              }
              s.timestamp = log.timestamp;
            }
            const restored = Array.from(grouped.values()).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
            if (restored.length > 0) setSessions(restored);
          })
          .catch(() => {});
      }
    } else {
      setSessions([]);
      setCurrentMessages(defaultMessages);
      setCurrentSessionId(null);
    }
  }, [user?.id]);

  useEffect(() => {
    if (user && HISTORY_KEY) {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(sessions));
    }
  }, [sessions, HISTORY_KEY]);

  useEffect(() => {
    if (user && ACTIVE_CHAT_KEY) {
      localStorage.setItem(ACTIVE_CHAT_KEY, JSON.stringify(currentMessages));
      if (currentSessionId) localStorage.setItem(ACTIVE_SESSION_KEY, currentSessionId);
      else localStorage.removeItem(ACTIVE_SESSION_KEY);
    }
  }, [currentMessages, currentSessionId, ACTIVE_CHAT_KEY]);

  useEffect(() => {
    if (currentMessages.length > 1 && currentSessionId) {
      setSessions(prev => prev.map(s => s.id === currentSessionId ? { ...s, messages: currentMessages } : s));
    }
  }, [currentMessages]);

  useEffect(() => {
    if (currentMessages.length > 1 && !currentSessionId) {
      const firstUserMsg = currentMessages.find(m => m.role === 'user');
      if (firstUserMsg) {
        const newId = Date.now().toString();
        const newSession = {
          id: newId,
          title: firstUserMsg.content.substring(0, 30) + (firstUserMsg.content.length > 30 ? '...' : ''),
          messages: currentMessages,
          timestamp: new Date().toISOString()
        };
        setSessions(prev => [newSession, ...prev]);
        setCurrentSessionId(newId);
      }
    }
  }, [currentMessages, currentSessionId]);

  const addMessageToActive = async (msg) => {
    setCurrentMessages(prev => {
      if (prev.some(m => m.id === msg.id)) return prev;
      const isSupersedingAiTurn = msg.role === 'ai' && (
        msg.metadata?.intent === 'SELECT_PHARMACY' ||
        msg.metadata?.intent === 'PROCESS_PAYMENT'
      );
      const base = isSupersedingAiTurn
        ? prev.map(m => (
          m.role === 'ai' && m.metadata?.intent === 'SELECT_PHARMACY' && !m.metadata?.pharmacyChosen
            ? { ...m, metadata: { ...m.metadata, superseded: true } }
            : m
        ))
        : prev;
      return [...base, msg];
    });

    if (msg.role === 'user' && !msg.metadata?.skipAgentCall) {
      // Assign sessionId synchronously on the very first turn so Turn 1 & Turn 2+ share the exact same DB memory key
      const effectiveSessionId = currentSessionId || Date.now().toString();
      if (!currentSessionId) {
        setCurrentSessionId(effectiveSessionId);
      }

      setIsTyping(true);
      try {
        let aiResponse;
        let dataResult;

        if (msg.content.startsWith('[SYSTEM:')) {
          const actionType = msg.content.match(/\[SYSTEM: (.*?)\]/)?.[1] || "SYSTEM_ACTION";
          const { data } = await api.post('/agent/action-confirm', {
            actionType,
            actionData: msg.metadata || {},
            sessionId: effectiveSessionId
          });
          dataResult = data;
          aiResponse = data.agentResponse;
        } else {
          const historyData = currentMessages
            .filter(m => m.id !== msg.id && !m.hidden && m.content)
            .slice(-14)
            .map(m => ({ role: m.role, content: m.content }));
          const { data } = await api.post('/agent/chat', {
            userMessage: msg.content,
            userHistory: historyData,
            orderHistory: orders || [],
            userCart: cart || { items: [] },
            sessionId: effectiveSessionId,
            userLanguage: language || "English",
            userLocation: { lat: userLocation.lat, lng: userLocation.lng, landmarkId: userLocation.landmarkId },
            selectedPharmacyId: msg.metadata?.selectedPharmacyId || null,
            rankingException: msg.metadata?.rankingException || null,
            prefilledItems: msg.metadata?.prefilledItems || null,
            pharmacyPreference,
            autoSelectPharmacy
          });
          dataResult = data;
          aiResponse = data.agentResponse;
        }

        const aiText = aiResponse.answer || aiResponse.response_message;
        const aiMsg = {
          id: Date.now() + Math.random(),
          role: 'ai',
          content: aiText,
          metadata: { ...aiResponse, order: (dataResult.orderConfirmation || aiResponse.order || msg.metadata?.order) },
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        addMessageToActive(aiMsg);

        if (voiceMode) {
          speakText(aiText, aiResponse.detectedLanguage || language);
        }

        fetchCart();
        fetchOrders();
        fetchNotifications();
      } catch (error) {
        console.error("AI Assistant Error:", error);
        addMessageToActive({
          id: Date.now() + 1000,
          role: 'ai',
          content: "I'm sorry, I'm having trouble connecting to my internal core. Please try again in a moment.",
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
      } finally {
        setIsTyping(false);
      }
    }
  };

  /**
   * FR23 & FR25: Choose a pharmacy BEFORE order creation (confirmationId) or switch existing PENDING order.
   */
  const selectPharmacyForMessage = async (messageId, { confirmationId = null, orderId = null, pharmacyId, items = [], reason = '' }) => {
    try {
      const { data } = await api.post('/agent/select-pharmacy', {
        confirmationId,
        orderId,
        pharmacyId,
        items,
        reason,
        userLocation: { lat: userLocation.lat, lng: userLocation.lng }
      });

      if (data?.success) {
        setCurrentMessages(prev => {
          const updated = prev.map(m => {
            if (m.id !== messageId) return m;
            const updatedMarkers = (m.metadata?.mapData?.markers || []).map(mk => ({
              ...mk,
              isSelected: String(mk.id) === String(pharmacyId)
            }));
            return {
              ...m,
              metadata: {
                ...m.metadata,
                pharmacyChosen: true,
                selectedPharmacyId: String(pharmacyId),
                selectedPharmacyName: data.pharmacy?.name || '',
                totalAmount: data.totalAmount,
                total_price: data.totalAmount,
                amount: data.totalAmount,
                price: data.totalAmount,
                order: data.order,
                mapData: m.metadata?.mapData ? { ...m.metadata.mapData, markers: updatedMarkers } : undefined
              }
            };
          });

          // Pre-order flow: append the Order Summary + Secure Checkout bubble returned by backend
          if (data.agentResponse) {
            const confirmMsg = {
              id: Date.now() + Math.random(),
              role: 'ai',
              content: data.agentResponse.answer,
              metadata: { ...data.agentResponse, order: data.order },
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            };
            if (voiceMode) {
              speakText(data.agentResponse.answer, language);
            }
            return [...updated, confirmMsg];
          }
          return updated;
        });

        fetchOrders();
        fetchNotifications();
      }
      return data;
    } catch (err) {
      console.error('Pharmacy selection error:', err);
      throw err;
    }
  };

  const uploadFile = async (file) => {
    if (!file) return;
    setIsTyping(true);
    try {
      const formData = new FormData();
      formData.append('prescription', file);
      if (currentSessionId) formData.append('sessionId', currentSessionId);

      const userMsg = {
        id: `user-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        role: 'user',
        content: `Uploaded prescription: ${file.name}`,
        metadata: { skipAgentCall: true },
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      addMessageToActive(userMsg);

      const { data } = await api.post('/agent/chat/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      const a = data.analysis || {};
      const meds = a.detectedMedicines?.length ? a.detectedMedicines.join(', ') : 'None';
      let summaryContent = '';
      if (a.status === 'VERIFIED') {
        summaryContent = `✅ **Prescription Verified** (${a.confidence || 0}% confidence)\n`
          + `• **Identified Medications:** ${meds}\n`
          + (a.doctorName ? `• **Doctor / Clinic:** ${a.doctorName}\n` : '')
          + (a.dosage ? `• **Extracted Dosage:** ${a.dosage}\n` : '')
          + (a.mismatchWarning
            ? `\n${a.mismatchWarning}`
            : (data.resumedOrder
              ? ''
              : `\nYou can now place your order (for example: *"Order ${a.detectedMedicines?.[0] || 'this medicine'} 2 tablets"*) to view Kopargaon pharmacy availability.`));
      } else if (a.status === 'PENDING_ADMIN_REVIEW') {
        summaryContent = `📋 **Prescription Sent for Admin Verification** (${a.confidence || 0}% AI pre-check)\n`
          + `• **Identified Medications:** ${meds}\n`
          + (a.doctorName ? `• **Doctor / Clinic:** ${a.doctorName}\n` : '')
          + (a.dosage ? `• **Extracted Dosage:** ${a.dosage}\n` : '')
          + (a.validationNotes ? `• **Status:** ${a.validationNotes}\n` : '')
          + `\nYour request has been forwarded to the **Pharmacy Admin** for verification. As soon as the admin approves it, you can proceed with your order.`;
      } else if (a.status === 'EXPIRED') {
        summaryContent = `⏰ **Prescription Expired**\n`
          + `• **Identified Medications:** ${meds}\n`
          + (a.validationNotes ? `• **Reason:** ${a.validationNotes}\n` : '')
          + `\nPlease upload a recent prescription (issued within the last 180 days).`;
      } else {
        summaryContent = `❌ **Prescription Rejected** (${a.confidence || 0}% confidence)\n`
          + `• **Identified Medications:** ${meds}\n`
          + (a.validationNotes ? `• **Reason:** ${a.validationNotes}` : '');
      }

      const aiMsg = {
        id: Date.now() + Math.random(),
        role: 'ai',
        content: summaryContent,
        metadata: {
          ...a,
          prescriptionId: data.prescriptionId,
          prescriptionChecklist: data.prescriptionChecklist || null
        },
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      addMessageToActive(aiMsg);

      if (data.resumedOrder) {
        addMessageToActive({
          id: Date.now() + 1 + Math.random(),
          role: 'ai',
          content: data.resumedOrder.answer,
          metadata: data.resumedOrder,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
      }

      if (voiceMode) {
        speakText(data.resumedOrder?.answer || summaryContent, language);
      }

      fetchOrders();
      fetchNotifications();
    } catch (error) {
      console.error("Upload Error:", error);
      addMessageToActive({
        id: Date.now() + 1000,
        role: 'ai',
        content: `Sorry, I failed to process that prescription: ${error.response?.data?.error || error.message}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
    } finally {
      setIsTyping(false);
    }
  };

  const startNewChat = () => {
    setCurrentMessages(defaultMessages);
    setCurrentSessionId(null);
    if (ACTIVE_SESSION_KEY) localStorage.removeItem(ACTIVE_SESSION_KEY);
    if (ACTIVE_CHAT_KEY) localStorage.removeItem(ACTIVE_CHAT_KEY);
  };

  const loadSession = (id) => {
    const session = sessions.find(s => s.id === id);
    if (session) {
      setCurrentMessages(session.messages);
      setCurrentSessionId(session.id);
    }
  };

  const deleteSession = (id) => {
    setSessions(prev => prev.filter(s => s.id !== id));
    if (currentSessionId === id) startNewChat();
  };

  const clearAllHistory = () => {
    setSessions([]);
    if (HISTORY_KEY) localStorage.removeItem(HISTORY_KEY);
    if (ACTIVE_CHAT_KEY) localStorage.removeItem(ACTIVE_CHAT_KEY);
    if (ACTIVE_SESSION_KEY) localStorage.removeItem(ACTIVE_SESSION_KEY);
    startNewChat();
  };

  const markOrderPaidInChat = (paidOrderId) => {
    if (!paidOrderId) return;
    const markList = (msgs) => msgs.map(m => {
      const mOrderId = m.metadata?.order?._id || m.metadata?.orderId;
      if (String(mOrderId) !== String(paidOrderId)) return m;
      return {
        ...m,
        metadata: {
          ...m.metadata,
          isPaid: true,
          order: { ...(m.metadata?.order || {}), paymentStatus: 'Paid', status: 'CONFIRMED' }
        }
      };
    });
    setCurrentMessages(markList);
    setSessions(prev => prev.map(s => ({ ...s, messages: markList(s.messages || []) })));
  };

  // Real-time Pharmacist Admin approval / rejection unlock inside Chat
  useEffect(() => {
    if (!socket || !user) return;
    const handleRxUpdate = (updatedPresc) => {
      if (!updatedPresc?._id) return;
      if (updatedPresc.status === 'VERIFIED') {
        const meds = updatedPresc.extractedData?.detectedMedicines?.length
          ? updatedPresc.extractedData.detectedMedicines.join(', ')
          : (updatedPresc.medicineId?.name || 'your medication');
        const msgId = `rx-approved-${updatedPresc._id}`;
        setCurrentMessages(prev => {
          if (prev.some(m => m.id === msgId)) return prev;
          const approvedText = `✅ **Pharmacist Approved Your Prescription!**\n• **Medications:** ${meds}\n${updatedPresc.issuedBy ? `• **Doctor:** ${updatedPresc.issuedBy}\n` : ''}\nYou can now select your medicines below and click **Check Kopargaon Pharmacies** (or type your order) to complete your purchase.`;
          if (voiceMode) speakText(approvedText, language);
          return [...prev, {
            id: msgId,
            role: 'ai',
            content: approvedText,
            metadata: {
              intent: 'PRESCRIPTION_APPROVED',
              status: 'VERIFIED',
              prescriptionId: updatedPresc._id,
              prescriptionChecklist: updatedPresc.prescriptionChecklist || null
            },
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }];
        });
        fetchOrders();
        fetchNotifications();
      } else if (updatedPresc.status === 'REJECTED' && updatedPresc.adminVerifiedBy) {
        const msgId = `rx-rejected-${updatedPresc._id}`;
        setCurrentMessages(prev => {
          if (prev.some(m => m.id === msgId)) return prev;
          const rejText = `❌ **Pharmacist Rejected Your Prescription**\n• **Reason:** ${updatedPresc.rejectionReason || updatedPresc.extractedData?.validationNotes || 'Document did not pass clinical review.'}`;
          return [...prev, {
            id: msgId,
            role: 'ai',
            content: rejText,
            metadata: { status: 'REJECTED', prescriptionId: updatedPresc._id },
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }];
        });
        fetchNotifications();
      }
    };
    socket.on('prescription_updated', handleRxUpdate);
    return () => socket.off('prescription_updated', handleRxUpdate);
  }, [socket, user, voiceMode, language]);

  return (
    <ChatContext.Provider value={{
      sessions,
      currentMessages,
      addMessageToActive,
      markOrderPaidInChat,
      startNewChat,
      loadSession,
      deleteSession,
      clearAllHistory,
      uploadFile,
      isTyping,
      userLocation,
      setUserLocation,
      detectGPSLocation,
      selectPharmacyForMessage,
      pharmacyPreference,
      setPharmacyPreference,
      autoSelectPharmacy,
      setAutoSelectPharmacy
    }}>
      {children}
    </ChatContext.Provider>
  );
};
