import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Toast as Rx } from 'radix-ui';
import { useI18n } from '../../lib/LocaleContext';
import { IconClose } from './icons';
import './ui.css';

// Feedback that does not belong to a place on the page: "email sent",
// "could not save". It appears at the trailing bottom corner, is announced to a
// screen reader, can be swiped away and leaves by itself.
//
// Two tones next to the neutral one, and only two: `ok` and `error`. A toast
// is not a status bar; if a screen needs a third colour it needs a component.
//
// Mount <UiProvider> once, at the root; call `useToast()` anywhere below it.

export type ToastTone = 'info' | 'ok' | 'error';
export type ToastInput = {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Milliseconds on screen. Errors stay longer by default. */
  duration?: number;
};
type Item = ToastInput & { id: number; open: boolean };

const Ctx = createContext<(toast: ToastInput) => void>(() => {});

/** `const toast = useToast(); toast({ title, tone: 'ok' })`. */
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [items, setItems] = useState<Item[]>([]);
  const seq = useRef(0);

  const toast = useCallback((input: ToastInput) => {
    seq.current += 1;
    setItems((list) => [...list, { ...input, id: seq.current, open: true }]);
  }, []);
  // Closing flips `open` so the exit animation runs; the row is dropped from
  // state a moment later, whatever the animation did (reduced motion included).
  const close = useCallback((id: number) => {
    setItems((list) => list.map((i) => (i.id === id ? { ...i, open: false } : i)));
    setTimeout(() => setItems((list) => list.filter((i) => i.id !== id)), 1000);
  }, []);
  const value = useMemo(() => toast, [toast]);

  return (
    <Ctx.Provider value={value}>
      <Rx.Provider label={t('ui.notifications')} swipeDirection="right">
        {children}
        {items.map((i) => (
          <Rx.Root
            key={i.id}
            className="ui-toast"
            data-tone={i.tone ?? 'info'}
            open={i.open}
            onOpenChange={(open) => { if (!open) close(i.id); }}
            duration={i.duration ?? (i.tone === 'error' ? 8000 : 5000)}
          >
            <Rx.Title className="ui-toast-title">{i.title}</Rx.Title>
            {i.description && <Rx.Description className="ui-toast-desc">{i.description}</Rx.Description>}
            <Rx.Close className="ui-close" aria-label={t('ui.close')}><IconClose size={16} /></Rx.Close>
          </Rx.Root>
        ))}
        <Rx.Viewport className="ui-toasts" />
      </Rx.Provider>
    </Ctx.Provider>
  );
}
