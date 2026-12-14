import express from 'express'
import cors from 'cors'
import http from 'http'
import fs from 'fs'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { createClient } from '@supabase/supabase-js'
import { createDecipheriv } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { Server } from 'socket.io'
import { OAuth2Client } from 'google-auth-library'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// Load secrets (MPESA_*, JWT_SECRET, GOOGLE_CLIENT_ID...) from the project-root .env
// if present. Keep that file private: chmod 600 .env, never commit it (already gitignored),
// and never paste production secrets into chat/logs.
try { process.loadEnvFile(path.join(__dirname, '..', '.env')) } catch { /* no .env file — use shell/host env */ }
const PORT = process.env.PORT || 8787
const JWT_SECRET = process.env.JWT_SECRET || 'vibez-dev-secret-change-in-production'
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || ''
// Any account whose email is listed here gets admin access (comma-separated).
const ADMIN_EMAILS = new Set((process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean))
// Database: Supabase (Postgres JSONB state doc) when SUPABASE_URL +
// SUPABASE_SERVICE_ROLE_KEY are set, otherwise the local JSON file.
const SUPABASE_URL = process.env.SUPABASE_URL || ''
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || ''
const supabase = (SUPABASE_URL && SUPABASE_KEY) ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } }) : null
const STATE_ID = 'main'
const DATA_DIR = path.join(__dirname, 'data')
const DB_FILE = path.join(DATA_DIR, 'db.json')
try { fs.mkdirSync(DATA_DIR, { recursive: true }) } catch { /* read-only FS (e.g. Vercel) — Supabase mode doesn't need local files */ }

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
const now = () => Date.now()
const DAY = 86400000
const APP_VERSION = '1.1.0' // keep in sync with package.json

// ---------- Vibez pricing (coins) ----------
// Free for the first 7 days after signup: 10 random matches + 5 chat tickets.
// After that (or once the free allowances are used up):
//   - Calling: CALL_COST_PER_MINUTE coins per minute (first minute charged on connect)
//   - Messaging: CHAT_COST coins = one chat ticket per new conversation (unlimited messages in it)
const FREE_DAYS = 7
const FREE_MATCH_LIMIT = 10
const FREE_CHAT_LIMIT = 5
const CALL_COST_PER_MINUTE = 5
const CHAT_COST = 10
const COIN_PACKS = {
  starter: { id: 'starter', name: 'Starter', coins: 60,  priceKES: 150, priceLabel: 'KES 150' },
  popular: { id: 'popular', name: 'Popular', coins: 180, priceKES: 390, priceLabel: 'KES 390' },
  pro:     { id: 'pro',     name: 'Pro',     coins: 500, priceKES: 990, priceLabel: 'KES 990' },
}

// ---------- M-Pesa Daraja config ----------
// Get these from developer.safaricom.co.ke (create an app -> Lipa Na M-Pesa API).
// MPESA_CALLBACK_URL must be a PUBLIC https URL Safaricom can reach,
// e.g. https://your-domain.com/api/mpesa/callback  (use an ngrok https tunnel locally)
// Daraja secrets: prefer the AES-256-GCM encrypted config
// (MPESA_SECRETS_ENCRYPTED = base64(iv|tag|ciphertext) of JSON
// {consumerKey, consumerSecret, passkey}, key = MPESA_ENCRYPTION_KEY hex).
// Plaintext env vars remain as a fallback for local dev only.
function decryptMpesaSecrets() {
  const blobB64 = process.env.MPESA_SECRETS_ENCRYPTED || ''
  const keyHex = process.env.MPESA_ENCRYPTION_KEY || ''
  if (!blobB64 || !/^[0-9a-fA-F]{64}$/.test(keyHex)) return null
  try {
    const buf = Buffer.from(blobB64, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8'))
  } catch (e) { console.error('Failed to decrypt MPESA_SECRETS_ENCRYPTED:', e.message); return null }
}
const mpesaSecrets = decryptMpesaSecrets()
if (mpesaSecrets) console.log('Daraja credentials loaded from encrypted config (AES-256-GCM)')
const MPESA = {
  key: mpesaSecrets?.consumerKey || process.env.MPESA_CONSUMER_KEY || '',
  secret: mpesaSecrets?.consumerSecret || process.env.MPESA_CONSUMER_SECRET || '',
  shortcode: process.env.MPESA_SHORTCODE || '',
  passkey: mpesaSecrets?.passkey || process.env.MPESA_PASSKEY || '',
  callbackUrl: process.env.MPESA_CALLBACK_URL || '',
  env: process.env.MPESA_ENV || 'sandbox',
}
const MPESA_BASE = MPESA.env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke'
const mpesaConfigured = () => !!(MPESA.key && MPESA.secret && MPESA.shortcode && MPESA.passkey && MPESA.callbackUrl)

let darajaTokenCache = { token: null, exp: 0 }
async function darajaToken() {
  if (darajaTokenCache.token && Date.now() < darajaTokenCache.exp) return darajaTokenCache.token
  const auth = Buffer.from(`${MPESA.key}:${MPESA.secret}`).toString('base64')
  const r = await fetch(`${MPESA_BASE}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` } })
  const d = await r.json().catch(() => ({}))
  if (!r.ok || !d.access_token) throw new Error(`Daraja auth failed: ${d.errorMessage || d.error || r.status}`)
  darajaTokenCache = { token: d.access_token, exp: Date.now() + Math.max(60, (Number(d.expires_in) || 3600) - 300) * 1000 }
  return d.access_token
}
function stkCredentials() {
  const nowD = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const ts = `${nowD.getFullYear()}${pad(nowD.getMonth() + 1)}${pad(nowD.getDate())}${pad(nowD.getHours())}${pad(nowD.getMinutes())}${pad(nowD.getSeconds())}`
  return { timestamp: ts, password: Buffer.from(`${MPESA.shortcode}${MPESA.passkey}${ts}`).toString('base64') }
}
async function stkPush({ phone, amount, reference, description }) {
  const token = await darajaToken()
  const { timestamp, password } = stkCredentials()
  const r = await fetch(`${MPESA_BASE}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: MPESA.shortcode, Password: password, Timestamp: timestamp,
      TransactionType: process.env.MPESA_TXN_TYPE || 'CustomerPayBillOnline', Amount: amount,
      PartyA: phone, PartyB: process.env.MPESA_PARTY_B || MPESA.shortcode, PhoneNumber: phone,
      CallBackURL: MPESA.callbackUrl, AccountReference: reference, TransactionDesc: description,
    }),
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok || String(d.ResponseCode) !== '0') throw new Error(d.errorMessage || d.ResponseDescription || `Daraja STK rejected (${r.status})`)
  return d.CheckoutRequestID
}
async function stkQuery(checkoutRequestId) {
  const token = await darajaToken()
  const { timestamp, password } = stkCredentials()
  const r = await fetch(`${MPESA_BASE}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ BusinessShortCode: MPESA.shortcode, Password: password, Timestamp: timestamp, CheckoutRequestID: checkoutRequestId }),
  })
  return r.json().catch(() => ({}))
}
// Accept 07..., 01..., 2547..., +254... -> 2547xxxxxxxx
function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '')
  if (d.startsWith('254') && d.length === 12) d = d.slice(3)
  else if (d.startsWith('0') && d.length === 10) d = d.slice(1)
  if (!/^[17]\d{8}$/.test(d)) return null
  return '254' + d
}

