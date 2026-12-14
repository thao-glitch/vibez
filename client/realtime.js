// Realtime transport for Vibez.
// - Matchmaking: Supabase Realtime *presence* is the search queue (who is searching,
//   with which gender) and *broadcast* carries the pairing handshake.
// - WebRTC signaling (offer/answer/ICE) is broadcast on a per-match channel; the
//   actual video/audio still flows peer-to-peer through WebRTC, never via a server.
// - If Supabase isn't configured, the app falls back to the Socket.IO server.
import { createClient } from '@supabase/supabase-js'
export { createSupabaseMatcher } from './matcher.js'

const URL = import.meta.env.VITE_SUPABASE_URL || ''
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY || ''
export const supabase = URL && ANON ? createClient(URL, ANON) : null

// Send an ephemeral broadcast to another user's notification channel without
// joining it (Supabase Realtime broadcast HTTP endpoint).
export async function broadcastToUser(userId, event, payload) {
  if (!supabase || !userId) return
  try {
    await fetch(`${URL}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
      body: JSON.stringify({ messages: [{ topic: `vibez-user:${userId}`, event, payload }] }),
    })
  } catch { /* offline */ }
}

export function subscribeUserChannel(userId, handlers) {
  if (!supabase) return null
  const ch = supabase.channel(`vibez-user:${userId}`)
  for (const [event, fn] of Object.entries(handlers)) ch.on('broadcast', { event }, ({ payload }) => fn(payload))
  ch.subscribe()
  return ch
}

