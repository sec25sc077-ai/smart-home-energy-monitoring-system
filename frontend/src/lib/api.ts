// Central API client. An empty VITE_API_URL means same-origin (Vite dev proxy or nginx);
// a full URL (for example the Render backend) is used on Vercel deployments.
const configuredBase = import.meta.env.VITE_API_URL as string | undefined;
export const API_BASE = (configuredBase ?? "").replace(/\/$/, "");

const REFRESH_FALLBACK_KEY = "ww.refresh";
let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getRefreshFallback(): string | null {
  try {
    return sessionStorage.getItem(REFRESH_FALLBACK_KEY);
  } catch {
    return null;
  }
}

export function setRefreshFallback(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(REFRESH_FALLBACK_KEY, token);
    else sessionStorage.removeItem(REFRESH_FALLBACK_KEY);
  } catch {
    /* storage may be disabled; the HttpOnly cookie is the primary mechanism */
  }
}

export interface AuthUser {
  id: number;
  email: string;
  full_name: string;
  mobile: string;
  role: "resident" | "host";
  household_id: number | null;
  email_verified: boolean;
  is_active: boolean;
  notify_email?: boolean;
  notify_in_app?: boolean;
  last_login_at?: string | null;
}

export interface AuthSession {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  user: AuthUser;
}

export class ApiError extends Error {
  status: number;
  detail: string;
  errors?: string[];
  constructor(status: number, detail: string, errors?: string[]) {
    super(detail || `Request failed (${status})`);
    this.status = status;
    this.detail = detail;
    this.errors = errors;
  }
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export function websocketUrl(token: string): string {
  const base = API_BASE
    ? `${API_BASE.replace(/^http/, "ws")}/ws/updates`
    : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws/updates`;
  return `${base}?token=${encodeURIComponent(token)}`;
}

type Query = Record<string, string | number | boolean | null | undefined>;

function buildUrl(path: string, params?: Query): string {
  const url = new URL(apiUrl(path), window.location.origin);
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    });
  }
  return url.toString();
}

async function parseError(response: Response, fallback: string): Promise<ApiError> {
  const contentType = response.headers.get("content-type") || "";
  let payload: any = null;
  try {
    payload = contentType.includes("application/json") ? await response.json() : await response.text();
  } catch {
    payload = null;
  }
  let detail = fallback;
  let errors: string[] | undefined;
  if (typeof payload === "string" && payload.trim()) detail = payload.slice(0, 300);
  if (payload && typeof payload === "object") {
    if (typeof payload.detail === "string") detail = payload.detail;
    else if (Array.isArray(payload.detail)) detail = payload.detail.map((d: any) => d.msg || String(d)).join("; ");
    if (Array.isArray(payload.errors)) errors = payload.errors;
  }
  return new ApiError(response.status, detail, errors);
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  params?: Query;
  signal?: AbortSignal;
  retry?: boolean;
}

let refreshInFlight: Promise<AuthSession | null> | null = null;

export async function refreshSession(): Promise<AuthSession | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const response = await fetch(apiUrl("/auth/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "include",
        body: JSON.stringify({ refresh_token: getRefreshFallback() }),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as AuthSession;
      setAccessToken(data.access_token);
      if (data.refresh_token) setRefreshFallback(data.refresh_token);
      return data;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { method = "GET", body, params, signal, retry = true } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(buildUrl(path, params), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      credentials: "include",
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError(0, "Cannot reach the server. Check your internet connection and try again.");
  }

  if (response.status === 401 && retry && !path.startsWith("/auth/")) {
    const session = await refreshSession();
    if (session) return api<T>(path, { ...options, retry: false });
    setAccessToken(null);
    setRefreshFallback(null);
    window.dispatchEvent(new Event("ww:unauthorized"));
  }

  if (!response.ok) {
    throw await parseError(response, `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as unknown as T;
}

/** Download an authenticated file (CSV/PDF) and trigger a browser save. */
export async function downloadFile(path: string, params: Query, fallbackName: string): Promise<void> {
  const response = await fetch(buildUrl(path, params), {
    method: "GET",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    credentials: "include",
  });
  if (!response.ok) throw await parseError(response, "Could not download the report.");
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match ? match[1] : fallbackName;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
