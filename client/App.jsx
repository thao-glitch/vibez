import { useEffect, useRef, useState, useCallback } from 'react'
import { io } from 'socket.io-client'
import { supabase, createSupabaseMatcher, subscribeUserChannel, broadcastToUser } from './realtime.js'

const COUNTRIES = ['🌍 Worldwide','🇺🇸 United States','🇬🇧 United Kingdom','🇨🇦 Canada','🇦🇺 Australia','🇳🇬 Nigeria','🇰🇪 Kenya','🇿🇦 South Africa','🇬🇭 Ghana','🇪🇸 Spain','🇫🇷 France','🇩🇪 Germany','🇮🇹 Italy','🇳🇱 Netherlands','🇸🇪 Sweden','🇹🇷 Türkiye','🇦🇪 UAE','🇮🇳 India','🇯🇵 Japan','🇰🇷 South Korea','🇧🇷 Brazil','🇲🇽 Mexico','🇦🇷 Argentina','🇵🇭 Philippines','🇮🇩 Indonesia','🇵🇰 Pakistan']
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''
// Optional realtime/API backend (e.g. the Node server on Render/Railway/Fly).
// Empty = same origin (local dev / full-stack hosting).
const API_BASE = import.meta.env.VITE_API_BASE || ''
const avatarFor = (u) => u?.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(u?.name || 'Viber')}&background=8b5cf6&color=fff&size=256`
const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const fmtDay = (t) => {
  const d = new Date(t), today = new Date()
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (same(d, today)) return 'Today'
  const y = new Date(today); y.setDate(y.getDate() - 1)
  if (same(d, y)) return 'Yesterday'
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}
const fmtDur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(API_BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.code = data.code; e.status = res.status; e.data = data; throw e }
  return data
}

/* ================= AUTH ================= */
function AuthScreen({ onAuth, toast }) {
  const [mode, setMode] = useState('signup')
  const [form, setForm] = useState({ name: '', email: '', password: '', gender: '', age: '', country: '🌍 Worldwide', bio: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const googleWrapRef = useRef(null)
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      const path = mode === 'signup' ? '/api/auth/email/signup' : '/api/auth/email/login'
      const body = mode === 'signup'
        ? { ...form, age: Number(form.age) }
        : { email: form.email, password: form.password }
      const data = await api(path, { method: 'POST', body })
      onAuth(data.token, data.user)
    } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }

  const googleDemo = async () => {
    setBusy(true); setErr('')
    try {
      const data = await api('/api/auth/google', {
        method: 'POST',
        body: { demoProfile: { email: 'alex.morgan@gmail.com', name: 'Alex Morgan', picture: 'https://randomuser.me/api/portraits/lego/1.jpg' } },
      })
      if (data.needsOnboarding) alert(`Please fill in all required details to continue: ${(data.missing || ['gender', 'age', 'country']).join(', ')}.`)
      onAuth(data.token, data.user)
    } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }

  // Real Google Identity Services button when a client id is configured at build time
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || !window.google || !googleWrapRef.current) return
    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: async (resp) => {
        setBusy(true)
        try {
          const data = await api('/api/auth/google', { method: 'POST', body: { credential: resp.credential } })
          if (data.needsOnboarding) alert(`Please fill in all required details to continue: ${(data.missing || ['gender', 'age', 'country']).join(', ')}.`)
          onAuth(data.token, data.user)
        } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
      },
    })
    window.google.accounts.id.renderButton(googleWrapRef.current, { theme: 'outline', size: 'large', width: 320, shape: 'pill' })
  }, [])


  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="logo"><span className="logo-mark">💞</span><span>Vibez<small>GLOBAL RANDOM MATCH</small></span></div>
        <p className="auth-tag">Meet people from all over the world. Males match <b>only</b> with females, and females <b>only</b> with males — in Explore, video Match and Messages.</p>
        <div className="auth-tabs">
          <button type="button" className={mode === 'signup' ? 'on' : ''} onClick={() => setMode('signup')}>Create account</button>
          <button type="button" className={mode === 'signin' ? 'on' : ''} onClick={() => setMode('signin')}>Sign in</button>
        </div>
        {err && <div className="error">{err}</div>}
        <form onSubmit={submit}>
          {mode === 'signup' && <>
            <div className="field"><label>Your name</label><input value={form.name} onChange={set('name')} placeholder="e.g. Alex" required /></div>
            <div className="field"><label>I am</label>
              <div className="gender-pills">
                <button type="button" className={form.gender === 'female' ? 'on' : ''} onClick={() => setForm(f => ({ ...f, gender: 'female' }))}>♀ Female</button>
                <button type="button" className={form.gender === 'male' ? 'on' : ''} onClick={() => setForm(f => ({ ...f, gender: 'male' }))}>♂ Male</button>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <div className="field" style={{ flex: 1 }}><label>Age (18+)</label><input type="number" min="18" max="99" value={form.age} onChange={set('age')} placeholder="25" required /></div>
              <div className="field" style={{ flex: 2 }}><label>Country</label>
                <select value={form.country} onChange={set('country')}>{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select>
              </div>
            </div>
          </>}
          <div className="field"><label>Email</label><input type="email" value={form.email} onChange={set('email')} placeholder="you@example.com" required /></div>
          <div className="field"><label>Password</label><input type="password" value={form.password} onChange={set('password')} placeholder="At least 6 characters" required /></div>
          <button className="btn-primary" style={{ width: '100%' }} disabled={busy}>{busy ? '…' : mode === 'signup' ? 'Create my account ✨' : 'Sign in'}</button>
        </form>
        <div className="divider">or continue with</div>
        {GOOGLE_CLIENT_ID
          ? <div id="googleBtnWrap" ref={googleWrapRef} />
          : <button type="button" className="google-btn" onClick={() => import.meta.env.DEV ? googleDemo() : setErr('Google sign-in is not configured on this deployment yet. Use email & password, or ask the admin to add the Google client ID.')} disabled={busy}>
              <span style={{ fontWeight: 900, fontSize: 18 }}><span style={{ color: '#4285F4' }}>G</span><span style={{ color: '#EA4335' }}>o</span><span style={{ color: '#FBBC05' }}>o</span><span style={{ color: '#4285F4' }}>g</span><span style={{ color: '#34A853' }}>l</span><span style={{ color: '#EA4335' }}>e</span></span>
              Continue with Google
            </button>}
        
        <p className="fineprint">18+ only. You can change your name, age, country, bio, photo and password anytime in your profile. Be kind, be safe, report anyone who isn’t.</p>
      </div>
    </div>
  )
}

/* ================= ONBOARDING (Google users without gender/age) ================= */
function Onboarding({ user, token, onDone, onLogout }) {
  const [gender, setGender] = useState('')
  const [age, setAge] = useState('')
  const [country, setCountry] = useState('🌍 Worldwide')
  const [err, setErr] = useState('')
  const save = async (e) => {
    e.preventDefault()
    const missing = []
    if (!gender) missing.push('gender')
    if (!age || Number(age) < 18) missing.push('age (18+)')
    if (!country) missing.push('country')
    if (missing.length) { setErr(`Please fill in all required details: ${missing.join(', ')}.`); return }
    setErr('')
    try {
      const data = await api('/api/me', { method: 'PATCH', token, body: { gender, age: Number(age), country } })
      onDone(data.user)
    } catch (ex) { setErr(ex.message) }
  }
  return (
    <div className="auth-wrap"><div className="auth-card">
      <div className="logo"><span className="logo-mark">💞</span><span>Vibez<small>ONE LAST STEP</small></span></div>
      <div className="error" style={{ marginTop: 14 }}>⚠️ Your Google account didn’t include all the details Vibez needs. Please fill in <b>gender</b>, <b>age</b> and <b>country</b> to continue.</div>
      <p className="auth-tag">Welcome, {user.name}! Vibez strictly matches <b>males only with females</b> and vice versa, so tell us who you are to enter Explore.</p>
      {err && <div className="error">{err}</div>}
      <form onSubmit={save}>
        <div className="field"><label>I am</label>
          <div className="gender-pills">
            <button type="button" className={gender === 'female' ? 'on' : ''} onClick={() => setGender('female')}>♀ Female</button>
            <button type="button" className={gender === 'male' ? 'on' : ''} onClick={() => setGender('male')}>♂ Male</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <div className="field" style={{ flex: 1 }}><label>Age (18+)</label><input type="number" min="18" max="99" value={age} onChange={e => setAge(e.target.value)} required /></div>
          <div className="field" style={{ flex: 2 }}><label>Country</label><select value={country} onChange={e => setCountry(e.target.value)}>{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></div>
        </div>
        <button className="btn-primary" style={{ width: '100%' }}>Enter Vibez ✨</button>
      </form>
      <button type="button" className="btn-ghost" style={{ width: '100%', marginTop: 10 }} onClick={onLogout}>Sign out</button>
    </div></div>
  )
}

/* ================= EXPLORE ================= */
function ExploreView({ me, token, toast, openProfile, goVideos }) {
  const [feed, setFeed] = useState('foryou')
  const [users, setUsers] = useState([])
  const [q, setQ] = useState('')
  const [country, setCountry] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ feed })
      if (q) params.set('q', q)
      if (country) params.set('country', country)
      const data = await api(`/api/explore?${params}`, { token })
      setUsers(data.users)
    } catch (e) { toast(e.message) } finally { setLoading(false) }
  }, [feed, q, country, token])

  useEffect(() => {
    const t = setTimeout(load, q ? 350 : 0)
    return () => clearTimeout(t)
  }, [load])

  const toggleLike = async (u) => {
    setUsers(prev => prev.map(x => x.id === u.id ? { ...x, likedByMe: !x.likedByMe } : x))
    try {
      const r = await api(`/api/users/${u.id}/like`, { method: 'POST', token, body: {} })
      if (r.mutual) toast(`💞 You and ${u.name} liked each other! Say hi in Messages.`)
    } catch { load() }
  }

  const oppositeLabel = me.gender === 'male' ? 'women' : 'men'
  return (
    <div>
      <h1 className="page-title">Explore 🌍</h1>
      <p className="page-sub">Only {oppositeLabel} are shown here — Vibez strictly connects males ↔ females. Tap a profile to view, message or video-match.</p>
      <div className="subtabs">
        <button className={feed === 'foryou' ? 'on' : ''} onClick={() => setFeed('foryou')}>✨ For You</button>
        <button className={feed === 'new' ? 'on' : ''} onClick={() => setFeed('new')}>🆕 New Users</button>
      </div>
      <div className="search-row">
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, country, interest…" />
        <select value={country} onChange={e => setCountry(e.target.value)}>
          <option value="">All countries</option>
          {COUNTRIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {loading ? <div className="empty-box"><div className="spinner" /></div>
        : users.length === 0 ? (
          <div className="empty-box"><div className="big">🔭</div>
            <p>No {oppositeLabel} found {feed === 'new' ? 'who joined recently' : 'yet'} matching that search.<br />New people join Vibez every day — check back soon, or try Match!</p>
            <button className="btn-primary" style={{ marginTop: 16 }} onClick={goVideos}>🎥 Start a random video match</button>
          </div>
        ) : (
          <div className="grid">
            {users.map(u => (
              <div key={u.id} className="person-card" onClick={() => openProfile(u)}>
                <img src={avatarFor(u)} alt={u.name} loading="lazy" />
                {u.isNew && <span className="new-badge">NEW</span>}
                <div className="card-actions" onClick={e => e.stopPropagation()}>
                  <button className={`round-btn ${u.likedByMe ? 'liked' : ''}`} onClick={() => toggleLike(u)} aria-label="Like">{u.likedByMe ? '❤️' : '🤍'}</button>
                </div>
                <div className="person-shade">
                  <div className="person-name"><span className={`online-dot ${u.online ? '' : 'off'}`} />{u.name}, {u.age}</div>
                  <div className="person-meta">{u.country} · {u.online ? 'Online now' : u.isDemo ? 'Demo profile' : 'Away'}</div>
                  <div className="chips">{(u.interests || []).slice(0, 3).map(i => <span key={i} className="chip">{i}</span>)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
    </div>
  )
}

/* ================= MATCH (WebRTC) ================= */
function MatchView({ me, socket, toast, openChatWith, openProfile, autoStartNonce, onPaymentRequired }) {
  const [phase, setPhase] = useState('idle') // idle | searching | matched
  const [partner, setPartner] = useState(null)
  const [muted, setMuted] = useState(false)
  const [camOff, setCamOff] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [billing, setBilling] = useState(null)
  const [hasStream, setHasStream] = useState(false)
  const [error, setError] = useState('')
  const localRef = useRef(null), remoteRef = useRef(null)
  const pcRef = useRef(null), streamRef = useRef(null)
  const partnerRef = useRef(null)
  const matcherRef = useRef(null)
  const transportRef = useRef(null) // 'socket' | 'supa' for the current call
  const phaseRef = useRef('idle')
  phaseRef.current = phase

  useEffect(() => { partnerRef.current = partner }, [partner])

  const ensureCamera = async () => {
    if (streamRef.current) return streamRef.current
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
    streamRef.current = stream
    if (localRef.current) localRef.current.srcObject = stream
    setHasStream(true)
    return stream
  }

  // Turn the camera/mic fully OFF (releases the device, the indicator light goes out)
  const stopCamera = () => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    if (localRef.current) localRef.current.srcObject = null
    setHasStream(false); setCamOff(false); setMuted(false)
  }

  const cleanupPeer = () => {
    try { pcRef.current?.close() } catch {}
    pcRef.current = null
    if (remoteRef.current) remoteRef.current.srcObject = null
  }
  const cleanupAllRefs = useCallback(() => { cleanupPeer() }, [])

  const makePeer = (socket) => {
    cleanupPeer()
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] })
    pc.onicecandidate = (e) => { if (e.candidate) socket.emit('call:ice', { candidate: e.candidate }) }
    pc.ontrack = (e) => { if (remoteRef.current) remoteRef.current.srcObject = e.streams[0] }
    streamRef.current?.getTracks().forEach(t => pc.addTrack(t, streamRef.current))
    pcRef.current = pc
    return pc
  }

  useEffect(() => {
    if (!socket) return
    const onSearching = () => { setPhase('searching'); setPartner(null) }
    const onFound = async ({ partner: p, isInitiator, billing: b }) => {
      setPartner(p); setPhase('matched'); setSeconds(0); setError(''); setBilling(b || null)
      try {
        const pc = makePeer(socket)
        if (isInitiator) {
          const offer = await pc.createOffer()
          await pc.setLocalDescription(offer)
          socket.emit('call:offer', { sdp: pc.localDescription })
        }
      } catch (e) { console.error(e) }
    }
    const onOffer = async ({ sdp }) => {
      try {
        const pc = makePeer(socket)
        await pc.setRemoteDescription(sdp)
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        socket.emit('call:answer', { sdp: pc.localDescription })
      } catch (e) { console.error(e) }
    }
    const onAnswer = async ({ sdp }) => { try { await pcRef.current?.setRemoteDescription(sdp) } catch {} }
    const onIce = async ({ candidate }) => { try { await pcRef.current?.addIceCandidate(candidate) } catch {} }
    const onEnded = ({ reason }) => {
      cleanupPeer(); setPartner(null)
      if (phaseRef.current === 'matched') {
        toast(reason === 'insufficient_coins' ? '💸 Call ended — you ran out of coins! Top up to keep matching.' : reason === 'next' ? 'You skipped to the next person 👋' : 'Your partner left the call 👋')
        setPhase('idle'); setBilling(null)
        if (reason !== 'next') stopCamera()
      }
    }
    const onPayment = (payload) => { setPhase('idle'); onPaymentRequired?.(payload) }
    const onErr = ({ error }) => { setError(error); setPhase('idle'); toast(error) }
    socket.on('match:searching', onSearching)
    socket.on('match:found', onFound)
    socket.on('call:offer', onOffer)
    socket.on('call:answer', onAnswer)
    socket.on('call:ice', onIce)
    socket.on('match:ended', onEnded)
    socket.on('match:error', onErr)
    socket.on('match:payment_required', onPayment)
    return () => {
      socket.off('match:searching', onSearching); socket.off('match:found', onFound)
      socket.off('call:offer', onOffer); socket.off('call:answer', onAnswer)
      socket.off('call:ice', onIce); socket.off('match:ended', onEnded); socket.off('match:error', onErr); socket.off('match:payment_required', onPayment)
    }
  }, [socket])

  useEffect(() => {
    if (!supabase) return
    const matcher = createSupabaseMatcher({
      supabase,
      me,
      getStream: () => streamRef.current,
      callbacks: {
        onSearching: () => { setPhase('searching'); setPartner(null) },
        onFound: ({ partner: p }) => { setPartner(p); setPhase('matched'); setSeconds(0); setError('') },
        onEnded: (reason) => {
          setPartner(null)
          if (phaseRef.current !== 'matched') return
          toast(reason === 'insufficient_coins' ? '💸 Call ended — you ran out of coins! Top up to keep matching.' : reason === 'player_left' ? 'Your partner left the call 👋' : 'Call ended 👋')
          setPhase('idle'); setBilling(null)
          if (reason !== 'next') stopCamera()
        },
        onError: (msg) => { setError(msg); setPhase('idle'); toast(msg) },
        onRemoteStream: (stream) => { if (remoteRef.current) remoteRef.current.srcObject = stream },
        onBilling: (b) => setBilling(b),
        onPaymentRequired: (payload) => { setPhase('idle'); onPaymentRequired?.(payload) },
      },
    })
    matcherRef.current = matcher
    return () => matcher.dispose()
  }, [])

  useEffect(() => { if (localRef.current && streamRef.current && !localRef.current.srcObject) localRef.current.srcObject = streamRef.current }, [phase])

  useEffect(() => {
    if (phase !== 'matched') return
    const t = setInterval(() => setSeconds(s => s + 1), 1000)
    return () => clearInterval(t)
  }, [phase])

  const start = async () => {
    setError('')
    try {
      await ensureCamera()
      if (localRef.current && streamRef.current) localRef.current.srcObject = streamRef.current
      if (socket?.connected) { transportRef.current = 'socket'; setPhase('searching'); socket.emit('match:find') }
      else if (matcherRef.current) { transportRef.current = 'supa'; matcherRef.current.find() }
      else { setError('Realtime is not available. Check your internet connection and try again.'); setPhase('idle') }
    } catch {
      setError('🎥 Camera/mic access was blocked. Please allow camera & microphone in your browser, then tap Start Matching again.')
    }
  }

  useEffect(() => { if (autoStartNonce) start() }, [autoStartNonce])

  const stopSearch = () => {
    if (transportRef.current === 'supa') matcherRef.current?.end()
    else socket?.emit('match:stop-search')
    setPhase('idle'); setPartner(null)
    stopCamera()   // pressing stop matching turns the camera off
  }
  const endCall = () => {
    if (transportRef.current === 'supa') matcherRef.current?.end()
    else { cleanupPeer(); socket?.emit('match:end') }
    setPartner(null); setPhase('idle'); setBilling(null)
    stopCamera()   // ending the call turns the camera off
  }
  const next = async () => {
    cleanupPeer(); setPartner(null)
    await ensureCamera().catch(() => {})
    if (transportRef.current === 'supa') { matcherRef.current?.next(); return }
    socket?.emit('match:end')
    setPhase('searching')
    setTimeout(() => socket?.emit('match:find'), 250)
  }
  const toggleMute = () => {
    const on = !muted; setMuted(on)
    streamRef.current?.getAudioTracks().forEach(t => (t.enabled = !on))
  }
  const toggleCam = () => {
    const off = !camOff; setCamOff(off)
    streamRef.current?.getVideoTracks().forEach(t => (t.enabled = !off))
  }
  // stop local camera tracks when leaving the Match tab for good (component kept mounted while in app)
  useEffect(() => () => { streamRef.current?.getTracks().forEach(t => t.stop()) }, [])

  const oppositeLabel = me.gender === 'male' ? 'females only' : 'males only'
  return (
    <div>
      <h1 className="page-title">Match 🎥</h1>
      <p className="page-sub">Start a random video call with anyone, anywhere. Vibez is strict: {me.gender === 'male' ? 'males' : 'females'} are matched <b>only</b> with {oppositeLabel} — never the same gender.</p>
      {error && <div className="error">{error}</div>}
      <div className="credit-bar">
        {me.wallet?.inFreeWindow
          ? <span>🆓 First 7 days: <b>{me.wallet.freeMatches.remaining}/10</b> free matches · <b>{me.wallet.chatTickets.remaining}/5</b> chat tickets left</span>
          : <span>🪙 <b>{me.wallet?.coins ?? 0}</b> coins · calls <b>5 coins/min</b> after free matches</span>}
        <button className="small-btn" style={{ padding: '7px 14px' }} onClick={() => onPaymentRequired?.()}>🪙 Buy coins</button>
      </div>
      <div className="match-stage">
        <video ref={remoteRef} autoPlay playsInline style={{ display: phase === 'matched' ? 'block' : 'none' }} />
        {phase !== 'matched' && (
          <div ref={undefined} className="match-placeholder">
            {phase === 'searching' && <><span className="pulse-ring" /><span className="pulse-ring r2" /><span className="pulse-ring r3" /></>}
            <div className="globe">{phase === 'searching' ? '🌍' : '💞'}</div>
            <div style={{ fontSize: 21, fontWeight: 900 }}>{phase === 'searching' ? 'Searching the globe…' : 'Ready when you are'}</div>
            <div style={{ color: 'var(--muted)', fontSize: 14, lineHeight: 1.55, maxWidth: 380 }}>
              {phase === 'searching'
                ? `Looking for a ${me.gender === 'male' ? 'female' : 'male'} user who is also looking right now. Keep this tab open — it can take a few seconds.`
                : 'Your camera preview appears here. Tap Start Matching and we\'ll connect you face-to-face with a random person on the other side of the world.'}
            </div>
          </div>
        )}
        {phase === 'matched' && partner && (
          <div className="partner-bar">
            <img src={avatarFor(partner)} alt="" onClick={() => openProfile(partner)} style={{ cursor: 'pointer' }} />
            <div>
              <div style={{ fontWeight: 900, fontSize: 14 }}>{partner.name}, {partner.age}</div>
              <div style={{ fontSize: 11.5, color: '#e9d5ff' }}>{partner.country}</div>
            </div>
            <span className="match-timer">● {fmtDur(seconds)}</span>
            <span className="match-timer">{billing?.type === 'paid' ? `🪙 ${billing.perMinuteCost}/min` : '🆓 free match'}</span>
          </div>
        )}
        {hasStream && (
          <div className="video-self">
            <video ref={localRef} autoPlay playsInline muted />
            <span className="self-label">You{camOff ? ' · cam off' : ''}</span>
          </div>
        )}
      </div>

      <div className="match-controls">
        {phase === 'idle' && <button className="btn-primary" style={{ fontSize: 18, padding: '16px 34px' }} onClick={start}>🎥 Start Matching</button>}
        {phase !== 'matched' && hasStream && <button className="ctrl-btn" onClick={toggleCam} aria-label="Camera" title={camOff ? 'Turn camera on' : 'Turn camera off'}>{camOff ? '🚫' : '🎥'}</button>}
        {phase === 'searching' && <button className="btn-danger" onClick={stopSearch}>✕ Stop matching</button>}
        {phase === 'matched' && <>
          <button className="ctrl-btn" onClick={toggleMute} aria-label="Mute">{muted ? '🔇' : '🎙️'}</button>
          <button className="ctrl-btn" onClick={toggleCam} aria-label="Camera">{camOff ? '🚫' : '🎥'}</button>
          <button className="btn-primary" onClick={next}>⏭ Next person</button>
          <button className="ctrl-btn end" onClick={endCall}>End call</button>
        </>}
      </div>

      {phase === 'matched' && partner && (
        <div className="match-actions-row">
          <button className="small-btn" onClick={() => openChatWith(partner)}>💬 Message {partner.name}</button>
          <button className="small-btn" onClick={() => openProfile(partner)}>👤 View profile</button>
        </div>
      )}
      <div className="match-note">
        🪙 <b>Coins:</b> your first <b>10 matches are free</b> during your first 7 days on Vibez. After that, calls are charged <b>5 coins per minute</b> (first minute on connect) — if your balance runs out mid-call, the call ends. Tap <b>Buy coins</b> in the header anytime.
        <br />
        🛡️ <b>Safety first:</b> be respectful, keep it appropriate, and end the call anytime. Use “View profile → Report” if someone misbehaves. You must be 18+.
        <br />👥 Finding nobody? Open Vibez in a second browser or incognito window signed in as the opposite gender (try the ♀ Ava / ♂ Liam demo accounts) and tap Start Matching there too.
      </div>
    </div>
  )
}

/* ================= MESSAGES + HISTORY ================= */
function MessagesView({ me, token, socket, toast, conversations, refreshConversations, activeChatId, setActiveChatId, openProfile, onPaymentRequired }) {
  const [segment, setSegment] = useState('chats')
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [typing, setTyping] = useState(false)
  const [history, setHistory] = useState({ chats: [], calls: [] })
  const [histQ, setHistQ] = useState('')
  const bottomRef = useRef(null)
  const activeRef = useRef(activeChatId)
  activeRef.current = activeChatId

  const activeConv = conversations.find(c => c.id === activeChatId)
  const partner = activeConv?.partner

  const loadMessages = useCallback(async (id) => {
    if (!id) { setMessages([]); return }
    try {
      const data = await api(`/api/conversations/${id}/messages`, { token })
      setMessages(data.messages)
      refreshConversations()
    } catch (e) { toast(e.message) }
  }, [token])

  useEffect(() => { loadMessages(activeChatId) }, [activeChatId, loadMessages])
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, typing])

  useEffect(() => {
    const onNew = ({ conversationId, message }) => {
      if (conversationId === activeRef.current)
        setMessages(prev => prev.some(m => m.id === message.id) ? prev : [...prev, message])
      refreshConversations()
    }
    const onTyping = ({ conversationId, typing: t }) => { if (conversationId === activeRef.current) setTyping(t) }
    const onWinMsg = (e) => onNew(e.detail)
    const onWinTyping = (e) => onTyping(e.detail)
    window.addEventListener('vibez:message', onWinMsg)
    window.addEventListener('vibez:typing', onWinTyping)
    socket?.on('message:new', onNew)
    socket?.on('message:typing', onTyping)
    return () => {
      socket?.off('message:new', onNew); socket?.off('message:typing', onTyping)
      window.removeEventListener('vibez:message', onWinMsg); window.removeEventListener('vibez:typing', onWinTyping)
    }
  }, [socket, refreshConversations])

  useEffect(() => {
    if (segment !== 'history') return
    api('/api/history', { token }).then(setHistory).catch(e => toast(e.message))
  }, [segment, token])

  const send = async (e) => {
    e.preventDefault()
    const text = input.trim()
    if (!text || !activeChatId) return
    setInput('')
    socket?.emit('message:typing', { conversationId: activeChatId, typing: false })
    if (!socket?.connected && partner) broadcastToUser(partner.id, 'typing', { conversationId: activeChatId, typing: false, userId: me.id })
    try {
      const data = await api(`/api/conversations/${activeChatId}/messages`, { method: 'POST', token, body: { text } })
      setMessages(prev => [...prev, data.message])
      refreshConversations()
      if (!socket?.connected && partner) broadcastToUser(partner.id, 'message', { conversationId: activeChatId, message: data.message })
    } catch (ex) {
      if (ex.code === 'PAYMENT_REQUIRED') { toast(ex.message); onPaymentRequired?.() }
      else { toast(ex.message); setInput(text) }
    }
  }

  const onTypingInput = (val) => {
    setInput(val)
    if (activeChatId) socket?.emit('message:typing', { conversationId: activeChatId, typing: val.length > 0 })
    if (activeChatId && !socket?.connected && partner) broadcastToUser(partner.id, 'typing', { conversationId: activeChatId, typing: val.length > 0, userId: me.id })
  }

  // group messages by day
  const grouped = []
  messages.forEach(m => {
    const day = fmtDay(m.at)
    if (!grouped.length || grouped[grouped.length - 1].day !== day) grouped.push({ day, items: [] })
    grouped[grouped.length - 1].items.push(m)
  })

  const histCalls = history.calls.filter(c => !histQ || (c.partner?.name || '').toLowerCase().includes(histQ.toLowerCase()))
  const histChats = history.chats.filter(c => !histQ || (c.partner?.name || '').toLowerCase().includes(histQ.toLowerCase()))

  return (
    <div>
      <h1 className="page-title">Messages 💬</h1>
      <p className="page-sub">Chat with anyone you like — from Explore, a profile, or after a video match. Your full <b>History</b> of chats &amp; calls lives here too. {me.wallet?.inFreeWindow ? <>🎟️ <b>{me.wallet.chatTickets.remaining}/5</b> free chat tickets left in your first 7 days.</> : <>New chats cost <b>10 coins</b> (ticket) once free tickets are gone.</>}</p>
      <div className="segment">
        <button className={segment === 'chats' ? 'on' : ''} onClick={() => setSegment('chats')}>💬 Chats</button>
        <button className={segment === 'history' ? 'on' : ''} onClick={() => setSegment('history')}>🕘 History</button>
      </div>

      {segment === 'chats' ? (
        <div className={`msg-layout ${activeChatId ? 'chat-open' : ''}`}>
          <div className="chat-list">
            {conversations.length === 0 ? (
              <div className="empty-box"><div className="big">💬</div><p>No conversations yet.<br />Find someone in <b>Explore</b> or <b>Match</b>, tap 💬 Message, and your chat will appear here with its full history.</p></div>
            ) : conversations.map(c => (
              <button key={c.id} className={`chat-row ${c.id === activeChatId ? 'sel' : ''}`} onClick={() => setActiveChatId(c.id)}>
                <img src={avatarFor(c.partner)} alt="" />
                <div style={{ minWidth: 0 }}>
                  <div className="c-name"><span className={`online-dot ${c.partner?.online ? '' : 'off'}`} />{c.partner?.name}, {c.partner?.age}</div>
                  <div className="c-prev">{c.lastMessage ? (c.lastMessage.senderId === me.id ? 'You: ' : '') + c.lastMessage.text : 'Say hello 👋'}</div>
                </div>
                <div className="c-time">{c.lastMessage && fmtTime(c.lastMessage.at)}{c.unread > 0 && <span className="unread" style={{ display: 'flex', marginLeft: 'auto' }}>{c.unread}</span>}</div>
              </button>
            ))}
          </div>

          <div className="thread-pane">
            {partner ? <>
              <div className="thread-head">
                <button className="small-btn" style={{ padding: '7px 12px' }} onClick={() => setActiveChatId(null)}>←</button>
                <img src={avatarFor(partner)} alt="" onClick={() => openProfile(partner)} style={{ cursor: 'pointer' }} />
                <div onClick={() => openProfile(partner)} style={{ cursor: 'pointer', minWidth: 0 }}>
                  <div style={{ fontWeight: 900 }}>{partner.name}, {partner.age} <span className={`online-dot ${partner.online ? '' : 'off'}`} /></div>
                  <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>{partner.country} · tap for profile</div>
                </div>
              </div>
              <div className="thread-msgs">
                {messages.length === 0 && <div className="empty-box" style={{ padding: 30 }}><div className="big">👋</div><p>Say hello to {partner.name}!<br />This is the start of your conversation history.</p></div>}
                {grouped.map(g => (
                  <div key={g.day} style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    <div className="day-label">{g.day}</div>
                    {g.items.map(m => (
                      <div key={m.id} className={`bubble-row ${m.senderId === me.id ? 'mine' : ''}`}>
                        <div><div className="bubble">{m.text}</div><div className="bubble-time">{fmtTime(m.at)}{m.senderId === me.id ? ' ✓✓' : ''}</div></div>
                      </div>
                    ))}
                  </div>
                ))}
                {typing && <div className="typing">{partner.name} is typing…</div>}
                <div ref={bottomRef} />
              </div>
              <form className="composer" onSubmit={send}>
                <input value={input} onChange={e => onTypingInput(e.target.value)} placeholder={`Message ${partner.name}…`} />
                <button type="submit" className="send-btn" aria-label="Send">➤</button>
              </form>
            </> : (
              <div className="empty-box" style={{ margin: 'auto' }}><div className="big">💌</div><p>Pick a conversation on the left<br />or find someone new in Explore.</p></div>
            )}
          </div>
        </div>
      ) : (
        <div>
          <div className="search-row"><input value={histQ} onChange={e => setHistQ(e.target.value)} placeholder="Search your history by name…" /></div>
          <h2 className="section-h">🎥 Video calls</h2>
          {histCalls.length === 0 ? <p style={{ color: 'var(--muted)', marginBottom: 8 }}>No video calls yet — your past Match calls will show up here.</p>
            : histCalls.map(c => (
              <button key={c.id} className="history-item" onClick={() => c.partner && openProfile(c.partner)}>
                <span className="hist-ic">🎥</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 900 }}>{c.partner?.name || 'Former match'}{c.partner?.age ? `, ${c.partner.age}` : ''}</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)' }}>{fmtDay(c.endedAt)} · {fmtTime(c.endedAt)} · {fmtDur(c.durationSec)} call</div>
                </div>
                <span style={{ marginLeft: 'auto' }}>›</span>
              </button>
            ))}
          <h2 className="section-h">💬 Past conversations</h2>
          {histChats.length === 0 ? <p style={{ color: 'var(--muted)' }}>No past conversations yet.</p>
            : histChats.map(c => (
              <button key={c.id} className="history-item" onClick={() => { setSegment('chats'); setActiveChatId(c.id) }}>
                <img src={avatarFor(c.partner)} alt="" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 900 }}>{c.partner?.name}, {c.partner?.age}</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 320 }}>
                    {c.lastMessage ? `${c.lastMessage.senderId === me.id ? 'You: ' : ''}${c.lastMessage.text}` : 'No messages yet'} · {c.lastMessage ? `${fmtDay(c.lastMessage.at)} ${fmtTime(c.lastMessage.at)}` : ''}
                  </div>
                </div>
                <span style={{ marginLeft: 'auto' }}>›</span>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}

/* ================= WALLET / COINS ================= */
const FALLBACK_PACKS = [
  { id: 'starter', name: 'Starter', coins: 60, priceLabel: 'KES 150' },
  { id: 'popular', name: 'Popular ⭐', coins: 180, priceLabel: 'KES 390' },
  { id: 'pro', name: 'Pro', coins: 500, priceLabel: 'KES 990' },
]
function WalletModal({ token, me, toast, close, onWalletChanged }) {
  const [data, setData] = useState(null)
  const [busyPack, setBusyPack] = useState('')
  const [phone, setPhone] = useState(() => localStorage.getItem('vibez_mpesa_phone') || '')
  const [pending, setPending] = useState(null) // Daraja payment awaiting M-Pesa PIN / callback
  const load = useCallback(async () => {
    try { setData(await api('/api/me/wallet', { token })) } catch (e) { toast(e.message) }
  }, [token])
  useEffect(() => { load() }, [load])
  const buy = async (pack) => {
    const cleaned = phone.replace(/[\s-]/g, '')
    if (!/^(?:254|0)[17]\d{8}$/.test(cleaned)) { toast('📱 Enter a valid Safaricom number, e.g. 0712345678'); return }
    localStorage.setItem('vibez_mpesa_phone', cleaned)
    setBusyPack(pack.id)
    try {
      const r = await api('/api/wallet/purchase', { method: 'POST', token, body: { packId: pack.id, phone: cleaned } })
      if (r.payment?.status === 'pending') {
        // Daraja STK push sent — user approves with M-Pesa PIN; polling below watches for the callback
        setPending(r.payment)
        toast(`📲 M-Pesa STK push sent to ${cleaned} — enter your PIN to pay`)
      } else {
        setData({ wallet: r.wallet, packs: FALLBACK_PACKS, transactions: r.transactions })
        onWalletChanged?.()
        toast(`🎉 ${pack.coins} coins added! Balance: 🪙 ${r.wallet.coins}`)
      }
    } catch (e) { toast(e.message) } finally { setBusyPack('') }
  }

  // Poll Daraja payment status while an STK push is pending
  useEffect(() => {
    if (!pending) return
    let alive = true
    const check = async () => {
      try {
        const r = await api(`/api/wallet/purchase/${pending.id}/status`, { token })
        if (!alive) return
        if (r.payment.status === 'paid') {
          setPending(null); onWalletChanged?.(); await load()
          toast(`🎉 Payment confirmed${r.payment.mpesaReceipt ? ' · ' + r.payment.mpesaReceipt : ''}! +${r.payment.coins} coins 🪙`)
        } else if (r.payment.status === 'failed') {
          setPending(null)
          toast(`❌ M-Pesa payment failed${r.payment.failureReason ? ': ' + r.payment.failureReason : ''}`)
        }
      } catch {}
    }
    const t = setInterval(check, 3000)
    check()
    return () => { alive = false; clearInterval(t) }
  }, [pending?.id])
  const w = data?.wallet || me?.wallet
  const packs = data?.packs?.length ? data.packs : FALLBACK_PACKS
  const daysLeft = w ? Math.max(0, Math.ceil((w.freeWindowEndsAt - Date.now()) / 86400000)) : 0
  const bar = (used, limit) => (
    <div style={{ height: 9, borderRadius: 99, background: 'rgba(255,255,255,.12)', overflow: 'hidden', margin: '7px 0 3px' }}>
      <div style={{ height: '100%', width: `${Math.min(100, (used / limit) * 100)}%`, background: 'var(--grad)' }} />
    </div>
  )
  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="sheet" onClick={e => e.stopPropagation()} style={{ padding: '20px 20px 24px' }}>
        <button className="sheet-close" onClick={close}>✕</button>
        <h2 style={{ fontSize: 22, fontWeight: 900 }}>🪙 Wallet</h2>
        <div className="wallet-balance">🪙 {w?.coins ?? '…'}</div>
        <p style={{ color: 'var(--muted)', fontSize: 13.5, textAlign: 'center', marginBottom: 16 }}>coins · calls cost {w?.costs?.callPerMinute ?? 5}/min · a new chat ticket costs {w?.costs?.chatTicket ?? 10} coins</p>

        <div className="wallet-card">
          <div style={{ fontWeight: 900 }}>🎁 First 7 days free</div>
          <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 3 }}>
            {w?.inFreeWindow ? `You have ${daysLeft} day${daysLeft === 1 ? '' : 's'} of free allowances left (until ${fmtDay(w.freeWindowEndsAt)}).` : 'Your 7-day free window has ended — matches & chats are paid with coins.'}
          </p>
          <div style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}><span>🎥 Random matches</span><b>{w?.freeMatches.remaining ?? '…'}/{w?.freeMatches.limit ?? 10} free left</b></div>
            {w && bar(w.freeMatches.used, w.freeMatches.limit)}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5, marginTop: 8 }}><span>🎟️ Chat tickets</span><b>{w?.chatTickets.remaining ?? '…'}/{w?.chatTickets.limit ?? 5} free left</b></div>
            {w && bar(w.chatTickets.used, w.chatTickets.limit)}
          </div>
          <p className="kbd-note">One match counts when you're connected to someone. One chat ticket starts a new conversation (unlimited messages in it). After your free allowances: <b>calls are charged per minute</b> and each new chat costs <b>{w?.costs?.chatTicket ?? 10} coins</b>.</p>
        </div>

        <h3 style={{ margin: '20px 0 4px' }}>💳 Buy coins with M-Pesa</h3>
        <div className="field" style={{ marginTop: 10 }}>
          <label>📱 Safaricom number for the STK push</label>
          <input value={phone} onChange={e => { setPhone(e.target.value); localStorage.setItem('vibez_mpesa_phone', e.target.value) }} placeholder="0712 345 678" inputMode="tel" />
        </div>
        {pending && (
          <div className="ok" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span className="spinner" />
            <span style={{ flex: 1 }}>Waiting for M-Pesa payment of <b>{pending.packName}</b> ({pending.amountKES ?? pending.priceLabel} KES) on <b>{pending.phone}</b> — enter your PIN on the phone prompt to finish…</span>
            <button className="small-btn" onClick={() => setPending(null)}>Cancel</button>
          </div>
        )}
        <p className="kbd-note" style={{ marginTop: 0 }}>Pick a pack and we'll send an <b>M-Pesa STK push (Safaricom Daraja)</b> to your phone. Approve with your PIN and your coins land automatically.</p>
        <div className="pack-grid">
          {packs.map(pack => (
            <div key={pack.id} className="pack-card">
              <div style={{ fontSize: 26 }}>🪙</div>
              <div style={{ fontWeight: 900 }}>{pack.coins}</div>
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>{pack.name} · {pack.priceLabel}</div>
              <button className="btn-primary" style={{ marginTop: 10, padding: '10px 18px', fontSize: 14, width: '100%' }} disabled={busyPack === pack.id} onClick={() => buy(pack)}>
                {busyPack === pack.id ? '…' : 'Buy'}
              </button>
            </div>
          ))}
        </div>

        <h3 style={{ margin: '20px 0 10px' }}>🧾 Recent activity</h3>
        {(data?.transactions || []).length === 0
          ? <p style={{ color: 'var(--muted)', fontSize: 13.5 }}>No coin activity yet — your free matches & tickets don't cost anything.</p>
          : data.transactions.map(t => (
            <div key={t.id} className="tx-row">
              <span>{t.type === 'mpesa_purchase' || t.type === 'purchase' ? '📲' : t.type === 'call_minute' ? '🎥' : t.type === 'chat_ticket' ? '🎟️' : '🎁'} {t.note}</span>
              <b style={{ color: t.amount > 0 ? '#4ade80' : t.amount < 0 ? '#fda4af' : 'var(--muted)' }}>{t.amount > 0 ? `+${t.amount}` : t.amount || 'free'}</b>
            </div>
          ))}
      </div>
    </div>
  )
}

/* ================= PROFILE SHEET ================= */
function ProfileSheet({ user, me, token, toast, close, onMessage, onVideoMatch, onChanged, showEdit }) {
  const isMe = showEdit
  const [form, setForm] = useState({ name: user.name || '', gender: user.gender || '', age: user.age || '', country: user.country || '🌍 Worldwide', bio: user.bio || '', photoUrl: user.photoUrl || '', interests: (user.interests || []).join(', ') })
  const [err, setErr] = useState(''); const [ok, setOk] = useState('')
  const [pw, setPw] = useState({ current: '', next: '' })
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }))

  const presets = user.gender === 'female'
    ? ['1494790108377-be9c29b29330','1524504388940-b1c1722653e1','1529626455594-4ff0802cfb7e','1531123897727-8f129e1688ce','1573496359142-b8d87734a5a2','1517841905240-472988babdf9','1438761681033-6461ffad8d80','1508214751196-bcfd4ca60f91','1544005313-94ddf0286df2','1531746020798-e6953c6e8e04'].map(id => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=800&h=1000&q=80`)
    : [32, 22, 45, 85, 75, 11, 36, 52, 64].map(n => `https://randomuser.me/api/portraits/men/${n}.jpg`)

  const save = async (e) => {
    e.preventDefault(); setErr(''); setOk('')
    try {
      const data = await api('/api/me', {
        method: 'PATCH', token,
        body: { name: form.name, gender: form.gender, age: Number(form.age), country: form.country, bio: form.bio, photoUrl: form.photoUrl, interests: form.interests.split(',').map(s => s.trim()).filter(Boolean).slice(0, 8) },
      })
      onChanged(data.user); setOk('Profile saved ✅')
    } catch (ex) { setErr(ex.message) }
  }
  const changePw = async (e) => {
    e.preventDefault(); setErr(''); setOk('')
    try {
      await api('/api/me/change-password', { method: 'POST', token, body: { currentPassword: pw.current, newPassword: pw.next } })
      setPw({ current: '', next: '' }); setOk('Password changed ✅')
    } catch (ex) { setErr(ex.message) }
  }
  const report = async () => {
    try { await api('/api/reports', { method: 'POST', token, body: { userId: user.id, reason: `Reported from profile (${new Date().toISOString()})` } }); toast('Thanks — our team will review this person. 🛡️'); close() }
    catch (e) { toast(e.message) }
  }
  const block = async () => {
    if (!confirm(`Block ${user.name}? They will disappear from your Explore, Match and Messages.`)) return
    try { await api(`/api/users/${user.id}/block`, { method: 'POST', token, body: {} }); toast(`${user.name} blocked 🚫`); close(); onChanged(me, true) }
    catch (e) { toast(e.message) }
  }
  const like = async () => {
    try { const r = await api(`/api/users/${user.id}/like`, { method: 'POST', token, body: {} }); toast(r.liked ? (r.mutual ? '💞 Mutual like! Message them from Chats.' : `❤️ You liked ${user.name}`) : 'Like removed') }
    catch (e) { toast(e.message) }
  }

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="sheet" onClick={e => e.stopPropagation()}>
        <div className="profile-hero">
          <button className="sheet-close" onClick={close}>✕</button>
          <img src={avatarFor(isMe ? { ...user, photoUrl: form.photoUrl } : user)} alt={user.name} />
          <div className="shade">
            <div className="person-name" style={{ fontSize: 26 }}><span className={`online-dot ${user.online ? '' : 'off'}`} />{user.name}{user.age ? `, ${user.age}` : ''}</div>
            <div className="person-meta">{user.country} · {user.online ? 'Online now' : 'Away'} · Joined {fmtDay(user.createdAt)}</div>
          </div>
        </div>
        {err && <div className="error">{err}</div>}{ok && <div className="ok">{ok}</div>}
        {!isMe && (
          <div className="profile-actions">
            <button className="btn-primary" onClick={() => onMessage(user)}>💬 Message</button>
            <button className="btn-ghost" onClick={() => onVideoMatch(user)}>🎥 Match</button>
            <button className="btn-ghost" onClick={like}>❤️ Like</button>
          </div>
        )}
        {(user.bio || isMe) && <p style={{ lineHeight: 1.6, color: '#f3e8ff', marginBottom: 10 }}>{user.bio || 'No bio yet — add one below!'}</p>}
        {(user.interests || []).length > 0 && <div className="chips" style={{ marginBottom: 14 }}>{user.interests.map(i => <span key={i} className="chip">{i}</span>)}</div>}

        {isMe ? (
          <form onSubmit={save}>
            <h3 style={{ margin: '8px 0 12px' }}>✏️ Edit my details</h3>
            <div className="field"><label>Display name</label><input value={form.name} onChange={set('name')} /></div>
            <div className="field"><label>I am (controls who you can match with)</label>
              <div className="gender-pills">
                <button type="button" className={form.gender === 'female' ? 'on' : ''} onClick={() => setForm(f => ({ ...f, gender: 'female' }))}>♀ Female</button>
                <button type="button" className={form.gender === 'male' ? 'on' : ''} onClick={() => setForm(f => ({ ...f, gender: 'male' }))}>♂ Male</button>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <div className="field" style={{ flex: 1 }}><label>Age</label><input type="number" min="18" max="99" value={form.age} onChange={set('age')} /></div>
              <div className="field" style={{ flex: 2 }}><label>Country</label><select value={form.country} onChange={set('country')}>{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></div>
            </div>
            <div className="field"><label>Bio</label><textarea rows="3" value={form.bio} onChange={set('bio')} placeholder="Tell the world about you…" /></div>
            <div className="field"><label>Interests (comma separated)</label><input value={form.interests} onChange={set('interests')} placeholder="Music, Travel, Football" /></div>
            <div className="field"><label>Photo — pick one or paste an image URL</label>
              <div className="avatar-picker">
                {presets.map(p => <img key={p} src={p} className={form.photoUrl === p ? 'on' : ''} onClick={() => setForm(f => ({ ...f, photoUrl: p }))} alt="" />)}
              </div>
              <input value={form.photoUrl} onChange={set('photoUrl')} placeholder="https://…your photo…" style={{ marginTop: 8 }} />
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 8 }}>Signed up with: <b>{user.email}</b>{user.googleLinked ? ' · Google linked ✓' : ''}</p>
            <button className="btn-primary" style={{ width: '100%' }}>Save changes</button>
          </form>
        ) : (
          <div style={{ display: 'flex', gap: 9, marginTop: 6 }}>
            <button className="btn-ghost" style={{ flex: 1 }} onClick={report}>🚨 Report</button>
            <button className="btn-ghost" style={{ flex: 1, color: '#fda4af' }} onClick={block}>🚫 Block</button>
          </div>
        )}

        {isMe && (
          <form onSubmit={changePw} style={{ marginTop: 22 }}>
            <h3 style={{ marginBottom: 12 }}>🔑 Change password</h3>
            <div className="field"><label>Current password</label><input type="password" value={pw.current} onChange={e => setPw(p => ({ ...p, current: e.target.value }))} placeholder={user.googleLinked ? 'Leave blank if you only use Google' : ''} /></div>
            <div className="field"><label>New password</label><input type="password" value={pw.next} onChange={e => setPw(p => ({ ...p, next: e.target.value }))} /></div>
            <button className="btn-ghost" style={{ width: '100%' }}>Update password</button>
          </form>
        )}
      </div>
    </div>
  )
}

