import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

import worker from '../src/worker';

describe('Worker routing', () => {
  it('forwards non-API requests to assets', async () => {
    const request = new Request('https://pong.progamestore.online/room/example');
    const fetch = vi.fn(async () => new Response('asset'));
    const response = await worker.fetch(request, { ASSETS: { fetch } } as never);
    expect(fetch).toHaveBeenCalledWith(request);
    expect(await response.text()).toBe('asset');
  });

  it('keeps unknown API requests out of assets', async () => {
    const fetch = vi.fn();
    const response = await worker.fetch(new Request('https://pong.progamestore.online/api/missing'), { ASSETS: { fetch } } as never);
    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('retains the room creation API', async () => {
    const fetch = vi.fn();
    const response = await worker.fetch(new Request('https://pong.progamestore.online/api/rooms/new', { method: 'POST' }), { ASSETS: { fetch } } as never);
    expect(response.status).toBe(200);
    expect((await response.json()).roomId).toMatch(/^[a-z0-9]{8}$/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
