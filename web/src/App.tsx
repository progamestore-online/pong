import { useState, useEffect, useRef } from 'react';
import type { PointerEvent } from 'react';
import { GameShell, GameTopbar, GameAuth, GameButton } from '@progamestore/games';
import { useRoomConnection } from './useRoomConnection';
import './style.css';

const W = 600, H = 400, PADDLE_H = 80, PADDLE_W = 12, BALL_R = 8, PADDLE_SPEED = 6;
const WIN_SCORE = 11;
type Role = 'p1' | 'p2' | 'spectator';
type ServerMsg =
  | { type: 'reset'; matchId: number }
  | { type: 'welcome'; matchId: number; peerId: string; peers: string[]; role: Role }
  | { type: 'peer_joined' | 'peer_left'; peerId: string; role: Role; replacedPeerId?: string }
  | { type: 'update'; matchId: number; from: string; role: Role; paddleY?: number; ball?: { x: number; y: number }; scores?: [number, number]; winner?: string };
type ClientMsg = { type: 'play_again' } | { type: 'update'; matchId: number; paddleY?: number; ball?: { x: number; y: number }; scores?: [number, number]; winner?: string };
export const paddleFromPointer = (y: number, top: number, height: number) => Math.max(0, Math.min(H - PADDLE_H, (y - top) / height * H - PADDLE_H / 2));