/* ================= SHELL ================= */
export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('vibez_token') || '')
  const [me, setMe] = useState(null)
  const [booted, setBooted] = useState(false)
  const [tab, setTab] = useState('explore')
  const [toastMsg, setToastMsg] = useState('')
  const [conversations, setConversations] = useState([])
  const [activeChatId, setActiveChatId] = useState(null)
  const [viewUser, setViewUser] = useState(null)
  const [showSettings, setShowSettings] = useState(false)
  const [matchNonce, setMatchNonce] = useState(0)
  const [walletOpen, setWalletOpen] = useState(false)
  const refreshMe = useCallback(async () => {
    if (!token) return
    try { const d = await api('/api/me', { token }); setMe(d.user) } catch {}
  }, [token])
  const socketRef = useRef(null)
  const [socket, setSocket] = useState(null)
  const toastTimer = useRef(null)

  const toast = useCallback((msg) => {
    setToastMsg(msg); clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastMsg(''), 3600)
  }, [])

  const onAuth = (tok, user) => {
    localStorage.setItem('vibez_token', tok); setToken(tok); setMe(user); setBooted(true)
    // Lets install tracking link this device's install record to the account.
    window.dispatchEvent(new Event('vibez:auth'))
  }
  const logout = () => {
    socketRef.current?.disconnect(); socketRef.current = null; setSocket(null)
    localStorage.removeItem('vibez_token'); setToken(''); setMe(null); setConversations([]); setActiveChatId(null); setTab('explore')
  }
  const refreshConversations = useCallback(async () => {
    if (!token) return
    try { const d = await api('/api/conversations', { token }); setConversations(d.conversations) } catch {}
  }, [token])

  // restore session
  useEffect(() => {
    if (!token) { setBooted(true); return }
    api('/api/me', { token }).then(d => setMe(d.user)).catch(() => { localStorage.removeItem('vibez_token'); setToken('') }).finally(() => setBooted(true))
  }, [token === '']) // only on first mount-ish; token changes handled by onAuth

  // socket + conversations when logged in with a complete profile
  useEffect(() => {
    if (!token || !me?.gender || !me?.age) return
    if (!socketRef.current) {
      const s = io(API_BASE || undefined, { auth: { token } })
      socketRef.current = s; setSocket(s)
      s.on('connect_error', () => {})
      s.on('message:new', () => refreshConversations())
      s.on('wallet:update', () => refreshMe())
    }
    refreshConversations()
  }, [token, me?.gender, me?.age])

  // Realtime chat/typing over Supabase broadcast (works on the deployed app,
  // where the Socket.IO server can't run). Socket.IO path stays for full hosts.
  useEffect(() => {
    if (!supabase || !me?.id) return
    const ch = subscribeUserChannel(me.id, {
      message: (payload) => window.dispatchEvent(new CustomEvent('vibez:message', { detail: payload })),
      typing: (payload) => window.dispatchEvent(new CustomEvent('vibez:typing', { detail: payload })),
    })
    return () => ch?.unsubscribe()
  }, [me?.id])

  const changedMe = (user) => { setMe(user); if (user?.gender) setShowSettings(false) }

  const openChatWith = async (partner) => {
    try {
      const data = await api('/api/conversations', { method: 'POST', token, body: { withUserId: partner.id } })
      await refreshConversations()
      setTab('messages'); setActiveChatId(data.conversation.id); setViewUser(null)
    } catch (e) {
      if (e.code === 'PAYMENT_REQUIRED') { setWalletOpen(true); refreshMe() }
      toast(e.message)
    }
  }
  const goMatch = () => { setViewUser(null); setTab('match'); setTimeout(() => setMatchNonce(n => n + 1), 60) }

  const totalUnread = conversations.reduce((s, c) => s + (c.unread || 0), 0)

  if (!booted) return <div className="auth-wrap"><div className="spinner" /></div>
  if (!me) return <><div className="ambient" /><AuthScreen onAuth={onAuth} toast={toast} />{toastMsg && <div className="toast">{toastMsg}</div>}</>
  if (!me.gender || !me.age) return <><div className="ambient" /><Onboarding user={me} token={token} onDone={setMe} onLogout={logout} /></>

  return (
    <>
      <div className="ambient" />
      <div className="app-shell">
        <header className="topbar">
          <div className="logo"><span className="logo-mark">💞</span><span>Vibez</span></div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="coin-pill" onClick={() => setWalletOpen(true)} title="Wallet — buy coins">🪙 {me.wallet?.coins ?? 0}<span>+</span></button>
          <button className="me-btn" onClick={() => setShowSettings(true)}>
            <img src={avatarFor(me)} alt="" /><span>{me.name}</span><span style={{ opacity: .7 }}>⚙️</span>
          </button>
          </div>
        </header>
        <main className="page">
          <div style={{ display: tab === 'explore' ? 'block' : 'none' }}>
            <ExploreView me={me} token={token} toast={toast} openProfile={setViewUser} goVideos={() => setTab('match')} />
          </div>
          <div style={{ display: tab === 'match' ? 'block' : 'none' }}>
            <MatchView me={me} socket={socket} toast={toast} openChatWith={openChatWith} openProfile={setViewUser} autoStartNonce={matchNonce} onPaymentRequired={(p) => { if (p?.error) toast(p.error); refreshMe(); setWalletOpen(true) }} />
          </div>
          <div style={{ display: tab === 'messages' ? 'block' : 'none' }}>
            <MessagesView me={me} token={token} socket={socket} toast={toast} conversations={conversations} refreshConversations={refreshConversations} activeChatId={activeChatId} setActiveChatId={setActiveChatId} openProfile={setViewUser} onPaymentRequired={() => { refreshMe(); setWalletOpen(true) }} />
          </div>
        </main>
        <nav className="bottom-nav">
          <button className={tab === 'explore' ? 'on' : ''} onClick={() => setTab('explore')}><span className="ic">🧭</span>Explore</button>
          <button className={tab === 'match' ? 'on' : ''} onClick={() => setTab('match')}><span className="ic">🎥</span>Match</button>
          <button className={tab === 'messages' ? 'on' : ''} onClick={() => setTab('messages')}><span className="ic">💬</span>Messages{tab === 'messages' && totalUnread > 0 ? null : totalUnread > 0 && <span className="nav-badge">{totalUnread}</span>}</button>
        </nav>
      </div>

      {walletOpen && <WalletModal token={token} me={me} toast={toast} close={() => setWalletOpen(false)} onWalletChanged={refreshMe} />}
      {viewUser && <ProfileSheet user={viewUser} me={me} token={token} toast={toast} close={() => setViewUser(null)} onMessage={openChatWith} onVideoMatch={() => goMatch()} onChanged={(u) => { setMe(u); setViewUser(null) }} />}
      {showSettings && <ProfileSheet user={me} me={me} token={token} toast={toast} close={() => setShowSettings(false)} onMessage={() => {}} onVideoMatch={() => {}} onChanged={changedMe} showEdit />}
      {showSettings && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 70, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
          <div style={{ pointerEvents: 'auto', marginBottom: 10, display: 'flex', gap: 8 }}>
            <button className="btn-danger" onClick={logout}>Log out</button>
            <button className="btn-ghost" onClick={async () => { if (confirm('Delete your Vibez account permanently?')) { try { await api('/api/me', { method: 'DELETE', token }); logout() } catch (e) { toast(e.message) } } }}>Delete account</button>
          </div>
        </div>
      )}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </>
  )
}
