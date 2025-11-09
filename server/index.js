require('dotenv').config();
const fs = require('fs');
const http = require('http');
const https = require('https');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const Log = require('./models/Log');

const PORT = process.env.PORT || 4000;
const USE_HTTPS = process.env.USE_HTTPS === 'true';
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

const app = express();
app.use(helmet());
app.use(express.json());
// In development, allow all origins
app.use(cors());

// POST /room/create - optional create endpoint
app.post('/room/create', (req, res) => {
  // allow client to request a specific roomId (e.g., custom or user-provided)
  const requested = req.body && req.body.roomId && typeof req.body.roomId === 'string' ? req.body.roomId.trim() : null
  let roomId
  if (requested && requested.length >= 3 && requested.length <= 128) {
    roomId = requested
  } else {
    roomId = uuidv4()
  }
  res.json({ roomId })
});

app.get('/health', (req, res) => res.json({ ok: true }));

// connect to mongo if provided
if (process.env.MONGO_URI) {
  mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => console.log('MongoDB connected'))
    .catch(err => console.warn('MongoDB failed to connect', err.message));
}

let server;
if (USE_HTTPS && process.env.SSL_KEY && process.env.SSL_CERT) {
  const key = fs.readFileSync(process.env.SSL_KEY);
  const cert = fs.readFileSync(process.env.SSL_CERT);
  server = https.createServer({ key, cert }, app);
  console.log('Starting HTTPS server');
} else {
  server = http.createServer(app);
  console.log('Starting HTTP server (deploy behind HTTPS/WSS in production)');
}

const io = new Server(server, {
  cors: {
    origin: '*', // In development, allow all origins
    methods: ['GET', 'POST']
  }
});

// room -> set of socket ids
const rooms = new Map();

io.on('connection', (socket) => {
  console.log('socket connected', socket.id);

  socket.on('join', async ({ roomId, clientType }) => {
    console.log("joining...")
    socket.join(roomId);
    console.log("room joined", roomId)
    socket.data.roomId = roomId;
    socket.data.clientType = clientType || 'peer';

    if (!rooms.has(roomId)) rooms.set(roomId, new Set());
    rooms.get(roomId).add(socket.id);

    // notify room-status
    const socketsInRoom = Array.from(rooms.get(roomId));
    io.to(roomId).emit('room-status', { roomId, participants: socketsInRoom.length });

    // log
    if (Log) {
      try { await Log.create({ roomId, event: 'join', metadata: { socketId: socket.id, clientType } }); } catch (e) {}
    }
  });

  socket.on('signal', ({ roomId, to, payload }) => {
    console.log('signal');
    // payload contains sdp or candidate
    if (to) {
      io.to(to).emit('signal', { from: socket.id, payload });
    } else {
      // broadcast to others in room
      socket.to(roomId).emit('signal', { from: socket.id, payload });
    }
  });

  socket.on('leave', async ({ roomId }) => {
    socket.leave(roomId);
    const set = rooms.get(roomId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) rooms.delete(roomId);
      else rooms.set(roomId, set);
    }
    io.to(roomId).emit('room-status', { roomId, participants: set ? set.size : 0 });
    if (Log) { try { await Log.create({ roomId, event: 'leave', metadata: { socketId: socket.id } }); } catch (e) {} }
  });

  socket.on('disconnect', async (reason) => {
    const roomId = socket.data.roomId;
    if (roomId && rooms.has(roomId)) {
      rooms.get(roomId).delete(socket.id);
      const size = rooms.get(roomId).size;
      if (size === 0) rooms.delete(roomId);
      else io.to(roomId).emit('room-status', { roomId, participants: size });
    }
    if (Log) { try { await Log.create({ roomId: socket.data.roomId || 'unknown', event: 'disconnect', metadata: { socketId: socket.id, reason } }); } catch (e) {} }
    console.log('socket disconnected', socket.id, reason);
  });

  socket.on('log', async (payload) => {
    // minimal logs from clients
    try { if (Log) await Log.create(payload); } catch (e) { console.warn('log save failed', e.message); }
  });
});

server.listen(PORT, () => console.log(`Signaling server listening on ${PORT}`));
