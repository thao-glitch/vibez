import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import AdminApp from './Admin.jsx'
import UpdateBanner from './UpdateBanner.jsx'
import { startInstallTracking } from './install.js'
import './styles.css'

const isAdminConsole = window.location.pathname.startsWith('/admin')

// Record installs/opens of the Vibez app (including installed PWAs) so they
// show up in the admin console. The admin console itself is not tracked.
if (!isAdminConsole) startInstallTracking()

// Register the service worker (production builds only) so Vibez installs as an
// app on PCs and phones and upgrades itself in place when a new version lands.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      window.__vibezSW = reg
      const check = () => reg.update().catch(() => {})
      setInterval(check, 5 * 60 * 1000) // look for upgrades every 5 minutes
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller)
            window.dispatchEvent(new CustomEvent('vibez:sw-update'))
        })
      })
      if (reg.waiting && navigator.serviceWorker.controller) window.dispatchEvent(new CustomEvent('vibez:sw-update'))
    }).catch(() => { /* SW unsupported/blocked: app still works normally */ })
  })
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <UpdateBanner />
    {isAdminConsole ? <AdminApp /> : <App />}
  </React.StrictMode>
)
