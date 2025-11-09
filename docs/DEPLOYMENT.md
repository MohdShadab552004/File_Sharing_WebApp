# Deployment & Production Guide

This document outlines recommended production deployment steps.

1) TLS / HTTPS
- Run the Node signaling server behind an HTTPS reverse proxy (NGINX, Traefik) or enable USE_HTTPS with valid cert paths.
- Make sure client uses WSS to connect to Socket.IO.

2) Coturn (TURN) for NAT traversal
- Install coturn on a VM that has a public IP.
- Basic install (Ubuntu):
  - sudo apt update && sudo apt install coturn
  - Edit `/etc/turnserver.conf` and set:
    - listening-port=3478
    - fingerprint
    - use-auth-secret (or static user)
    - realm=your.domain
    - external-ip=YOUR_PUBLIC_IP/PRIVATE_IP
    - min-port and max-port relay range
  - Start coturn as a service: sudo systemctl enable --now coturn
- Test with `trickle-ice` or browser client.

3) Socket.IO scaling
- For multiple signaling nodes use socket.io-redis adapter (Redis pub/sub).
- Use sticky sessions if you rely on in-memory room lists (or move room tracking to Redis).

4) MongoDB
- Use managed MongoDB Atlas or your own replica set for production logging.
- The server stores only metadata (roomId, timestamp, file metadata) — NO file contents.

5) Environment variables
- SERVER: PORT, USE_HTTPS, SSL_CERT, SSL_KEY, MONGO_URI, CLIENT_ORIGIN
- CLIENT: VITE_SIGNALING_SERVER, VITE_TURN_URL, VITE_TURN_USERNAME, VITE_TURN_PASSWORD

6) Security
- Use strong TURN credentials (short TTL or REST API recommended).
- Keep logs minimal and avoid storing IPs unless required by policy.
- Encourage users to use E2EE password if sensitive files are transferred.

7) Dockerization (hint)
- Create lightweight Dockerfiles for server and client if desired, but ensure TLS/certs are handled by reverse proxy.

