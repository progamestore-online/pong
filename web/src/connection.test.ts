// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useRoomConnection } from './useRoomConnection';
import { paddleFromPointer } from './App';

class FakeSocket extends EventTarget {
  static OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = 0;
  send = vi.fn();
  close = vi.fn(() => { this.readyState = 3; this.dispatchEvent(new Event('close')); });
  constructor(public url: string) { super(); FakeSocket.instances.push(this); }
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
}
beforeEach(() => { vi.useFakeTimers(); FakeSocket.instances = []; vi.stubGlobal('WebSocket', FakeSocket); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('room connection', () => {
  it('connects, delivers messages, and retries a dropped connection', () => {
    const onMessage = vi.fn(), onDisconnect = vi.fn();
    const { result, unmount } = renderHook(() => useRoomConnection('abc12345', onMessage, onDisconnect));
    expect(result.current.status).toBe('connecting');
    const first = FakeSocket.instances[0];
    expect(first.url).toContain('/api/rooms/abc12345/ws');
    act(() => first.open());
    expect(result.current.status).toBe('connected');
    act(() => first.dispatchEvent(new MessageEvent('message', { data: '{"type":"welcome"}' })));
    expect(onMessage).toHaveBeenCalledWith({ type: 'welcome' });
    act(() => result.current.send({ type: 'update' }));
    expect(first.send).toHaveBeenCalledWith('{"type":"update"}');
    act(() => first.close());
    expect(result.current.status).toBe('disconnected');
    expect(onDisconnect).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.status).toBe('reconnecting');
    act(() => FakeSocket.instances[1].open());
    expect(result.current.status).toBe('connected');
    unmount();
    act(() => vi.advanceTimersByTime(30000));
    expect(FakeSocket.instances).toHaveLength(2);
  });
  it('backs off failed attempts', () => {
    renderHook(() => useRoomConnection('abc12345', vi.fn(), vi.fn()));
    act(() => FakeSocket.instances[0].close());
    act(() => vi.advanceTimersByTime(1000));
    act(() => FakeSocket.instances[1].close());
    act(() => vi.advanceTimersByTime(1999));
    expect(FakeSocket.instances).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeSocket.instances).toHaveLength(3);
  });
});
it('maps phone touch coordinates to the court and clamps at both edges', () => {
  expect(paddleFromPointer(100, 100, 200)).toBe(0);
  expect(paddleFromPointer(200, 100, 200)).toBe(160);
  expect(paddleFromPointer(300, 100, 200)).toBe(320);
});

it('does not reconnect when the socket is replaced', () => {
  renderHook(() => useRoomConnection('abc12345', vi.fn(), vi.fn()));
  act(() => FakeSocket.instances[0].open());
  act(() => FakeSocket.instances[0].dispatchEvent(new CloseEvent('close', { code: 4001 })));
  act(() => vi.advanceTimersByTime(30000));
  expect(FakeSocket.instances).toHaveLength(1);
});

it('takes a replaced seat back using its saved token', () => {
  sessionStorage.setItem('pong-seat:abc12345', 'saved-token');
  const { result } = renderHook(() => useRoomConnection('abc12345', vi.fn(), vi.fn()));
  act(() => FakeSocket.instances[0].open());
  act(() => FakeSocket.instances[0].dispatchEvent(new CloseEvent('close', { code: 4001 })));
  act(() => result.current.takeSeatBack());
  expect(FakeSocket.instances).toHaveLength(2);
  act(() => FakeSocket.instances[1].open());
  expect(FakeSocket.instances[1].send).toHaveBeenCalledWith(JSON.stringify({ type: 'join', seatToken: 'saved-token' }));
  sessionStorage.clear();
});
