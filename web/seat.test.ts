import { afterEach, expect, it, vi } from 'vitest';
vi.mock('cloudflare:workers', () => ({ DurableObject: class { ctx: any; constructor(ctx?: any) { this.ctx = ctx ?? { storage: { get: async () => undefined, put: async () => {} }, blockConcurrencyWhile: (fn: any) => fn() }; } } }));
import { RoomDO } from '../src/worker';
class Socket extends EventTarget {
  peer!: Socket; messages: any[] = [];
  accept() {} send(data: string) { this.peer.messages.push(JSON.parse(data)); }
  message(data: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
  close(_code?: number, _reason?: string) { this.dispatchEvent(new Event('close')); }
}
const pairs: Pair[] = [];
class Pair { 0 = new Socket(); 1 = new Socket(); *[Symbol.iterator]() { yield this[0]; yield this[1]; } constructor() { this[0].peer = this[1]; this[1].peer = this[0]; pairs.push(this); } }
async function connect(room: RoomDO, token?: string) {
  await room.fetch(new Request('https://example.com/', { headers: { Upgrade: 'websocket' } }));
  const pair = pairs.at(-1)!; pair[1].message({ type: 'join', ...(token ? { seatToken: token } : {}) });
  await vi.waitFor(() => expect(pair[0].messages.some(m => m.type === 'welcome')).toBe(true)); return pair;
}
afterEach(() => { vi.unstubAllGlobals(); pairs.length = 0; });
it('seats two players and relays their updates to spectators, ignoring spectator updates', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO(); const a = await connect(room), b = await connect(room), c = await connect(room);
  expect(a[0].messages.find(m => m.type === 'welcome').role).toBe('p1');
  expect(b[0].messages.find(m => m.type === 'welcome').role).toBe('p2');
  expect(c[0].messages.find(m => m.type === 'welcome').role).toBe('spectator');
  a[1].message({ type: 'update', ball: { x: 42, y: 20 } });
  expect(c[0].messages).toContainEqual(expect.objectContaining({ type: 'update', ball: { x: 42, y: 20 } }));
  const count = a[0].messages.length; c[1].message({ type: 'update', paddleY: 33 }); expect(a[0].messages).toHaveLength(count);
});


it('reserves a dropped seat for 60 seconds and then issues a new token', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const now = vi.spyOn(Date, 'now').mockReturnValue(100000);
  const room = new RoomDO(); const a = await connect(room); await connect(room);
  const token = a[0].messages.find(m => m.type === 'welcome').seatToken;
  expect(token).toEqual(expect.any(String)); a[1].close();
  now.mockReturnValue(159999); expect((await connect(room))[0].messages.find(m => m.type === 'welcome').role).toBe('spectator');
  now.mockReturnValue(160000); const next = await connect(room);
  expect(next[0].messages.find(m => m.type === 'welcome').role).toBe('p1');
  expect(next[0].messages.find(m => m.type === 'welcome').seatToken).not.toBe(token);
  now.mockRestore();
});

it('reclaims the original seat and replaces a still-open socket', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO(); const a = await connect(room); const b = await connect(room);
  const token = a[0].messages.find(m => m.type === 'welcome').seatToken;
  const close = vi.spyOn(a[1], 'close');
  const returned = await connect(room, token);
  expect(returned[0].messages.find(m => m.type === 'welcome').role).toBe('p1');
  expect(close).toHaveBeenCalledWith(4001, 'replaced');
  expect(b[0].messages.filter(m => m.type === 'peer_left')).toHaveLength(0);
  a[1].dispatchEvent(new Event('close'));
  expect(b[0].messages.filter(m => m.type === 'peer_left')).toHaveLength(0);
});

it('returns a dropped player to their seat and does not expose their token', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO(); const a = await connect(room); const b = await connect(room);
  const token = a[0].messages.find(m => m.type === 'welcome').seatToken;
  a[1].message({ type: 'update', scores: [3, 2] }); a[1].close();
  const visitor = await connect(room);
  expect(visitor[0].messages.find(m => m.type === 'welcome').role).toBe('spectator');
  const returned = await connect(room, token);
  expect(returned[0].messages.find(m => m.type === 'welcome').role).toBe('p1');
  expect(returned[0].messages).toContainEqual(expect.objectContaining({ type: 'update', scores: [3, 2] }));
  expect(JSON.stringify(b[0].messages)).not.toContain(token);
  expect(JSON.stringify(visitor[0].messages)).not.toContain(token);
});

it('resets the match for everyone when a player requests a rematch', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO(); const a = await connect(room), b = await connect(room), c = await connect(room);
  a[1].message({ type: 'update', scores: [11, 2], winner: 'P1' });
  b[1].message({ type: 'play_again' });
  for (const socket of [a, b, c]) expect(socket[0].messages).toContainEqual(expect.objectContaining({ type: 'reset' }));
  expect(room.match).toEqual(expect.objectContaining({ scores: [0, 0] }));
});

