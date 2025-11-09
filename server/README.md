# Signaling Server (Express + Socket.IO)

This server is only a signaling relay for WebRTC: it does NOT persist file bodies. It may store minimal logs/metadata in MongoDB.

Environment (.env):

- PORT (default 4000)
- USE_HTTPS (true/false) - if true, provide SSL_KEY & SSL_CERT
- SSL_KEY, SSL_CERT - paths to TLS files
- MONGO_URI - optional MongoDB connection string
- CLIENT_ORIGIN - allowed client origin (for CORS)
- TURN_URL / TURN_USERNAME / TURN_PASSWORD - for client TURN hints (optional)

API:

- POST /room/create  -> { roomId }
- GET /health -> { ok: true }

Socket events (via socket.io):

- join { roomId, clientType }  -> server joins socket to room and emits 'room-status'
- signal { roomId, to, payload } -> relay SDP/ICE to `to` or broadcast to room
- leave { roomId } -> leave room
- room-status event emitted with { roomId, participants }
- log { ... } -> optional metadata log storage

Deployment:

- Run behind HTTPS/WSS in production. You can enable USE_HTTPS and provide cert paths, or terminate TLS at reverse proxy.
- For large production traffic, make sure sticky sessions or adapter (socket.io-redis) are used.

Coturn (TURN) guidance is included in the top-level README.
