import { useCallback, useEffect, useRef, useState } from 'react';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'reconnecting';

// Adapted from chess's useRoomConnection at 368e823.
export function useRoomConnection<TServer, TClient>(roomId: string | null, onMessage: (message: TServer) => void, onDisconnect: () => void) {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const socket = useRef<WebSocket | null>(null);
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
    const connect = () => {
      if (stopped) return;
      setStatus(attempts++ ? 'reconnecting' : 'connecting');
      let ws: WebSocket;
      try { ws = new WebSocket(`${window.location.origin.replace(/^http/, 'ws')}/api/rooms/${encodeURIComponent(roomId)}/ws`); }
      catch { retry(); return; }
      socket.current = ws;
      ws.addEventListener('open', () => { if (!stopped) { delay = 1000; setStatus('connected'); ws.send(JSON.stringify({ type: 'join' })); } });
      ws.addEventListener('message', event => {
        if (stopped) return;
        try { messageRef.current(JSON.parse(event.data) as TServer); } catch { /* Ignore malformed messages. */ }
      });
      ws.addEventListener('error', () => ws.close());
      ws.addEventListener('close', () => { if (!stopped) { socket.current = null; disconnectRef.current(); retry(); } });
    };
    const retry = () => {
      setStatus('disconnected');
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30000);
    };
    connect();
    return () => { stopped = true; clearTimeout(timer); socket.current?.close(1000); socket.current = null; };
  }, [roomId]);
  const send = useCallback((message: TClient) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  }, []);
  return { status, send };
}
