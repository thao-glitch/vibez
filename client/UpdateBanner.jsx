import { useCallback, useEffect, useState } from 'react'

const DISMISS_KEY = 'vibez_dismissed_update'
const API_BASE = import.meta.env.VITE_API_BASE || ''

// Shows an in-app upgrade alert when either:
//  1. the service worker has a new app version ready (installed apps upgrade in place), or
//  2. an admin published an update notice from the admin console (/admin -> App updates).
// "Update now" activates the new version for the existing install and reloads.
export default function UpdateBanner() {
  const [notice, setNotice] = useState(null)
  const [swReady, setSwReady] = useState(false)
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) || '')

  useEffect(() => {
    let alive = true
    const check = async () => {
      try {
        const r = await fetch(API_BASE + '/api/app/version')
        const d = await r.json()
        if (!alive) return
        setNotice(d.notice || null)
      } catch { /* offline */ }
      try {
        const reg = await navigator.serviceWorker?.getRegistration()
        if (reg?.waiting && alive) setSwReady(true)
      } catch {}
    }
    check()
    const t = setInterval(check, 5 * 60 * 1000)
    const onSw = () => setSwReady(true)
    const onFocus = () => check()
    window.addEventListener('vibez:sw-update', onSw)
    window.addEventListener('focus', onFocus)
    return () => { alive = false; clearInterval(t); window.removeEventListener('vibez:sw-update', onSw); window.removeEventListener('focus', onFocus) }
  }, [])

  const noticeActive = !!notice?.active && notice.version !== dismissed
  const visible = swReady || noticeActive
  const forced = !!notice?.force && noticeActive

  const apply = useCallback(async () => {
    const reg = await navigator.serviceWorker?.getRegistration().catch(() => null)
    if (reg?.waiting) {
      let reloaded = false
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloaded) return
        reloaded = true
        window.location.reload()
      })
      reg.waiting.postMessage({ type: 'SKIP_WAITING' })
      setTimeout(() => { if (!reloaded) { reloaded = true; window.location.reload() } }, 1800)
    } else {
      window.location.reload()
    }
  }, [])

  const dismiss = () => {
    if (noticeActive) {
      localStorage.setItem(DISMISS_KEY, notice.version)
      setDismissed(notice.version)
    }
    setSwReady(false)
  }

  if (!visible) return null
  return (
    <div className="update-banner" role="alert">
      <div className="update-banner-icon">🚀</div>
      <div className="update-banner-text">
        <b>{noticeActive ? `Vibez ${notice.version} is available` : 'A new Vibez version is available'}</b>
        <span>{noticeActive && notice.message ? notice.message : 'Update to get the latest fixes and features.'}</span>
      </div>
      <div className="update-banner-actions">
        <button className="update-now" onClick={apply}>Update now</button>
        {!forced && <button className="update-later" onClick={dismiss}>Later</button>}
      </div>
    </div>
  )
}
