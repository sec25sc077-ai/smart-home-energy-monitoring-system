import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, clearSession, ENDPOINTS, getStoredUser, getToken, setSession } from "../lib/api";
import type { User } from "../lib/types";

interface LoginResponse {
  token?: string | null;
  user: User;
  expires_in: number;
  mfa_required?: boolean;
  challenge?: string | null;
}

interface LoginResult {
  mfaRequired: boolean;
  challenge?: string;
}

type Portal = "host" | "user";

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string, portal?: Portal) => Promise<LoginResult>;
  completeMfa: (challenge: string, code: string) => Promise<void>;
  adoptSession: (response: LoginResponse) => void;
  logout: () => void;
  hasRole: (minimum: "analyst" | "senior_analyst" | "admin") => boolean;
}

const ROLE_RANK: Record<string, number> = { analyst: 1, senior_analyst: 2, admin: 3 };

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => getStoredUser<User>());
  const [token, setToken] = useState<string | null>(() => getToken());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setToken(null);
    };
    window.addEventListener("trustnet:unauthorized", onUnauthorized);
    return () => window.removeEventListener("trustnet:unauthorized", onUnauthorized);
  }, []);

  const adoptSession = useCallback((response: LoginResponse) => {
    if (!response.token) return;
    setSession(response.token, response.user);
    setUser(response.user);
    setToken(response.token);
  }, []);

  const login = useCallback(
    async (email: string, password: string, portal: Portal = "user"): Promise<LoginResult> => {
      setLoading(true);
      try {
        const response = await api<LoginResponse>(ENDPOINTS.login, {
          method: "POST",
          body: { email, password, portal },
        });
        if (response.mfa_required && response.challenge) {
          return { mfaRequired: true, challenge: response.challenge };
        }
        adoptSession(response);
        return { mfaRequired: false };
      } finally {
        setLoading(false);
      }
    },
    [adoptSession]
  );

  const completeMfa = useCallback(
    async (challenge: string, code: string) => {
      setLoading(true);
      try {
        const response = await api<LoginResponse>(ENDPOINTS.mfaVerify, {
          method: "POST",
          body: { challenge, code },
        });
        adoptSession(response);
      } finally {
        setLoading(false);
      }
    },
    [adoptSession]
  );

  const logout = useCallback(() => {
    clearSession();
    setUser(null);
    setToken(null);
  }, []);

  const hasRole = useCallback(
    (minimum: "analyst" | "senior_analyst" | "admin") =>
      (ROLE_RANK[user?.role || ""] || 0) >= ROLE_RANK[minimum],
    [user]
  );

  const value = useMemo(
    () => ({ user, token, loading, login, completeMfa, adoptSession, logout, hasRole }),
    [user, token, loading, login, completeMfa, adoptSession, logout, hasRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