// ---------- Seed people (photos: randomuser.me) ----------
function seedUsers() {
  // Real online portraits (Unsplash) for the women — large, clear photos for Explore cards
  const F = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=800&h=1000&q=80`
  const M = (n) => `https://randomuser.me/api/portraits/men/${n}.jpg`
  const pwd = bcrypt.hashSync('demo1234', 8)
  const raw = [
    // demo accounts first (password demo1234)
    { name: 'Ava', gender: 'female', age: 24, country: '🇬🇧 United Kingdom', photo: F('1494790108377-be9c29b29330'), bio: 'Coffee, live music and Sunday markets 🎶 London girl who loves a good random chat.', interests: ['Music', 'Travel', 'Coffee'], joinedDaysAgo: 2, isBot: true, online: true, email: 'ava@vibez.app' },
    { name: 'Liam', gender: 'male', age: 26, country: '🇨🇦 Canada', photo: M(32), bio: 'Hockey fan, amateur photographer. Ask me about Toronto in autumn 🍁', interests: ['Photography', 'Sports', 'Travel'], joinedDaysAgo: 1, isBot: true, online: true, email: 'liam@vibez.app' },
    { name: 'Sofia', gender: 'female', age: 22, country: '🇪🇸 Spain', photo: F('1524504388940-b1c1722653e1'), bio: 'Madrid → the world. Dancing, tapas and teaching Spanish 💃', interests: ['Dance', 'Food', 'Languages'], joinedDaysAgo: 0, online: true },
    { name: 'Mateo', gender: 'male', age: 27, country: '🇦🇷 Argentina', photo: M(22), bio: 'Football, asado and guitar. Buenos Aires nights are unmatched ⚽', interests: ['Football', 'Music', 'Food'], joinedDaysAgo: 3, online: true },
    { name: 'Yuki', gender: 'female', age: 25, country: '🇯🇵 Japan', photo: F('1529626455594-4ff0802cfb7e'), bio: 'Anime, indie games and the best ramen in Tokyo 🍜', interests: ['Anime', 'Gaming', 'Food'], joinedDaysAgo: 0, online: false },
    { name: 'Kenji', gender: 'male', age: 28, country: '🇯🇵 Japan', photo: M(45), bio: 'Software dev by day, street photographer by night 📸', interests: ['Photography', 'Tech', 'Travel'], joinedDaysAgo: 5, online: true },
    { name: 'Amara', gender: 'female', age: 23, country: '🇳🇬 Nigeria', photo: F('1531123897727-8f129e1688ce'), bio: 'Lagos energy ✨ Afrobeats, fashion and big dreams.', interests: ['Music', 'Fashion', 'Dance'], joinedDaysAgo: 1, online: true },
    { name: 'Chidi', gender: 'male', age: 29, country: '🇳🇬 Nigeria', photo: M(85), bio: 'Tech founder, chess player, still claims I can out-dance anyone ♟️', interests: ['Tech', 'Chess', 'Music'], joinedDaysAgo: 12, online: false },
    { name: 'Priya', gender: 'female', age: 26, country: '🇮🇳 India', photo: F('1573496359142-b8d87734a5a2'), bio: 'Mumbai. Books, mountains and very honest movie opinions 📚', interests: ['Books', 'Travel', 'Film'], joinedDaysAgo: 45, online: true },
    { name: 'Arjun', gender: 'male', age: 25, country: '🇮🇳 India', photo: M(75), bio: 'Cricket, coding and the perfect masala chai 🏏', interests: ['Sports', 'Tech', 'Food'], joinedDaysAgo: 4, online: true },
    { name: 'Léa', gender: 'female', age: 24, country: '🇫🇷 France', photo: F('1517841905240-472988babdf9'), bio: 'Parisian, croissant enthusiast, museum wanderer 🇫🇷', interests: ['Art', 'Food', 'Travel'], joinedDaysAgo: 6, online: false },
    { name: 'Lucas', gender: 'male', age: 23, country: '🇧🇷 Brazil', photo: M(11), bio: 'Rio de Janeiro. Surf, samba and sunsets 🌊', interests: ['Surf', 'Music', 'Sports'], joinedDaysAgo: 2, online: true },
    { name: 'Emma', gender: 'female', age: 27, country: '🇺🇸 United States', photo: F('1438761681033-6461ffad8d80'), bio: 'NYC based. Broadway, brunch and borderline-too-many plants 🪴', interests: ['Theatre', 'Food', 'Art'], joinedDaysAgo: 60, online: true },
    { name: 'Noah', gender: 'male', age: 24, country: '🇦🇺 Australia', photo: M(36), bio: 'Sydney surfer. Road trips and campfire stories 🏄', interests: ['Surf', 'Travel', 'Music'], joinedDaysAgo: 0, online: false },
    { name: 'Freya', gender: 'female', age: 21, country: '🇸🇪 Sweden', photo: F('1508214751196-bcfd4ca60f91'), bio: 'Stockholm. Northern lights chaser and fika lover 🇸🇪', interests: ['Travel', 'Books', 'Nature'], joinedDaysAgo: 8, online: true },
    { name: 'Emre', gender: 'male', age: 30, country: '🇹🇷 Türkiye', photo: M(52), bio: 'Istanbul bridges two continents — so do I 🌉 Tea, football, history.', interests: ['History', 'Football', 'Food'], joinedDaysAgo: 20, online: false },
    { name: 'Zainab', gender: 'female', age: 28, country: '🇦🇪 UAE', photo: F('1487412720507-e7ab37603c6f'), bio: 'Dubai desert drives and design books 🏜️', interests: ['Design', 'Travel', 'Film'], joinedDaysAgo: 3, online: true },
    { name: 'Diego', gender: 'male', age: 26, country: '🇲🇽 Mexico', photo: M(64), bio: 'CDMX foodie. Tacos are a personality trait 🌮', interests: ['Food', 'Music', 'Travel'], joinedDaysAgo: 1, online: true },
    { name: 'Chloe', gender: 'female', age: 22, country: '🇦🇺 Australia', photo: F('1544005313-94ddf0286df2'), bio: 'Sydney beaches, flat whites and weekend road trips 🏖️', interests: ['Travel', 'Music', 'Beach'], joinedDaysAgo: 0, online: true },
    { name: 'Mei', gender: 'female', age: 25, country: '🇸🇬 Singapore', photo: F('1531746020798-e6953c6e8e04'), bio: 'Singapore city girl. Foodie first, everything else second 🍜', interests: ['Food', 'Travel', 'Film'], joinedDaysAgo: 1, online: true },
    { name: 'Lucia', gender: 'female', age: 24, country: '🇮🇹 Italy', photo: F('1492106087820-71f1a00d2b11'), bio: 'Rome. Espresso, old streets and people-watching in Piazza Navona ☕', interests: ['Art', 'Food', 'History'], joinedDaysAgo: 4, online: false },
    { name: 'Ingrid', gender: 'female', age: 26, country: '🇳🇴 Norway', photo: F('1488426862026-3ee34a7d66df'), bio: 'Oslo fjords and midnight sun hikes 🏔️', interests: ['Nature', 'Travel', 'Books'], joinedDaysAgo: 2, online: true },
  ]
  return raw.map((u, i) => ({
    id: 'seed_' + u.name.toLowerCase(),
    name: u.name, email: u.email || `seed${i}@vibez.app`,
    passwordHash: u.email ? pwd : bcrypt.hashSync('seed-only-' + i + Math.random(), 8),
    googleSub: null, gender: u.gender, age: u.age, country: u.country,
    bio: u.bio, photoUrl: u.photo, interests: u.interests,
    createdAt: now() - u.joinedDaysAgo * DAY - i * 3600000,
    lastActiveAt: now() - (u.online ? 5 * 60000 : 26 * 3600000),
    blockedIds: [], likedIds: [], isSeed: true, isBot: !!u.isBot,
    seededOnline: u.online,
  }))
}

// ---------- DB ----------
let db
function loadDb() {
  if (fs.existsSync(DB_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); if (db.users?.length) return } catch {}
  }
  db = { users: seedUsers(), conversations: [], calls: [], reports: [] }
  saveDb()
}
let saveTimer = null
let savePromise = Promise.resolve()
async function flushDb() {
  clearTimeout(saveTimer)
  if (supabase) {
    savePromise = supabase.from('vibez_state')
      .upsert({ id: STATE_ID, data: db, updated_at: new Date().toISOString() })
      .then(({ error }) => { if (error) console.error('Supabase save failed:', error.message) })
    await savePromise
  }
}
function saveDb() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    if (supabase) {
      savePromise = supabase.from('vibez_state')
        .upsert({ id: STATE_ID, data: db, updated_at: new Date().toISOString() })
        .then(({ error }) => { if (error) console.error('Supabase save failed:', error.message) })
    } else {
      const tmp = DB_FILE + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
      fs.renameSync(tmp, DB_FILE)
    }
  }, supabase ? 200 : 60)
}
async function reloadStateFromSupabase() {
  if (!supabase) return false
  const { data, error } = await supabase.from('vibez_state').select('data').eq('id', STATE_ID).maybeSingle()
  if (!error && data?.data?.users?.length) {
    db = data.data
    db.users.forEach(ensureWalletFields)
    if (!Array.isArray(db.payments)) db.payments = []
    return true
  }
  return false
}
async function initDb() {
  if (supabase) {
    try {
      const { data, error } = await supabase.from('vibez_state').select('data').eq('id', STATE_ID).maybeSingle()
      if (!error && data?.data?.users?.length) { db = data.data; console.log('Vibez DB loaded from Supabase'); return }
      if (error) console.error('Supabase load failed, seeding fresh state:', error.message)
    } catch (e) { console.error('Supabase load failed, seeding fresh state:', e.message) }
  }
  loadDb()
  if (supabase) await flushDb().catch(() => {})
}
await initDb()
db.users.forEach(ensureWalletFields)
if (!Array.isArray(db.payments)) db.payments = []
if (!Array.isArray(db.adminAudit)) db.adminAudit = []
if (!db.appNotice) db.appNotice = { active: false }
if (!db.matchCharges) db.matchCharges = {}
if (!Array.isArray(db.appUpdates)) db.appUpdates = []

