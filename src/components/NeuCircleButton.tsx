import React, { useState } from 'react';
import { cn } from '@/src/lib/utils';
import { motion, useAnimation, type HTMLMotionProps } from 'motion/react';

interface NeuCircleButtonProps extends Omit<HTMLMotionProps<'button'>, 'onDragStart' | 'onDragEnd'> {
  size?: number;
  glow?: 'red' | 'yellow' | 'none';
}

export function NeuCircleButton({
  size = 180,
  glow = 'none',
  className,
  onClick,
  children,
  ...props
}: NeuCircleButtonProps) {
  const [isPressed, setIsPressed] = useState(false);
  const controls = useAnimation();

  const handlePointerDown = () => {
    setIsPressed(true);
    if ('vibrate' in navigator) {
      navigator.vibrate([80, 40, 120]);
    }
    controls.start({ scale: 0.94 });
  };

  const resetPress = () => {
    setIsPressed(false);
    controls.start({ scale: 1 });
  };

  return (
    <div className="relative inline-flex items-center justify-center">
      {glow === 'red' && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[-14px] rounded-full border border-red-500/30 animate-ping"
            style={{ animationDuration: '2.8s' }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-[-28px] rounded-full bg-red-500/10 blur-2xl"
          />
        </>
      )}
      <motion.button
        type="button"
        animate={controls}
        onPointerDown={handlePointerDown}
        onPointerUp={resetPress}
        onPointerLeave={resetPress}
        onPointerCancel={resetPress}
        onClick={onClick}
        style={{ width: size, height: size }}
        className={cn(
          'relative rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer select-none border-2',
          glow === 'red'
            ? isPressed
              ? 'bg-gradient-to-br from-red-700 to-rose-900 border-red-400 text-white shadow-[inset_0_4px_20px_rgba(0,0,0,0.45)]'
              : 'bg-gradient-to-br from-red-500 via-red-600 to-rose-700 border-red-300/60 text-white shadow-[0_18px_48px_-8px_rgba(220,38,38,0.65),inset_0_2px_10px_rgba(255,255,255,0.28)] hover:brightness-105'
            : glow === 'yellow'
              ? 'bg-surface border-accent/50 text-accent shadow-lg'
              : 'bg-surface border-border-strong text-text shadow-lg',
          className
        )}
        {...props}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-3 rounded-full border border-white/25"
        />
        <div className="relative z-10 flex flex-col items-center justify-center">
          {children as React.ReactNode}
        </div>
      </motion.button>
    </div>
  );
}
