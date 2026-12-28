import { afterEach, expect, it, vi } from 'vitest';
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
import { RoomDO } from '../src/worker';
class Socket extends EventTarget {
  peer!: Socket; messages: any[] = [];
  accept() {} send(data: string) { this.peer.messages.push(JSON.parse(data)); }
  message(data: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }
  close() { this.dispatchEvent(new Event('close')); }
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