// ---------- Helpers ----------
const oppositeOf = (g) => (g === 'male' ? 'female' : g === 'female' ? 'male' : null)
const isAdminUser = (u) => !!u && (!!u.isAdmin || ADMIN_EMAILS.has((u.email || '').toLowerCase()))
function audit(admin, action, targetId, details) {
  if (!Array.isArray(db.adminAudit)) db.adminAudit = []
  db.adminAudit.push({ id: uid(), at: now(), adminId: admin?.id || null, adminEmail: admin?.email || null, action, targetId: targetId || null, details: details || '' })
  if (db.adminAudit.length > 1000) db.adminAudit = db.adminAudit.slice(-1000)
}
const byId = (id) => db.users.find(u => u.id === id)
const sign = (user) => jwt.sign({ sub: user.id }, JWT_SECRET, { expiresIn: '30d' })
function ensureWalletFields(u) {
  if (!u) return u
  if (u.coins == null) u.coins = 0
  if (u.freeMatchesUsed == null) u.freeMatchesUsed = 0
  if (u.chatTicketsUsed == null) u.chatTicketsUsed = 0
  if (!Array.isArray(u.transactions)) u.transactions = []
  return u
}
function walletFor(u) {
  ensureWalletFields(u)
  const inFreeWindow = (now() - u.createdAt) < FREE_DAYS * DAY
  const freeMatchesLeft = inFreeWindow ? Math.max(0, FREE_MATCH_LIMIT - u.freeMatchesUsed) : 0
  const chatTicketsLeft = inFreeWindow ? Math.max(0, FREE_CHAT_LIMIT - u.chatTicketsUsed) : 0
  return {
    coins: u.coins,
    inFreeWindow,
    freeWindowEndsAt: u.createdAt + FREE_DAYS * DAY,
    freeMatches: { used: u.freeMatchesUsed, limit: FREE_MATCH_LIMIT, remaining: freeMatchesLeft },
    chatTickets: { used: u.chatTicketsUsed, limit: FREE_CHAT_LIMIT, remaining: chatTicketsLeft },
    costs: { callPerMinute: CALL_COST_PER_MINUTE, chatTicket: CHAT_COST, freeDays: FREE_DAYS, freeMatchLimit: FREE_MATCH_LIMIT, freeChatLimit: FREE_CHAT_LIMIT },
  }
}
function addTx(user, type, amount, note) {
  ensureWalletFields(user)
  user.transactions.push({ id: uid(), at: now(), type, amount, balanceAfter: user.coins, note })
  if (user.transactions.length > 200) user.transactions = user.transactions.slice(-200)
}
function sanitize(u, me = null) {
  if (!u) return null
  const blockedByMe = me ? (me.blockedIds || []).includes(u.id) : false
  return {
    id: u.id, name: u.name, email: u.email, gender: u.gender || null, age: u.age || null,
    country: u.country || '', bio: u.bio || '', photoUrl: u.photoUrl || '',
    interests: u.interests || [], createdAt: u.createdAt, isNew: (now() - u.createdAt) < 14 * DAY,
    online: onlineUsers.has(u.id),   // only real connected users are online (seeded profiles can't match)
    isDemo: !!u.isSeed,
    lastActiveAt: u.lastActiveAt,
    googleLinked: !!u.googleSub,
    likedByMe: me ? (me.likedIds || []).includes(u.id) : false,
    blockedByMe,
    ...(!me || me.id === u.id ? { wallet: walletFor(u), isAdmin: isAdminUser(u), banned: !!u.banned, banReason: u.banReason || null } : {}),
  }
}
function requireAuth(req, res, next) {
  const h = req.headers.authorization || ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : null
  if (!token) return res.status(401).json({ error: 'Please sign in again.' })
  try { req.userId = jwt.verify(token, JWT_SECRET).sub }
  catch { return res.status(401).json({ error: 'Session expired. Please sign in again.' }) }
  const me = byId(req.userId)
  if (!me) return res.status(401).json({ error: 'Account not found.' })
  if (me.banned) return res.status(403).json({ error: `Your account is suspended${me.banReason ? ': ' + me.banReason : ''}. Contact Vibez support.` })
  req.me = me; next()
}
// Admin API guard: reloads shared state (multi-instance/serverless safe), then
// verifies the account is an admin and not banned.
async function requireAdmin(req, res, next) {
  try {
    const h = req.headers.authorization || ''
    const token = h.startsWith('Bearer ') ? h.slice(7) : null
    if (!token) return res.status(401).json({ error: 'Please sign in again.' })
    let sub
    try { sub = jwt.verify(token, JWT_SECRET).sub } catch { return res.status(401).json({ error: 'Session expired. Please sign in again.' }) }
    if (supabase) { await flushDb().catch(() => {}); await reloadStateFromSupabase() }
    const me = byId(sub)
    if (!me) return res.status(401).json({ error: 'Account not found.' })
    if (me.banned) return res.status(403).json({ error: 'This account is suspended.' })
    if (!isAdminUser(me)) return res.status(403).json({ error: 'Admin access required.' })
    req.me = me
    next()
  } catch (e) { res.status(500).json({ error: 'Admin check failed: ' + e.message }) }
}
const cleanText = (s, max = 2000) => String(s || '').trim().slice(0, max)
// Wrap async route handlers so rejected promises reach the error middleware.
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

// ---------- App ----------
const app = express()
app.use(cors())
app.use(express.json({ limit: '2mb' }))
const server = http.createServer(app)
const io = new Server(server, { cors: { origin: '*' } })

// online presence: userId -> Set<socketId>  (also drives the Match queues below)
const onlineUsers = new Map()   // userId -> socketId (primary)
const queues = { male: [], female: [] } // arrays of {socketId, userId} waiting to be matched
const partnerOf = new Map()     // socketId -> {partnerSocketId, matchStartedAt}
const socketUser = new Map()    // socketId -> userId

function publicExploreList(me, { feed = 'foryou', q = '', country = '' } = {}) {
  const opp = oppositeOf(me.gender)
  if (!opp) return []
  let list = db.users.filter(u =>
    u.id !== me.id && u.gender === opp &&
    !(me.blockedIds || []).includes(u.id) && !(u.blockedIds || []).includes(me.id))
  if (country) list = list.filter(u => u.country === country)
  if (q) {
    const needle = q.toLowerCase()
    list = list.filter(u => [u.name, u.country, u.bio, ...(u.interests || [])].join(' ').toLowerCase().includes(needle))
  }
  const score = (u) => {
    let s = 0
    if (onlineUsers.get(u.id) || u.seededOnline) s += 40
    s += Math.max(0, 30 - (now() - u.createdAt) / DAY)          // newer ranks higher
    s += (u.interests || []).filter(i => (me.interests || []).includes(i)).length * 8
    if (u.country === me.country) s += 5
    return s
  }
  if (feed === 'new') {
    list = list.filter(u => (now() - u.createdAt) < 14 * DAY)
    list.sort((a, b) => b.createdAt - a.createdAt)
  } else {
    list.sort((a, b) => score(b) - score(a))
  }
  return list.map(u => sanitize(u, me))
}

// ---------- Auth API ----------
app.post('/api/auth/email/signup', async (req, res) => {
  const { name, email, password, gender, age, country, bio } = req.body || {}
  const em = cleanText(email).toLowerCase()
  if (!name || !em || !password) return res.status(400).json({ error: 'Name, email and password are required.' })
  if (!['male', 'female'].includes(gender)) return res.status(400).json({ error: 'Please choose Male or Female — Vibez matches males only with females and vice versa.' })
  if (!age || Number(age) < 18) return res.status(400).json({ error: 'You must be 18 or over to use Vibez.' })
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' })
  if (db.users.find(u => u.email === em && !u.isSeed)) return res.status(409).json({ error: 'An account with this email already exists. Try signing in.' })
  if (db.users.find(u => u.email === em)) return res.status(409).json({ error: 'That email belongs to a demo account — sign in with it instead.' })
  const user = {
    id: uid(), name: cleanText(name, 60), email: em,
    passwordHash: await bcrypt.hash(password, 10), googleSub: null,
    gender, age: Number(age), country: cleanText(country, 60) || '🌍 Worldwide',
    bio: cleanText(bio, 300), photoUrl: '', interests: [], createdAt: now(), lastActiveAt: now(),
    blockedIds: [], likedIds: [],
  }
  db.users.push(user); saveDb()
  res.status(201).json({ token: sign(user), user: sanitize(user) })
})

app.post('/api/auth/email/login', async (req, res) => {
  const { email, password } = req.body || {}
  const user = db.users.find(u => u.email === cleanText(email).toLowerCase())
  if (!user || !user.passwordHash || !(await bcrypt.compare(password || '', user.passwordHash)))
    return res.status(401).json({ error: 'Incorrect email or password.' })
  if (user.banned) return res.status(403).json({ error: `Your account is suspended${user.banReason ? ': ' + user.banReason : ''}. Contact Vibez support.` })
  user.lastActiveAt = now(); saveDb()
  res.json({ token: sign(user), user: sanitize(user) })
})

