import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, downloadFile, getAccessToken, websocketUrl, type ApiOptions } from "../lib/api";

type Params = Record<string, string | number | boolean | null | undefined>;

export function useFetch<T>(path: string | null, params?: Params, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path));
  const [error, setError] = useState<ApiError | null>(null);
  const key = JSON.stringify(params ?? {});

  const load = useCallback(
    async (silent = false) => {
      if (!path) return;
      if (!silent) setLoading(true);
      try {
        const result = await api<T>(path, { params: JSON.parse(key) as Params });
        setData(result);
        setError(null);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError(err instanceof ApiError ? err : new ApiError(0, (err as Error).message));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, key]
  );

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, ...deps]);

  return { data, loading, error, reload: load, setData };
}

export function useMutation<TArgs = void, TResult = unknown>(
  fn: (args: TArgs) => Promise<TResult>
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(async (args: TArgs): Promise<TResult | undefined> => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      return await fnRef.current(args);
    } catch (err) {
      const message = err instanceof ApiError ? err.detail : (err as Error).message || "Something went wrong.";
      setError(message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  return { run, busy, error, success, setError, setSuccess };
}

/** Subscribe to real-time WebSocket events for the signed-in session. */
export function useLiveUpdates(onEvent: (event: { type: string; payload: any; household_id?: number | null }) => void, enabled = true) {
  const cb = useRef(onEvent);
  cb.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      const token = getAccessToken();
      if (!token || stopped) return;
      try {
        socket = new WebSocket(websocketUrl(token));
      } catch {
        retryTimer = setTimeout(connect, 5000);
        return;
      }
      socket.onopen = () => {
        setConnected(true);
        pingTimer = setInterval(() => {
          if (socket && socket.readyState === WebSocket.OPEN) socket.send("ping");
        }, 25000);
      };
      socket.onmessage = (message) => {
        if (message.data === "pong") return;
        try {
          const event = JSON.parse(message.data);
          if (event && event.type) cb.current(event);
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!stopped) retryTimer = setTimeout(connect, 4000);
      };
      socket.onerror = () => {
        socket?.close();
      };
    };
    connect();
    return () => {
      stopped = true;
      setConnected(false);
      if (retryTimer) clearTimeout(retryTimer);
      if (pingTimer) clearInterval(pingTimer);
      socket?.close();
    };
  }, [enabled]);

  return { connected };
}

/** Animate a number from its previous value to a new value. */
export function useCountUp(target: number | null | undefined, duration = 700): number {
  const [value, setValue] = useState(0);
  const previous = useRef(0);
  useEffect(() => {
    const end = typeof target === "number" && Number.isFinite(target) ? target : 0;
    const start = previous.current;
    if (start === end) {
      setValue(end);
      return;
    }
    let frame = 0;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - startedAt) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(start + (end - start) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
      else previous.current = end;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return value;
}

export function useDebouncedReload(reload: (silent?: boolean) => Promise<void>, delay = 900) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  return useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void reloadRef.current(true), delay);
  }, [delay]);
}

export { api, ApiError, downloadFile };
export type { ApiOptions };
