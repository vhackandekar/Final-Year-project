import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { login as apiLogin } from '../utils/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('user')); } catch { return null; }
  });
  const [token, setToken] = useState(() => localStorage.getItem('token'));
  const [isInitializing, setIsInitializing] = useState(!token); // Track if we're auto-logging in

  const login = useCallback(async (email, password) => {
    const res = await apiLogin({ email, password });
    const { token: t, user: u } = res.data;
    localStorage.setItem('token', t);
    localStorage.setItem('user', JSON.stringify(u));
    setToken(t);
    setUser(u);
    return u;
  }, []);

  const updateUser = useCallback((updatedUser) => {
    setUser(prev => {
      const merged = { ...(prev || {}), ...(updatedUser || {}), id: updatedUser?._id || updatedUser?.id || prev?.id };
      localStorage.setItem('user', JSON.stringify(merged));
      return merged;
    });
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setToken(null);
    setUser(null);
  }, []);

  // Initialize auth on mount
  useEffect(() => {
    setIsInitializing(false);
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, login, updateUser, logout, isAuthenticated: !!token, isInitializing }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