app.post('/api/auth/google', async (req, res) => {
  const { credential, demoProfile } = req.body || {}
  let profile = null
  if (GOOGLE_CLIENT_ID && credential) {
    try {
      const ticket = await new OAuth2Client(GOOGLE_CLIENT_ID).verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID })
      const p = ticket.getPayload()
      profile = { sub: p.sub, email: p.email, name: p.name, picture: p.picture }
    } catch { return res.status(401).json({ error: 'Google sign-in could not be verified. Please try again.' }) }
  } else if (process.env.NODE_ENV !== 'production' && demoProfile?.email) {
    // Local demo fallback (no real Google client id configured). In production Google
    // sign-in requires GOOGLE_CLIENT_ID / VITE_GOOGLE_CLIENT_ID — see README.
    profile = { sub: 'demo-' + demoProfile.email, email: demoProfile.email, name: demoProfile.name, picture: demoProfile.picture || '' }
  } else {
    return res.status(503).json({ error: 'Google sign-in is not configured on this deployment yet. Please use email & password.' })
  }
  let user = db.users.find(u => u.googleSub === profile.sub) || db.users.find(u => u.email === profile.email && !u.isSeed)
  if (!user) {
    user = {
      id: uid(), name: profile.name || 'Viber', email: profile.email,
      passwordHash: null, googleSub: profile.sub, gender: null, age: null,
      country: '🌍 Worldwide', bio: '', photoUrl: profile.picture || '',
      interests: [], createdAt: now(), lastActiveAt: now(), blockedIds: [], likedIds: [],
    }
    db.users.push(user)
  } else { user.googleSub = profile.sub; if (!user.photoUrl && profile.picture) user.photoUrl = profile.picture; user.lastActiveAt = now() }
  if (user.banned) return res.status(403).json({ error: `Your account is suspended${user.banReason ? ': ' + user.banReason : ''}. Contact Vibez support.` })
  saveDb()
  res.json({ token: sign(user), user: sanitize(user), needsOnboarding: !user.gender || !user.age })
})

// ---------- Me ----------
app.get('/api/me', requireAuth, (req, res) => res.json({ user: sanitize(req.me) }))

app.get('/api/me/wallet', requireAuth, (req, res) => {
  res.json({ wallet: walletFor(req.me), transactions: (req.me.transactions || []).slice(-30).reverse(), packs: Object.values(COIN_PACKS) })
})

// ---- Coin purchases via M-Pesa (Safaricom Daraja STK Push) ----
// Flow: user picks a pack + phone -> Daraja sends an STK push -> user enters
// M-Pesa PIN on their phone -> Daraja POSTs /api/mpesa/callback -> coins credited.
// Local demo (no Daraja keys, non-production): the Buy button credits instantly,
// UNLESS { simulateDarajaCallback: true } is sent, which creates a pending payment
// so the callback flow can be tested end-to-end with curl (see README).
function publicPayment(pay) {
  return {
    id: pay.id, packId: pay.packId, packName: pay.packName, coins: pay.coins,
    amountKES: pay.amountKES, phone: pay.phone, status: pay.status,
    checkoutRequestId: pay.checkoutRequestId, mpesaReceipt: pay.mpesaReceipt || null,
    failureReason: pay.failureReason || null, createdAt: pay.createdAt, paidAt: pay.paidAt || null,
  }
}
function creditPayment(pay, receipt, amountKES) {
  if (pay.status === 'paid') return false // idempotent — Daraja may retry callbacks
  pay.status = 'paid'; pay.paidAt = now(); pay.mpesaReceipt = receipt || pay.mpesaReceipt || null
  if (amountKES != null) pay.amountPaidKES = amountKES
  const user = byId(pay.userId)
  if (user) {
    ensureWalletFields(user)
    user.coins += pay.coins
    addTx(user, 'mpesa_purchase', pay.coins, `M-Pesa ${pay.packName} pack — ${pay.mpesaReceipt || 'Daraja'}`)
    saveDb(); emitWallet(user.id)
  }
  return true
}
function failPayment(pay, reason) {
  if (pay.status === 'paid') return
  pay.status = 'failed'; pay.failureReason = String(reason || 'Payment failed').slice(0, 200); saveDb()
}

app.post('/api/wallet/purchase', requireAuth, async (req, res) => {
  const pack = COIN_PACKS[req.body?.packId]
  if (!pack) return res.status(400).json({ error: 'Unknown coin pack.' })
  const phone = normalizePhone(req.body?.phone)
  if (!phone) return res.status(400).json({ error: 'Enter a valid Safaricom number, e.g. 0712345678.' })
  const pay = {
    id: uid(), userId: req.me.id, packId: pack.id, packName: pack.name, coins: pack.coins,
    amountKES: pack.priceKES, phone, status: 'pending', checkoutRequestId: null,
    createdAt: now(), lastQueriedAt: 0,
  }
  if (mpesaConfigured()) {
    try {
      pay.checkoutRequestId = await stkPush({
        phone, amount: pack.priceKES,
        // Distinct reference so Vibez payments are easy to tell apart from your
        // other app's transactions on the same till (max 12 chars on Daraja).
        reference: (process.env.MPESA_ACCOUNT_REFERENCE || 'VIBEZCOINS').slice(0, 12),
        description: `Vibez ${pack.name} pack — ${pack.coins} coins`,
      })
    } catch (e) {
      return res.status(502).json({ error: `M-Pesa push failed: ${e.message}. Check the number and try again.` })
    }
    db.payments.push(pay); saveDb(); if (supabase) await flushDb().catch(() => {})
    return res.status(201).json({ mode: 'daraja', payment: publicPayment(pay), pack })
  }
  if (process.env.NODE_ENV !== 'production') {
    if (req.body?.simulateDarajaCallback) {
      pay.checkoutRequestId = 'demo_' + pay.id
      db.payments.push(pay); saveDb(); if (supabase) await flushDb().catch(() => {})
      return res.status(201).json({ mode: 'daraja-demo-callback', payment: publicPayment(pay), pack })
    }
    // Local demo checkout (no Daraja keys configured): credit instantly so the app is tryable.
    db.payments.push(pay); saveDb()
    creditPayment(pay, 'DEMO-' + pay.id.slice(0, 6))
    return res.status(201).json({ mode: 'demo', payment: publicPayment(pay), pack, wallet: walletFor(req.me), transactions: (req.me.transactions || []).slice(-30).reverse() })
  }
  return res.status(503).json({ error: 'M-Pesa payments are not configured on this deployment yet. Please add Daraja keys (MPESA_*) to the server env.' })
})

app.get('/api/wallet/purchase/:id/status', requireAuth, async (req, res) => {
  let pay = (db.payments || []).find(x => x.id === req.params.id && x.userId === req.me.id)
  if (!pay) { await reloadStateFromSupabase().catch(() => {}); pay = (db.payments || []).find(x => x.id === req.params.id && x.userId === req.me.id) }
  if (!pay) return res.status(404).json({ error: 'Payment not found.' })
  // Fallback poll: if the callback hasn't arrived, ask Daraja directly (throttled)
  if (pay.status === 'pending' && mpesaConfigured() && pay.checkoutRequestId && now() - (pay.lastQueriedAt || 0) > 8000) {
    pay.lastQueriedAt = now()
    try {
      const q = await stkQuery(pay.checkoutRequestId)
      if (String(q.ResultCode) === '0') creditPayment(pay, q.MpesaReceiptNumber || '', null)
      else if (/cancel|fail|insufficient|timeout/i.test(q.ResultDesc || '')) failPayment(pay, q.ResultDesc)
      else saveDb()
    } catch { /* keep pending; callback may still arrive */ }
  }
  res.json({ payment: publicPayment(pay), wallet: walletFor(req.me) })
})

// Daraja STK callback — public endpoint Safaricom POSTs the payment result to.
app.post('/api/mpesa/callback', async (req, res) => {
  const ack = () => res.json({ ResultCode: 0, ResultDesc: 'Accepted' })
  try {
    const cb = req.body?.Body?.stkCallback
    if (!cb?.CheckoutRequestID) return ack()
    let pay = (db.payments || []).find(x => x.checkoutRequestId === cb.CheckoutRequestID)
    if (!pay) { await reloadStateFromSupabase().catch(() => {}); pay = (db.payments || []).find(x => x.checkoutRequestId === cb.CheckoutRequestID) }
    if (!pay) { console.warn('Daraja callback for unknown CheckoutRequestID', cb.CheckoutRequestID); return ack() }
    if (String(cb.ResultCode) === '0') {
      const items = {}
      for (const it of cb.CallbackMetadata?.Item || []) items[it.Name] = it.Value
      creditPayment(pay, items.MpesaReceiptNumber || '', items.Amount != null ? Number(items.Amount) : null)
    } else {
      failPayment(pay, `${cb.ResultCode}: ${cb.ResultDesc || 'failed'}`)
    }
    await flushDb().catch(() => {})
  } catch (e) { console.error('Daraja callback error', e) }
  return ack()
})

