'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cx } from './ui';

type ToastTone = 'success' | 'danger' | 'warning' | 'info';
type ToastItem = { id: number; message: string; tone: ToastTone };

const ToastCtx = createContext<{ push: (message: string, tone?: ToastTone) => void }>({
  push: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const push = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(92vw,380px)] flex-col gap-2"
        aria-live="polite"
        aria-atomic="false"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={cx(
              'rise pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white px-4 py-3 text-sm shadow-lg',
              t.tone === 'success' && 'border-success/25 text-ink',
              t.tone === 'danger' && 'border-danger/25 text-ink',
              t.tone === 'warning' && 'border-warning/25 text-ink',
              t.tone === 'info' && 'border-line text-ink',
            )}
          >
            <span className="mt-0.5 shrink-0">
              {t.tone === 'success' ? (
                <CheckCircle2 className="size-4 text-success" />
              ) : t.tone === 'danger' ? (
                <XCircle className="size-4 text-danger" />
              ) : t.tone === 'warning' ? (
                <AlertTriangle className="size-4 text-warning" />
              ) : (
                <Info className="size-4 text-primary" />
              )}
            </span>
            <span className="leading-snug">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}
