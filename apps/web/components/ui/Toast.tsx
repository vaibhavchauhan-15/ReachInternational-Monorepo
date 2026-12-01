"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type Context, type ReactNode } from "react";
import { haptics } from "@/lib/haptics";
import {
  CheckCircle2,
  XCircle,
  AlertCircle,
  Info,
  X,
} from "lucide-react";

type ToastType = "success" | "error" | "warning" | "info";

interface Toast {
  id: string;
  type: ToastType;
  message: string;
  description?: string;
}

interface ToastContextValue {
  toast: (type: ToastType, message: string, description?: string) => void;
}

type ToastDispatcher = (type: ToastType, message: string, description?: string) => void;

const TOAST_CONTEXT_SYMBOL = Symbol.for("reachinternational.web.ToastContext");
const TOAST_DISPATCHER_SYMBOL = Symbol.for("reachinternational.web.ToastDispatcher");

type GlobalToastStore = typeof globalThis & {
  [TOAST_CONTEXT_SYMBOL]?: Context<ToastContextValue | null>;
  [TOAST_DISPATCHER_SYMBOL]?: ToastDispatcher | null;
};

const globalToastStore = globalThis as GlobalToastStore;

// Share a single Context identity across Turbopack SSR/client chunks and HMR reloads.
const ToastContext: Context<ToastContextValue | null> =
  globalToastStore[TOAST_CONTEXT_SYMBOL] ??
  (globalToastStore[TOAST_CONTEXT_SYMBOL] = createContext<ToastContextValue | null>(null));

function dispatchToastFallback(type: ToastType, message: string, description?: string) {
  const dispatcher = globalToastStore[TOAST_DISPATCHER_SYMBOL];
  if (dispatcher) {
    dispatcher(type, message, description);
  } else if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    console.warn("[Toast] toast() called before ToastProvider was mounted:", type, message);
  }
}

const FALLBACK_TOAST_CONTEXT: ToastContextValue = {
  toast: dispatchToastFallback,
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  return ctx ?? FALLBACK_TOAST_CONTEXT;
}

const toastConfig: Record<ToastType, { icon: React.ComponentType<{ size?: number; className?: string }>; color: string; bg: string }> = {
  success: { icon: CheckCircle2, color: "text-[var(--color-link)]", bg: "bg-[var(--color-link-soft)]" },
  error: { icon: XCircle, color: "text-[var(--color-error)]", bg: "bg-[rgba(238,0,0,0.1)]" },
  warning: { icon: AlertCircle, color: "text-[var(--color-warning-deep)]", bg: "bg-[var(--color-warning-soft)]" },
  info: { icon: Info, color: "text-[var(--color-link-deep)]", bg: "bg-[var(--color-link-soft)]" },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const removeToast = useCallback((id: string) => {
    // Clear any pending auto-dismiss timer for this toast
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (type: ToastType, message: string, description?: string) => {
      const id = Math.random().toString(36).substring(7);
      if (type === "success") {
        haptics.confirm();
      } else if (type === "error") {
        haptics.reject();
      } else if (type === "warning") {
        haptics.warning();
      }
      setToasts((prev) => [...prev, { id, type, message, description }]);
      const timer = setTimeout(() => removeToast(id), 5000);
      timersRef.current.set(id, timer);
    },
    [removeToast]
  );

  // Register client-side fallback dispatcher so detached trees/portals can still trigger toasts
  useEffect(() => {
    globalToastStore[TOAST_DISPATCHER_SYMBOL] = toast;
    return () => {
      if (globalToastStore[TOAST_DISPATCHER_SYMBOL] === toast) {
        globalToastStore[TOAST_DISPATCHER_SYMBOL] = null;
      }
    };
  }, [toast]);

  // Clear all timers on unmount to prevent memory leaks
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const contextValue = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div className="fixed top-3 sm:top-4 left-3 right-3 sm:left-auto sm:right-4 z-[100] flex flex-col items-center sm:items-end gap-1.5 sm:gap-2 pointer-events-none">
        {toasts.map((t) => {
          const config = toastConfig[t.type];
          const Icon = config.icon;
          return (
            <div
              key={t.id}
              className="pointer-events-auto card-elevated flex items-start gap-2 sm:gap-3 p-2.5 sm:p-4 min-w-0 w-full sm:min-w-[320px] sm:max-w-[400px] shadow-lg sm:shadow-xl border border-[var(--color-hairline)] rounded-xl animate-in fade-in-0 slide-in-from-top-2 duration-200"
            >
              <div className={`flex h-7 w-7 sm:h-8 sm:w-8 flex-shrink-0 items-center justify-center rounded-full ${config.bg}`}>
                <Icon size={15} className={config.color} />
              </div>
              <div className="flex-1 pt-0.5 min-w-0">
                <p className="text-xs sm:text-sm text-[var(--color-ink)] font-bold truncate">{t.message}</p>
                {t.description && (
                  <p className="text-[11px] sm:text-xs text-[var(--color-body)] mt-0.5 leading-snug">{t.description}</p>
                )}
              </div>
              <button
                onClick={() => removeToast(t.id)}
                className="text-[var(--color-mute)] hover:text-[var(--color-ink)] transition-colors p-0.5 rounded shrink-0 cursor-pointer"
                aria-label="Dismiss toast"
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}