import { useCallback, useEffect, useRef, useState } from 'react';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'reconnecting' | 'replaced';

// Adapted from chess's useRoomConnection at 368e823.
export function useRoomConnection<TServer, TClient>(roomId: string | null, onMessage: (message: TServer) => void, onDisconnect: () => void) {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const socket = useRef<WebSocket | null>(null);
  const reconnect = useRef<() => void>(() => {});
  const messageRef = useRef(onMessage);
  const disconnectRef = useRef(onDisconnect);
  messageRef.current = onMessage;
  disconnectRef.current = onDisconnect;
  useEffect(() => {
    if (!roomId) { setStatus('idle'); return; }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    let attempts = 0;
    const storageKey = `pong-seat:${roomId}`;
    let seatToken: string | null = null;
    try { seatToken = sessionStorage.getItem(storageKey); } catch { /* Keep token in memory. */ }
    const connect = () => {
      if (stopped) return;
      setStatus(attempts++ ? 'reconnecting' : 'connecting');
      let ws: WebSocket;
      try { ws = new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}/api/rooms/${encodeURIComponent(roomId)}/ws`); }
      catch { retry(); return; }
      socket.current = ws;
      ws.addEventListener('open', () => { if (!stopped) { delay = 1000; setStatus('connected'); ws.send(JSON.stringify({ type: 'join', ...(seatToken ? { seatToken } : {}) })); } });
      ws.addEventListener('message', event => {
        if (stopped) return;
        try { const message = JSON.parse(event.data) as TServer & { type?: string; seatToken?: string }; if (message.type === 'welcome' && typeof message.seatToken === 'string') { seatToken = message.seatToken; try { sessionStorage.setItem(storageKey, seatToken); } catch { /* Keep token in memory. */ } } messageRef.current(message); } catch { /* Ignore malformed messages. */ }
      });
      ws.addEventListener('error', () => ws.close());
      ws.addEventListener('close', event => { if (!stopped) { socket.current = null; disconnectRef.current(); if (event.code === 4001) setStatus('replaced'); else retry(); } });
    };
    const retry = () => {
      setStatus('disconnected');
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30000);
    };
    reconnect.current = connect;
    connect();
    return () => { reconnect.current = () => {}; stopped = true; clearTimeout(timer); socket.current?.close(1000); socket.current = null; };
  }, [roomId]);
  const send = useCallback((message: TClient) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  }, []);
  const takeSeatBack = useCallback(() => { if (status === 'replaced') reconnect.current(); }, [status]);
  return { status, send, takeSeatBack };
}
