// Framework-agnostic Supabase Realtime matcher (presence = queue, broadcast =
// pairing + WebRTC signaling). No server of our own is involved; the video and
// audio themselves go peer-to-peer over WebRTC.
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }]
const MATCH_CHANNEL = 'vibez-matchmaking'

// Creates a matcher with the same surface regardless of transport:
//   find(), next(), end(), dispose()
// callbacks: onSearching, onFound({partner, billing}), onEnded(reason),
//            onError(msg), onRemoteStream(stream), onBilling(billing), onPaymentRequired(data)
export function createSupabaseMatcher({ supabase, me, getStream, callbacks }) {
  const cb = callbacks || {}
  let ch = null
  let match = null // { id, partner, initiator, channel, pc, minuteTimer, buffered: [] }
  let searching = false
  let since = 0
  let scanTimer = null
  let offerTimer = null
  const pending = new Map() // peerId -> requestedAt
  let disposed = false

  const state = () => ({ userId: me.id, gender: me.gender, searching, since, name: me.name, age: me.age, country: me.country, photoUrl: me.photoUrl || '' })

  async function init() {
    if (ch) return ch
    ch = supabase.channel(MATCH_CHANNEL, { config: { presence: { key: me.id } } })
    ch.on('presence', { event: 'sync' }, () => { if (searching && !match) scan() })
    ch.on('broadcast', { event: 'pair-request' }, ({ payload }) => { if (payload?.toUserId === me.id) onRequest(payload) })
    ch.on('broadcast', { event: 'pair-accept' }, ({ payload }) => { if (payload?.toUserId === me.id) onAccept(payload) })
    ch.on('broadcast', { event: 'pair-decline' }, ({ payload }) => { if (payload?.toUserId === me.id) pending.delete(payload.fromUserId) })
    await new Promise((resolve) => {
      ch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') { await ch.track(state()); resolve() }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { cb.onError?.('Realtime connection failed. Check your internet and try again.'); resolve() }
      })
    })
    return ch
  }

  function peers() {
    const st = ch?.presenceState() || {}
    const out = []
    for (const k of Object.keys(st)) for (const p of st[k]) if (p.userId && p.userId !== me.id) out.push(p)
    return out
  }

  function scan() {
    if (!searching || match || disposed) return
    const t = Date.now()
    const cands = peers()
      .filter(p => p.searching && p.gender && p.gender !== me.gender) // strict male<->female
      .filter(p => !pending.has(p.userId) || t - pending.get(p.userId) > 4000)
      .filter(p => me.id < p.userId) // deterministic initiator: exactly one side asks
      .sort((a, b) => (a.since || 0) - (b.since || 0) || a.userId.localeCompare(b.userId))
    const target = cands[0]
    if (!target) return
    const matchId = [me.id, target.userId].sort().join('__') + '__' + t
    pending.set(target.userId, t)
    ch.send({ type: 'broadcast', event: 'pair-request', payload: { fromUserId: me.id, toUserId: target.userId, matchId } })
  }

  async function onRequest({ fromUserId, matchId }) {
    if (!searching || match) return ch.send({ type: 'broadcast', event: 'pair-decline', payload: { fromUserId: me.id, toUserId: fromUserId } })
    ch.send({ type: 'broadcast', event: 'pair-accept', payload: { fromUserId: me.id, toUserId: fromUserId, matchId } })
    startMatch(matchId, fromUserId, false)
  }

  function onAccept({ fromUserId, matchId }) {
    if (!searching || match) return
    startMatch(matchId, fromUserId, true)
  }

  function sendSignal(payload) {
    match?.channel.send({ type: 'broadcast', event: 'signal', payload })
  }

  function createPc() {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal({ kind: 'ice', candidate: e.candidate }) }
    pc.ontrack = (e) => cb.onRemoteStream?.(e.streams[0])
    const stream = getStream?.()
    stream?.getTracks().forEach(t => pc.addTrack(t, stream))
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) finish('disconnected')
    }
    return pc
  }

  async function flushIce() {
    const m = match
    if (!m?.pc?.remoteDescription) return
    for (const c of m.buffered.splice(0)) await m.pc.addIceCandidate(c).catch(() => {})
  }

  async function onSignal({ kind, sdp, candidate }) {
    if (!match) return
    try {
      if (kind === 'offer') {
        const pc = createPc(); match.pc = pc
        await pc.setRemoteDescription(sdp)
        await flushIce()
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        sendSignal({ kind: 'answer', sdp: pc.localDescription })
      } else if (kind === 'answer') {
        await match.pc?.setRemoteDescription(sdp)
        await flushIce()
      } else if (kind === 'ice') {
        if (match.pc?.remoteDescription) await match.pc.addIceCandidate(candidate).catch(() => {})
        else match.buffered.push(candidate)
      }
    } catch (e) { console.error('signal error', e) }
  }

  async function makeOffer() {
    if (!match || match.pc) return
    try {
      const pc = createPc(); match.pc = pc
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      sendSignal({ kind: 'offer', sdp: pc.localDescription })
    } catch (e) { console.error(e) }
  }

  async function startMatch(matchId, partnerId, initiator) {
    searching = false
    clearInterval(scanTimer); scanTimer = null
    ch.track(state())
    const p = peers().find(x => x.userId === partnerId) || { userId: partnerId, name: 'Someone', age: '', country: '🌍 Worldwide', photoUrl: '' }
    const partner = { id: p.userId, name: p.name || 'Someone', gender: p.gender || null, age: p.age || null, country: p.country || '🌍 Worldwide', photoUrl: p.photoUrl || '', online: true }
    const mch = supabase.channel('vibez-match:' + matchId)
    match = { id: matchId, partner, initiator, channel: mch, pc: null, buffered: [], minuteTimer: null }
    mch.on('broadcast', { event: 'signal' }, ({ payload }) => onSignal(payload))
    mch.on('broadcast', { event: 'end' }, () => finish('player_left'))
    mch.on('broadcast', { event: 'ready' }, () => { if (match?.initiator) makeOffer() })
    mch.on('presence', { event: 'leave' }, ({ key }) => { if (key !== me.id && match) finish('player_left') })
    await new Promise((resolve) => {
      mch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') { await mch.track({ userId: me.id }); mch.send({ type: 'broadcast', event: 'ready', payload: { userId: me.id } }); resolve() }
      })
    })
    // Billing: charge the first minute (or use a free match). Works over REST.
    try {
      const r = await fetch('/api/match/start', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('vibez_token')}` }, body: JSON.stringify({ partnerId, matchId }) })
      const d = await r.json()
      if (r.ok) {
        cb.onBilling?.(d.billing)
        if (d.billing?.type === 'paid') startMinuteTimer(matchId, d.billing)
      } else if (r.status === 402) {
        end(); cb.onPaymentRequired?.(d)
        return
      }
    } catch { /* billing endpoint unavailable */ }
    cb.onFound?.({ partner, isInitiator: initiator })
  }

  function startMinuteTimer(matchId, billing) {
    if (!match) return
    clearInterval(match.minuteTimer)
    match.minuteTimer = setInterval(async () => {
      try {
        const r = await fetch('/api/match/minute', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('vibez_token')}` }, body: JSON.stringify({ matchId }) })
        const d = await r.json()
        if (!r.ok) return
        if (d.end) { cb.onEnded?.('insufficient_coins'); end(true) }
        else cb.onBilling?.(d.billing)
      } catch {}
    }, 60000)
  }

  function finish(reason) {
    if (!match) return
    clearInterval(match.minuteTimer)
    try { match.pc?.close() } catch {}
    match.channel.unsubscribe()
    match = null
    cb.onEnded?.(reason)
  }

  async function find() {
    if (!supabase) return cb.onError?.('Realtime is not configured.')
    if (!me.gender) return cb.onError?.('Please set your gender in your profile first.')
    await init()
    since = Date.now(); searching = true
    await ch.track(state())
    clearInterval(scanTimer)
    scanTimer = setInterval(scan, 2000)
    scan()
    cb.onSearching?.()
  }

  function next() {
    end()
    setTimeout(() => find(), 300)
  }

  function end(silent) {
    searching = false
    clearInterval(scanTimer); scanTimer = null
    if (ch) ch.track(state()).catch?.(() => {})
    if (match) {
      try { match.channel.send({ type: 'broadcast', event: 'end', payload: {} }) } catch {}
      clearInterval(match.minuteTimer)
      try { match.pc?.close() } catch {}
      match.channel.unsubscribe()
      match = null
    }
    if (!silent) cb.onEnded?.('ended')
  }

  function dispose() { disposed = true; end(true); ch?.unsubscribe() }

  return { find, next, end, dispose }
}
