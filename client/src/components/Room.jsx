import React, { useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import useWebRTC from '../webrtc/useWebRTC'

const SIGNALING = import.meta.env.VITE_SIGNALING_SERVER || 'http://localhost:4000'

export default function Room({ roomId, role, onLeave }){
  const [status, setStatus] = useState('idle')
  const [logs, setLogs] = useState([])
  const socketRef = useRef(null)
  const { connect, sendFile, receiving, progress, setPassword, encrypted, dataChannelOpen } = useWebRTC({ roomId, role, signalingUrl: SIGNALING, onLog: (m)=>setLogs(s=>[m,...s]) })

  useEffect(()=>{
    console.log('Connecting to signaling server:', SIGNALING)
    socketRef.current = io(SIGNALING, { 
      transports:['websocket'],
      reconnectionAttempts: 5,
      reconnectionDelay: 1000
    })
    
    const s = socketRef.current
    s.on('connect', ()=>{ 
      console.log('Socket connected! ID:', s.id)
      s.emit('join', { roomId, clientType: role })
      setStatus('connected')
      setLogs(logs => [{type:'system', msg: 'Connected to signaling server', time:Date.now()}, ...logs])
    })
    
    s.on('connect_error', (err) => {
      console.error('Socket connection error:', err.message)
      setStatus('error')
      setLogs(logs => [{type:'error', msg: `Connection error: ${err.message}`, time:Date.now()}, ...logs])
    })
    
    s.on('room-status', ({ participants }) => {
      console.log('Room status update:', participants, 'participants')
      setLogs(s=>[{type:'room', participants, time:Date.now()},...s])
    })
    
    s.on('signal', ({ from, payload }) => { 
      console.log('Received signal from:', from)
      /* forwarded by useWebRTC via its socket */ 
    })

    // pass socket to hook
    connect(s)

    return ()=>{
      s.emit('leave', { roomId })
      s.disconnect()
      onLeave()
    }
  }, [])

  return (
    <div className="min-h-screen p-4">
      <div className="max-w-4xl mx-auto bg-white rounded-lg shadow p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold">Room: <span className="font-mono">{roomId}</span></h2>
            <p className="text-sm text-slate-500">Role: {role}</p>
          </div>
          <div>
            <button onClick={()=>onLeave()} className="px-3 py-2 bg-slate-100 rounded">Leave</button>
          </div>
        </div>

        <div className="mt-6">
          {role==='sender' ? (
            <SenderPanel sendFile={sendFile} progress={progress} encrypted={encrypted} setPassword={setPassword} dataChannelOpen={dataChannelOpen} />
          ) : (
            <ReceiverPanel receiving={receiving} progress={progress} />
          )}
        </div>

        <div className="mt-6">
          <h3 className="font-medium">Logs</h3>
          <div className="h-40 overflow-auto bg-slate-50 p-2 mt-2 rounded">
            {logs.map((l,i)=> <div key={i} className="text-xs">{JSON.stringify(l)}</div>)}
          </div>
        </div>
      </div>
    </div>
  )
}

function SenderPanel({ sendFile, progress, encrypted, setPassword, dataChannelOpen }){
  const fileRef = React.useRef()
  const [pwd, setPwd] = useState('')

  const onFile = ()=>{
    const f = fileRef.current.files[0]
    if (!f) return
    sendFile(f)
  }

  return (
    <div>
      <div className="flex gap-2 items-center">
        <input type="file" ref={fileRef} onChange={onFile} />
        <div className="ml-3">
          <span className={`px-2 py-1 text-xs rounded ${dataChannelOpen? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{dataChannelOpen? 'DataChannel open' : 'Waiting for peer'}</span>
        </div>
        <div className="ml-4">
          <label className="text-sm">E2EE</label>
          <div className="flex gap-2 items-center">
            <input type="checkbox" checked={encrypted} onChange={(e)=>setPassword(e.target.checked ? pwd : null)} />
            <input className="border px-2 py-1 rounded" placeholder="password (if enabled)" value={pwd} onChange={e=>setPwd(e.target.value)} onBlur={()=>{ if (pwd) setPassword(pwd) }} />
          </div>
        </div>
      </div>
      <div className="mt-4">
        <ProgressView progress={progress} />
      </div>
    </div>
  )
}

function ReceiverPanel({ receiving, progress }){
  return (
    <div>
      <p className="text-sm">Waiting for incoming file. When transfer starts, you'll see download progress and a Save link.</p>
      <div className="mt-4"><ProgressView progress={progress} /></div>
      {receiving && receiving.blobUrl && <a className="mt-3 inline-block px-3 py-2 bg-green-600 text-white rounded" href={receiving.blobUrl} download={receiving.fileName}>Save {receiving.fileName}</a>}
    </div>
  )
}

function ProgressView({ progress }){
  if (!progress) return null
  const pct = progress.total ? Math.floor((progress.transferred / progress.total)*100) : 0
  return (
    <div>
      <div className="w-full bg-slate-100 h-3 rounded overflow-hidden">
        <div style={{width: pct + '%'}} className="h-3 bg-indigo-600" />
      </div>
      <div className="mt-2 text-sm text-slate-600">{pct}% — {formatBytes(progress.transferred)} / {formatBytes(progress.total)} — ETA {formatETA(progress.eta)}</div>
    </div>
  )
}

function formatBytes(n){ if (!n) return '0 B'; const units=['B','KB','MB','GB','TB']; let i=0; while(n>=1024 && i<units.length-1){ n/=1024; i++ } return n.toFixed(1)+' '+units[i] }
function formatETA(s){ if (!s || !isFinite(s)) return '—'; if (s<1) return '1s'; const m = Math.floor(s/60); const sec = Math.floor(s%60); return m? `${m}m ${sec}s` : `${sec}s` }
