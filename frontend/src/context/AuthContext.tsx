import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  api,
  refreshSession,
  setAccessToken,
  setRefreshFallback,
  type AuthSession,
  type AuthUser,
} from "../lib/api";

export interface RegistrationOtpResult {
  message: string;
  email: string;
  email_masked: string;
  delivery: string;
  delivery_error?: string | null;
  expires_in: number;
  resend_after: number;
  dev_code?: string | null;
  otp_required: boolean;
  challenge?: string;
  already_verified?: boolean;
}

export interface LoginResult {
  session?: AuthSession;
  otpRequired?: boolean;
  otp?: RegistrationOtpResult;
}

interface AuthContextValue {
  user: AuthUser | null;
  ready: boolean;
  login: (email: string, password: string) => Promise<AuthSession>;
  hostLogin: (email: string, password: string) => Promise<RegistrationOtpResult>;
  hostVerifyOtp: (challenge: string, code: string) => Promise<AuthSession>;
  adoptSession: (session: AuthSession) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);

  const adoptSession = useCallback((session: AuthSession) => {
    setAccessToken(session.access_token);
    if (session.refresh_token) setRefreshFallback(session.refresh_token);
    setUser(session.user);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const session = await refreshSession();
      if (cancelled) return;
      if (session) {
        setUser(session.user);
      } else {
        setAccessToken(null);
        setRefreshFallback(null);
      }
      setReady(true);
    })();
    const onUnauthorized = () => {
      setUser(null);
      setAccessToken(null);
    };
    window.addEventListener("ww:unauthorized", onUnauthorized);
    return () => {
      cancelled = true;
      window.removeEventListener("ww:unauthorized", onUnauthorized);
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const session = await api<AuthSession>("/auth/login", { method: "POST", body: { email, password } });
    adoptSession(session);
    return session;
  }, [adoptSession]);

  const hostLogin = useCallback(async (email: string, password: string) => {
    const data = await api<RegistrationOtpResult>("/auth/host/login", { method: "POST", body: { email, password } });
    return data;
  }, []);

  const hostVerifyOtp = useCallback(
    async (challenge: string, code: string) => {
      const session = await api<AuthSession>("/auth/host/verify-otp", { method: "POST", body: { challenge, code } });
      adoptSession(session);
      return session;
    },
    [adoptSession]
  );

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST", body: {} });
    } catch {
      /* the local session is cleared regardless */
    }
    setAccessToken(null);
    setRefreshFallback(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const me = await api<AuthUser & { household?: unknown; resident?: unknown }>("/auth/me");
      setUser((prev) => ({ ...(prev || ({} as AuthUser)), ...me }));
    } catch {
      /* ignore profile refresh errors */
    }
  }, []);

  const value = useMemo(
    () => ({ user, ready, login, hostLogin, hostVerifyOtp, adoptSession, logout, refreshUser }),
    [user, ready, login, hostLogin, hostVerifyOtp, adoptSession, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
