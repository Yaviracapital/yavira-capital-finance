// Captures the browser's "install this app" offer so the account menu can show an Install button. Browsers that never fire the event
// (iPhone Safari: use Share -> Add to Home Screen) simply show nothing.
interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let deferred: InstallEvent | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

export function listenForInstallOffer(): void {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallEvent; notify() })
  window.addEventListener('appinstalled', () => { deferred = null; notify() })
}
export const canInstall = (): boolean => deferred !== null
export const isInstalledApp = (): boolean => window.matchMedia('(display-mode: standalone)').matches
export function subscribeInstall(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn) } }
export async function promptInstall(): Promise<void> {
  if (!deferred) return
  const e = deferred
  deferred = null
  notify()
  await e.prompt()
  await e.userChoice.catch(() => undefined)
}
