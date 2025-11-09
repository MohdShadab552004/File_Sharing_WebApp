import React, { useState } from 'react'
import QRCode from 'qrcode'

export default function Landing({ onEnter }){
  const [room, setRoom] = useState('')
  const [role, setRole] = useState('sender')
  const [qr, setQr] = useState(null)

  const createRoom = async () => {
    // ask server to create or generate locally
    try {
      const body = room ? JSON.stringify({ roomId: room }) : undefined
      const res = await fetch((import.meta.env.VITE_SIGNALING_SERVER || 'http://localhost:4000') + '/room/create', { method: 'POST', headers: body ? { 'Content-Type': 'application/json' } : undefined, body })
      const data = await res.json()
      setRoom(data.roomId)
      onEnter(data.roomId, role)
    } catch (e) {
      // fallback local uuid
      const id = crypto.randomUUID()
      setRoom(id)
      onEnter(id, role)
    }
  }

  const joinRoom = () => {
    if (!room) return alert('Enter room id')
    onEnter(room, role)
  }

  const makeQR = async () => {
    const url = `${location.origin}?room=${room}`
    const dataUrl = await QRCode.toDataURL(url)
    setQr(dataUrl)
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="max-w-xl w-full bg-white rounded-xl shadow-md p-6">
        <h1 className="text-2xl font-semibold mb-4">FileShare — P2P</h1>
        <div className="mb-4">
          <label className="block text-sm font-medium">Role</label>
          <div className="mt-2 flex gap-2">
            <button onClick={()=>setRole('sender')} className={`px-3 py-1 rounded ${role==='sender'?'bg-indigo-600 text-white':'bg-slate-100'}`}>Sender</button>
            <button onClick={()=>setRole('receiver')} className={`px-3 py-1 rounded ${role==='receiver'?'bg-indigo-600 text-white':'bg-slate-100'}`}>Receiver</button>
          </div>
        </div>
        <div className="mb-4">
          <label className="block text-sm font-medium">Room ID</label>
          <div className="mt-2 flex gap-2">
            <input className="border px-3 py-2 flex-1 rounded" value={room} onChange={e=>setRoom(e.target.value)} placeholder="paste or create" />
            <button onClick={createRoom} className="px-3 py-2 bg-indigo-600 text-white rounded">Create</button>
            <button onClick={joinRoom} className="px-3 py-2 bg-slate-800 text-white rounded">Join</button>
          </div>
        </div>
        <div className="mb-4">
          <button onClick={makeQR} className="px-3 py-2 bg-slate-200 rounded">Generate QR</button>
          {qr && <img src={qr} alt="qr" className="mt-3 w-48 h-48" />}
        </div>
        <p className="text-sm text-slate-500">Tip: open this page on the other device and scan the QR after creating a room.</p>
      </div>
    </div>
  )
}
