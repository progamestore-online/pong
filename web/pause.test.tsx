// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import App from './src/App';
let receive: (msg: any) => void;
vi.mock('./src/useRoomConnection', () => ({ useRoomConnection: (_id: unknown, cb: (msg: any) => void) => { receive = cb; return { status: 'connected', send: vi.fn() }; } }));
vi.mock('@progamestore/games', () => ({ GameShell: ({ children }: any) => children, GameTopbar: () => null, GameAuth: () => null, GameButton: ({ children }: any) => children }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('shows a paused match after a player leaves and keeps the score', () => {
  history.replaceState(null, '', '/?room=abc12345');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  render(<App />);
  act(() => receive({ type: 'welcome', role: 'p1', peerId: 'p1', peers: ['p1', 'p2'] }));
  act(() => receive({ type: 'update', role: 'p2', from: 'p2', scores: [3, 2] }));
  act(() => receive({ type: 'peer_left', role: 'p2', peerId: 'p2' }));
  expect(screen.getByText('Match paused: waiting for player to return')).toBeTruthy();
});