app.patch('/api/me', requireAuth, (req, res) => {
  const me = req.me, b = req.body || {}
  if (b.name !== undefined) me.name = cleanText(b.name, 60) || me.name
  if (b.gender !== undefined) {
    if (!['male', 'female', null].includes(b.gender)) return res.status(400).json({ error: 'Gender must be Male or Female.' })
    me.gender = b.gender
  }
  if (b.age !== undefined) {
    const age = Number(b.age)
    if (!age || age < 18 || age > 99) return res.status(400).json({ error: 'Age must be between 18 and 99.' })
    me.age = age
  }
  if (b.country !== undefined) me.country = cleanText(b.country, 60) || me.country
  if (b.bio !== undefined) me.bio = cleanText(b.bio, 300)
  if (b.photoUrl !== undefined) me.photoUrl = cleanText(b.photoUrl, 500)
  if (Array.isArray(b.interests)) me.interests = b.interests.map(i => cleanText(i, 30)).filter(Boolean).slice(0, 8)
  saveDb()
  res.json({ user: sanitize(me) })
})

app.post('/api/me/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {}
  if (!newPassword || newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters.' })
  if (req.me.passwordHash) {
    if (!(await bcrypt.compare(currentPassword || '', req.me.passwordHash)))
      return res.status(401).json({ error: 'Current password is incorrect.' })
  }
  req.me.passwordHash = await bcrypt.hash(newPassword, 10); saveDb()
  res.json({ ok: true })
})

app.delete('/api/me', requireAuth, (req, res) => {
  const id = req.me.id
  db.users = db.users.filter(u => u.id !== id)
  db.conversations = db.conversations.filter(c => !c.participantIds.includes(id))
  db.calls = db.calls.filter(c => c.userId !== id && c.partnerId !== id)
  saveDb(); res.json({ ok: true })
})

// ---------- Explore / profile / likes / safety ----------
app.get('/api/explore', requireAuth, (req, res) => {
  res.json({ users: publicExploreList(req.me, { feed: req.query.feed, q: req.query.q, country: req.query.country }) })
})

app.get('/api/users/:id', requireAuth, (req, res) => {
  const u = byId(req.params.id)
  if (!u) return res.status(404).json({ error: 'User not found.' })
  res.json({ user: sanitize(u, req.me) })
})

app.post('/api/users/:id/like', requireAuth, (req, res) => {
  const target = byId(req.params.id)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  req.me.likedIds = req.me.likedIds || []
  const i = req.me.likedIds.indexOf(target.id)
  const liked = i === -1
  if (liked) req.me.likedIds.push(target.id); else req.me.likedIds.splice(i, 1)
  saveDb()
  res.json({ liked, mutual: liked && (target.likedIds || []).includes(req.me.id) })
})

app.post('/api/users/:id/block', requireAuth, (req, res) => {
  const target = byId(req.params.id)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  req.me.blockedIds = req.me.blockedIds || []
  if (!req.me.blockedIds.includes(target.id)) req.me.blockedIds.push(target.id)
  saveDb(); res.json({ ok: true })
})

app.post('/api/reports', requireAuth, (req, res) => {
  const { userId, reason } = req.body || {}
  if (!byId(userId)) return res.status(400).json({ error: 'User not found.' })
  db.reports.push({ id: uid(), reporterId: req.me.id, userId, reason: cleanText(reason, 300), at: now() })
  saveDb(); res.json({ ok: true })
})

// ---------- Conversations & messages ----------
function conversationView(c, me) {
  const partner = byId(c.participantIds.find(id => id !== me.id))
  const msgs = c.messages || []
  const last = msgs[msgs.length - 1] || null
  const unread = msgs.filter(m => m.senderId !== me.id && !(m.readBy || []).includes(me.id)).length
  return {
    id: c.id, partner: partner ? sanitize(partner, me) : null,
    lastMessage: last, unread, updatedAt: c.updatedAt,
  }
}
function findConversation(a, b) {
  const key = [a, b].sort().join('_')
  return db.conversations.find(x => x.id === key) || null
}
function paymentRequired(user, what) {
  const w = walletFor(user)
  return {
    error: what === 'chat'
      ? `You're out of free chat tickets. Starting a new chat costs ${CHAT_COST} coins (unlimited messages in it) — top up your coins to continue.`
      : `You're out of free matches. Calls cost ${CALL_COST_PER_MINUTE} coins per minute — top up your coins to keep matching.`,
    code: 'PAYMENT_REQUIRED', cost: what === 'chat' ? CHAT_COST : CALL_COST_PER_MINUTE, wallet: w,
  }
}
// A chat ticket (free in the first 7 days, 5 included) or CHAT_COST coins buys
// unlimited messaging in one conversation, per user.
function ensureChatAccess(user, conv) {
  conv.paidFor = conv.paidFor || {}
  if (conv.paidFor[user.id]) return true
  const w = walletFor(user)
  if (w.inFreeWindow && w.chatTickets.remaining > 0) {
    user.chatTicketsUsed += 1
    conv.paidFor[user.id] = 'free-ticket'
    addTx(user, 'chat_ticket', 0, 'Free chat ticket used')
    saveDb(); emitWallet(user.id)
    return true
  }
  if ((user.coins || 0) >= CHAT_COST) {
    user.coins -= CHAT_COST
    conv.paidFor[user.id] = 'coins'
    addTx(user, 'chat_ticket', -CHAT_COST, 'Chat ticket — new conversation')
    saveDb(); emitWallet(user.id)
    return true
  }
  return false
}
function emitToUser(userId, event, payload) {
  const sid = onlineUsers.get(userId)
  if (sid) io.to(sid).emit(event, payload)
}
function emitWallet(userId) {
  const u = byId(userId)
  if (u) emitToUser(userId, 'wallet:update', { wallet: walletFor(u) })
}

