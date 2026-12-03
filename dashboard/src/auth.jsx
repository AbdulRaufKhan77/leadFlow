import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api.js';

// Who is logged in. user: undefined = still checking, null = logged out, object = logged in.
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined);
  // Backend runs with DEMO_MODE=true: show demo-only buttons.
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    api('/auth/me')
      .then((res) => {
        setUser(res.data);
        setDemoMode(Boolean(res.demoMode));
      })
      .catch(() => setUser(null));

    const onLoggedOut = () => setUser(null);
    window.addEventListener('leadflow:logged-out', onLoggedOut);
    return () => window.removeEventListener('leadflow:logged-out', onLoggedOut);
  }, []);

  const login = useCallback(async (email, password) => {
    const res = await api('/auth/login', { method: 'POST', body: { email, password } });
    setUser(res.data);
    setDemoMode(Boolean(res.demoMode));
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, demoMode, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
