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
async function connect(room: RoomDO) {
  await room.fetch(new Request('https://example.com/', { headers: { Upgrade: 'websocket' } }));
  const pair = pairs.at(-1)!; pair[1].message({ type: 'join' });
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

