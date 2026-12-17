import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-zinc-900 hover:bg-zinc-800 text-white border border-zinc-900 shadow-2xs',
  secondary: 'bg-white hover:bg-zinc-50 text-zinc-800 border border-zinc-300 shadow-2xs',
  ghost: 'bg-transparent hover:bg-zinc-100 text-zinc-700 border border-transparent',
  danger: 'bg-red-800 hover:bg-red-900 text-white border border-red-800 shadow-2xs',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1.5 text-xs max-md:min-h-11',
  md: 'px-3.5 py-2 text-xs sm:text-sm max-md:min-h-11',
};

/** Botão canônico do Design System Nexus (HSL Zinc, toque >= 44px no celular). */
export function Button({
  variant = 'secondary',
  size = 'sm',
  loading = false,
  disabled,
  icon,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : icon}
      {children}
    </button>
  );
}
