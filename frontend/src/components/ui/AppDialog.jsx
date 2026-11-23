import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import '../../styles/dialog.css'

/**
 * The app's own confirm / text-input dialog, replacing window.confirm and window.prompt.
 *
 *   if (!(await askConfirm({ title: 'Cancel this trip?', confirmText: 'Cancel trip', tone: 'danger' }))) return
 *   const reason = await askText({ title: 'Cancel booking', label: 'Reason', required: true })  // null if dismissed
 *
 * <DialogHost /> is mounted once in App. One dialog shows at a time; a second request waits.
 */

let enqueue = null
const pending = []

function open(request) {
  return new Promise((resolve) => {
    const item = { ...request, resolve }
    if (enqueue) enqueue(item)
    else pending.push(item)
  })
}

/** Resolves true when confirmed, false when dismissed. */
export function askConfirm(options) {
  const o = typeof options === 'string' ? { title: options } : options
  return open({ kind: 'confirm', ...o })
}

/** Resolves the trimmed text, or null when dismissed. */
export function askText(options) {
  return open({ kind: 'text', ...options })
}

/** A message with a single OK button. */
export function showMessage(options) {
  const o = typeof options === 'string' ? { title: options } : options
  return open({ kind: 'message', ...o }).then(() => undefined)
}

const ICONS = {
  danger: <path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />,
  warn: <path d="M12 8v4m0 4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z" />,
  info: <path d="M12 16v-4m0-4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z" />,
}

export default function DialogHost() {
  const [queue, setQueue] = useState([])
  const [text, setText] = useState('')
  const [touched, setTouched] = useState(false)
  const panelRef = useRef(null)
  const inputRef = useRef(null)
  const confirmRef = useRef(null)
  const returnFocus = useRef(null)
  const current = queue[0]

  useEffect(() => {
    enqueue = (item) => setQueue((q) => [...q, item])
    if (pending.length) setQueue((q) => [...q, ...pending.splice(0)])
    return () => { enqueue = null }
  }, [])

  useEffect(() => {
    if (!current) return undefined
    returnFocus.current = document.activeElement
    setText(current.defaultValue || '')
    setTouched(false)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const t = setTimeout(() => (current.kind === 'text' ? inputRef.current : confirmRef.current)?.focus(), 30)
    return () => {
      clearTimeout(t)
      document.body.style.overflow = prevOverflow
      returnFocus.current?.focus?.()
    }
  }, [current])

  if (!current) return null

  const tone = current.tone || (current.kind === 'message' ? 'info' : 'warn')
  const missing = current.kind === 'text' && current.required && !text.trim()

  const close = (value) => {
    current.resolve(value)
    setQueue((q) => q.slice(1))
  }
  const dismiss = () => close(current.kind === 'confirm' ? false : current.kind === 'text' ? null : undefined)
  const accept = () => {
    if (current.kind === 'text') {
      if (missing) { setTouched(true); inputRef.current?.focus(); return }
      close(text.trim())
    } else {
      close(current.kind === 'confirm' ? true : undefined)
    }
  }

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); dismiss(); return }
    if (e.key === 'Enter' && current.kind === 'text' && !current.multiline) { e.preventDefault(); accept(); return }
    if (e.key !== 'Tab') return
    const items = panelRef.current?.querySelectorAll('button, textarea, input')
    if (!items?.length) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  const confirmText = current.confirmText || (current.kind === 'message' ? 'OK' : 'Confirm')
  const cancelText = current.cancelText || 'Go back'
  const Field = current.multiline ? 'textarea' : 'input'

  return createPortal(
    <div className="njd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) dismiss() }}>
      <div
        ref={panelRef}
        className={`njd-panel njd-${tone}`}
        role={current.kind === 'confirm' && tone === 'danger' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby="njd-title"
        aria-describedby={current.message ? 'njd-msg' : undefined}
        onKeyDown={onKeyDown}
      >
        <div className="njd-head">
          <span className="njd-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {ICONS[tone] || ICONS.info}
            </svg>
          </span>
          <div className="njd-copy">
            <h2 id="njd-title" className="njd-title">{current.title}</h2>
            {current.message && <p id="njd-msg" className="njd-msg">{current.message}</p>}
          </div>
        </div>

        {current.kind === 'text' && (
          <div className="njd-field">
            {current.label && <label htmlFor="njd-input">{current.label}</label>}
            <Field
              id="njd-input"
              ref={inputRef}
              className={`njd-input${touched && missing ? ' is-error' : ''}`}
              value={text}
              rows={current.multiline ? 3 : undefined}
              maxLength={current.maxLength || 255}
              placeholder={current.placeholder || ''}
              aria-invalid={touched && missing ? 'true' : undefined}
              onChange={(e) => setText(e.target.value)}
            />
            {touched && missing && <span className="njd-err" role="alert">Please fill this in to continue.</span>}
          </div>
        )}

        <div className="njd-actions">
          {current.kind !== 'message' && (
            <button type="button" className="njd-btn njd-btn-ghost" onClick={dismiss}>{cancelText}</button>
          )}
          <button
            type="button"
            ref={confirmRef}
            className={`njd-btn ${tone === 'danger' ? 'njd-btn-danger' : 'njd-btn-primary'}`}
            onClick={accept}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
