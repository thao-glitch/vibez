// Provisions an admin account in the shared Vibez database (Supabase or local JSON).
// Usage:
//   node server/provision-admin.js [--email admin@vibez.app] [--password 'secret'] [--name 'Vibez Admin']
// If --password is omitted a strong one is generated and written to .admin-credentials
// (chmod 600, gitignored) so it is never printed into chat logs.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import bcrypt from 'bcryptjs'
import { createClient } from '@supabase/supabase-js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
try { process.loadEnvFile(path.join(__dirname, '..', '.env')) } catch {}

const args = process.argv.slice(2)
const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined }
const email = (arg('email') || process.env.ADMIN_EMAIL || 'admin@vibez.app').toLowerCase()
const name = arg('name') || 'Vibez Admin'
const password = arg('password') || ('Vz-' + crypto.randomBytes(8).toString('base64url'))
const passwordHash = bcrypt.hashSync(password, 10)

const SUPABASE_URL = process.env.SUPABASE_URL || ''
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const supabase = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } }) : null
const DB_FILE = path.join(__dirname, 'data', 'db.json')
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

async function main() {
  let db, save
  if (supabase) {
    const { data, error } = await supabase.from('vibez_state').select('data').eq('id', 'main').maybeSingle()
    if (error) throw new Error('Supabase load failed: ' + error.message)
    db = data?.data || {}
    if (!Array.isArray(db.users)) throw new Error('No Vibez state found in Supabase yet — start the app once first.')
    save = async () => {
      const { error } = await supabase.from('vibez_state').upsert({ id: 'main', data: db, updated_at: new Date().toISOString() })
      if (error) throw new Error('Supabase save failed: ' + error.message)
    }
  } else {
    if (!fs.existsSync(DB_FILE)) throw new Error('No local database. Start the server once, or configure SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.')
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
    save = async () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2))
  }
  db.users.forEach(u => { if (u.coins == null) u.coins = 0; if (!Array.isArray(u.transactions)) u.transactions = [] })
  let user = db.users.find(u => u.email === email)
  if (user) {
    user.passwordHash = passwordHash
    user.isAdmin = true
    user.banned = false
    user.banReason = null
    user.name = user.name || name
  } else {
    user = {
      id: uid(), name, email, passwordHash, googleSub: null,
      gender: null, age: null, country: '🌍 Worldwide', bio: 'Vibez administrator',
      photoUrl: '', interests: [], createdAt: Date.now(), lastActiveAt: Date.now(),
      blockedIds: [], likedIds: [], coins: 0, freeMatchesUsed: 0, chatTicketsUsed: 0,
      transactions: [], isAdmin: true,
    }
    db.users.push(user)
  }
  if (!Array.isArray(db.adminAudit)) db.adminAudit = []
  db.adminAudit.push({ id: uid(), at: Date.now(), adminId: null, adminEmail: 'provisioner', action: 'provision_admin', targetId: user.id, details: email })
  await save()
  const credFile = path.join(__dirname, '..', '.admin-credentials')
  fs.writeFileSync(credFile, `Vibez admin console\nURL:      /admin  (local http://localhost:8787/admin · live https://vibez-livid.vercel.app/admin)\nEmail:    ${email}\nPassword: ${password}\nCreated:  ${new Date().toISOString()}\n`, { mode: 0o600 })
  fs.chmodSync(credFile, 0o600)
  console.log(`Admin ready: ${email} (id ${user.id}) on ${supabase ? 'Supabase' : 'local JSON'}.`)
  console.log('Credentials written to .admin-credentials (chmod 600) — read them there, not from chat.')
}

main().catch(e => { console.error(e.message); process.exit(1) })
