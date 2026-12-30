/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { LoadingIndicator, Progress } from 'material/react';
import { M3Icon } from './M3Components';

/**
 * Material Design 3 Expressive loading & wavy progress components
 * backed by floor/material (`material/react`).
 */

export interface M3MorphLoaderProps {
  size?: number;
  contained?: boolean;
  label?: string;
  className?: string;
  tone?: 'primary' | 'secondary' | 'tertiary' | 'current';
}

/**
 * M3 Expressive morphing shape LoadingIndicator from floor/material.
 */
export function M3MorphLoader({
  size = 40,
  contained = false,
  label = 'Loading',
  className = '',
  tone = 'primary',
}: M3MorphLoaderProps) {
  const toneStyle: React.CSSProperties | undefined =
    tone === 'secondary'
      ? ({
          '--mtrl-sys-color-primary': 'var(--mtrl-sys-color-secondary)',
          '--mtrl-sys-color-primary-container': 'var(--mtrl-sys-color-secondary-container)',
          '--mtrl-sys-color-on-primary-container': 'var(--mtrl-sys-color-on-secondary-container)',
        } as React.CSSProperties)
      : tone === 'tertiary'
      ? ({
          '--mtrl-sys-color-primary': 'var(--mtrl-sys-color-tertiary)',
          '--mtrl-sys-color-primary-container': 'var(--mtrl-sys-color-tertiary-container)',
          '--mtrl-sys-color-on-primary-container': 'var(--mtrl-sys-color-on-tertiary-container)',
        } as React.CSSProperties)
      : tone === 'current'
      ? ({ '--mtrl-sys-color-primary': 'currentColor' } as React.CSSProperties)
      : undefined;

  return (
    <LoadingIndicator
      size={size}
      contained={contained}
      aria-label={label}
      style={toneStyle}
      className={className}
    />
  );
}

export interface M3WavyLinearProgressProps {
  /** Progress from 0 to 100. Omit for indeterminate mode. */
  value?: number;
  label?: string;
  showValue?: boolean;
  height?: number;
  className?: string;
  trackColorClass?: string;
  indicatorColorClass?: string;
}

/**
 * M3 Expressive Wavy Linear Progress Indicator from floor/material.
 */
export function M3WavyLinearProgress({
  value,
  label = 'Loading progress',
  showValue = false,
  height = 14,
  className = '',
}: M3WavyLinearProgressProps) {
  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, value)) : 0;
  const rounded = Math.round(clamped);
  const thickness = height >= 16 ? 'thick' : 'thin';

  return (
    <div className={`w-full flex items-center gap-2.5 ${className}`}>
      <div className="flex-1 min-w-0">
        <Progress
          variant="linear"
          shape="wavy"
          thickness={thickness}
          value={isDeterminate ? clamped : 0}
          max={100}
          indeterminate={!isDeterminate}
          aria-label={label}
        />
      </div>

      {showValue && isDeterminate && (
        <span className="font-mono text-[11px] font-semibold text-[var(--mtrl-sys-color-primary)] tabular-nums shrink-0 min-w-[34px] text-right">
          {rounded}%
        </span>
      )}
    </div>
  );
}

export interface M3WavyCircularProgressProps {
  /** Progress from 0 to 100. Omit for indeterminate mode. */
  value?: number;
  size?: number;
  strokeWidth?: number;
  label?: string;
  className?: string;
  showValue?: boolean;
}

/**
 * M3 Expressive Wavy Circular Progress Indicator from floor/material.
 */
