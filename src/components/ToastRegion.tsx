import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { dismissToast, subscribeToasts, type ToastItem } from '@/src/lib/toast';

function ToastCard({ item }: { item: ToastItem }) {
  const pausedRef = useRef(false);

  useEffect(() => {
    if (!item.durationMs || item.durationMs <= 0) return;
    const timer = setInterval(() => {
      if (!pausedRef.current) {
        dismissToast(item.id);
      }
    }, item.durationMs);
    return () => clearInterval(timer);
  }, [item.id, item.durationMs]);

  const icon =
    item.tone === 'success' ? (
      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />
    ) : item.tone === 'error' ? (
      <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
    ) : item.tone === 'warning' ? (
      <TriangleAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
    ) : (
      <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
    );

  const toneBorder =
    item.tone === 'success'
      ? 'border-emerald-500/35'
      : item.tone === 'error'
        ? 'border-red-500/45'
        : item.tone === 'warning'
          ? 'border-amber-500/40'
          : 'border-accent/35';

  return (
    <div
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
      onFocus={() => {
        pausedRef.current = true;
      }}
      onBlur={() => {
        pausedRef.current = false;
      }}
      className={`pointer-events-auto flex items-start gap-3 rounded-xl bg-surface-elevated border ${toneBorder} px-4 py-3 shadow-xl text-sm text-text max-w-sm w-full`}
    >
      {icon}
      <div className="flex-1 min-w-0">
        <p className="font-semibold text-text leading-snug">{item.title}</p>
        {item.description && (
          <p className="text-xs text-text-muted mt-0.5 leading-relaxed">{item.description}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => dismissToast(item.id)}
        aria-label="Dismiss notification"
        className="text-text-muted hover:text-text p-1 rounded-md transition-colors cursor-pointer shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export function ToastRegion() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToasts(setItems);
  }, []);

  const latestAnnouncement = items.length > 0
    ? `${items[items.length - 1].title}${items[items.length - 1].description ? `. ${items[items.length - 1].description}` : ''}`
    : '';

  return (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {latestAnnouncement}
      </div>
      <div
        role="region"
        aria-label="Notifications"
        className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-24 z-[9000] pointer-events-none flex flex-col items-end gap-2.5"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} />
        ))}
      </div>
    </>
  );
}
