import { useCallback, useEffect, useState } from 'react'
import './admin.css'

const TOKEN_KEY = 'vibez_admin_token'
const API_BASE = import.meta.env.VITE_API_BASE || ''
async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(API_BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; throw e }
  return data
}
const avatar = (u) => u?.photoUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(u?.name || '?')}&background=8b5cf6&color=fff&size=128`
const fmtN = (n) => (n ?? 0).toLocaleString()
const fmtDate = (t) => t ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const fmtDT = (t) => t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'
const fmtDur = (s) => `${Math.floor((s || 0) / 60)}:${String((s || 0) % 60).padStart(2, '0')}`

/* ---------- small UI pieces ---------- */
function Stat({ icon, label, value, sub }) {
  return <div className="adm-stat"><div className="adm-stat-ic">{icon}</div><div><div className="adm-stat-v">{value}</div><div className="adm-stat-l">{label}</div>{sub && <div className="adm-stat-s">{sub}</div>}</div></div>
}
function Chips({ options, value, onChange }) {
  return <div className="adm-chips">{options.map(o => <button key={o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>
}
function Modal({ title, onClose, children, wide }) {
  return (
    <div className="adm-modal-bg" onClick={onClose}>
      <div className={`adm-modal ${wide ? 'wide' : ''}`} onClick={e => e.stopPropagation()}>
        <div className="adm-modal-head"><h3>{title}</h3><button className="adm-x" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  )
}
function Badge({ tone, children }) { return <span className={`adm-badge ${tone || ''}`}>{children}</span> }

/* ---------- login ---------- */
function AdminLogin({ onLogin }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      const d = await api('/api/auth/email/login', { method: 'POST', body: { email, password } })
      if (!d.user?.isAdmin) { setErr('This account is not an administrator. Use the admin account or ask an admin to promote you.'); return }
      localStorage.setItem(TOKEN_KEY, d.token)
      onLogin(d.token, d.user)
    } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <div className="adm-login-wrap">
      <form className="adm-login" onSubmit={submit}>
        <div className="adm-logo">💞 <span>Vibez <b>Admin</b></span></div>
        <p className="adm-muted">Administration console for the Vibez app. Shares the same database as the live app.</p>
        {err && <div className="error">{err}</div>}
        <div className="field"><label>Admin email</label><input value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@vibez.app" autoFocus /></div>
        <div className="field"><label>Password</label><input type="password" value={password} onChange={e => setPassword(e.target.value)} /></div>
        <button className="btn-primary" style={{ width: '100%' }} disabled={busy}>{busy ? 'Signing in…' : 'Sign in to console'}</button>
        <p className="adm-foot">Credentials for the provisioned admin are in <code>.admin-credentials</code> on the server checkout. Admins can also be added with <code>ADMIN_EMAILS</code>.</p>
      </form>
    </div>
  )
}

/* ---------- overview ---------- */
function Overview({ token, onAuthLost, toast }) {
  const [stats, setStats] = useState(null)
  const [recentUsers, setRecentUsers] = useState([])
  const [recentPays, setRecentPays] = useState([])
  useEffect(() => {
    (async () => {
      try {
        const [s, u, p] = await Promise.all([
          api('/api/admin/stats', { token }), api('/api/admin/users?limit=6', { token }), api('/api/admin/payments', { token }),
        ])
        setStats(s.stats); setRecentUsers(u.users); setRecentPays(p.payments.slice(0, 6))
      } catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
    })()
  }, [token])
  if (!stats) return <div className="adm-empty">Loading…</div>
  return (
    <div>
      <h1 className="adm-h1">Overview</h1>
      <p className="adm-sub">Everything happening on the app right now. Updated {fmtDT(stats.updatedAt)}.</p>
      <div className="adm-stats">
        <Stat icon="👥" label="Users" value={fmtN(stats.users)} sub={`+${stats.newUsers7d} this week · ${stats.active7d} active`} />
        <Stat icon="📱" label="App installs" value={fmtN(stats.installs?.installed || 0)} sub={`${fmtN(stats.installs?.devices || 0)} devices · ${fmtN(stats.installs?.activeNow || 0)} active now · ${fmtN(stats.installs?.usersInstalled || 0)} users`} />
        <Stat icon="🟢" label="Online now" value={fmtN(stats.online)} sub={`${stats.byGender.male} ♂ · ${stats.byGender.female} ♀ · ${stats.byGender.unset} unset`} />
        <Stat icon="🎥" label="Video calls" value={fmtN(stats.calls)} sub={`${fmtN(stats.callMinutes)} minutes total`} />
        <Stat icon="💬" label="Conversations" value={fmtN(stats.conversations)} sub={`${fmtN(stats.messages)} messages`} />
        <Stat icon="📲" label="M-Pesa revenue" value={`KES ${fmtN(stats.revenueKES)}`} sub={`${stats.payments.paid} paid · ${stats.payments.pending} pending · ${stats.payments.failed} failed`} />
        <Stat icon="🪙" label="Coins outstanding" value={fmtN(stats.coinsOutstanding)} sub="in user wallets" />
        <Stat icon="🚨" label="Open reports" value={fmtN(stats.reports.open)} sub={`${stats.reports.resolved} resolved`} />
        <Stat icon="🛡️" label="Admins / banned" value={`${stats.admins} / ${stats.banned}`} sub="accounts" />
      </div>
      <div className="adm-two">
        <div className="adm-card">
          <div className="adm-card-h">🆕 Newest users</div>
          {recentUsers.map(u => (
            <div key={u.id} className="adm-row">
              <img className="adm-av" src={avatar(u)} alt="" />
              <div className="adm-row-main"><b>{u.name}</b><span>{u.email} · {u.country}</span></div>
              <span className="adm-muted">{fmtDate(u.createdAt)}</span>
            </div>
          ))}
        </div>
        <div className="adm-card">
          <div className="adm-card-h">📲 Latest M-Pesa payments</div>
          {recentPays.length === 0 && <div className="adm-muted" style={{ padding: 12 }}>No payments yet.</div>}
          {recentPays.map(p => (
            <div key={p.id} className="adm-row">
              <div className="adm-row-main"><b>{p.user?.name || p.userId}</b><span>{p.packName} · KES {p.amountKES} · {p.phone}</span></div>
              <Badge tone={p.status === 'paid' ? 'good' : p.status === 'failed' ? 'bad' : 'warn'}>{p.status}</Badge>
            </div>
          ))}
        </div>
      </div>
      <div className="adm-card">
        <div className="adm-card-h">💰 Pricing configuration</div>
        <div className="adm-kv"><span>Call cost</span><b>{stats.pricing.callPerMinute} coins / minute</b></div>
        <div className="adm-kv"><span>Chat ticket (new conversation)</span><b>{stats.pricing.chatTicket} coins</b></div>
        <div className="adm-kv"><span>Free window</span><b>First {stats.pricing.freeDays} days: {stats.pricing.freeMatchLimit} matches + {stats.pricing.freeChatLimit} chat tickets</b></div>
        <div className="adm-kv"><span>Coin packs</span><b>{stats.pricing.packs.map(p => `${p.coins} coins / KES ${p.priceKES}`).join(' · ')}</b></div>
      </div>
    </div>
  )
}

/* ---------- user detail ---------- */
function UserModal({ user, token, onClose, onUpdated, onDeleted, toast, onAuthLost }) {
  const [u, setU] = useState(user)
  const [coins, setCoins] = useState(''); const [note, setNote] = useState('')
  const [banReason, setBanReason] = useState('')
  const [edit, setEdit] = useState({ name: user.name || '', gender: user.gender || '', age: user.age || '', country: user.country || '' })
  const [busy, setBusy] = useState(false)
  const call = async (path, opts) => {
    try { setBusy(true); return await api(path, { ...opts, token }) }
    catch (e) { if (e.status === 401 || e.status === 403 && /admin access/i.test(e.message)) onAuthLost(e.message); else toast(e.message); throw e }
    finally { setBusy(false) }
  }
  const patch = async (body) => {
    const d = await call(`/api/admin/users/${u.id}`, { method: 'PATCH', body })
    setU(d.user); onUpdated(d.user)
  }
  const doBan = () => { if (u.banned) patch({ banned: false }).then(() => toast('User unbanned')); else patch({ banned: true, banReason: banReason || 'Violation of Vibez rules' }).then(() => toast('User banned')) }
  const doAdmin = () => patch({ isAdmin: !u.isAdmin }).then(() => toast(u.isAdmin ? 'Admin revoked' : 'Admin granted'))
  const doCoins = () => { const d = parseInt(coins, 10); if (!d) return toast('Enter a coin amount'); patch({ coinsDelta: d, note }).then(() => { setCoins(''); setNote(''); toast(`Coins adjusted (${d > 0 ? '+' : ''}${d})`) }) }
  const doDelete = async () => {
    if (!confirm(`Permanently delete ${u.name} (${u.email})? Their conversations are removed. Payments are kept for records.`)) return
    try { await call(`/api/admin/users/${u.id}`, { method: 'DELETE' }); onDeleted(u.id); toast('User deleted') } catch {}
  }
  const doEdit = () => call(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { ...edit, age: Number(edit.age) || undefined, gender: edit.gender || null } }).then(d => { setU(d.user); onUpdated(d.user); toast('Profile updated') }).catch(() => {})
  const doReset = () => patch({ resetFree: true }).then(() => toast('Free allowances reset'))
  return (
    <Modal title={`${u.name}`} onClose={onClose} wide>
      <div className="adm-user-head">
        <img className="adm-av big" src={avatar(u)} alt="" />
        <div style={{ flex: 1 }}>
          <div className="adm-user-name">{u.name}, {u.age || '?'} {u.isAdmin && <Badge tone="violet">ADMIN</Badge>} {u.banned && <Badge tone="bad">BANNED</Badge>} {u.online && <Badge tone="good">ONLINE</Badge>}</div>
          <div className="adm-muted">{u.email} · {u.country} · {u.gender || 'gender unset'} · joined {fmtDate(u.createdAt)}</div>
          {u.installed && <div className="adm-muted">📱 App installed{u.installPlatform ? ` on ${u.installPlatform}` : ''} · since {fmtDate(u.installedAt)} · last open {fmtDT(u.lastAppOpenAt)} · {u.installDevices} device{u.installDevices === 1 ? '' : 's'}</div>}
          <div className="adm-muted">🪙 {fmtN(u.coins)} coins · {u.freeMatchesUsed}/10 free matches used · {u.chatTicketsUsed}/5 chat tickets used</div>
          {u.banned && u.banReason && <div className="adm-warn">Ban reason: {u.banReason}</div>}
        </div>
      </div>
      <div className="adm-stat-shelf">
        <div><b>{u.stats.conversations}</b><span>chats</span></div>
        <div><b>{u.stats.messages}</b><span>messages</span></div>
        <div><b>{u.stats.calls}</b><span>calls</span></div>
        <div><b>{u.stats.callMinutes}m</b><span>call time</span></div>
        <div><b>{u.stats.coinsSpent}</b><span>coins spent</span></div>
        <div><b>KES {fmtN(u.stats.paymentsKES)}</b><span>{u.stats.paymentsPaid} paid</span></div>
      </div>
      <div className="adm-actions-grid">
        <div className="adm-box">
          <h4>🪙 Adjust coins</h4>
          <div className="adm-inline"><input placeholder="e.g. 100 or -50" value={coins} onChange={e => setCoins(e.target.value)} /><input placeholder="Note" value={note} onChange={e => setNote(e.target.value)} /><button className="btn-ghost" disabled={busy} onClick={doCoins}>Apply</button></div>
        </div>
        <div className="adm-box">
          <h4>{u.banned ? '🚫 Banned' : '🛡️ Moderation'}</h4>
          {!u.banned && <div className="adm-inline"><input placeholder="Ban reason (optional)" value={banReason} onChange={e => setBanReason(e.target.value)} /><button className="btn-danger" disabled={busy} onClick={doBan}>Ban</button></div>}
          {u.banned && <button className="btn-ghost" disabled={busy} onClick={doBan}>Unban user</button>}
          <div className="adm-inline" style={{ marginTop: 8 }}>
            <button className="btn-ghost" disabled={busy} onClick={doAdmin}>{u.isAdmin ? 'Revoke admin' : 'Make admin'}</button>
            <button className="btn-ghost" disabled={busy} onClick={doReset}>Reset free allowances</button>
          </div>
        </div>
        <div className="adm-box">
          <h4>✏️ Edit profile</h4>
          <div className="adm-inline"><input placeholder="Name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /><input placeholder="Age" value={edit.age} onChange={e => setEdit({ ...edit, age: e.target.value })} /></div>
          <div className="adm-inline" style={{ marginTop: 6 }}>
            <select value={edit.gender} onChange={e => setEdit({ ...edit, gender: e.target.value })}><option value="">Gender…</option><option value="female">Female</option><option value="male">Male</option></select>
            <input placeholder="Country" value={edit.country} onChange={e => setEdit({ ...edit, country: e.target.value })} /><button className="btn-ghost" disabled={busy} onClick={doEdit}>Save</button>
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn-danger" disabled={busy} onClick={doDelete}>Delete user permanently</button>
      </div>
    </Modal>
  )
}

/* ---------- users ---------- */
function Users({ token, onAuthLost, toast }) {
  const [q, setQ] = useState(''); const [filter, setFilter] = useState('all')
  const [data, setData] = useState({ users: [], total: 0 }); const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const load = useCallback(async () => {
    setLoading(true)
    try { setData(await api(`/api/admin/users?q=${encodeURIComponent(q)}&filter=${filter}`, { token })) }
    catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
    finally { setLoading(false) }
  }, [q, filter, token])
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t) }, [load])
  const onUpdated = (u) => { setData(d => ({ ...d, users: d.users.map(x => x.id === u.id ? u : x) })); setSelected(u) }
  const onDeleted = (id) => { setData(d => ({ ...d, users: d.users.filter(x => x.id !== id), total: d.total - 1 })); setSelected(null) }
  return (
    <div>
      <h1 className="adm-h1">Users</h1>
      <p className="adm-sub">{data.total} accounts · moderate, adjust coins, edit profiles and ban</p>
      <div className="adm-toolbar">
        <input className="adm-search" placeholder="Search name, email, id or country…" value={q} onChange={e => setQ(e.target.value)} />
        <Chips value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'new', label: 'New (7d)' }, { value: 'online', label: 'Online' }, { value: 'installed', label: '📱 Installed' }, { value: 'admin', label: 'Admins' }, { value: 'banned', label: 'Banned' }]} />
      </div>
      {loading ? <div className="adm-empty">Loading…</div> : data.users.length === 0 ? <div className="adm-empty">No users match.</div> : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>User</th><th>Gender / Age</th><th>Country</th><th>Coins</th><th>Flags</th><th>Joined</th></tr></thead>
            <tbody>
              {data.users.map(u => (
                <tr key={u.id} onClick={() => setSelected(u)}>
                  <td><div className="adm-cell-user"><img className="adm-av" src={avatar(u)} alt="" /><div><b>{u.name}</b><span>{u.email}</span></div></div></td>
                  <td>{u.gender || '—'} / {u.age || '—'}</td>
                  <td>{u.country}</td>
                  <td>🪙 {fmtN(u.coins)}</td>
                  <td>{u.isAdmin && <Badge tone="violet">ADMIN</Badge>} {u.banned && <Badge tone="bad">BANNED</Badge>} {u.online && <Badge tone="good">ON</Badge>} {u.installed && <Badge tone="warn">📱 APP</Badge>} {u.isSeed && <Badge>SEED</Badge>}</td>
                  <td className="adm-muted">{fmtDate(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {selected && <UserModal user={selected} token={token} onClose={() => setSelected(null)} onUpdated={onUpdated} onDeleted={onDeleted} toast={toast} onAuthLost={onAuthLost} />}
    </div>
  )
}

/* ---------- installs ---------- */
function Installs({ token, onAuthLost, toast }) {
  const [data, setData] = useState(null)
  const [filter, setFilter] = useState('all')
  const load = useCallback(async () => {
    try { setData(await api('/api/admin/installs', { token })) }
    catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
  }, [token])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])
  if (!data) return <div className="adm-empty">Loading…</div>
  const cutoff = Date.now() - 5 * 60000
  const rows = data.installs.filter(i =>
    filter === 'installed' ? !!i.installedAt
      : filter === 'active' ? (i.lastInstalledOpenAt || 0) > cutoff
        : filter === 'anonymous' ? !i.user
          : true)
  const s = data.summary
  return (
    <div>
      <h1 className="adm-h1">Installs</h1>
      <p className="adm-sub">Every device that installed the Vibez app, linked to its account when signed in. Refreshes every 30s.</p>
      <div className="adm-stats">
        <Stat icon="📱" label="Installed devices" value={fmtN(s.installed)} sub={`${fmtN(s.devices)} devices recorded`} />
        <Stat icon="🟢" label="App open now" value={fmtN(s.activeNow)} sub="opened in the last 5 minutes" />
        <Stat icon="👥" label="Linked users" value={fmtN(s.linkedUsers)} sub={`${fmtN(s.usersInstalled)} accounts marked installed`} />
        <Stat icon="👤" label="Not signed in" value={fmtN(s.anonymous)} sub="installs with no linked account" />
      </div>
      <div className="adm-toolbar">
        <Chips value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'installed', label: 'Installed' }, { value: 'active', label: 'Active now' }, { value: 'anonymous', label: 'Anonymous' }]} />
      </div>
      {rows.length === 0 ? <div className="adm-empty">No installs match.</div> : (
        <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th>Device</th><th>User</th><th>Platform</th><th>Mode</th><th>Installed</th><th>Last open</th><th>Opens</th></tr></thead>
          <tbody>{rows.map(i => (
            <tr key={i.id}>
              <td><b>{(i.id || '').slice(0, 14)}…</b><br /><span className="adm-muted">first seen {fmtDate(i.firstSeenAt)}</span></td>
              <td>{i.user ? <><b>{i.user.name}</b><br /><span className="adm-muted">{i.user.email}</span></> : <span className="adm-muted">Not signed in</span>}</td>
              <td>{i.platform}</td>
              <td><Badge tone={i.standalone ? 'good' : ''}>{i.standalone ? 'STANDALONE' : 'BROWSER'}</Badge></td>
              <td className="adm-muted">{fmtDT(i.installedAt)}</td>
              <td className="adm-muted">{fmtDT(i.lastInstalledOpenAt || i.lastSeenAt)}</td>
              <td>{fmtN(i.opens)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}

/* ---------- payments ---------- */
function Payments({ token, onAuthLost, toast }) {
  const [status, setStatus] = useState(''); const [q, setQ] = useState('')
  const [payments, setPayments] = useState([]); const [loading, setLoading] = useState(true)
  const load = useCallback(async () => {
    setLoading(true)
    try { setPayments((await api(`/api/admin/payments?status=${status}&q=${encodeURIComponent(q)}`, { token })).payments) }
    catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
    finally { setLoading(false) }
  }, [status, q, token])
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t) }, [load])
  const act = async (id, action) => {
    const receipt = action === 'credit' ? (prompt('M-Pesa receipt number (optional):') || '') : ''
    const reason = action === 'fail' ? (prompt('Reason for marking failed:') || '') : ''
    try {
      await api(`/api/admin/payments/${id}/${action}`, { method: 'POST', token, body: action === 'credit' ? { receipt } : { reason } })
      toast(action === 'credit' ? 'Payment credited ✅' : 'Payment marked failed'); load()
    } catch (e) { toast(e.message) }
  }
  return (
    <div>
      <h1 className="adm-h1">Payments</h1>
      <p className="adm-sub">M-Pesa (Daraja) transactions. Credit manually only after verifying the receipt on M-Pesa.</p>
      <div className="adm-toolbar">
        <input className="adm-search" placeholder="Search user, phone, receipt, checkout id…" value={q} onChange={e => setQ(e.target.value)} />
        <Chips value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, { value: 'paid', label: 'Paid' }, { value: 'pending', label: 'Pending' }, { value: 'failed', label: 'Failed' }]} />
      </div>
      {loading ? <div className="adm-empty">Loading…</div> : payments.length === 0 ? <div className="adm-empty">No payments.</div> : (
        <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th>When</th><th>User</th><th>Pack</th><th>Amount</th><th>Phone</th><th>Status</th><th>Receipt / reason</th><th>Actions</th></tr></thead>
          <tbody>{payments.map(p => (
            <tr key={p.id}>
              <td className="adm-muted">{fmtDT(p.createdAt)}</td>
              <td><b>{p.user?.name || 'Deleted user'}</b><br /><span className="adm-muted">{p.user?.email || p.userId}</span></td>
              <td>{p.packName} · 🪙 {p.coins}</td>
              <td>KES {p.amountKES}</td>
              <td>{p.phone}</td>
              <td><Badge tone={p.status === 'paid' ? 'good' : p.status === 'failed' ? 'bad' : 'warn'}>{p.status}</Badge></td>
              <td className="adm-muted" style={{ maxWidth: 220 }}>{p.mpesaReceipt || p.failureReason || '—'}</td>
              <td>{p.status !== 'paid' && <div className="adm-inline"><button className="adm-mini" onClick={() => act(p.id, 'credit')}>Credit</button><button className="adm-mini danger" onClick={() => act(p.id, 'fail')}>Fail</button></div>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}

/* ---------- calls ---------- */
function Calls({ token, onAuthLost, toast }) {
  const [calls, setCalls] = useState([]); const [loading, setLoading] = useState(true)
  useEffect(() => {
    (async () => {
      try { setCalls((await api('/api/admin/calls', { token })).calls) }
      catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
      finally { setLoading(false) }
    })()
  }, [token])
  return (
    <div>
      <h1 className="adm-h1">Video calls</h1>
      <p className="adm-sub">Every random video match, with duration and coins charged.</p>
      {loading ? <div className="adm-empty">Loading…</div> : calls.length === 0 ? <div className="adm-empty">No calls recorded yet.</div> : (
        <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th>When</th><th>User</th><th>Partner</th><th>Duration</th><th>Billing</th><th>Charged</th></tr></thead>
          <tbody>{calls.map(c => (
            <tr key={c.id}>
              <td className="adm-muted">{fmtDT(c.startedAt)}</td>
              <td>{c.user?.name || 'Deleted user'}</td>
              <td>{c.partner?.name || 'Deleted user'}</td>
              <td>{fmtDur(c.durationSec)}</td>
              <td><Badge tone={c.billing === 'paid' ? 'warn' : 'good'}>{c.billing || 'free'}</Badge></td>
              <td>{c.chargedCoins ? `🪙 ${c.chargedCoins}` : '—'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}

/* ---------- chats ---------- */
function Chats({ token, onAuthLost, toast }) {
  const [list, setList] = useState([]); const [sel, setSel] = useState(null); const [conv, setConv] = useState(null)
  const load = useCallback(async () => {
    try { setList((await api('/api/admin/conversations', { token })).conversations) }
    catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
  }, [token])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!sel) { setConv(null); return }
    api(`/api/admin/conversations/${sel}`, { token }).then(d => setConv(d.conversation)).catch(e => toast(e.message))
  }, [sel])
  const del = async (id) => {
    if (!confirm('Delete this conversation and all its messages? This cannot be undone.')) return
    try { await api(`/api/admin/conversations/${id}`, { method: 'DELETE', token }); toast('Conversation deleted'); setSel(null); load() } catch (e) { toast(e.message) }
  }
  return (
    <div>
      <h1 className="adm-h1">Chats</h1>
      <p className="adm-sub">{list.length} conversations · inspect or moderate messages</p>
      <div className="adm-chat-layout">
        <div className="adm-card adm-chat-list">
          {list.length === 0 && <div className="adm-muted" style={{ padding: 12 }}>No conversations.</div>}
          {list.map(c => (
            <button key={c.id} className={`adm-row adm-row-btn ${sel === c.id ? 'on' : ''}`} onClick={() => setSel(c.id)}>
              <div className="adm-row-main"><b>{c.participants.map(p => p.name).join(' ↔ ')}</b><span>{c.lastMessage?.text || 'No messages'} · {c.messageCount} msgs</span></div>
              <span className="adm-muted">{fmtDate(c.updatedAt)}</span>
            </button>
          ))}
        </div>
        <div className="adm-card adm-chat-pane">
          {!conv ? <div className="adm-empty">Select a conversation</div> : (
            <>
              <div className="adm-card-h" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>{conv.participants.map(p => p.name).join(' ↔ ')}</span>
                <button className="btn-danger" style={{ padding: '7px 14px', fontSize: 13 }} onClick={() => del(conv.id)}>Delete chat</button>
              </div>
              <div className="adm-msgs">
                {(conv.messages || []).length === 0 && <div className="adm-muted" style={{ padding: 12 }}>No messages.</div>}
                {(conv.messages || []).map(m => {
                  const who = conv.participants.find(p => p.id === m.senderId)
                  return (
                    <div key={m.id} className="adm-msg">
                      <div className="adm-msg-meta"><b>{who?.name || 'Deleted user'}</b> · {fmtDT(m.at)}</div>
                      <div>{m.text}</div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/* ---------- reports ---------- */
function Reports({ token, onAuthLost, toast }) {
  const [reports, setReports] = useState([])
  const load = useCallback(async () => {
    try { setReports((await api('/api/admin/reports', { token })).reports) }
    catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
  }, [token])
  useEffect(() => { load() }, [load])
  const setStatus = async (id, status) => { try { await api(`/api/admin/reports/${id}`, { method: 'POST', token, body: { status } }); load() } catch (e) { toast(e.message) } }
  const ban = async (userId) => {
    if (!confirm('Ban this user?')) return
    try { await api(`/api/admin/users/${userId}`, { method: 'PATCH', token, body: { banned: true, banReason: 'Reported by user' } }); toast('User banned'); load() } catch (e) { toast(e.message) }
  }
  return (
    <div>
      <h1 className="adm-h1">Reports</h1>
      <p className="adm-sub">User-submitted safety reports.</p>
      {reports.length === 0 && <div className="adm-empty">No reports.</div>}
      {reports.map(r => (
        <div key={r.id} className="adm-card" style={{ marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge tone={r.status === 'open' ? 'warn' : 'good'}>{r.status.toUpperCase()}</Badge>
            <b>{r.reporter?.name || 'Unknown'} → {r.reported?.name || 'Deleted user'}</b>
            <span className="adm-muted">{fmtDT(r.at)}</span>
            {r.reported?.banned && <Badge tone="bad">REPORTED USER BANNED</Badge>}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              {r.reported && !r.reported.banned && <button className="adm-mini danger" onClick={() => ban(r.reported.id)}>Ban user</button>}
              <button className="adm-mini" onClick={() => setStatus(r.id, r.status === 'open' ? 'resolved' : 'open')}>{r.status === 'open' ? 'Mark resolved' : 'Reopen'}</button>
            </div>
          </div>
          <p style={{ marginTop: 8, color: '#e9d5ff' }}>“{r.reason || 'No details provided'}”</p>
        </div>
      ))}
    </div>
  )
}

/* ---------- audit ---------- */
function Audit({ token, onAuthLost, toast }) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    api('/api/admin/audit', { token }).then(d => setRows(d.audit)).catch(e => { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) })
  }, [token])
  return (
    <div>
      <h1 className="adm-h1">Audit log</h1>
      <p className="adm-sub">Every administrative action, newest first.</p>
      {rows.length === 0 ? <div className="adm-empty">No admin actions yet.</div> : (
        <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id}><td className="adm-muted">{fmtDT(r.at)}</td><td>{r.adminEmail || 'system'}</td><td><Badge tone="violet">{r.action}</Badge></td><td className="adm-muted">{r.targetId || '—'}</td><td>{r.details || '—'}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}

/* ---------- app updates ---------- */
function AppUpdates({ token, onAuthLost, toast }) {
  const [data, setData] = useState(null)
  const [form, setForm] = useState({ version: '', message: '', url: '', force: false })
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try { setData(await api('/api/admin/app-updates', { token })) }
    catch (e) { if (e.status === 401 || e.status === 403) onAuthLost(e.message); else toast(e.message) }
  }, [token])
  useEffect(() => { load() }, [load])
  const publish = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      await api('/api/admin/app-updates', { method: 'POST', token, body: form })
      toast('🚀 Update alert published to all users'); setForm({ version: '', message: '', url: '', force: false }); load()
    } catch (ex) { toast(ex.message) } finally { setBusy(false) }
  }
  const deactivate = async () => {
    try { await api('/api/admin/app-updates/deactivate', { method: 'POST', token }); toast('Alert deactivated'); load() } catch (e) { toast(e.message) }
  }
  const notice = data?.notice
  return (
    <div>
      <h1 className="adm-h1">App updates</h1>
      <p className="adm-sub">Publish an in-app upgrade alert. Installed apps also upgrade themselves in place from the service worker when the site is redeployed.</p>
      {notice?.active && (
        <div className="adm-card" style={{ borderColor: 'rgba(255,179,71,.6)' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge tone="warn">LIVE ALERT</Badge>
            <b>Vibez {notice.version}</b>
            {notice.force && <Badge tone="bad">FORCED</Badge>}
            <span className="adm-muted">published {fmtDT(notice.publishedAt)} by {notice.publishedBy}</span>
            <button className="adm-mini danger" style={{ marginLeft: 'auto' }} onClick={deactivate}>Deactivate</button>
          </div>
          <p style={{ marginTop: 8, color: '#fde68a' }}>{notice.message}</p>
        </div>
      )}
      <form className="adm-card" onSubmit={publish}>
        <div className="adm-card-h">🚀 Publish a new update alert</div>
        <div className="adm-inline" style={{ marginBottom: 8 }}>
          <input placeholder="Version (e.g. 1.2.0)" value={form.version} onChange={e => setForm({ ...form, version: e.target.value })} required />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, color: 'var(--muted)' }}>
            <input type="checkbox" checked={form.force} onChange={e => setForm({ ...form, force: e.target.checked })} style={{ flex: 'none' }} /> Force (no “Later”)
          </label>
        </div>
        <div className="adm-inline" style={{ marginBottom: 8 }}>
          <input placeholder="Message shown to users (e.g. New games and faster matching!)" value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} required />
        </div>
        <div className="adm-inline">
          <input placeholder="Optional download URL (default: this app)" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} />
          <button className="btn-primary" style={{ padding: '9px 20px', fontSize: 14 }} disabled={busy}>{busy ? '…' : 'Publish alert'}</button>
        </div>
      </form>
      <h3 style={{ margin: '18px 0 8px' }}>Past alerts</h3>
      {(data?.history || []).length === 0 ? <div className="adm-empty">No update alerts yet.</div> : (
        <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th>When</th><th>Version</th><th>Message</th><th>By</th><th>Flags</th></tr></thead>
          <tbody>{data.history.map(h => (
            <tr key={h.id}>
              <td className="adm-muted">{fmtDT(h.publishedAt)}</td>
              <td><b>{h.version}</b></td>
              <td style={{ maxWidth: 340 }}>{h.message}</td>
              <td className="adm-muted">{h.publishedBy}</td>
              <td>{h.force && <Badge tone="bad">FORCED</Badge>}{h.active && <Badge tone="warn">ACTIVE</Badge>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  )
}

/* ---------- shell ---------- */
const NAV = [
  { id: 'overview', label: 'Overview', icon: '📊' },
  { id: 'users', label: 'Users', icon: '👥' },
  { id: 'installs', label: 'Installs', icon: '📱' },
  { id: 'payments', label: 'Payments', icon: '📲' },
  { id: 'calls', label: 'Calls', icon: '🎥' },
  { id: 'chats', label: 'Chats', icon: '💬' },
  { id: 'reports', label: 'Reports', icon: '🚨' },
  { id: 'updates', label: 'App updates', icon: '🚀' },
  { id: 'audit', label: 'Audit log', icon: '🧾' },
]

export default function AdminApp() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '')
  const [me, setMe] = useState(null)
  const [view, setView] = useState('overview')
  const [toastMsg, setToastMsg] = useState('')
  const toast = useCallback((m) => { setToastMsg(m); setTimeout(() => setToastMsg(''), 3500) }, [])
  const logout = useCallback(() => { localStorage.removeItem(TOKEN_KEY); setToken(''); setMe(null) }, [])
  const onAuthLost = useCallback((msg) => { toast(msg || 'Session ended'); logout() }, [logout, toast])

  useEffect(() => {
    if (!token) return
    api('/api/me', { token }).then(d => { if (d.user?.isAdmin) setMe(d.user); else onAuthLost('This account is not an administrator') }).catch(() => logout())
  }, [token])

  if (!token) return <AdminLogin onLogin={(t, u) => { setToken(t); setMe(u) }} />
  if (!me) return <div className="adm-login-wrap"><div className="spinner" /></div>

  return (
    <div className="adm-shell">
      <aside className="adm-side">
        <div className="adm-logo">💞 <span>Vibez <b>Admin</b></span></div>
        <nav>
          {NAV.map(n => <button key={n.id} className={view === n.id ? 'on' : ''} onClick={() => setView(n.id)}><span>{n.icon}</span>{n.label}</button>)}
        </nav>
        <div className="adm-side-foot">
          <div className="adm-muted">Signed in as</div>
          <div style={{ fontWeight: 800 }}>{me.email}</div>
          <a className="adm-mini" style={{ display: 'inline-block', marginTop: 8, textDecoration: 'none' }} href="/" target="_blank" rel="noreferrer">Open app ↗</a>
          <button className="adm-mini" style={{ marginLeft: 6 }} onClick={logout}>Log out</button>
        </div>
      </aside>
      <main className="adm-main">
        <div className="adm-mobile-nav">
          {NAV.map(n => <button key={n.id} className={view === n.id ? 'on' : ''} onClick={() => setView(n.id)}>{n.icon} {n.label}</button>)}
          <button onClick={logout}>↩ Log out</button>
        </div>
        {view === 'overview' && <Overview token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'users' && <Users token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'installs' && <Installs token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'payments' && <Payments token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'calls' && <Calls token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'chats' && <Chats token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'reports' && <Reports token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'updates' && <AppUpdates token={token} onAuthLost={onAuthLost} toast={toast} />}
        {view === 'audit' && <Audit token={token} onAuthLost={onAuthLost} toast={toast} />}
      </main>
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </div>
  )
}
