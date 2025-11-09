import React, { useState } from 'react'
import Landing from './components/Landing'
import Room from './components/Room'

export default function App(){
  const [roomId, setRoomId] = useState(null)
  const [role, setRole] = useState(null) // 'sender' or 'receiver'

  if (!roomId) return <Landing onEnter={(id, role)=>{ setRoomId(id); setRole(role); }} />
  return <Room roomId={roomId} role={role} onLeave={()=>{ setRoomId(null); setRole(null); }} />
}
