import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest, getStoredToken, setStoredToken } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiRequest('/api/auth/me')
      .then((data) => {
        setUser(data.user);
        setOrganization(data.organization || null);
      })
      .catch(() => {
        setStoredToken(null);
        setUser(null);
        setOrganization(null);
      })
      .finally(() => setLoading(false));
  }, []);

  function saveSession({ token, user: u, organization: org }) {
    setStoredToken(token);
    setUser(u);
    setOrganization(org || null);
  }

  async function logout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {}
    setStoredToken(null);
    setUser(null);
    setOrganization(null);
  }

  return (
    <AuthContext.Provider value={{ user, organization, loading, saveSession, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
