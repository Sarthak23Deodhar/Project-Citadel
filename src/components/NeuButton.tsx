import React from 'react';
import { cn } from '@/src/lib/utils';

interface NeuButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  variant?: 'glass' | 'neu-flat' | 'neu-pressed' | 'primary' | 'danger';
}

export function NeuButton({
  active,
  variant = 'neu-flat',
  type = 'button',
  className,
  children,
  ...props
}: NeuButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl transition-all duration-200 uppercase tracking-wider cursor-pointer select-none active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100',
        variant === 'neu-flat' && 'neu-flat text-text hover:border-accent/40',
        variant === 'neu-pressed' && 'neu-pressed text-accent',
        variant === 'glass' && 'glass text-text hover:border-accent/40',
        variant === 'primary' &&
          'bg-accent text-accent-fg border border-accent/80 shadow-md shadow-accent/25 hover:brightness-110',
        variant === 'danger' &&
          'bg-red-600 text-white border border-red-500 shadow-md shadow-red-600/25 hover:bg-red-700',
        active &&
          variant !== 'primary' &&
          variant !== 'danger' &&
          'bg-accent/15 text-accent border-accent/50 shadow-inner',
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}
