// Turning push notifications on/off for THIS browser or installed app. The notification itself is shown by the service worker (public/sw.js),
// which is what lets it appear when Yavira is closed. Firebase Cloud Messaging supplies the device token; the server stores it (registerDevice).
import { callCommand } from './commandApi'
import { getFirebaseApp, webPushKey } from './firebaseClient'
import { isInstalledApp } from './installPrompt'

const DEVICE_KEY = 'yavira.push.deviceId'

export type PushSupport = { ok: true } | { ok: false; reason: 'unsupported' | 'install-first' | 'not-configured' | 'blocked'; message: string }

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function pushSupport(): PushSupport {
  if (!import.meta.env.PROD) return { ok: false, reason: 'unsupported', message: 'Push notifications work in the live (installed or browser) app, not in the development server.' }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    if (isIos() && !isInstalledApp()) return { ok: false, reason: 'install-first', message: 'On iPhone and iPad, first add Yavira to your Home Screen (Share → Add to Home Screen), then open it from there and turn notifications on.' }
    return { ok: false, reason: 'unsupported', message: 'This browser cannot receive push notifications. Use Chrome on Android, or install Yavira on your iPhone Home Screen.' }
  }
  if (!webPushKey) return { ok: false, reason: 'not-configured', message: 'Notifications have not been fully set up by the administrator yet (the web push key is missing).' }
  if (Notification.permission === 'denied') return { ok: false, reason: 'blocked', message: 'Notifications are blocked for Yavira in this browser. Allow them in the site settings (the lock icon next to the address), then come back.' }
  return { ok: true }
}

/** "Chrome on Android", "Safari on iPhone"… a name a person recognises in their device list. */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const os = /Android/.test(ua) ? 'Android' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  return `${isInstalledApp() ? 'Yavira app' : browser} on ${os}`
}

export const thisDeviceId = (): string | null => localStorage.getItem(DEVICE_KEY)

async function fetchToken(): Promise<string> {
  const { getMessaging, getToken, isSupported } = await import('firebase/messaging')
  if (!(await isSupported())) throw new Error('This browser does not support push notifications.')
  const registration = await navigator.serviceWorker.ready
  const token = await getToken(getMessaging(getFirebaseApp()), { vapidKey: webPushKey, serviceWorkerRegistration: registration })
  if (!token) throw new Error('Could not get a notification token from the push service. Please try again.')
  return token
}

/** Asks the browser for permission (must be called from a tap), gets the token and registers it for the signed-in user. */
export async function enablePush(): Promise<void> {
  const support = pushSupport()
  if (!support.ok) throw new Error(support.message)
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Permission was not given. To receive reminders, allow notifications when your browser asks.')
  const token = await fetchToken()
  const { deviceId } = await callCommand<{ deviceId: string }>('registerDevice', { token, label: deviceLabel() })
  localStorage.setItem(DEVICE_KEY, deviceId)
}

export async function disablePush(): Promise<void> {
  const id = thisDeviceId()
  if (id) await callCommand('removeDevice', { deviceId: id })
  localStorage.removeItem(DEVICE_KEY)
  try {
    const { getMessaging, deleteToken, isSupported } = await import('firebase/messaging')
    if (await isSupported()) await deleteToken(getMessaging(getFirebaseApp()))
  } catch { /* the server no longer knows this device; nothing else to do */ }
}

/** On app start: if this device was set up before, quietly re-register its (possibly renewed) token so reminders keep arriving. Never prompts. */
export async function refreshPushRegistration(): Promise<void> {
  if (!thisDeviceId() || !pushSupport().ok || Notification.permission !== 'granted') return
  try {
    const { deviceId } = await callCommand<{ deviceId: string }>('registerDevice', { token: await fetchToken(), label: deviceLabel() })
    localStorage.setItem(DEVICE_KEY, deviceId)
  } catch { /* best effort */ }
}
