'use client';

import React, { ElementType, HTMLAttributes, ReactNode } from 'react';
import { useReveal } from './useReveal';
import { cn } from '@/lib/utils';

export type RevealVariant = 'up' | 'scale' | 'left' | 'right';

interface RevealProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  as?: ElementType;
  className?: string;
  delay?: number; // Delay in milliseconds
  y?: number; // Initial vertical translation in pixels
  variant?: RevealVariant; // Scroll-reveal motion direction/scale preset
}

/**
 * CSS-only scroll reveal component powered by a shared IntersectionObserver.
 * Degrades safely to visible on no-JS and prefers-reduced-motion.
 */
export function Reveal({
  children,
  as: Component = 'div',
  className,
  delay = 0,
  y,
  variant = 'up',
  style,
  ...rest
}: RevealProps) {
  const ref = useReveal<HTMLElement>();

  const customStyle: React.CSSProperties = {
    ...style,
    ...(delay > 0 ? { transitionDelay: `${delay}ms` } : {}),
    ...(y !== undefined ? ({ '--reveal-y': `${y}px` } as React.CSSProperties) : {}),
  };

  return (
    <Component
      ref={ref}
      className={cn('reveal', className)}
      data-reveal={variant !== 'up' ? variant : undefined}
      style={customStyle}
      {...rest}
    >
      {children}
    </Component>
  );
}
