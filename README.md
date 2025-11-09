# File Sharing App — P2P over WebRTC (MERN signaling)

This repository contains:

- `server/` — Node.js + Express + Socket.IO signaling server (minimal metadata logging in MongoDB)
- `client/` — React (Vite) + Tailwind UI for sender/receiver with WebRTC DataChannel file transfer

Design goals:
- Files are sent peer-to-peer via WebRTC DataChannel and are NOT stored on the server.
- The server is only a signaling relay and minimal metadata logger.
- Support chunked transfers, ack/resume, optional per-chunk AES-GCM encryption (password-derived), and TURN fallback.

Quickstart (development)

1) Start server

- cd server
- copy `.env.example` to `.env` and edit as needed
- npm install
- npm run dev

2) Start client

- cd client
- copy `.env.example` to `.env` and edit VITE_SIGNALING_SERVER to point to server (e.g. http://localhost:4000)
- npm install
- npm run dev

Open two browser windows (or separate devices) and create/join the same room id. Choose one as sender and the other as receiver.

Security notes

- Run signaling behind HTTPS/WSS in production.
- For TURN fallback in NAT-restricted networks, deploy a Coturn server and set VITE_TURN_URL / VITE_TURN_USERNAME / VITE_TURN_PASSWORD in client env.
- If E2EE is enabled (password), keys are derived via PBKDF2 and used to AES-GCM encrypt per-chunk; the server never sees the password, only metadata.

Coturn (TURN) quick guide

1. Install coturn on a VPS.
2. Configure `/etc/turnserver.conf` with listening-port, realm, user credentials or TURN REST API.
3. Open UDP/TCP ports 3478 and the relay ports (e.g., 49152-65535) in firewall.
4. Use TURN credentials in client `.env` as VITE_TURN_URL=turn:your.domain:3478 and VITE_TURN_USERNAME / VITE_TURN_PASSWORD.

Production notes

- Use a reverse proxy (NGINX) with TLS termination and forwarding to the Node server.
- For horizontal scaling of Socket.IO, use a Redis adapter (socket.io-redis) so signaling works across multiple instances.

References

- WebRTC DataChannel binary messaging
- AES-GCM + PBKDF2 (Web Crypto API)

