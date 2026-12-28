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
  match: Record<string, unknown> | undefined;
  matchId = 0;
  ready: Promise<void>;
  writes: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx = this.ctx;
    this.ready = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<{ seats: typeof this.seats; match?: Record<string, unknown>; matchId?: number }>('room');
      if (saved) {
        this.seats = saved.seats;
        for (const seat of Object.values(this.seats)) if (seat.disconnectedAt === null) seat.disconnectedAt = Date.now();
        this.match = saved.match;
        this.matchId = saved.matchId ?? 0;
        await ctx.storage.put('room', { seats: this.seats, match: this.match, matchId: this.matchId });
      }
    });
  }
  persist(): void {
    const snapshot = structuredClone({ seats: this.seats, matchId: this.matchId, match: this.match && { type: 'update', role: 'p1', scores: this.match.scores, winner: this.match.winner } });
    this.writes = this.writes.then(() => this.ctx.storage.put('room', snapshot));
  }

  async fetch(req: Request): Promise<Response> {
    await this.ready;
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = pair;
    server.accept();
    let joined = false, closed = false;
    const enqueueJoin = (token?: string) => {
      if (joined || closed) return;
      joined = true;
      clearTimeout(legacyTimer);
      this.joining = this.joining.then(async () => { if (!closed) await this.join(server, token, () => closed); }).catch(() => { try { server.close(1011, 'join failed'); } catch { /* closed */ } });
    };
    const legacyTimer = setTimeout(() => enqueueJoin(), 500);
    server.addEventListener('message', e => {
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(e.data as string); } catch { return; }
      if (!joined) {
        if (msg.type !== 'join') return;
        enqueueJoin(typeof msg.seatToken === 'string' ? msg.seatToken : undefined);
        return;
      }
      const peer = this.peers.find(p => p.ws === server);
      if (peer && peer.role !== 'spectator' && msg.type === 'play_again') { if (this.match?.winner) this.resetMatch(); return; }
      if (peer && peer.role !== 'spectator' && msg.type === 'update') {
        if (peer.role === 'p1' && (msg.matchId ?? 0) !== this.matchId) return;
        const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
        const ball = msg.ball as Record<string, unknown> | null;
        const update = { type: 'update', from: peer.id, role: peer.role, matchId: this.matchId,
          ...(finite(msg.paddleY) && msg.paddleY >= 0 && msg.paddleY <= 320 ? { paddleY: msg.paddleY } : {}),
          ...(peer.role === 'p1' && ball && typeof ball === 'object' && finite(ball.x) && finite(ball.y) ? { ball: { x: ball.x, y: ball.y } } : {}),
          ...(peer.role === 'p1' && Array.isArray(msg.scores) && msg.scores.length === 2 && msg.scores.every(v => Number.isInteger(v) && v >= 0 && v <= 11) ? { scores: msg.scores } : {}),
          ...(peer.role === 'p1' && (msg.winner === 'P1' || msg.winner === 'P2') ? { winner: msg.winner } : {}) };
        if (peer.role === 'p1') {
          const previous = JSON.stringify([this.match?.scores, this.match?.winner]);
          this.match = { ...this.match, ...update };
          if (previous !== JSON.stringify([this.match.scores, this.match.winner])) this.persist();
        }
        this.broadcast(update, server);
      }
    });
    const remove = () => { closed = true; clearTimeout(legacyTimer); this.removePeer(server); };
    server.addEventListener('close', remove);
    server.addEventListener('error', remove);
    return new Response(null, { status: 101, webSocket: client });
  }

  async join(ws: WebSocket, token: string | undefined, isClosed: () => boolean): Promise<void> {
    const live = new Set(this.peers.map(p => p.role));
    const hashToken = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), b => b.toString(16).padStart(2, '0')).join('');
    const hash = token && /^[0-9a-f]{64}$/.test(token) ? await hashToken(token) : undefined;
    if (isClosed()) return;
    const returning = (['p1', 'p2'] as const).find(r => hash !== undefined && this.seats[r]?.hash === hash && (this.seats[r].disconnectedAt === null || Date.now() - this.seats[r].disconnectedAt! < 60000));
    const role = returning ?? (['p1', 'p2'] as const).find(r => !live.has(r) && (!this.seats[r] || (this.seats[r].disconnectedAt !== null && Date.now() - this.seats[r].disconnectedAt! >= 60000))) ?? 'spectator';
    let seatToken: string | undefined, replacedPeerId: string | undefined;
    if (role !== 'spectator') {
      if (!returning && this.seats[role]) this.resetMatch();
      seatToken = returning ? token : Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
      const digest = await hashToken(seatToken!);
      if (isClosed()) return;
      const old = this.peers.find(p => p.role === role);
      if (old) { replacedPeerId = old.id; this.peers = this.peers.filter(p => p !== old); try { old.ws.close(4001, 'replaced'); } catch { /* closed */ } }
      this.seats[role] = { hash: digest, disconnectedAt: null };
      this.persist();
    }
    if (isClosed()) return;
    const peerId = `p${this.nextPeerId++}`;
    this.peers.push({ ws, id: peerId, role });
    this.send(ws, { type: 'welcome', matchId: this.matchId, peerId, role, peers: this.peers.filter(p => p.role !== 'spectator').map(p => p.id), ...(seatToken ? { seatToken } : {}) });
    if (this.match) this.send(ws, { ...this.match, matchId: this.matchId });
    this.broadcast({ type: 'peer_joined', peerId, role, ...(replacedPeerId ? { replacedPeerId } : {}) }, ws);
  }

  resetMatch(): void {
    this.matchId++;
    this.match = { type: 'update', role: 'p1', ball: { x: 300, y: 200 }, scores: [0, 0] };
    this.persist();
    this.broadcast({ type: 'reset', matchId: this.matchId });
  }

  removePeer(ws: WebSocket): void {
    const peer = this.peers.find(p => p.ws === ws);
    this.peers = this.peers.filter(p => p.ws !== ws);
    if (peer) {
      if (peer.role !== 'spectator' && this.seats[peer.role]) { this.seats[peer.role].disconnectedAt = Date.now(); this.persist(); }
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
