import { DurableObject } from 'cloudflare:workers';

const ID_RE = /^[a-z0-9]{6,12}$/;

function randomId(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

interface Peer {
  ws: WebSocket;
  id: string;
  role: 'p1' | 'p2' | 'spectator';
}

export class RoomDO extends DurableObject {
  peers: Peer[] = [];
  nextPeerId = 1;
  seats: Record<string, { hash: string; disconnectedAt: number | null }> = {};
  joining: Promise<void> = Promise.resolve();

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = pair;
    server.accept();
    let joined = false, closed = false;
    server.addEventListener('message', e => {
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(e.data as string); } catch { return; }
      if (!joined) {
        if (msg.type !== 'join') return;
        joined = true;
        this.joining = this.joining.then(async () => { if (!closed) await this.join(server, typeof msg.seatToken === 'string' ? msg.seatToken : undefined, () => closed); });
        return;
      }
      const peer = this.peers.find(p => p.ws === server);
      if (peer && peer.role !== 'spectator' && msg.type === 'update') this.broadcast({ ...msg, from: peer.id, role: peer.role }, server);
    });
    const remove = () => { closed = true; this.removePeer(server); };
    server.addEventListener('close', remove);
    server.addEventListener('error', remove);
    return new Response(null, { status: 101, webSocket: client });
  }

  async join(ws: WebSocket, token: string | undefined, isClosed: () => boolean): Promise<void> {
    const live = new Set(this.peers.map(p => p.role));
    const role = (['p1', 'p2'] as const).find(r => !live.has(r) && (!this.seats[r] || (this.seats[r].disconnectedAt !== null && Date.now() - this.seats[r].disconnectedAt! >= 60000))) ?? 'spectator';
    let seatToken: string | undefined;
    if (role !== 'spectator') {
      seatToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seatToken));
      if (isClosed()) return;
      this.seats[role] = { hash: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''), disconnectedAt: null };
    }
    if (isClosed()) return;
    const peerId = `p${this.nextPeerId++}`;
    this.peers.push({ ws, id: peerId, role });
    this.send(ws, { type: 'welcome', peerId, role, peers: this.peers.filter(p => p.role !== 'spectator').map(p => p.id), ...(seatToken ? { seatToken } : {}) });
    this.broadcast({ type: 'peer_joined', peerId, role }, ws);
  }

  removePeer(ws: WebSocket): void {
    const peer = this.peers.find(p => p.ws === ws);
    this.peers = this.peers.filter(p => p.ws !== ws);
    if (peer) {
      if (peer.role !== 'spectator' && this.seats[peer.role]) this.seats[peer.role].disconnectedAt = Date.now();
      this.broadcast({ type: 'peer_left', peerId: peer.id, role: peer.role });
    }
  }
  send(ws: WebSocket, msg: Record<string, unknown>): void { try { ws.send(JSON.stringify(msg)); } catch { /* closed */ } }
  broadcast(msg: Record<string, unknown>, except?: WebSocket): void { for (const p of this.peers) if (p.ws !== except) this.send(p.ws, msg); }
}

interface Env {
  ROOM: DurableObjectNamespace;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);

    const corsHeaders: Record<string, string> = {
      'Access-Control-Allow-Origin': req.headers.get('Origin') || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });

    if (url.pathname === '/api/rooms/new') {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
      return Response.json({ roomId: randomId() }, { headers: corsHeaders });
    }

    const wsMatch = url.pathname.match(/^\/api\/rooms\/([a-z0-9-]+)\/ws$/);
    if (wsMatch) {
      const id = wsMatch[1];
      if (!ID_RE.test(id)) return new Response('Invalid room id', { status: 400 });
      const doId = env.ROOM.idFromName(id);
      const obj = env.ROOM.get(doId);
      return obj.fetch(req);
    }

    return new Response('Not found', { status: 404 });
  },
};
