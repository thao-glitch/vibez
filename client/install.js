// Records Vibez app installs and installed-app opens so the admin console can
// monitor them. A stable per-device install id lives in localStorage; once the
// user is signed in the server links the install to their account.
const API_BASE = import.meta.env.VITE_API_BASE || ''
const INSTALL_ID_KEY = 'vibez_install_id'
const INSTALLED_KEY = 'vibez_app_installed'
const HEARTBEAT_MS = 2 * 60 * 1000

function newId() {
  try { if (crypto.randomUUID) return crypto.randomUUID() } catch {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

function installId() {
  let id = null
  try { id = localStorage.getItem(INSTALL_ID_KEY) } catch {}
  if (!id) {
    id = 'inst_' + newId()
    try { localStorage.setItem(INSTALL_ID_KEY, id) } catch {}
  }
  return id
}

// True when running as an installed app (home-screen PWA / desktop app window).
export function isStandalone() {
  try {
    if (window.matchMedia?.('(display-mode: standalone)').matches) return true
    if (window.matchMedia?.('(display-mode: minimal-ui)').matches) return true
    if (window.navigator.standalone === true) return true // iOS home-screen app
    if (document.referrer.startsWith('android-app://')) return true
  } catch {}
  return false
}

function installedFlag() {
  try { return isStandalone() || localStorage.getItem(INSTALLED_KEY) === '1' } catch { return isStandalone() }
}

let inFlight = false
export async function reportInstall(event = 'open') {
  if (inFlight && event === 'heartbeat') return
  inFlight = true
  try {
    let token = ''
    try { token = localStorage.getItem('vibez_token') || '' } catch {}
    await fetch(API_BASE + '/api/app/install', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        installId: installId(),
        event, // open | installed | heartbeat
        installed: installedFlag(),
        displayMode: isStandalone() ? 'standalone' : 'browser',
      }),
    })
  } catch { /* offline or blocked — retried on the next open/heartbeat */ }
  finally { inFlight = false }
}

export function startInstallTracking() {
  reportInstall('open')
  window.addEventListener('appinstalled', () => {
    try { localStorage.setItem(INSTALLED_KEY, '1') } catch {}
    reportInstall('installed')
  })
  // Link the install to the account as soon as the user signs in, and retry after offline.
  window.addEventListener('vibez:auth', () => reportInstall('open'))
  window.addEventListener('online', () => reportInstall('open'))
  // While the installed app is open and visible, keep its last-open time fresh.
  const beat = () => { if (!document.hidden && installedFlag()) reportInstall('heartbeat') }
  setInterval(beat, HEARTBEAT_MS)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) beat() })
}
