import { useEffect, useRef, useState } from "react";
import { websocketUrl } from "../lib/api";
import type { LiveEvent, SimulationStatus } from "../lib/types";

type ConnectionState = "connecting" | "open" | "closed";

export function useLiveFeed(enabled = true, onEvent?: (event: LiveEvent) => void) {
  const [state, setState] = useState<ConnectionState>("closed");
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [simulation, setSimulation] = useState<SimulationStatus | null>(null);
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let retry = 0;
    let heartbeat: number | undefined;
    let reconnectTimer: number | undefined;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setState("connecting");
      try {
        socket = new WebSocket(websocketUrl());
      } catch {
        setState("closed");
        return;
      }
      socket.onopen = () => {
        retry = 0;
        setState("open");
        heartbeat = window.setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN) socket.send("ping");
        }, 20000);
      };
      socket.onmessage = (message) => {
        try {
          const event = JSON.parse(message.data) as LiveEvent;
          if (event.type === "pong") return;
          if (event.type === "simulation" && event.data) {
            setSimulation(event.data as SimulationStatus);
          }
          if (event.type === "connected" && event.data?.simulation) {
            setSimulation(event.data.simulation as SimulationStatus);
          }
          if (event.type === "transactions" && event.data?.status) {
            setSimulation(event.data.status as SimulationStatus);
          }
          setEvents((previous) => [event, ...previous].slice(0, 40));
          callbackRef.current?.(event);
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        setState("closed");
        window.clearInterval(heartbeat);
        if (!disposed) {
          retry += 1;
          reconnectTimer = window.setTimeout(connect, Math.min(15000, 1000 * retry));
        }
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      disposed = true;
      window.clearInterval(heartbeat);
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [enabled]);

  return { state, events, simulation };
}
