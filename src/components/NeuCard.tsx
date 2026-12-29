import React from 'react';
import { cn } from '@/src/lib/utils';

interface NeuCardProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean;
  glow?: 'red' | 'yellow' | 'accent' | 'none';
  variant?: 'glass' | 'neu-flat' | 'neu-pressed';
}

export function NeuCard({
  inset,
  glow = 'none',
  variant = 'glass',
  className,
  children,
  ...props
}: NeuCardProps) {
  const effectiveVariant = inset ? 'neu-pressed' : variant;
  return (
    <div
      className={cn(
        effectiveVariant,
        'p-5 sm:p-6 overflow-hidden relative',
        glow === 'red' && 'border-red-500/40 shadow-[0_0_28px_-4px_rgba(239,68,68,0.28)]',
        glow === 'yellow' && 'border-amber-500/35 shadow-[0_0_24px_-4px_rgba(245,158,11,0.22)]',
        glow === 'accent' && 'border-accent/40 shadow-[0_0_26px_-4px_color-mix(in_oklab,var(--accent)_28%,transparent)]',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
