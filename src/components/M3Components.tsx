/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { M3WavyCircularProgress } from './M3Loading';

/**
 * Google Material Symbols Rounded Icon with FILL 1
 * Strictly satisfies: "If you use Google Material Icons/Material Symbols, you MUST use the rounded filled version."
 */
export function M3Icon({
  name,
  className = '',
  size = 20,
}: {
  name: string;
  className?: string;
  size?: number;
}) {
  return (
    <span
      className={`material-symbols-rounded select-none ${className}`}
      style={{
        fontSize: `${size}px`,
        fontVariationSettings: "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24",
      }}
      aria-hidden="true"
    >
      {name}
    </span>
  );
}

export interface M3ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'filled' | 'tonal' | 'outlined' | 'text' | 'danger';
  icon?: string;
  iconEnd?: string;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export function M3Button({
  children,
  variant = 'filled',
  icon,
  iconEnd,
  size = 'md',
  loading = false,
  className = '',
  disabled,
  ...props
}: M3ButtonProps) {
  const baseClasses =
    'm3-morph-btn inline-flex items-center justify-center font-semibold tracking-[0.01em] whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed select-none';

  const sizeClasses = {
    sm: 'text-xs px-3.5 py-1.5 gap-1.5 min-h-[32px]',
    md: 'text-sm px-4 py-2 gap-2 min-h-[40px]',
    lg: 'text-base px-6 py-2.5 gap-2.5 min-h-[48px]',
  }[size];

  const variantClasses = {
    filled:
      'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] hover:brightness-105 hover:shadow-md active:brightness-95',
    tonal:
      'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] hover:brightness-95 dark:hover:brightness-110 border border-[var(--md-sys-color-outline-variant)]/40',
    outlined:
      'bg-transparent text-[var(--md-sys-color-primary)] border border-[var(--md-sys-color-outline-variant)] hover:bg-[var(--md-sys-color-primary)]/10 hover:border-[var(--md-sys-color-primary)]',
    text: 'bg-transparent text-[var(--md-sys-color-primary)] hover:bg-[var(--md-sys-color-primary)]/10',
    danger:
      'bg-[var(--md-sys-color-error)] text-[var(--md-sys-color-on-error)] hover:brightness-95',
  }[variant];

  return (
    <button
      className={`${baseClasses} ${sizeClasses} ${variantClasses} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <M3WavyCircularProgress
          size={size === 'sm' ? 14 : size === 'lg' ? 18 : 16}
          strokeWidth={3.6}
          label="Loading"
        />
      ) : icon ? (
        <M3Icon name={icon} size={size === 'sm' ? 16 : size === 'lg' ? 22 : 18} className="shrink-0" />
      ) : null}
      <span className="truncate">{children}</span>
      {!loading && iconEnd && (
        <M3Icon name={iconEnd} size={size === 'sm' ? 16 : size === 'lg' ? 22 : 18} className="shrink-0" />
      )}
    </button>
  );
}

export interface M3IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'standard' | 'filled' | 'tonal' | 'outlined';
  label: string;
  selected?: boolean;
}

export function M3IconButton({
  icon,
  size = 'md',
  variant = 'standard',
  label,
  selected,
  className = '',
  disabled,
  ...props
}: M3IconButtonProps) {
  const sizeClasses = {
    sm: 'w-8 h-8',
    md: 'w-9 h-9',
    lg: 'w-11 h-11',
  }[size];

  const iconSizes = {
    sm: 17,
    md: 20,
    lg: 24,
  }[size];

  const variantClasses = {
    standard:
      'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-on-surface)]/8 active:bg-[var(--md-sys-color-on-surface)]/14',
    filled:
      'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] hover:brightness-105 shadow-xs',
    tonal:
      'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] hover:brightness-95 dark:hover:brightness-110',
    outlined:
      'border border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-on-surface)]/8',
  }[variant];

  return (
    <button
      aria-label={label}
      aria-pressed={selected}
      title={label}
      className={`m3-icon-morph-btn inline-flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:pointer-events-none disabled:shadow-none ${sizeClasses} ${variantClasses} ${className}`}
      disabled={disabled}
      {...props}
    >
      <M3Icon name={icon} size={iconSizes} />
    </button>
  );
}

export function M3Badge({
  children,
  variant = 'primary',
  className = '',
}: {
  children: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'success' | 'warning' | 'error';
  className?: string;
}) {
  const colorClasses = {
    primary:
      'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] border border-[var(--md-sys-color-primary)]/20',
    secondary:
      'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] border border-[var(--md-sys-color-outline-variant)]',
    success:
      'bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)] border border-[var(--md-sys-color-tertiary)]/25',
    warning:
      'bg-[var(--md-sys-color-warning-container)] text-[var(--md-sys-color-on-warning-container)] border border-[var(--md-sys-color-warning)]/25',
    error:
      'bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] border border-[var(--md-sys-color-error)]/25',
  }[variant];

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-semibold leading-tight ${colorClasses} ${className}`}
    >
      {children}
    </span>
  );
}

export function M3Card({
  children,
  className = '',
  elevation = 1,
}: {
  children: React.ReactNode;
  className?: string;
  elevation?: 1 | 2 | 3;
}) {
  const elevClass = `m3-elevation-${elevation}`;
  return (
    <div
      className={`bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] rounded-[20px] ${elevClass} ${className}`}
    >
      {children}
    </div>
  );
}

export { M3Switch } from './M3Switch';
export {
  M3MorphLoader,
  M3WavyLinearProgress,
  M3WavyCircularProgress,
  M3LinearProgress,
  M3Skeleton,
  M3SkeletonList,
  M3LoadingOverlay,
} from './M3Loading';

