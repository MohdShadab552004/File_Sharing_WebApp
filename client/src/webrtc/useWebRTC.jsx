import { useRef, useState, useEffect } from 'react'

export default function useWebRTC({ roomId, role, signalingUrl, onLog }){
  const pcRef = useRef(null)
  const socketRef = useRef(null)
  const dcRef = useRef(null)
  const pendingSendsRef = useRef([])
  const [connected, setConnected] = useState(false)
  const [dataChannelOpen, setDataChannelOpen] = useState(false)
  const [progress, setProgress] = useState(null)
  const [receiving, setReceiving] = useState(null)
  const [password, setPassword] = useState(null)
  const [encrypted, setEncrypted] = useState(false)

  const CHUNK_SIZE = 64 * 1024 // 64KB default; configurable

  // ICE servers - include TURN hint via env if provided
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' }
  ]
  if (import.meta.env.VITE_TURN_URL) {
    ICE_SERVERS.push({ urls: import.meta.env.VITE_TURN_URL, username: import.meta.env.VITE_TURN_USERNAME, credential: import.meta.env.VITE_TURN_PASSWORD })
  }

  useEffect(()=>{ setEncrypted(!!password) }, [password])

  const connect = (socket) => {
    socketRef.current = socket
    socket.on('signal', async ({ from, payload }) => {
      await handleSignal(from, payload)
    })
  }

  async function handleSignal(from, payload){
    if (!pcRef.current) await ensurePC()
    if (!payload) return
    if (payload.sdp) {
      const desc = payload.sdp
      await pcRef.current.setRemoteDescription(desc)
      if (desc.type === 'offer') {
        const ans = await pcRef.current.createAnswer()
        await pcRef.current.setLocalDescription(ans)
        socketRef.current.emit('signal', { roomId, to: from, payload: { sdp: pcRef.current.localDescription } })
      }
    }
    if (payload.candidate) {
      try { await pcRef.current.addIceCandidate(payload.candidate) } catch(e){ log('addIceCandidate failed', e.message) }
    }
  }

  async function ensurePC(){
    if (pcRef.current) return pcRef.current
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    pcRef.current = pc

    pc.onicecandidate = (e) => {
      if (e.candidate) socketRef.current.emit('signal', { roomId, payload: { candidate: e.candidate } })
    }

    pc.onconnectionstatechange = () => {
      log('pc state', pc.connectionState)
      if (pc.connectionState === 'connected') setConnected(true)
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState==='closed') setConnected(false)
    }

    pc.ondatachannel = (ev) => {
      setupDataChannel(ev.channel)
    }

    // create offer if sender
    if (role === 'sender'){
      const dc = pc.createDataChannel('file', { ordered: false, maxRetransmits: 0 })
      setupDataChannel(dc)
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      socketRef.current.emit('signal', { roomId, payload: { sdp: pc.localDescription } })
    }

    return pc
  }

  function setupDataChannel(dc){
    dcRef.current = dc
    dc.binaryType = 'arraybuffer'
    dc.onopen = ()=> { log('datachannel open'); setDataChannelOpen(true); processPendingSends() }
    dc.onclose = ()=> { log('datachannel closed'); setDataChannelOpen(false) }
    dc.onerror = (e)=> log('datachannel error', e?.message)

    dc.onmessage = async (ev) => {
      await handleIncoming(ev.data)
    }
  }

  function processPendingSends(){
    // flush any queued file sends when data channel opens
    if (!dcRef.current || dcRef.current.readyState !== 'open') return
    const queue = pendingSendsRef.current || []
    pendingSendsRef.current = []
    for (const f of queue){
      // fire-and-forget; sendFile will handle internal acking
      sendFileImpl(f).catch(e=>log('queued send failed', e.message))
    }
  }

  // message packing: [4 bytes headerLen][header JSON utf8][payload bytes]
  function packMessage(headerObj, payloadBuffer){
    const headerText = JSON.stringify(headerObj)
    const enc = new TextEncoder().encode(headerText)
    const headerLen = enc.byteLength
    const prefix = new ArrayBuffer(4)
    new DataView(prefix).setUint32(0, headerLen)
    if (payloadBuffer) {
      const out = new Uint8Array(4 + headerLen + payloadBuffer.byteLength)
      out.set(new Uint8Array(prefix), 0)
      out.set(enc, 4)
      out.set(new Uint8Array(payloadBuffer), 4 + headerLen)
      return out.buffer
    } else {
      const out = new Uint8Array(4 + headerLen)
      out.set(new Uint8Array(prefix), 0)
      out.set(enc, 4)
      return out.buffer
    }
  }

  function unpackMessage(ab){
    const dv = new DataView(ab)
    const headerLen = dv.getUint32(0)
    const headerBytes = new Uint8Array(ab.slice(4, 4+headerLen))
    const headerText = new TextDecoder().decode(headerBytes)
    const header = JSON.parse(headerText)
    const payload = ab.slice(4+headerLen)
    return { header, payload }
  }

  async function handleIncoming(data){
    if (typeof data === 'string'){
      try { const obj = JSON.parse(data); await handleControl(obj) } catch(e){ log('invalid control', e.message) }
      return
    }
    // binary
    const { header, payload } = unpackMessage(data)
    if (header.type === 'meta'){
      // incoming file meta
      const { name, size, type } = header
      startReceiving({ name, size, type })
    } else if (header.type === 'chunk'){
      await receiveChunk(header.index, payload)
    } else if (header.type === 'complete'){
      finishReceiving()
    }
  }

  async function handleControl(obj){
    if (obj.type === 'ack'){
      // sender ack for chunk index
      markAcked(obj.index)
    } else if (obj.type === 'resume'){
      // receiver asked to resume at index
    }
  }

  // sender-side state
  const sendingState = useRef({ file: null, size:0, sent:0, totalChunks:0, acks: new Set(), inflight: new Set(), retries: {} })

  function markAcked(index){
    sendingState.current.acks.add(index)
    sendingState.current.inflight.delete(index)
    updateProgressSender()
  }

  function updateProgressSender(){
    const sent = Array.from(sendingState.current.acks).length * CHUNK_SIZE
    const total = sendingState.current.size
    const transferred = Math.min(total, Array.from(sendingState.current.acks).length * CHUNK_SIZE)
    setProgress({ transferred, total, eta: estimateETA(sendingState.current) })
  }

  function estimateETA(state){
    // naive ETA based on speed so far
    return null
  }

  // receiver-side
  const recvState = useRef({ buffers: [], receivedCount:0, expectedChunks:0, fileName: '', fileSize:0 })

  function startReceiving(meta){
    recvState.current = { buffers: [], receivedCount:0, expectedChunks: Math.ceil(meta.size / CHUNK_SIZE), fileName: meta.name, fileSize: meta.size }
    setReceiving({ fileName: meta.name })
    setProgress({ transferred:0, total: meta.size, eta: null })
    log('startReceiving', meta.name)
  }

  async function receiveChunk(index, payload){
    // payload is ArrayBuffer which may be encrypted
    let data = payload
    if (encrypted && password){
      data = await decryptChunk(payload, index)
    }
    recvState.current.buffers[index] = data
    recvState.current.receivedCount++
    const transferred = Math.min(recvState.current.fileSize, recvState.current.receivedCount * CHUNK_SIZE)
    setProgress({ transferred, total: recvState.current.fileSize, eta: null })

    // ack
    sendControl({ type:'ack', index })

    if (recvState.current.receivedCount >= recvState.current.expectedChunks){
      finishReceiving()
    }
  }

  function finishReceiving(){
    const { buffers, fileName, fileSize } = recvState.current
    const parts = buffers.map(b => new Uint8Array(b))
    const joined = new Uint8Array(parts.reduce((s,p)=>s+p.length,0))
    let offset = 0
    for (const p of parts){ joined.set(p, offset); offset += p.length }
    const blob = new Blob([joined], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    setReceiving({ fileName, fileSize, blobUrl: url })
    setProgress({ transferred: fileSize, total: fileSize, eta: 0 })
    log('receive complete', { fileName, fileSize })
  }

  function sendControl(obj){
    try { dcRef.current.send(JSON.stringify(obj)) } catch(e){ log('sendControl failed', e.message) }
  }

  // encryption helpers
  async function deriveKeyFromPassword(pwd, salt){
    const enc = new TextEncoder()
    const keyMaterial = await window.crypto.subtle.importKey('raw', enc.encode(pwd), { name:'PBKDF2' }, false, ['deriveKey'])
    const key = await window.crypto.subtle.deriveKey({ name:'PBKDF2', salt: salt || enc.encode('fs-default-salt'), iterations: 250000, hash: 'SHA-256' }, keyMaterial, { name:'AES-GCM', length: 256 }, false, ['encrypt','decrypt'])
    return key
  }

  async function encryptChunk(buf, index){
    const iv = window.crypto.getRandomValues(new Uint8Array(12))
    const salt = new TextEncoder().encode('fs-salt')
    const key = await deriveKeyFromPassword(password, salt)
    const ct = await window.crypto.subtle.encrypt({ name:'AES-GCM', iv }, key, buf)
    // we will pack iv + ciphertext
    const ivAndCt = new Uint8Array(iv.byteLength + ct.byteLength)
    ivAndCt.set(iv, 0)
    ivAndCt.set(new Uint8Array(ct), iv.byteLength)
    return ivAndCt.buffer
  }

  async function decryptChunk(buf, index){
    // first 12 bytes iv
    const data = new Uint8Array(buf)
    const iv = data.slice(0,12)
    const ct = data.slice(12)
    const key = await deriveKeyFromPassword(password, new TextEncoder().encode('fs-salt'))
    const plain = await window.crypto.subtle.decrypt({ name:'AES-GCM', iv }, key, ct)
    return plain
  }

  async function sendFile(file){
    await ensurePC()
    if (!dcRef.current || dcRef.current.readyState !== 'open'){
      // queue the file to be sent once channel opens
      log('data channel not open yet; queuing file')
      pendingSendsRef.current.push(file)
      return
    }
    return sendFileImpl(file)
  }


  // internal implementation used by sendFile and queued sends
  async function sendFileImpl(file){
    if (!dcRef.current || dcRef.current.readyState !== 'open'){
      throw new Error('data channel closed')
    }
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE)
  sendingState.current = { file, size: file.size, sent:0, totalChunks, acks: new Set(), inflight: new Set(), retries: {} }
    // send meta
    const meta = { type:'meta', name: file.name, size: file.size, mime: file.type }
    dcRef.current.send(packMessage(meta, null))

  log('begin sending', { name: file.name, size: file.size, chunks: totalChunks })

    // send loop with ack/retry support
    const maxInflight = 128
    const resendTimeout = 3000

  for (let index = 0; index < totalChunks; index++){
      // skip if already acked (resume case)
      if (sendingState.current.acks.has(index)) continue

      // backpressure
      while (sendingState.current.inflight.size > maxInflight) await new Promise(r=>setTimeout(r, 50))

      // prepare chunk by slicing file
      const start = index * CHUNK_SIZE
      const end = Math.min(file.size, start + CHUNK_SIZE)
      const slice = file.slice(start, end)
      let payload = await slice.arrayBuffer()
      if (encrypted && password){ payload = await encryptChunk(payload, index) }

      const packed = packMessage({ type:'chunk', index }, payload)
      try {
        dcRef.current.send(packed)
        sendingState.current.inflight.add(index)
        sendingState.current.retries[index] = Date.now()
      } catch (e){
        log('send chunk failed', index, e.message)
      }

      // periodically check inflight and retransmit timed-out
      // simple retransmit loop (non-blocking)
      (async function monitorAndRetransmit(i){
        while(!sendingState.current.acks.has(i)){
          await new Promise(r=>setTimeout(r, 500))
          const last = sendingState.current.retries[i]
          if (!last) continue
          if (Date.now() - last > resendTimeout){
            // retransmit
            const s = i * CHUNK_SIZE
            const e = Math.min(file.size, s + CHUNK_SIZE)
            const sl = file.slice(s, e)
            let payload = await sl.arrayBuffer()
            if (encrypted && password){ payload = await encryptChunk(payload, i) }
            const p = packMessage({ type:'chunk', index: i }, payload)
            try { dcRef.current.send(p); sendingState.current.retries[i] = Date.now(); log('retransmit', i) } catch(e){ log('retransmit failed', e.message) }
          }
        }
      })(index)
    }

    // all chunks queued
    dcRef.current.send(packMessage({ type:'complete' }, null))

    // wait for all acks
    await waitForAllAcks()
    log('sendFile complete')
    return true
  }

  async function waitForAllAcks(){
    const total = sendingState.current.totalChunks
    const start = Date.now()
    while(sendingState.current.acks.size < total){
      // attempt retransmit for unacked after timeout
      await new Promise(res=>setTimeout(res, 1000))
      // TODO: retransmit logic would require storing each chunk to resend; the current implementation streams once. For production, store chunk buffers or use file slice approach.
      updateProgressSender()
    }
    log('all acks received')
  }

  function log(...args){ if (onLog) onLog(args); else console.log(...args) }

  return { connect, sendFile, receiving, progress, setPassword: (p)=>{ setPassword(p); setEncrypted(!!p) }, encrypted, dataChannelOpen }
}
