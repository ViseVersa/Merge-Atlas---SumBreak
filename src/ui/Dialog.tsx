import { ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export const T_DIALOG_OUT = 140;

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Sheet style rises from the bottom edge on phones. */
  variant?: 'sheet' | 'card';
  dismissable?: boolean;
  className?: string;
}

/**
 * Modal with focus containment, Escape to close, and a short exit transition.
 * `onClose` fires after the exit finishes (or at once under reduced motion).
 */
export function Dialog({ title, onClose, children, variant = 'card', dismissable = true, className }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const closed = useRef(false);
  const restore = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    const rm = document.documentElement.dataset.rm === '1';
    if (rm) return onClose();
    setClosing(true);
    window.setTimeout(onClose, T_DIALOG_OUT);
  }, [onClose]);

  useEffect(() => {
    restore.current = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('button, [href], input, select');
    first?.focus({ preventScroll: true });
    return () => restore.current?.focus?.({ preventScroll: true });
  }, []);

  return (
    <div
      className={`scrim ${closing ? 'closing' : ''}`}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && dismissable) close();
      }}
    >
      <div
        ref={ref}
        className={`dialog dialog-${variant} ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && dismissable) {
            e.stopPropagation();
            close();
          }
          if (e.key === 'Tab') {
            const items = Array.from(
              ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, select') ?? [],
            );
            if (!items.length) return;
            const i = items.indexOf(document.activeElement as HTMLElement);
            if (e.shiftKey && i <= 0) {
              e.preventDefault();
              items[items.length - 1].focus();
            } else if (!e.shiftKey && i === items.length - 1) {
              e.preventDefault();
              items[0].focus();
            }
          }
        }}
      >
        <DialogCtx.Provider value={close}>{children}</DialogCtx.Provider>
      </div>
    </div>
  );
}

const DialogCtx = createContext<() => void>(() => {});
/** Lets dialog content close with the exit transition. */
export const useDialogClose = () => useContext(DialogCtx);
