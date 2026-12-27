import { useEffect, useEffectEvent, useRef, useState, type MouseEvent, type ReactNode } from 'react'

const FOCUSABLE = 'a[href], button, input, select, textarea, summary'

// The open windows, the topmost last: only that one reacts to the keyboard.
const open: symbol[] = []

interface Props {
  role?: 'dialog' | 'alertdialog'
  className?: string
  labelledBy: string
  /** Escape, or a click outside. The parent decides whether the window really closes. */
  onClose: () => void
  children: ReactNode
}

/** A window over the page that takes the keyboard focus, keeps it, and gives it back at the end. */
export function Modal({ role = 'dialog', className = 'dialog', labelledBy, onClose, children }: Props) {
  const box = useRef<HTMLDivElement>(null)
  // Read while rendering: later, an `autoFocus` inside the window has already moved the focus.
  const [opener] = useState(() => document.activeElement)

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) onClose()
    if (event.key === 'Tab' && box.current) keepFocusInside(event, box.current)
  })

  useEffect(() => {
    const id = Symbol('modal')
    open.push(id)
    const listener = (event: KeyboardEvent) => {
      if (open.at(-1) === id) onKeyDown(event)
    }
    document.addEventListener('keydown', listener)
    return () => {
      open.splice(open.indexOf(id), 1)
      document.removeEventListener('keydown', listener)
    }
  }, [])

  useEffect(() => {
    const element = box.current
    if (!element?.contains(document.activeElement)) element?.focus({ preventScroll: true })
    return () => {
      if (element?.isConnected) return // still open: only React's strict mode running effects twice
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opener])

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    const outside = event.target === event.currentTarget
    // A long window scrolls inside the overlay, and the scroll bar counts as the overlay.
    const onScrollBar = event.clientX >= event.currentTarget.clientWidth
    if (outside && !onScrollBar) onClose()
  }

  return (
    <div className="overlay" onMouseDown={onMouseDown}>
      <div ref={box} className={className} role={role} aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        {children}
      </div>
    </div>
  )
}

function keepFocusInside(event: KeyboardEvent, box: HTMLElement) {
  const stops = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => !e.matches(':disabled'))
  const first = stops[0]
  const last = stops.at(-1)
  const current = document.activeElement
  const inside = box.contains(current)
  if (event.shiftKey ? current === first || current === box || !inside : current === last || !inside) {
    event.preventDefault()
    ;(event.shiftKey ? last : first)?.focus()
  }
}