it('restores scores and reserves connected seats after a room restart', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const data = new Map<string, any>();
  const ctx = { storage: { get: async (key: string) => structuredClone(data.get(key)), put: async (key: string, value: any) => { data.set(key, structuredClone(value)); } }, blockConcurrencyWhile: (fn: () => Promise<void>) => fn() };
  const room = new RoomDO(ctx as never, {} as never); const a = await connect(room); await connect(room);
  const token = a[0].messages.find(m => m.type === 'welcome').seatToken;
  a[1].message({ type: 'update', scores: [11, 2], winner: 'P1' });
  await vi.waitFor(() => expect(data.size).toBeGreaterThan(0));
  await new Promise(resolve => setTimeout(resolve, 20));
  const restarted = new RoomDO(ctx as never, {} as never);
  const visitor = await connect(restarted);
  expect(visitor[0].messages.find(m => m.type === 'welcome').role).toBe('spectator');
  const returned = await connect(restarted, token);
  expect(returned[0].messages.find(m => m.type === 'welcome').role).toBe('p1');
  expect(returned[0].messages).toContainEqual(expect.objectContaining({ scores: [11, 2], winner: 'P1' }));
});

it('drops invalid game values while relaying valid fields', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO(); const a = await connect(room), b = await connect(room);
  a[1].message({ type: 'update', paddleY: 321, ball: { x: 'bad', y: 1 }, scores: [12, 1], winner: 'P3' });
  const invalid = b[0].messages.at(-1);
  expect(invalid).not.toHaveProperty('paddleY'); expect(invalid).not.toHaveProperty('ball'); expect(invalid).not.toHaveProperty('scores'); expect(invalid).not.toHaveProperty('winner');
  a[1].message({ type: 'update', paddleY: 320, ball: { x: -1, y: 2 }, scores: [11, 0], winner: 'P1' });
  expect(b[0].messages.at(-1)).toEqual(expect.objectContaining({ paddleY: 320, ball: { x: -1, y: 2 }, scores: [11, 0], winner: 'P1' }));
});

it('seats legacy clients and recovers after a join failure', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO();
  const original = room.join.bind(room);
  vi.spyOn(room, 'join').mockRejectedValueOnce(new Error('join failed')).mockImplementation(original);
  await room.fetch(new Request('https://example.com/', { headers: { Upgrade: 'websocket' } }));
  const failed = pairs.at(-1)!; const close = vi.spyOn(failed[1], 'close'); failed[1].message({ type: 'join' });
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  await room.fetch(new Request('https://example.com/', { headers: { Upgrade: 'websocket' } }));
  const legacy = pairs.at(-1)!;
  await vi.waitFor(() => expect(legacy[0].messages).toContainEqual(expect.objectContaining({ type: 'welcome', role: 'p1' })), { timeout: 1500 });
});

it('rejects stale updates after a rematch and ignores rematch requests before a winner', async () => {
  vi.stubGlobal('WebSocketPair', Pair);
  const NativeResponse = Response;
  vi.stubGlobal('Response', class extends NativeResponse { constructor(body: BodyInit | null, init: ResponseInit) { super(body, { ...init, status: 200 }); } });
  const room = new RoomDO(); const a = await connect(room), b = await connect(room), c = await connect(room);
  const matchId = a[0].messages.find(m => m.type === 'welcome').matchId;
  expect(matchId).toEqual(expect.any(Number));
  a[1].message({ type: 'update', matchId, scores: [3, 2] });
  b[1].message({ type: 'play_again' });
  expect(b[0].messages.filter(m => m.type === 'reset')).toHaveLength(0);
  expect(room.match).toEqual(expect.objectContaining({ scores: [3, 2] }));
  a[1].message({ type: 'update', matchId, scores: [11, 2], winner: 'P1' });
  b[1].message({ type: 'play_again' });
  const reset = b[0].messages.find(m => m.type === 'reset');
  expect(reset.matchId).toBe(matchId + 1);
  const count = c[0].messages.length;
  a[1].message({ type: 'update', matchId, scores: [11, 2], winner: 'P1' });
  expect(c[0].messages).toHaveLength(count);
  expect(room.match).toEqual(expect.objectContaining({ scores: [0, 0] }));
  expect(room.match).not.toHaveProperty('winner');
  a[1].message({ type: 'update', matchId: reset.matchId, scores: [0, 0], ball: { x: 300, y: 200 } });
  expect(c[0].messages.at(-1)).toEqual(expect.objectContaining({ type: 'update', matchId: reset.matchId, scores: [0, 0] }));
});
