import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Alert, Button, Snackbar } from "@mui/material";

export type ToastSeverity = "success" | "error" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  message: string;
  severity?: ToastSeverity;
  /** Milliseconds before auto-hide; null keeps the toast until dismissed. */
  autoHideDuration?: number | null;
  action?: ToastAction;
}

export interface ToastItem extends ToastOptions {
  id: number;
  severity: ToastSeverity;
}

export interface ToastContextValue {
  showToast: (options: ToastOptions) => void;
  dismissToast: () => void;
}

export interface ToastProviderProps {
  children: ReactNode;
  /** Accessible name for the alert close button, provided by the app. */
  closeLabel: string;
  defaultAutoHideDuration?: number;
  maxToasts?: number;
}

export interface ToastPresenterProps {
  toast: ToastItem | null;
  closeLabel: string;
  defaultAutoHideDuration?: number;
  onClose: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);
let nextToastId = 0;

function createToast(options: ToastOptions): ToastItem {
  nextToastId += 1;
  return {
    ...options,
    id: nextToastId,
    severity: options.severity ?? "info",
  };
}

export function enqueueToast(queue: ToastItem[], toast: ToastItem, maxToasts = 3): ToastItem[] {
  const limit = Math.max(1, maxToasts);
  const next = [...queue, toast];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function ToastPresenter({
  toast,
  closeLabel,
  defaultAutoHideDuration = 6000,
  onClose,
}: ToastPresenterProps) {
  if (!toast) return null;
  const autoHideDuration =
    toast.autoHideDuration === undefined ? defaultAutoHideDuration : toast.autoHideDuration;

  return (
    <Snackbar
      open
      autoHideDuration={autoHideDuration}
      onClose={(_event, reason) => {
        if (reason !== "clickaway") onClose();
      }}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
    >
      <Alert
        severity={toast.severity}
        role={toast.severity === "error" ? "alert" : "status"}
        variant="filled"
        onClose={onClose}
        closeText={closeLabel}
        action={
          toast.action ? (
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                toast.action?.onClick();
                onClose();
              }}
            >
              {toast.action.label}
            </Button>
          ) : undefined
        }
      >
        {toast.message}
      </Alert>
    </Snackbar>
  );
}

export function ToastProvider({
  children,
  closeLabel,
  defaultAutoHideDuration = 6000,
  maxToasts = 3,
}: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback(
    (options: ToastOptions) => {
      const toast = createToast(options);
      setToasts((queue) => enqueueToast(queue, toast, maxToasts));
    },
    [maxToasts],
  );

  const dismissToast = useCallback(() => {
    setToasts((queue) => queue.slice(1));
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast }),
    [dismissToast, showToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastPresenter
        toast={toasts[0] ?? null}
        closeLabel={closeLabel}
        defaultAutoHideDuration={defaultAutoHideDuration}
        onClose={dismissToast}
      />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast must be used inside ToastProvider");
  return value;
}
