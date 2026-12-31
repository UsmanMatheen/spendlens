import { toast as sonner, type ExternalToast } from "sonner";

/** How long a success or info toast stays, in milliseconds. */
export const NOTICE_MS = 4000;

/**
 * Sonner pauses a toast's timer while the pointer rests on it, so a toast that appears under
 * a resting pointer (the button just clicked) never leaves. Success and info toasts are
 * confirmations, not things to act on: they close after NOTICE_MS whatever the pointer does.
 * Errors keep sonner's behavior (hovering holds them) so they can be read.
 */
function notice(show: typeof sonner.success) {
  return (message: string, options?: ExternalToast) => {
    const duration = options?.duration ?? NOTICE_MS;
    const id = show(message, { ...options, duration });
    window.setTimeout(() => sonner.dismiss(id), duration);
    return id;
  };
}

export const toast = {
  success: notice(sonner.success),
  info: notice(sonner.info),
  error: sonner.error,
  dismiss: sonner.dismiss,
};
