/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, IconButton, Card } from 'material/react';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds an inline-styled Material Symbols Rounded span so icons render cleanly
 * inside floor/material Shadow DOM elements where utility classes do not pierce.
 */
function buildSymbolIconHtml(name: string, size: number): string {
  const safeName = escapeHtml(name);
  return `<span aria-hidden="true" style="font-family:'Material Symbols Rounded',sans-serif;font-weight:normal;font-style:normal;font-size:${size}px;line-height:1;letter-spacing:normal;text-transform:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;font-variation-settings:'FILL' 1,'wght' 400,'GRAD' 0,'opsz' 24;user-select:none;">${safeName}</span>`;
}

/**
 * Google Material Symbols Rounded Icon with FILL 1.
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

/**
 * Material Design 3 Expressive Button backed by floor/material (`material/react`).
 */
export function M3Button({
  children,
  variant = 'filled',
  icon,
  iconEnd,
  size = 'md',
  loading = false,
  className = '',
  disabled,
  type = 'button',
  onClick,
  title,
  'aria-label': ariaLabel,
  id,
  style,
}: M3ButtonProps) {
  const mtrlVariant = variant === 'danger' ? 'filled' : variant;
  const mtrlSize = size === 'lg' ? 'm' : size === 'md' ? 's' : 'xs';
  const iconSize = size === 'sm' ? 16 : size === 'lg' ? 22 : 18;
  const useCompact = /\btext-\[11px\]|\bpy-1\b/.test(className);
  const sizeClass = useCompact
    ? 'm3-btn-compact'
    : size === 'sm'
    ? 'm3-btn-sm'
    : size === 'lg'
    ? 'm3-btn-lg'
    : 'm3-btn-md';
  const dangerClass = variant === 'danger' ? 'm3-btn-danger' : '';

  const resolvedIcon = !loading && icon ? buildSymbolIconHtml(icon, iconSize) : !loading && iconEnd ? buildSymbolIconHtml(iconEnd, iconSize) : undefined;
  const iconPosition = !icon && iconEnd ? 'end' : 'start';

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (disabled || loading) return;
    if (onClick) {
      onClick(event as unknown as React.MouseEvent<HTMLButtonElement>);
    }
  };

  return (
    <Button
      id={id}
      type={type}
      variant={mtrlVariant}
      size={mtrlSize}
      shape="round"
      disabled={Boolean(disabled || loading)}
      loading={loading}
      icon={resolvedIcon}
      icon-position={resolvedIcon ? iconPosition : undefined}
      title={title}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      onClick={handleClick}
      style={style}
      className={`${sizeClass} ${dangerClass} ${className}`.trim()}
    >
      {children}
      {!loading && icon && iconEnd && (
        <M3Icon name={iconEnd} size={iconSize} className="shrink-0 ml-1" />
      )}
    </Button>
  );
}

export interface M3IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'standard' | 'filled' | 'tonal' | 'outlined';
  label: string;
  selected?: boolean;
}

/**
 * Material Design 3 Expressive IconButton backed by floor/material (`material/react`).
 */
export function M3IconButton({
  icon,
  size = 'md',
  variant = 'standard',
  label,
  selected,
  className = '',
  disabled,
  type = 'button',
  onClick,
  id,
  style,
}: M3IconButtonProps) {
  const mtrlSize = size === 'sm' ? 'xs' : 's';
  const iconSize = size === 'sm' ? 18 : size === 'lg' ? 24 : 20;
  const sizeClass =
    size === 'md' ? 'm3-icon-btn-md' : size === 'lg' ? 'm3-icon-btn-lg' : '';

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (disabled) return;
    if (onClick) {
      onClick(event as unknown as React.MouseEvent<HTMLButtonElement>);
    }
  };

  return (
    <IconButton
      id={id}
      type={type}
      variant={variant}
      size={mtrlSize}
      shape="round"
      toggle={typeof selected === 'boolean'}
      selected={selected}
      disabled={disabled}
      icon={buildSymbolIconHtml(icon, iconSize)}
      aria-label={label}
      aria-pressed={selected}
      title={label}
      onClick={handleClick}
      style={style}
      className={`${sizeClass} ${className}`.trim()}
    />
  );
}

/**
 * Inline semantic tag/label styled with floor/material (`--mtrl-sys-color-*`) tokens.
 * Kept as a semantic span so multi-character labels (e.g., "WARNING", "HTML") never truncate
 * to the 4-character counter limit of notification badges.
 */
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
      'bg-[var(--mtrl-sys-color-primary-container)] text-[var(--mtrl-sys-color-on-primary-container)] border border-[var(--mtrl-sys-color-primary)]/20',
    secondary:
      'bg-[var(--mtrl-sys-color-surface-container-high)] text-[var(--mtrl-sys-color-on-surface-variant)] border border-[var(--mtrl-sys-color-outline-variant)]',
    success:
      'bg-[var(--mtrl-sys-color-tertiary-container)] text-[var(--mtrl-sys-color-on-tertiary-container)] border border-[var(--mtrl-sys-color-tertiary)]/25',
    warning:
      'bg-[var(--md-sys-color-warning-container)] text-[var(--md-sys-color-on-warning-container)] border border-[var(--md-sys-color-warning)]/25',
    error:
      'bg-[var(--mtrl-sys-color-error-container)] text-[var(--mtrl-sys-color-on-error-container)] border border-[var(--mtrl-sys-color-error)]/25',
  }[variant];

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-semibold leading-tight ${colorClasses} ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * Material Design 3 Card backed by floor/material (`material/react`).
 */
export function M3Card({
  children,
  className = '',
  elevation = 1,
}: {
  children: React.ReactNode;
  className?: string;
  elevation?: 1 | 2 | 3;
}) {
  const variant = elevation === 1 ? 'outlined' : 'elevated';
  return (
    <Card variant={variant} className={className}>
      {children}
    </Card>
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
