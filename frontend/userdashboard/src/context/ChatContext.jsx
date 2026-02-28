import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../services/api';
import { useAuth } from './AuthContext';
import { useOrders } from './OrderContext';
import { useTheme } from './ThemeContext';

const ChatContext = createContext();

export const useChat = () => useContext(ChatContext);

export const ChatProvider = ({ children }) => {
  const { user } = useAuth();
  const { fetchCart, fetchOrders, fetchNotifications } = useOrders();
  const { language } = useTheme();

  // Storage keys
  const HISTORY_KEY = user ? `chat-history-${user.id}` : null;
  const ACTIVE_CHAT_KEY = user ? `active-chat-${user.id}` : null;
  const ACTIVE_SESSION_KEY = user ? `active-session-id-${user.id}` : null;

  const defaultMessages = [
    { id: 1, role: 'ai', content: "Hello! I'm Dr. Saahil, your personal AI Pharmacist. I’m here to help you manage your health and prescriptions. How can I assist you today?", timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }
  ];

  // sessions: [{ id, title, messages, timestamp }]
  const [sessions, setSessions] = useState([]);
  const [currentMessages, setCurrentMessages] = useState(defaultMessages);
  const [currentSessionId, setCurrentSessionId] = useState(null);
  const [isTyping, setIsTyping] = useState(false);

  // Load user-specific data whenever user changes
  useEffect(() => {
    if (user && HISTORY_KEY) {
      // Load sessions
      const savedHistory = localStorage.getItem(HISTORY_KEY);
      setSessions(savedHistory ? JSON.parse(savedHistory) : []);

      // Load active chat
      const savedActive = localStorage.getItem(ACTIVE_CHAT_KEY);
      setCurrentMessages(savedActive ? JSON.parse(savedActive) : defaultMessages);

      // Load active session ID
      const savedSessionId = localStorage.getItem(ACTIVE_SESSION_KEY);
      setCurrentSessionId(savedSessionId || null);
    } else {
      // Clear state on logout
      setSessions([]);
      setCurrentMessages(defaultMessages);
      setCurrentSessionId(null);
    }
  }, [user?.id]);

  // Persist sessions to localStorage
  useEffect(() => {
    if (user && HISTORY_KEY) {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(sessions));
    }
  }, [sessions, HISTORY_KEY]);

  // Persist active chat to localStorage
  useEffect(() => {
    if (user && ACTIVE_CHAT_KEY) {
      localStorage.setItem(ACTIVE_CHAT_KEY, JSON.stringify(currentMessages));
      if (currentSessionId) {
        localStorage.setItem(ACTIVE_SESSION_KEY, currentSessionId);
      } else {
        localStorage.removeItem(ACTIVE_SESSION_KEY);
      }
    }
  }, [currentMessages, currentSessionId, ACTIVE_CHAT_KEY]);

  // Unified Session Management:
  // Sync currentMessages into the sessions list whenever messages change
  useEffect(() => {
    if (currentMessages.length > 1 && currentSessionId) {
      setSessions(prev =>
        prev.map(s => s.id === currentSessionId ? { ...s, messages: currentMessages } : s)
      );
    }
  }, [currentMessages]);

  useEffect(() => {
    if (currentMessages.length > 1 && !currentSessionId) {
      // Auto-create session on first user interaction if not in one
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
    // Atomic update with duplicate check
    setCurrentMessages(prev => {
      if (prev.some(m => m.id === msg.id)) return prev;
      return [...prev, msg];
    });

    if (msg.role === 'user') {
      setIsTyping(true);
      try {
        let aiResponse;

        // --- SPECIAL HANDLING: System Messages (e.g., PAYMENT_SUCCESSFUL) ---
        if (msg.content.startsWith('[SYSTEM:')) {
          const actionType = msg.content.match(/\[SYSTEM: (.*?)\]/)?.[1] || "SYSTEM_ACTION";
          const { data } = await api.post('/agent/action-confirm', {
            actionType,
            actionData: msg.metadata || {},
            sessionId: currentSessionId
          });
          aiResponse = data.agentResponse;
        } else {
          // Standard chat flow
          const historyData = currentMessages.map(m => ({ role: m.role, content: m.content }));
          const { data } = await api.post('/agent/chat', {
            userMessage: msg.content,
            userHistory: historyData,
            sessionId: currentSessionId,
            userLanguage: language || "English"
          });
          aiResponse = data.agentResponse;
        }

        const aiMsg = {
          id: Date.now() + Math.random(),
          role: 'ai',
          content: aiResponse.answer || aiResponse.response_message,
          metadata: aiResponse,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        addMessageToActive(aiMsg);

        // Global refreshes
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
    if (currentSessionId === id) {
      startNewChat();
    }
  };

  const clearAllHistory = () => {
    setSessions([]);
    if (HISTORY_KEY) localStorage.removeItem(HISTORY_KEY);
    if (ACTIVE_CHAT_KEY) localStorage.removeItem(ACTIVE_CHAT_KEY);
    if (ACTIVE_SESSION_KEY) localStorage.removeItem(ACTIVE_SESSION_KEY);
    startNewChat();
  };

  return (
    <ChatContext.Provider value={{
      sessions,
      currentMessages,
      addMessageToActive,
      startNewChat,
      loadSession,
      deleteSession,
      clearAllHistory,
      isTyping
    }}>
      {children}
    </ChatContext.Provider>
  );
};
