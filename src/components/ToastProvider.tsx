import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  detail?: string;
}

interface ToastContextValue {
  pushToast: (tone: ToastTone, title: string, detail?: string) => void;
  toastSuccess: (title: string, detail?: string) => void;
  toastError: (title: string, detail?: string) => void;
  toastInfo: (title: string, detail?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (tone: ToastTone, title: string, detail?: string) => {
      const id = `tst-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, tone === 'error' ? 5200 : 3800);
    },
    []
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      pushToast,
      toastSuccess: (title, detail) => pushToast('success', title, detail),
      toastError: (title, detail) => pushToast('error', title, detail),
      toastInfo: (title, detail) => pushToast('info', title, detail),
    }),
    [pushToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Status notifications"
        className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] pointer-events-none"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const isSuccess = t.tone === 'success';
            const isError = t.tone === 'error';
            return (
              <motion.div
                key={t.id}
                role={isError ? 'alert' : 'status'}
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.96 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className={`pointer-events-auto rounded-xl border px-3.5 py-2.5 shadow-lg flex items-start gap-2.5 ${
                  isSuccess
                    ? 'bg-[#ECFDF3] dark:bg-[#102A1C] border-[#86EFAC] dark:border-[#22C55E]/45 text-[#14532D] dark:text-[#BBF7D0]'
                    : isError
                    ? 'bg-[#FEF2F2] dark:bg-[#2F1412] border-[#FCA5A5] dark:border-[#EF4444]/45 text-[#991B1B] dark:text-[#FECACA]'
                    : 'bg-[#FAF3E2] dark:bg-[#261E0F] border-[#E5CF9E] dark:border-[#ECC269]/40 text-[#855E10] dark:text-[#FDE68A]'
                }`}
              >
                <span className="mt-0.5 shrink-0" aria-hidden="true">
                  {isSuccess ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
                  ) : isError ? (
                    <AlertCircle className="w-4 h-4 text-[#DC2626] dark:text-[#F87171]" />
                  ) : (
                    <Info className="w-4 h-4 text-[#B47B18] dark:text-[#FBBF24]" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold leading-snug">{t.title}</div>
                  {t.detail && (
                    <div className="text-[11px] opacity-85 mt-0.5 leading-snug break-words">
                      {t.detail}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  aria-label="Dismiss notification"
                  className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
