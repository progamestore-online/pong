# Pong

A two-player Pong game on Pro Game Store. Create a room and share the invite link, or join with its room code. The first connected player controls the left paddle; the second controls the right. Drag on the court or use the arrow keys or W/S. First to 11 wins. Play pauses while an opponent is absent, and the client retries a dropped connection automatically.

## Development

Install Node.js 22+ and pnpm 10, then run `pnpm install` and `pnpm dev`. The room API and WebSocket endpoint are supplied by the Worker; a local Vite server needs an API proxy or a deployed room server for multiplayer. Run `pnpm typecheck`, `pnpm test`, and `pnpm build` to check changes.
