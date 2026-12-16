// Branded confirm / prompt dialogs replacing the browser's native confirm() and prompt(). Same call shape as the native ones
// (await a result), so a page's logic stays a straight line: `if (!(await dialogs.confirm({...}))) return`.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'

export interface ConfirmOptions { title: string; message: string; confirmLabel?: string; danger?: boolean }
export interface PromptOptions { title: string; message?: string; label: string; initial?: string; confirmLabel?: string; required?: boolean; inputMode?: 'text' | 'decimal' }
interface Dialogs {
  confirm: (o: ConfirmOptions) => Promise<boolean>
  /** Resolves with the entered text, or null if cancelled. */
  prompt: (o: PromptOptions) => Promise<string | null>
}

type Active = { kind: 'confirm'; o: ConfirmOptions; done: (v: boolean) => void } | { kind: 'prompt'; o: PromptOptions; done: (v: string | null) => void }
const Ctx = createContext<Dialogs | null>(null)

export function useDialogs(): Dialogs {
  const d = useContext(Ctx)
  if (!d) throw new Error('useDialogs must be used inside <DialogProvider>')
  return d
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Active | null>(null)
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setActive({ kind: 'confirm', o, done: resolve })), [])
  const prompt = useCallback((o: PromptOptions) => new Promise<string | null>((resolve) => setActive({ kind: 'prompt', o, done: resolve })), [])
  const value = useMemo(() => ({ confirm, prompt }), [confirm, prompt])
  const close = (result: boolean | string | null) => {
    if (!active) return
    if (active.kind === 'confirm') active.done(result === true)
    else active.done(typeof result === 'string' ? result : null)
    setActive(null)
  }
  return (
    <Ctx.Provider value={value}>
      {children}
      {active && <DialogView active={active} onClose={close} />}
    </Ctx.Provider>
  )
}

function DialogView({ active, onClose }: { active: Active; onClose: (r: boolean | string | null) => void }) {
  const [text, setText] = useState(active.kind === 'prompt' ? (active.o.initial ?? '') : '')
  const inputRef = useRef<HTMLInputElement>(null)
  const okRef = useRef<HTMLButtonElement>(null)
  const cancelValue = active.kind === 'confirm' ? false : null
  useEffect(() => { (active.kind === 'prompt' ? inputRef.current : okRef.current)?.focus() }, [active.kind])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(cancelValue) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, cancelValue])

  const danger = active.kind === 'confirm' && active.o.danger
  const submit = (e?: React.FormEvent) => {
    e?.preventDefault()
    if (active.kind === 'confirm') return onClose(true)
    if (active.o.required && !text.trim()) return
    onClose(text)
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(cancelValue) }}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-title" onSubmit={submit}>
        <div className="modal-body">
          <div className={`modal-icon${danger ? ' danger' : ''}`}><Icon name={danger ? 'alert' : active.kind === 'prompt' ? 'edit' : 'info'} size={20} /></div>
          <h2 id="dlg-title">{active.o.title}</h2>
          {active.o.message && <p>{active.o.message}</p>}
          {active.kind === 'prompt' && (
            <div className="field">
              <label htmlFor="dlg-input">{active.o.label}</label>
              <input id="dlg-input" ref={inputRef} inputMode={active.o.inputMode} value={text} onChange={(e) => setText(e.target.value)} required={active.o.required} />
            </div>
          )}
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={() => onClose(cancelValue)}>Cancel</button>
          <button type="submit" ref={okRef} className={danger ? 'btn-danger' : undefined} disabled={active.kind === 'prompt' && active.o.required === true && !text.trim()}>{active.o.confirmLabel ?? 'Confirm'}</button>
        </div>
      </form>
    </div>
  )
}