export default function App() {
  const [roomId, setRoomId] = useState<string | null>(() => new URLSearchParams(location.search).get('room'));
  const [peers, setPeers] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [finished, setFinished] = useState(false);
  const [playerRole, setPlayerRole] = useState<Role>('spectator');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const self = useRef('');
  const role = useRef<Role>('spectator');
  const peersRef = useRef<string[]>([]);
  const hasPlayed = useRef(false);
  const matchId = useRef<number | null>(null);
  const stateRef = useRef({ myPaddle: 160, opPaddle: 160, ball: { x: 300, y: 200 }, ballV: { x: 4, y: 3 }, scores: [0, 0] as [number, number], isP1: false, keysDown: new Set<string>(), winner: '' });
  const resetState = () => { const s = stateRef.current; s.ball = { x: 300, y: 200 }; s.ballV = { x: 4, y: 3 }; s.scores = [0, 0]; s.winner = ''; setFinished(false); };
  const updatePeers = (list: string[]) => { if (list.length === 2) hasPlayed.current = true; peersRef.current = list; setPeers(list); stateRef.current.isP1 = role.current === 'p1'; };
  const room = useRoomConnection<ServerMsg, ClientMsg>(roomId, msg => {
    if (msg.type === 'welcome') { if (matchId.current !== null && matchId.current !== msg.matchId) resetState(); matchId.current = msg.matchId; self.current = msg.peerId; role.current = msg.role; setPlayerRole(msg.role); updatePeers(msg.peers); }
    else if (msg.type === 'peer_joined' && msg.role !== 'spectator') updatePeers([...peersRef.current.filter(id => id !== msg.peerId && id !== msg.replacedPeerId), msg.peerId]);
    else if (msg.type === 'peer_left' && msg.role !== 'spectator') updatePeers(peersRef.current.filter(id => id !== msg.peerId));
    else if (msg.type === 'reset') { matchId.current = msg.matchId; resetState(); }
    else if (msg.type === 'update') {
      const s = stateRef.current;
      if (msg.paddleY !== undefined && msg.role !== role.current) { if (role.current === 'spectator') { if (msg.role === 'p1') s.opPaddle = msg.paddleY; else s.myPaddle = msg.paddleY; } else s.opPaddle = msg.paddleY; }
      if (msg.ball) s.ball = msg.ball;
      if (msg.scores) s.scores = msg.scores;
      if (msg.winner) { s.winner = msg.winner; setFinished(true); }
    }
  }, () => { updatePeers([]); });
  const { send, status } = room;
  useEffect(() => {
    if (!roomId || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const s = stateRef.current;
    let animId = 0, sendTimer = 0;
    const keyDown = (e: KeyboardEvent) => { if (['ArrowUp','ArrowDown','w','s'].includes(e.key)) { e.preventDefault(); s.keysDown.add(e.key); } };
    const keyUp = (e: KeyboardEvent) => { s.keysDown.delete(e.key); };
    const clearKeys = () => s.keysDown.clear();
    window.addEventListener('keydown', keyDown); window.addEventListener('keyup', keyUp); window.addEventListener('blur', clearKeys);
    function tick() {
      if (!ctx) return;
      if (role.current !== 'spectator' && (s.keysDown.has('ArrowUp') || s.keysDown.has('w'))) s.myPaddle = Math.max(0, s.myPaddle - PADDLE_SPEED);
      if (role.current !== 'spectator' && (s.keysDown.has('ArrowDown') || s.keysDown.has('s'))) s.myPaddle = Math.min(H - PADDLE_H, s.myPaddle + PADDLE_SPEED);
      if (s.isP1 && peersRef.current.length === 2 && !s.winner) {
        s.ball.x += s.ballV.x; s.ball.y += s.ballV.y;
        if (s.ball.y <= BALL_R || s.ball.y >= H - BALL_R) s.ballV.y = -s.ballV.y;
        if (s.ball.x <= PADDLE_W + BALL_R && s.ball.y >= s.myPaddle && s.ball.y <= s.myPaddle + PADDLE_H) { s.ballV.x = Math.abs(s.ballV.x) * 1.05; s.ball.x = PADDLE_W + BALL_R; }
        if (s.ball.x >= W - PADDLE_W - BALL_R && s.ball.y >= s.opPaddle && s.ball.y <= s.opPaddle + PADDLE_H) { s.ballV.x = -Math.abs(s.ballV.x) * 1.05; s.ball.x = W - PADDLE_W - BALL_R; }
        if (s.ball.x < 0) { s.scores[1]++; s.ball = { x: W / 2, y: H / 2 }; s.ballV = { x: 4, y: (Math.random() - 0.5) * 6 }; }
        if (s.ball.x > W) { s.scores[0]++; s.ball = { x: W / 2, y: H / 2 }; s.ballV = { x: -4, y: (Math.random() - 0.5) * 6 }; }
        if (s.scores[0] >= WIN_SCORE) { s.winner = 'P1'; setFinished(true); }
        if (s.scores[1] >= WIN_SCORE) { s.winner = 'P2'; setFinished(true); }
      }
      if (++sendTimer >= 3 && role.current !== 'spectator') {
        sendTimer = 0;
        const msg: ClientMsg = { type: 'update', matchId: matchId.current ?? 0, paddleY: s.myPaddle };
        if (s.isP1) { msg.ball = s.ball; msg.scores = s.scores; if (s.winner) msg.winner = s.winner; }
        send(msg);
      }
      const p1Y = s.isP1 ? s.myPaddle : s.opPaddle, p2Y = s.isP1 ? s.opPaddle : s.myPaddle;
      ctx.fillStyle = '#14111f'; ctx.fillRect(0, 0, W, H);
      ctx.setLineDash([8, 8]); ctx.strokeStyle = '#514660'; ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#a77bfa'; ctx.fillRect(0, p1Y, PADDLE_W, PADDLE_H); ctx.fillRect(W - PADDLE_W, p2Y, PADDLE_W, PADDLE_H);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.ball.x, s.ball.y, BALL_R, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#a99db8'; ctx.font = '48px Manrope, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(s.scores[0]), W / 2 - 60, 60); ctx.fillText(String(s.scores[1]), W / 2 + 60, 60);
      if (s.winner) { ctx.fillStyle = '#c9afff'; ctx.font = 'bold 36px Manrope, sans-serif'; ctx.fillText(role.current === 'spectator' ? (s.winner === 'P1' ? 'Player 1 wins' : 'Player 2 wins') : (s.winner === 'P1') === s.isP1 ? 'You Win!' : 'You Lose', W / 2, H / 2); }
      animId = requestAnimationFrame(tick);
    }
    animId = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(animId); window.removeEventListener('keydown', keyDown); window.removeEventListener('keyup', keyUp); window.removeEventListener('blur', clearKeys); };
  }, [roomId, send]);
  const join = (id: string) => { setError(''); history.replaceState(null, '', `?room=${encodeURIComponent(id)}`); setRoomId(id); };
  const create = async () => { try { const response = await fetch('/api/rooms/new', { method: 'POST' }); if (!response.ok) throw new Error(); const data = await response.json(); if (!data.roomId) throw new Error(); join(data.roomId); } catch { setError('Could not create a room. Please try again.'); } };
  const move = (e: PointerEvent<HTMLCanvasElement>) => { if (role.current !== 'spectator' && (e.buttons || e.pointerType === 'touch')) { const rect = e.currentTarget.getBoundingClientRect(); stateRef.current.myPaddle = paddleFromPointer(e.clientY, rect.top, rect.height); } };
  const copy = async () => { try { await navigator.clipboard.writeText(`${location.origin}${location.pathname}?room=${encodeURIComponent(roomId!)}`); setCopied(true); } catch { setError('Could not copy the link. Copy the address from your browser instead.'); } };
  const label = status === 'replaced' ? 'This game is open in another tab' : status === 'connected' ? 'Connected' : status === 'connecting' || status === 'idle' ? 'Connecting…' : status === 'reconnecting' ? 'Reconnecting…' : 'Disconnected — retrying shortly';
  return <GameShell topbar={<GameTopbar title="Pong" actions={<GameAuth />} />}>
    <main className="page">{!roomId ? <section className="card intro"><span className="eyebrow">PRO GAME STORE</span><h1>Pong</h1><p>Challenge a friend to a classic game.</p><GameButton size="lg" onClick={create}>Create Room</GameButton><JoinForm onJoin={join} /><p className="hint">Use arrow keys, W/S, or touch to move.</p></section> : <section className="game"><div className="game-header"><div><span className="eyebrow">ROOM {roomId}</span><h1>Pong</h1></div><span className="status" role="status">{label}</span></div>{status === 'connected' && peers.length < 2 && <div className="waiting"><span>{hasPlayed.current ? 'Match paused: waiting for player to return' : 'Waiting for an opponent'}</span><GameButton variant="secondary" size="sm" onClick={copy}>{copied ? 'Link copied' : 'Copy invite link'}</GameButton></div>}{finished && playerRole !== 'spectator' && status === 'connected' && <GameButton onClick={() => send({ type: 'play_again' })}>Play again</GameButton>}{status === 'replaced' && <GameButton onClick={room.takeSeatBack}>Take seat back</GameButton>}<canvas ref={canvasRef} width={W} height={H} aria-label="Pong court. Drag to move your paddle." onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }} onPointerMove={move} /><p className="hint">Drag on the court or use ↑ / ↓ or W / S. First to 11 wins.</p></section>}{error && <p className="error" role="alert">{error}</p>}</main>
  </GameShell>;
}
function JoinForm({ onJoin }: { onJoin: (id: string) => void }) {
  const [id, setId] = useState('');
  return <form className="join" onSubmit={e => { e.preventDefault(); if (/^[a-z0-9]{6,12}$/.test(id.trim())) onJoin(id.trim()); }}><label className="sr-only" htmlFor="room-code">Room code</label><input id="room-code" value={id} onChange={e => setId(e.target.value.toLowerCase())} placeholder="Room code" maxLength={12} /><GameButton variant="secondary" onClick={() => { if (/^[a-z0-9]{6,12}$/.test(id.trim())) onJoin(id.trim()); }}>Join</GameButton></form>;
}