app.get('/api/conversations', requireAuth, (req, res) => {
  const list = db.conversations
    .filter(c => c.participantIds.includes(req.me.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(c => conversationView(c, req.me))
  res.json({ conversations: list })
})

app.post('/api/conversations', requireAuth, (req, res) => {
  const partner = byId(req.body?.withUserId)
  if (!partner) return res.status(404).json({ error: 'User not found.' })
  // Strict opposite-gender rule also applies to starting a chat from Explore.
  if (req.me.gender && partner.gender && req.me.gender === partner.gender)
    return res.status(403).json({ error: 'Vibez only connects males with females. You can only message opposite-gender users.' })
  let c = findConversation(req.me.id, partner.id)
  const isNew = !c
  if (!c) c = { id: [req.me.id, partner.id].sort().join('_'), participantIds: [req.me.id, partner.id], messages: [], paidFor: {}, createdAt: now(), updatedAt: now() }
  if (!ensureChatAccess(req.me, c)) return res.status(402).json(paymentRequired(req.me, 'chat'))
  if (isNew) db.conversations.push(c)
  saveDb()
  res.json({ conversation: conversationView(c, req.me), wallet: walletFor(req.me) })
})

app.get('/api/conversations/:id/messages', requireAuth, (req, res) => {
  const c = db.conversations.find(x => x.id === req.params.id)
  if (!c || !c.participantIds.includes(req.me.id)) return res.status(404).json({ error: 'Conversation not found.' })
  c.messages.forEach(m => { m.readBy = m.readBy || []; if (m.senderId !== req.me.id && !m.readBy.includes(req.me.id)) m.readBy.push(req.me.id) })
  saveDb()
  res.json({ conversation: conversationView(c, req.me), messages: c.messages })
})

const BOT_REPLIES = [
  'Hey! 👋 Nice to meet you on Vibez — where are you chatting from?',
  'Haha love that! Tell me more 😄',
  'That sounds amazing. How did you get into that?',
  'We should do a video call sometime — hit Match and maybe we get lucky 🎥',
  'Oh nice! What have you been up to today?',
  'Totally agree with you on that one.',
]
function maybeBotReply(conv, fromUser) {
  const partner = byId(conv.participantIds.find(id => id !== fromUser.id))
  if (!partner?.isBot) return
  setTimeout(() => {
    const msg = { id: uid(), senderId: partner.id, text: BOT_REPLIES[Math.floor(Math.random() * BOT_REPLIES.length)], at: now(), readBy: [partner.id] }
    conv.messages.push(msg); conv.updatedAt = now(); saveDb()
    emitToUser(fromUser.id, 'message:new', { conversationId: conv.id, message: msg })
  }, 1300 + Math.random() * 800)
}

app.post('/api/conversations/:id/messages', requireAuth, (req, res) => {
  const c = db.conversations.find(x => x.id === req.params.id)
  if (!c || !c.participantIds.includes(req.me.id)) return res.status(404).json({ error: 'Conversation not found.' })
  const text = cleanText(req.body?.text)
  if (!text) return res.status(400).json({ error: 'Message is empty.' })
  if (!ensureChatAccess(req.me, c)) return res.status(402).json(paymentRequired(req.me, 'chat'))
  const msg = { id: uid(), senderId: req.me.id, text, at: now(), readBy: [req.me.id] }
  c.messages.push(msg); c.updatedAt = now(); saveDb()
  const partnerId = c.participantIds.find(id => id !== req.me.id)
  emitToUser(partnerId, 'message:new', { conversationId: c.id, message: msg })
  maybeBotReply(c, req.me)
  res.status(201).json({ message: msg, wallet: walletFor(req.me) })
})

// ---------- History: past calls + conversations ----------
app.get('/api/history', requireAuth, (req, res) => {
  const chats = db.conversations
    .filter(c => c.participantIds.includes(req.me.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(c => conversationView(c, req.me))
  const calls = db.calls
    .filter(c => c.userId === req.me.id)
    .sort((a, b) => b.endedAt - a.endedAt)
    .map(c => ({ ...c, partner: sanitize(byId(c.partnerId), req.me) }))
  res.json({ chats, calls })
})

// ---------- Socket: presence, matchmaking, WebRTC signaling, chat ----------
function removeFromQueue(socketId) {
  for (const g of ['male', 'female']) queues[g] = queues[g].filter(q => q.socketId !== socketId)
}
function recordCall(aId, bId, link) {
  const dur = Math.max(0, Math.round((now() - link.matchStartedAt) / 1000))
  if (dur < 2) return
  const chargedFor = (uid_ ) => { const b = link.billing?.[uid_]; return b?.type === 'paid' ? b.minutesCharged * CALL_COST_PER_MINUTE : 0 }
  db.calls.push({ id: uid(), userId: aId, partnerId: bId, startedAt: link.matchStartedAt, endedAt: now(), durationSec: dur, chargedCoins: chargedFor(aId), billing: link.billing?.[aId]?.type || 'free' })
  db.calls.push({ id: uid(), userId: bId, partnerId: aId, startedAt: link.matchStartedAt, endedAt: now(), durationSec: dur, chargedCoins: chargedFor(bId), billing: link.billing?.[bId]?.type || 'free' })
  saveDb()
}
function endMatch(socketId, reason = 'ended') {
  const link = partnerOf.get(socketId)
  if (!link) return
  if (link.timer) { clearInterval(link.timer); link.timer = null }
  partnerOf.delete(link.aSocket); partnerOf.delete(link.bSocket)
  const aUser = socketUser.get(link.aSocket), bUser = socketUser.get(link.bSocket)
  if (aUser && bUser) recordCall(aUser, bUser, link)
  io.to(link.aSocket === socketId ? link.bSocket : link.aSocket).emit('match:ended', { reason })
}
// On connect: burn one free match (first 7 days, 10 included) or charge the
// first paid minute. Every further minute is charged by the link timer below.
function billingForConnect(user) {
  ensureWalletFields(user)
  const w = walletFor(user)
  if (w.freeMatches.remaining > 0) {
    user.freeMatchesUsed += 1
    addTx(user, 'free_match', 0, 'Free match used')
    saveDb(); emitWallet(user.id)
    return { type: 'free', perMinuteCost: 0, minutesCharged: 0 }
  }
  user.coins -= CALL_COST_PER_MINUTE
  addTx(user, 'call_minute', -CALL_COST_PER_MINUTE, 'Call — first minute')
  saveDb(); emitWallet(user.id)
  return { type: 'paid', perMinuteCost: CALL_COST_PER_MINUTE, minutesCharged: 1 }
}
function tickBilling(link) {
  for (const [uid_, bill] of Object.entries(link.billing || {})) {
    if (bill.type !== 'paid') continue
    const u = byId(uid_)
    if (!u) continue
    if ((u.coins || 0) >= CALL_COST_PER_MINUTE) {
      u.coins -= CALL_COST_PER_MINUTE; bill.minutesCharged += 1
      addTx(u, 'call_minute', -CALL_COST_PER_MINUTE, `Call — minute ${bill.minutesCharged}`)
      saveDb(); emitWallet(u.id)
    } else {
      // out of coins mid-call: end the call for both sides
      const aSocket = link.aSocket
      endMatch(aSocket, 'insufficient_coins')
      io.to(aSocket).emit('match:ended', { reason: 'insufficient_coins' })
      io.to(link.bSocket).emit('wallet:update', { wallet: walletFor(byId(socketUser.get(link.bSocket)) || {}) })
      return
    }
  }
}

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token
    socket.data.userId = jwt.verify(token, JWT_SECRET).sub
    const u = byId(socket.data.userId)
    if (!u) return next(new Error('unauthorized'))
    if (u.banned) return next(new Error('banned'))
    next()
  } catch { next(new Error('unauthorized')) }
})

io.on('connection', (socket) => {
  const userId = socket.data.userId
  const user = byId(userId)
  if (!user) return socket.disconnect()
  socketUser.set(socket.id, userId)
  onlineUsers.set(userId, socket.id)
  user.lastActiveAt = now()
  socket.emit('presence', { onlineUserIds: [...onlineUsers.keys()] })

  socket.on('match:find', () => {
    const me = byId(userId)
    removeFromQueue(socket.id)
    endMatch(socket.id)
    if (!me.gender) return socket.emit('match:error', { error: 'Please set your gender in your profile first.' })
    const w = walletFor(me)
    if (w.freeMatches.remaining <= 0 && (me.coins || 0) < CALL_COST_PER_MINUTE)
      return socket.emit('match:payment_required', paymentRequired(me, 'match'))
    const wanted = oppositeOf(me.gender)   // <-- strict opposite-gender matching
    // find a waiting user of the opposite gender only
    const idx = queues[wanted].findIndex(q => q.userId !== userId)
    if (idx === -1) {
      queues[me.gender].push({ socketId: socket.id, userId })
      return socket.emit('match:searching', { wanted })
    }
    const [partner] = queues[wanted].splice(idx, 1)
    const partnerUser = byId(partner.userId)
    const startedAt = now()
    const link = {
      aSocket: socket.id, bSocket: partner.socketId, matchStartedAt: startedAt,
      billing: { [me.id]: billingForConnect(me), [partnerUser.id]: billingForConnect(partnerUser) },
      timer: null,
    }
    link.timer = setInterval(() => tickBilling(link), 60000)
    partnerOf.set(socket.id, link)
    partnerOf.set(partner.socketId, link)
    socket.emit('match:found', { partner: sanitize(partnerUser, me), isInitiator: true, billing: link.billing[me.id], partnerBilling: link.billing[partnerUser.id] })
    io.to(partner.socketId).emit('match:found', { partner: sanitize(me, partnerUser), isInitiator: false, billing: link.billing[partnerUser.id], partnerBilling: link.billing[me.id] })
  })

  socket.on('match:next', () => { endMatch(socket.id, 'next'); socket.emit('match:ended', { reason: 'next' }) })
  socket.on('match:stop-search', () => { removeFromQueue(socket.id) })
  socket.on('match:end', () => { endMatch(socket.id, 'ended'); socket.emit('match:ended', { reason: 'ended' }) })

  // WebRTC signaling — only ever relayed to the matched partner
  const relay = (event) => (payload) => {
    const link = partnerOf.get(socket.id)
    if (!link) return
    io.to(link.aSocket === socket.id ? link.bSocket : link.aSocket).emit(event, { from: socket.id, ...payload })
  }
  socket.on('call:offer', relay('call:offer'))
  socket.on('call:answer', relay('call:answer'))
  socket.on('call:ice', relay('call:ice'))

  // chat typing indicators
  socket.on('message:typing', ({ conversationId, typing }) => {
    const c = db.conversations.find(x => x.id === conversationId)
    if (!c || !c.participantIds.includes(userId)) return
    emitToUser(c.participantIds.find(id => id !== userId), 'message:typing', { conversationId, typing: !!typing, userId })
  })

  socket.on('disconnect', () => {
    removeFromQueue(socket.id)
    endMatch(socket.id, 'disconnected')
    socketUser.delete(socket.id)
    if (onlineUsers.get(userId) === socket.id) onlineUsers.delete(userId)
    const u = byId(userId); if (u) { u.lastActiveAt = now(); saveDb() }
  })
})

// ---------- Match billing over REST (used by the Supabase-Realtime transport) ----------
// First minute / free match is charged when the call connects; each further
// minute is charged by the client's minute timer calling /api/match/minute.
function cleanupMatchCharges() {
  if (!db.matchCharges) db.matchCharges = {}
  const keys = Object.keys(db.matchCharges)
  if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete db.matchCharges[k]
}
app.post('/api/match/start', requireAuth, ah(async (req, res) => {
  if (supabase) { await flushDb().catch(() => {}); await reloadStateFromSupabase().catch(() => {}) }
  const partner = byId(req.body?.partnerId)
  const matchId = cleanText(req.body?.matchId, 120)
  if (!partner || !matchId) return res.status(400).json({ error: 'Invalid match.' })
  if (!req.me.gender || !partner.gender || oppositeOf(req.me.gender) !== partner.gender)
    return res.status(403).json({ error: 'Vibez only connects males with females.' })
  cleanupMatchCharges()
  const rec = db.matchCharges[matchId] = db.matchCharges[matchId] || { at: now(), users: {} }
  if (rec.users[req.me.id]) return res.json({ billing: rec.users[req.me.id], wallet: walletFor(req.me) })
  const w = walletFor(req.me)
  if (w.freeMatches.remaining <= 0 && (req.me.coins || 0) < CALL_COST_PER_MINUTE) return res.status(402).json(paymentRequired(req.me, 'match'))
  const billing = billingForConnect(req.me)
  rec.users[req.me.id] = billing
  saveDb(); if (supabase) await flushDb()
  res.json({ billing, wallet: walletFor(req.me) })
}))
app.post('/api/match/minute', requireAuth, ah(async (req, res) => {
  if (supabase) { await flushDb().catch(() => {}); await reloadStateFromSupabase().catch(() => {}) }
  const matchId = cleanText(req.body?.matchId, 120)
  const bill = db.matchCharges?.[matchId]?.users?.[req.me.id]
  if (!bill) return res.status(400).json({ error: 'Unknown match.' })
  if (bill.type !== 'paid') return res.json({ end: false, billing: bill })
  if ((req.me.coins || 0) < CALL_COST_PER_MINUTE) return res.json({ end: true, wallet: walletFor(req.me) })
  req.me.coins -= CALL_COST_PER_MINUTE; bill.minutesCharged += 1
  addTx(req.me, 'call_minute', -CALL_COST_PER_MINUTE, `Call — minute ${bill.minutesCharged}`)
  saveDb(); if (supabase) await flushDb()
  res.json({ end: false, billing: bill, wallet: walletFor(req.me) })
}))

// ---------- App version & update notices (shown in-app) ----------
app.get('/api/app/version', (req, res) => {
  res.json({ version: APP_VERSION, notice: (db.appNotice && db.appNotice.active) ? db.appNotice : null })
})

// ---------- Admin API (console at /admin shares this database) ----------
function adminUserView(u) {
  const convs = db.conversations.filter(c => c.participantIds.includes(u.id))
  const msgs = convs.reduce((n, c) => n + (c.messages || []).length, 0)
  const calls = db.calls.filter(c => c.userId === u.id)
  const pays = (db.payments || []).filter(p => p.userId === u.id)
  const spent = (u.transactions || []).filter(t => t.amount < 0).reduce((n, t) => n + -t.amount, 0)
  return {
    id: u.id, name: u.name, email: u.email, gender: u.gender || null, age: u.age || null,
    country: u.country || '', bio: u.bio || '', photoUrl: u.photoUrl || '', interests: u.interests || [],
    createdAt: u.createdAt, lastActiveAt: u.lastActiveAt, online: onlineUsers.has(u.id) || !!u.seededOnline,
    banned: !!u.banned, banReason: u.banReason || null, isAdmin: isAdminUser(u), isSeed: !!u.isSeed, googleLinked: !!u.googleSub,
    coins: u.coins || 0, freeMatchesUsed: u.freeMatchesUsed || 0, chatTicketsUsed: u.chatTicketsUsed || 0,
    stats: {
      conversations: convs.length, messages: msgs, calls: calls.length,
      callMinutes: Math.round(calls.reduce((n, c) => n + (c.durationSec || 0), 0) / 60),
      coinsSpent: spent,
      paymentsPaid: pays.filter(p => p.status === 'paid').length,
      paymentsKES: pays.filter(p => p.status === 'paid').reduce((n, p) => n + (p.amountPaidKES || p.amountKES || 0), 0),
    },
  }
}

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const week = now() - 7 * DAY
  const users = db.users
  const seen = new Set(); let callMinutes = 0, callCount = 0
  for (const c of db.calls) {
    const k = [c.userId, c.partnerId].sort().join('_') + '_' + c.startedAt
    if (seen.has(k)) continue
    seen.add(k); callCount++; callMinutes += (c.durationSec || 0) / 60
  }
  const paid = (db.payments || []).filter(p => p.status === 'paid')
  res.json({
    stats: {
      users: users.length,
      newUsers7d: users.filter(u => u.createdAt > week).length,
      active7d: users.filter(u => (u.lastActiveAt || 0) > week).length,
      banned: users.filter(u => u.banned).length,
      admins: users.filter(isAdminUser).length,
      byGender: { male: users.filter(u => u.gender === 'male').length, female: users.filter(u => u.gender === 'female').length, unset: users.filter(u => !u.gender).length },
      online: onlineUsers.size,
      conversations: db.conversations.length,
      messages: db.conversations.reduce((n, c) => n + (c.messages || []).length, 0),
      calls: callCount, callMinutes: Math.round(callMinutes),
      coinsOutstanding: users.reduce((n, u) => n + (u.coins || 0), 0),
      payments: { paid: paid.length, pending: (db.payments || []).filter(p => p.status === 'pending').length, failed: (db.payments || []).filter(p => p.status === 'failed').length },
      revenueKES: paid.reduce((n, p) => n + (p.amountPaidKES || p.amountKES || 0), 0),
      reports: { open: db.reports.filter(r => (r.status || 'open') === 'open').length, resolved: db.reports.filter(r => r.status === 'resolved').length },
      pricing: { callPerMinute: CALL_COST_PER_MINUTE, chatTicket: CHAT_COST, freeDays: FREE_DAYS, freeMatchLimit: FREE_MATCH_LIMIT, freeChatLimit: FREE_CHAT_LIMIT, packs: Object.values(COIN_PACKS) },
      updatedAt: now(),
    },
  })
})

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const q = (req.query.q || '').toString().toLowerCase().trim()
  const filter = (req.query.filter || 'all').toString()
  const limit = Math.min(Number(req.query.limit) || 100, 500)
  const offset = Math.max(Number(req.query.offset) || 0, 0)
  let list = [...db.users].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  if (q) list = list.filter(u => [u.name, u.email, u.id, u.country].join(' ').toLowerCase().includes(q))
  if (filter === 'admin') list = list.filter(u => isAdminUser(u))
  if (filter === 'banned') list = list.filter(u => u.banned)
  if (filter === 'online') list = list.filter(u => onlineUsers.has(u.id) || u.seededOnline)
  if (filter === 'new') list = list.filter(u => (now() - u.createdAt) < 7 * DAY)
  res.json({ total: list.length, users: list.slice(offset, offset + limit).map(adminUserView) })
})

