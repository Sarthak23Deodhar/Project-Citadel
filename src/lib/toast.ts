export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  durationMs?: number;
}

type ToastListener = (toasts: ToastItem[]) => void;

let toasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();

function emit() {
  listeners.forEach((fn) => fn(toasts));
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  listener(toasts);
  return () => listeners.delete(listener);
}

export function dismissToast(id: string) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function showToast(options: {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
}): string {
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const item: ToastItem = {
    id,
    title: options.title,
    description: options.description,
    tone: options.tone ?? 'info',
    durationMs: options.durationMs ?? (options.tone === 'error' ? 7000 : 4500),
  };

  toasts = [...toasts.slice(-3), item];
  emit();

  // Announce via modern ariaNotify() when supported
  if (typeof document !== 'undefined' && 'ariaNotify' in document) {
    try {
      (document as unknown as { ariaNotify: (text: string) => void }).ariaNotify(
        item.description ? `${item.title}. ${item.description}` : item.title
      );
    } catch {
      // live region fallback handles announcements
    }
  }

  return id;
}
