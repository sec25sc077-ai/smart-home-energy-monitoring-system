// An explicitly empty VITE_API_URL means "same origin" (used behind the nginx proxy).
const configuredBase = import.meta.env.VITE_API_URL as string | undefined;
const API_BASE =
  configuredBase === undefined
    ? "http://127.0.0.1:8000"
    : configuredBase.replace(/\/$/, "");

const TOKEN_KEY = "trustnet.token";
const USER_KEY = "trustnet.user";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setSession(token: string, user: unknown): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getStoredUser<T>(): T | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export function websocketUrl(): string {
  // Same-origin deployments (nginx/Docker, reverse proxy) need an absolute URL.
  if (!API_BASE) {
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${scheme}//${window.location.host}/ws/dashboard`;
  }
  return `${API_BASE.replace(/^http/, "ws")}/ws/dashboard`;
}

export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(status: number, detail: unknown, message?: string) {
    super(message || (typeof detail === "string" ? detail : `Request failed (${status})`));
    this.status = status;
    this.detail = detail;
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; params?: Query; signal?: AbortSignal } = {}
): Promise<T> {
  const { method = "GET", body, params, signal } = options;
  // Resolve against the page origin so a same-origin (empty base) deployment works.
  const url = new URL(apiUrl(path), window.location.origin);
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    });
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    throw new ApiError(0, String(error), "Cannot reach the Global TrustNet API. Is the backend running?");
  }

  if (response.status === 401) {
    clearSession();
    window.dispatchEvent(new Event("trustnet:unauthorized"));
  }

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) {
    const detail =
      payload && typeof payload === "object" && "detail" in payload
        ? (payload as { detail: unknown }).detail
        : payload;
    throw new ApiError(response.status, detail);
  }
  return payload as T;
}

export const ENDPOINTS = {
  login: "/api/auth/login",
  me: "/api/auth/me",
  register: "/api/auth/register",
  verifyEmail: "/api/auth/verify-email",
  resendCode: "/api/auth/resend-code",
  forgotPassword: "/api/auth/forgot-password",
  resetPassword: "/api/auth/reset-password",
  mfaVerify: "/api/auth/mfa/verify",
  mfaSetup: "/api/auth/mfa/setup",
  mfaEnable: "/api/auth/mfa/enable",
  mfaDisable: "/api/auth/mfa/disable",
  dashboard: "/api/dashboard/summary",
  accounts: "/api/accounts",
  transactions: "/api/transactions",
  alerts: "/api/risk/alerts",
  riskScore: (id: string) => `/api/risk/score/${id}`,
  graph: "/api/graph/network",
  graphAccount: (id: string, depth = 2) => `/api/graph/account/${id}?depth=${depth}`,
  analyzeAccount: (id: string) => `/api/analyze/account/${id}`,
  analyzeNetwork: "/api/analyze/network",
  assistantExplain: "/api/assistant/explain",
  assistantInvestigate: "/api/assistant/investigate",
  models: "/api/models/performance",
  settings: "/api/settings",
  system: "/api/settings/system",
  audit: "/api/settings/audit-logs",
  securityDemo: "/api/settings/security/demo",
  simulation: "/api/simulation",
};