app.patch('/api/admin/users/:id', requireAdmin, ah(async (req, res) => {
  const target = byId(req.params.id)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  const b = req.body || {}
  const isSelf = target.id === req.me.id
  if (b.banned !== undefined) {
    if (isSelf) return res.status(400).json({ error: "You can't ban yourself." })
    target.banned = !!b.banned
    target.banReason = b.banned ? (cleanText(b.banReason, 200) || 'Violation of Vibez rules') : null
    audit(req.me, b.banned ? 'ban_user' : 'unban_user', target.id, target.banReason || '')
    if (b.banned) { const sid = onlineUsers.get(target.id); if (sid) io.sockets.sockets.get(sid)?.disconnect(true) }
  }
  if (b.isAdmin !== undefined) {
    if (isSelf && !b.isAdmin) return res.status(400).json({ error: "You can't remove your own admin access." })
    target.isAdmin = !!b.isAdmin
    audit(req.me, b.isAdmin ? 'grant_admin' : 'revoke_admin', target.id, '')
  }
  if (b.coinsDelta) {
    const delta = Math.trunc(Number(b.coinsDelta))
    if (!delta || Math.abs(delta) > 100000) return res.status(400).json({ error: 'Invalid coin amount.' })
    ensureWalletFields(target)
    target.coins = Math.max(0, target.coins + delta)
    addTx(target, 'admin_adjustment', delta, cleanText(b.note, 120) || 'Admin adjustment')
    audit(req.me, 'adjust_coins', target.id, `${delta > 0 ? '+' : ''}${delta} coins: ${cleanText(b.note, 120) || 'no note'}`)
    emitWallet(target.id)
  }
  if (b.resetFree) {
    target.freeMatchesUsed = 0; target.chatTicketsUsed = 0
    audit(req.me, 'reset_free_allowances', target.id, '')
  }
  for (const f of ['name', 'gender', 'age', 'country', 'bio']) {
    if (b[f] === undefined) continue
    if (f === 'name') target.name = cleanText(b.name, 60) || target.name
    if (f === 'gender') { if (!['male', 'female', null].includes(b.gender)) return res.status(400).json({ error: 'Invalid gender.' }); target.gender = b.gender }
    if (f === 'age') { const age = Number(b.age); if (!age || age < 18 || age > 99) return res.status(400).json({ error: 'Age must be 18-99.' }); target.age = age }
    if (f === 'country') target.country = cleanText(b.country, 60) || target.country
    if (f === 'bio') target.bio = cleanText(b.bio, 300)
  }
  if (['name', 'gender', 'age', 'country', 'bio'].some(f => b[f] !== undefined)) audit(req.me, 'edit_user_profile', target.id, Object.keys(b).filter(k => ['name', 'gender', 'age', 'country', 'bio'].includes(k)).join(','))
  saveDb(); if (supabase) await flushDb()
  res.json({ user: adminUserView(target) })
}))