export function M3WavyCircularProgress({
  value,
  size = 28,
  strokeWidth = 3.2,
  label = 'Loading',
  className = '',
  showValue = false,
}: M3WavyCircularProgressProps) {
  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, value)) : 0;
  const rounded = Math.round(clamped);

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 ${className}`}>
      <Progress
        variant="circular"
        shape="wavy"
        size={size}
        thickness={String(strokeWidth)}
        value={isDeterminate ? clamped : 0}
        max={100}
        indeterminate={!isDeterminate}
        aria-label={label}
      />
      {showValue && isDeterminate && size >= 36 && (
        <span className="absolute text-[10px] font-mono font-bold tabular-nums text-[var(--mtrl-sys-color-on-surface)]">
          {rounded}
        </span>
      )}
    </span>
  );
}

/**
 * Slim M3 Expressive wavy linear progress bar for headers and toolbars.
 */
export function M3LinearProgress({
  value,
  label = 'Loading',
  className = '',
  height = 10,
}: {
  value?: number;
  label?: string;
  className?: string;
  height?: number;
}) {
  return (
    <M3WavyLinearProgress
      value={value}
      label={label}
      height={Math.max(10, height)}
      className={className}
    />
  );
}

/**
 * Tonal shimmer skeleton placeholder matching M3 Expressive surface containers.
 */
export function M3Skeleton({
  className = '',
  rounded = 'rounded-lg',
}: {
  className?: string;
  rounded?: string;
}) {
  return <div aria-hidden="true" className={`m3-skeleton ${rounded} ${className}`} />;
}

/**
 * Stack of skeleton rows used for file trees, search results, and commit/PR lists.
 */
export function M3SkeletonList({
  rows = 5,
  variant = 'list',
  label = 'Loading content',
  className = '',
}: {
  rows?: number;
  variant?: 'tree' | 'list' | 'cards';
  label?: string;
  className?: string;
}) {
  const treeIndents = [0, 14, 14, 28, 14, 0, 14, 28];
  const widths = ['68%', '54%', '78%', '46%', '84%', '62%', '72%', '50%'];

  return (
    <div role="status" aria-label={label} className={`space-y-2 ${className}`}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => {
        if (variant === 'tree') {
          return (
            <div
              key={i}
              style={{ paddingLeft: `${treeIndents[i % treeIndents.length] + 8}px` }}
              className="flex items-center gap-2 py-1 pr-3"
            >
              <M3Skeleton className="w-4 h-4 shrink-0" rounded="rounded-md" />
              <div
                className="h-3 m3-skeleton rounded-md"
                style={{ width: widths[i % widths.length] }}
              />
            </div>
          );
        }

        if (variant === 'cards') {
          return (
            <div
              key={i}
              className="p-3 rounded-2xl bg-[var(--mtrl-sys-color-surface-container-low)] border border-[var(--mtrl-sys-color-outline-variant)]/60 space-y-2"
            >
              <div className="flex items-center gap-2.5">
                <M3Skeleton className="w-7 h-7 shrink-0" rounded="rounded-full" />
                <div className="flex-1 space-y-1.5 min-w-0">
                  <div
                    className="h-3 m3-skeleton rounded-md"
                    style={{ width: widths[i % widths.length] }}
                  />
                  <div className="h-2.5 m3-skeleton rounded-md w-2/5 opacity-75" />
                </div>
              </div>
            </div>
          );
        }

        return (
          <div key={i} className="flex items-center gap-2.5 px-2 py-1.5">
            <M3Skeleton className="w-5 h-5 shrink-0" rounded="rounded-lg" />
            <div className="flex-1 space-y-1.5 min-w-0">
              <div
                className="h-3 m3-skeleton rounded-md"
                style={{ width: widths[i % widths.length] }}
              />
              <div className="h-2 m3-skeleton rounded-md w-1/3 opacity-70" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface M3LoadingOverlayProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  progress?: number;
  currentItem?: string;
  countLabel?: string;
  onCancel?: () => void;
  cancelLabel?: string;
  fullScreen?: boolean;
}

/**
 * Expressive contained loading surface for long-running workspace tasks
 * (ZIP import/export, repo asset loading, GitHub commit & push).
 */
export function M3LoadingOverlay({
  visible,
  title,
  subtitle,
  progress,
  currentItem,
  countLabel,
  onCancel,
  cancelLabel = 'Cancel',
  fullScreen = false,
}: M3LoadingOverlayProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={title}
      className={`${
        fullScreen ? 'fixed inset-0 z-[70]' : 'absolute inset-0 z-40'
      } flex items-center justify-center p-4 bg-[var(--mtrl-sys-color-scrim)]/45 backdrop-blur-sm m3-backdrop-fade-in`}
    >
      <div className="w-full max-w-sm rounded-[28px] bg-[var(--mtrl-sys-color-surface-container-high)] border border-[var(--mtrl-sys-color-outline-variant)] p-6 shadow-2xl m3-dialog-smooth flex flex-col items-center text-center gap-4">
        <M3MorphLoader size={72} contained tone="primary" label={title} />

        <div className="space-y-1 w-full min-w-0">
          <h3 className="text-base font-bold tracking-tight text-[var(--mtrl-sys-color-on-surface)]">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-[var(--mtrl-sys-color-on-surface-variant)] leading-relaxed">
              {subtitle}
            </p>
          )}
        </div>

        <div className="w-full space-y-2">
          <M3WavyLinearProgress
            value={progress}
            showValue={typeof progress === 'number'}
            label={title}
            height={16}
          />
          {(currentItem || countLabel) && (
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--mtrl-sys-color-on-surface-variant)] px-0.5">
              <span className="truncate min-w-0" title={currentItem}>
                {currentItem || ''}
              </span>
              {countLabel && <span className="shrink-0 font-semibold">{countLabel}</span>}
            </div>
          )}
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="m3-morph-btn mt-1 px-4 py-1.5 bg-[var(--mtrl-sys-color-error-container)] text-[var(--mtrl-sys-color-on-error-container)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90"
          >
            <M3Icon name="close" size={14} />
            <span>{cancelLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
