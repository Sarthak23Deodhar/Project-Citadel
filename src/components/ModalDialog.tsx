import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/src/lib/utils';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  maxWidthClass?: string;
  lightDismiss?: boolean;
  children: React.ReactNode;
}

/**
 * Native <dialog> modal wrapper following Modern Web Guidance:
 * uses showModal(), native top-layer focus management, Esc dismissal,
 * aria-labelledby without redundant ARIA modal attributes, and Safari-safe light dismiss.
 */
export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  icon,
  maxWidthClass = 'max-w-lg',
  lightDismiss = true,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const isOutsideRect = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...(lightDismiss ? ({ closedby: 'any' } as Record<string, string>) : {})}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      onPointerDown={(e) => {
        if (!lightDismiss) return;
        pressedOutsideRef.current = isOutsideRect(e);
      }}
      onPointerUp={(e) => {
        if (!lightDismiss) return;
        if (pressedOutsideRef.current && isOutsideRect(e)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
      className={cn('citadel-dialog w-full', maxWidthClass)}
    >
      {open && (
        <div className="bg-surface-elevated border border-border-strong rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-2.5rem)]">
          <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-border bg-surface/60">
            <div className="flex items-start gap-3 min-w-0">
              {icon && (
                <div className="mt-0.5 shrink-0">{icon}</div>
              )}
              <div className="min-w-0">
                <h1 id={titleId} className="text-lg font-display font-bold text-text leading-snug">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-xs font-mono text-text-muted mt-0.5">{subtitle}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close dialog"
              className="p-1.5 rounded-lg text-text-muted hover:text-text hover:bg-surface-inset transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="p-5 overflow-y-auto">{children}</div>
        </div>
      )}
    </dialog>
  );
}