app.delete('/api/admin/users/:id', requireAdmin, ah(async (req, res) => {
  const target = byId(req.params.id)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  if (target.id === req.me.id) return res.status(400).json({ error: "You can't delete your own account here." })
  const sid = onlineUsers.get(target.id); if (sid) io.sockets.sockets.get(sid)?.disconnect(true)
  audit(req.me, 'delete_user', target.id, `${target.name} <${target.email}>`)
  db.users = db.users.filter(u => u.id !== target.id)
  db.conversations = db.conversations.filter(c => !c.participantIds.includes(target.id))
  db.users.forEach(u => {
    u.blockedIds = (u.blockedIds || []).filter(id => id !== target.id)
    u.likedIds = (u.likedIds || []).filter(id => id !== target.id)
  })
  saveDb(); if (supabase) await flushDb()
  res.json({ ok: true })
}))

app.get('/api/admin/payments', requireAdmin, (req, res) => {
  const status = (req.query.status || '').toString()
  const q = (req.query.q || '').toString().toLowerCase().trim()
  let list = [...(db.payments || [])].sort((a, b) => b.createdAt - a.createdAt)
  if (status) list = list.filter(p => p.status === status)
  const views = list.map(p => {
    const u = byId(p.userId)
    return { ...publicPayment(p), userId: p.userId, user: u ? { id: u.id, name: u.name, email: u.email } : null }
  })
  res.json({ payments: q ? views.filter(p => [p.user?.name, p.user?.email, p.phone, p.mpesaReceipt, p.checkoutRequestId].join(' ').toLowerCase().includes(q)) : views })
})

app.post('/api/admin/payments/:id/credit', requireAdmin, ah(async (req, res) => {
  const pay = (db.payments || []).find(x => x.id === req.params.id)
  if (!pay) return res.status(404).json({ error: 'Payment not found.' })
  if (pay.status === 'paid') return res.status(400).json({ error: 'Already credited.' })
  creditPayment(pay, cleanText(req.body?.receipt, 40) || 'ADMIN-CREDIT', pay.amountKES)
  audit(req.me, 'credit_payment', pay.userId, `${pay.id} +${pay.coins} coins (receipt ${pay.mpesaReceipt})`)
  if (supabase) await flushDb()
  res.json({ payment: publicPayment(pay) })
}))

app.post('/api/admin/payments/:id/fail', requireAdmin, ah(async (req, res) => {
  const pay = (db.payments || []).find(x => x.id === req.params.id)
  if (!pay) return res.status(404).json({ error: 'Payment not found.' })
  if (pay.status === 'paid') return res.status(400).json({ error: "Can't fail a paid payment." })
  failPayment(pay, cleanText(req.body?.reason, 200) || 'Marked failed by admin')
  audit(req.me, 'fail_payment', pay.userId, `${pay.id}: ${pay.failureReason}`)
  if (supabase) await flushDb()
  res.json({ payment: publicPayment(pay) })
}))

app.get('/api/admin/calls', requireAdmin, (req, res) => {
  const seen = new Set(); const calls = []
  for (const c of [...db.calls].sort((a, b) => b.startedAt - a.startedAt)) {
    const k = [c.userId, c.partnerId].sort().join('_') + '_' + c.startedAt
    if (seen.has(k)) continue
    seen.add(k)
    calls.push({ ...c, user: byId(c.userId) ? { id: c.userId, name: byId(c.userId).name } : null, partner: byId(c.partnerId) ? { id: c.partnerId, name: byId(c.partnerId).name } : null })
  }
  res.json({ calls: calls.slice(0, Math.min(Number(req.query.limit) || 200, 1000)) })
})

app.get('/api/admin/conversations', requireAdmin, (req, res) => {
  const list = [...db.conversations].sort((a, b) => b.updatedAt - a.updatedAt).map(c => ({
    id: c.id, updatedAt: c.updatedAt, createdAt: c.createdAt, messageCount: (c.messages || []).length,
    participants: c.participantIds.map(id => { const u = byId(id); return u ? { id: u.id, name: u.name, email: u.email } : { id, name: 'Deleted user' } }),
    lastMessage: (c.messages || [])[(c.messages || []).length - 1] || null,
  }))
  res.json({ conversations: list.slice(0, 300) })
})

app.get('/api/admin/conversations/:id', requireAdmin, (req, res) => {
  const c = db.conversations.find(x => x.id === req.params.id)
  if (!c) return res.status(404).json({ error: 'Conversation not found.' })
  res.json({ conversation: { id: c.id, participants: c.participantIds.map(id => { const u = byId(id); return u ? { id: u.id, name: u.name, email: u.email } : { id, name: 'Deleted user' } }), messages: c.messages || [], updatedAt: c.updatedAt } })
})

app.delete('/api/admin/conversations/:id', requireAdmin, ah(async (req, res) => {
  const c = db.conversations.find(x => x.id === req.params.id)
  if (!c) return res.status(404).json({ error: 'Conversation not found.' })
  db.conversations = db.conversations.filter(x => x.id !== c.id)
  audit(req.me, 'delete_conversation', c.id, `${(c.messages || []).length} messages`)
  saveDb(); if (supabase) await flushDb()
  res.json({ ok: true })
}))

app.get('/api/admin/reports', requireAdmin, (req, res) => {
  const list = [...db.reports].sort((a, b) => b.at - a.at).map(r => {
    const rep = byId(r.userId), by = byId(r.reporterId)
    return { ...r, status: r.status || 'open', reported: rep ? { id: rep.id, name: rep.name, email: rep.email, banned: !!rep.banned } : null, reporter: by ? { id: by.id, name: by.name, email: by.email } : null }
  })
  res.json({ reports: list })
})

app.post('/api/admin/reports/:id', requireAdmin, ah(async (req, res) => {
  const r = db.reports.find(x => x.id === req.params.id)
  if (!r) return res.status(404).json({ error: 'Report not found.' })
  const status = req.body?.status === 'open' ? 'open' : 'resolved'
  r.status = status; r.resolvedBy = req.me.id; r.resolvedAt = now()
  audit(req.me, 'update_report', r.userId, `${r.id} -> ${status}`)
  saveDb(); if (supabase) await flushDb()
  res.json({ ok: true, report: r })
}))

app.get('/api/admin/audit', requireAdmin, (req, res) => {
  res.json({ audit: [...(db.adminAudit || [])].reverse().slice(0, 300) })
})

// ---- App update notices (publish an in-app upgrade alert) ----
app.get('/api/admin/app-updates', requireAdmin, (req, res) => {
  res.json({ version: APP_VERSION, notice: db.appNotice || null, history: [...(db.appUpdates || [])].reverse().slice(0, 50) })
})

app.post('/api/admin/app-updates', requireAdmin, ah(async (req, res) => {
  const b = req.body || {}
  const version = cleanText(b.version, 20)
  const message = cleanText(b.message, 300)
  if (!version || !message) return res.status(400).json({ error: 'Version and message are required.' })
  const notice = {
    active: true, version, message, url: cleanText(b.url, 500) || '', force: !!b.force,
    publishedAt: now(), publishedBy: req.me.email,
  }
  db.appNotice = notice
  if (!Array.isArray(db.appUpdates)) db.appUpdates = []
  db.appUpdates.push({ ...notice, id: uid() })
  if (db.appUpdates.length > 100) db.appUpdates = db.appUpdates.slice(-100)
  audit(req.me, 'publish_app_update', null, `${version}: ${message.slice(0, 80)}`)
  saveDb(); if (supabase) await flushDb()
  res.status(201).json({ notice })
}))

app.post('/api/admin/app-updates/deactivate', requireAdmin, ah(async (req, res) => {
  if (db.appNotice) db.appNotice.active = false
  audit(req.me, 'deactivate_app_update', null, '')
  saveDb(); if (supabase) await flushDb()
  res.json({ ok: true, notice: db.appNotice || null })
}))

app.use((err, req, res, next) => {
  console.error('API error:', err)
  if (res.headersSent) return next(err)
  res.status(err.status || 500).json({ error: err.message || 'Server error' })
})

// ---------- Static client (production build) ----------
const distDir = path.join(__dirname, '..', 'dist')
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next()
    res.sendFile(path.join(distDir, 'index.html'))
  })
} else {
  app.get('/', (req, res) => res.send('<h1>Vibez API running</h1><p>Run <code>npm run build</code> or <code>npm run dev:client</code> for the app.</p>'))
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMainModule) server.listen(PORT, () => console.log(`Vibez server on http://localhost:${PORT}${supabase ? ' (Supabase DB)' : ''}`))
export { app, server, io, flushDb }
