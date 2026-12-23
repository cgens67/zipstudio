/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from 'react';
import { M3Icon } from './M3Components';

/**
 * Web/SVG/CSS adaptations of Material Design 3 Expressive loading & progress patterns.
 * Note: These are custom React + SVG + CSS components designed for the web platform,
 * not native Android Compose APIs. All components respect `prefers-reduced-motion`
 * and expose accessible progress/status semantics.
 */

const MORPH_PATHS = [
  // Rounded 8-point scallop / clover (inspired by M3 Expressive cookie/star)
  'M50 8 C58 8 61 17 69 20 C77 23 85 19 90 26 C95 33 88 41 88 50 C88 59 95 67 90 74 C85 81 77 77 69 80 C61 83 58 92 50 92 C42 92 39 83 31 80 C23 77 15 81 10 74 C5 67 12 59 12 50 C12 41 5 33 10 26 C15 19 23 23 31 20 C39 17 42 8 50 8 Z',
  // Soft squircle / rounded square
  'M50 12 C76 12 88 24 88 50 C88 76 76 88 50 88 C24 88 12 76 12 50 C12 24 24 12 50 12 Z',
  // Rounded 4-lobe clover
  'M50 10 C64 10 66 26 74 30 C82 34 90 36 90 50 C90 64 82 66 74 70 C66 74 64 90 50 90 C36 90 34 74 26 70 C18 66 10 64 10 50 C10 36 18 34 26 30 C34 26 36 10 50 10 Z',
  // Pill-like rounded diamond
  'M50 9 C62 9 72 22 81 31 C90 40 91 50 81 59 C72 68 62 91 50 91 C38 91 28 68 19 59 C10 50 10 40 19 31 C28 22 38 9 50 9 Z',
];

export interface M3MorphLoaderProps {
  size?: number;
  contained?: boolean;
  label?: string;
  className?: string;
  tone?: 'primary' | 'secondary' | 'tertiary' | 'current';
}

/**
 * M3 Expressive morphing shape loading indicator (web SVG adaptation).
 * Supports a tonal rounded container (`contained`) for focal loading states.
 */
export function M3MorphLoader({
  size = 32,
  contained = false,
  label = 'Loading',
  className = '',
  tone = 'primary',
}: M3MorphLoaderProps) {
  const toneClass = {
    primary: contained
      ? 'text-[var(--md-sys-color-on-primary-container)] bg-[var(--md-sys-color-primary-container)]'
      : 'text-[var(--md-sys-color-primary)]',
    secondary: contained
      ? 'text-[var(--md-sys-color-on-secondary-container)] bg-[var(--md-sys-color-secondary-container)]'
      : 'text-[var(--md-sys-color-secondary)]',
    tertiary: contained
      ? 'text-[var(--md-sys-color-on-tertiary-container)] bg-[var(--md-sys-color-tertiary-container)]'
      : 'text-[var(--md-sys-color-tertiary)]',
    current: 'text-current',
  }[tone];

  const svgSize = contained ? Math.round(size * 0.62) : size;

  const shapeSvg = (
    <svg
      width={svgSize}
      height={svgSize}
      viewBox="0 0 100 100"
      aria-hidden="true"
      className="m3-morph-loader-svg shrink-0"
    >
      <path
        fill="currentColor"
        className="m3-morph-loader-path"
        d={MORPH_PATHS[0]}
      >
        <animate
          attributeName="d"
          dur="2.8s"
          repeatCount="indefinite"
          calcMode="spline"
          keyTimes="0;0.25;0.5;0.75;1"
          keySplines="0.4 0 0.2 1;0.4 0 0.2 1;0.4 0 0.2 1;0.4 0 0.2 1"
          values={`${MORPH_PATHS[0]};${MORPH_PATHS[1]};${MORPH_PATHS[2]};${MORPH_PATHS[3]};${MORPH_PATHS[0]}`}
        />
      </path>
    </svg>
  );

  if (contained) {
    return (
      <span
        role="status"
        aria-label={label}
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center rounded-full shadow-xs shrink-0 ${toneClass} ${className}`}
      >
        {shapeSvg}
        <span className="sr-only">{label}</span>
      </span>
    );
  }

  return (
    <span
      role="status"
      aria-label={label}
      className={`inline-flex items-center justify-center shrink-0 ${toneClass} ${className}`}
    >
      {shapeSvg}
      <span className="sr-only">{label}</span>
    </span>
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
 * M3 Expressive wavy linear progress indicator (web SVG/CSS adaptation).
 * Renders a smooth oscillating sine wave for the active segment and a flat
 * rounded track for the remaining segment, with a stop dot at the end.
 */
export function M3WavyLinearProgress({
  value,
  label = 'Loading progress',
  showValue = false,
  height = 10,
  className = '',
  trackColorClass = 'text-[var(--md-sys-color-primary-container)]',
  indicatorColorClass = 'text-[var(--md-sys-color-primary)]',
}: M3WavyLinearProgressProps) {
  const clipId = useId();
  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, Math.round(value))) : 0;

  // Repeatable sine-wave path across 240 units width (wavelength 24 -> 10 full waves)
  const wavePath =
    'M -24 6 Q -18 1.5 -12 6 T 0 6 T 12 6 T 24 6 T 36 6 T 48 6 T 60 6 T 72 6 T 84 6 T 96 6 T 108 6 T 120 6 T 132 6 T 144 6 T 156 6 T 168 6 T 180 6 T 192 6 T 204 6 T 216 6 T 228 6 T 240 6 T 252 6 T 264 6';

  return (
    <div className={`w-full flex items-center gap-2.5 ${className}`}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={isDeterminate ? 0 : undefined}
        aria-valuemax={isDeterminate ? 100 : undefined}
        aria-valuenow={isDeterminate ? clamped : undefined}
        className="relative flex-1 min-w-0 overflow-hidden"
        style={{ height }}
      >
        {/* Remaining Track */}
        <svg
          className={`w-full h-full ${trackColorClass}`}
          viewBox="0 0 240 12"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line
            x1="2"
            y1="6"
            x2="238"
            y2="6"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            opacity="0.45"
          />
          {/* M3 Expressive Stop Dot */}
          {isDeterminate && clamped < 100 && (
            <circle cx="236" cy="6" r="2.1" fill="currentColor" opacity="0.9" />
          )}
        </svg>

        {/* Active Wavy Segment */}
        <svg
          className={`absolute inset-0 w-full h-full ${indicatorColorClass}`}
          viewBox="0 0 240 12"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <clipPath id={clipId}>
              {isDeterminate ? (
                <rect
                  x="0"
                  y="0"
                  width={Math.max(4, (clamped / 100) * 240)}
                  height="12"
                  rx="4"
                  className="transition-[width] duration-300 ease-out"
                />
              ) : (
                <rect
                  x="0"
                  y="0"
                  width="96"
                  height="12"
                  rx="4"
                  className="m3-wavy-clip-slide"
                />
              )}
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <path
              d={wavePath}
              fill="none"
              stroke="currentColor"
              strokeWidth="3.2"
              strokeLinecap="round"
              className="m3-wavy-path-flow"
            />
          </g>
        </svg>
      </div>

      {showValue && isDeterminate && (
        <span className="font-mono text-[11px] font-semibold text-[var(--md-sys-color-primary)] tabular-nums shrink-0 min-w-[34px] text-right">
          {clamped}%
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
 * M3 Expressive circular / wavy circular progress indicator (web SVG adaptation).
 */
export function M3WavyCircularProgress({
  value,
  size = 24,
  strokeWidth = 3.2,
  label = 'Loading',
  className = '',
  showValue = false,
}: M3WavyCircularProgressProps) {
  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, Math.round(value))) : 0;

  const r = 18;
  const circumference = 2 * Math.PI * r;
  const dashOffset = isDeterminate
    ? circumference - (clamped / 100) * circumference
    : circumference * 0.68;

  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={isDeterminate ? 0 : undefined}
      aria-valuemax={isDeterminate ? 100 : undefined}
      aria-valuenow={isDeterminate ? clamped : undefined}
      style={{ width: size, height: size }}
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 44 44"
        className={isDeterminate ? '-rotate-90' : 'm3-circular-rotate'}
        aria-hidden="true"
      >
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          opacity="0.22"
        />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={
            isDeterminate
              ? 'transition-[stroke-dashoffset] duration-300 ease-out'
              : 'm3-circular-dash'
          }
        />
      </svg>
      {showValue && isDeterminate && size >= 36 && (
        <span className="absolute text-[10px] font-mono font-bold tabular-nums">
          {clamped}
        </span>
      )}
    </span>
  );
}

/**
 * Slim crisp M3 Expressive linear progress bar for headers, previews, and toolbars.
 */
export function M3LinearProgress({
  value,
  label = 'Loading',
  className = '',
  height = 3,
}: {
  value?: number;
  label?: string;
  className?: string;
  height?: number;
}) {
  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, Math.round(value))) : 0;

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={isDeterminate ? 0 : undefined}
      aria-valuemax={isDeterminate ? 100 : undefined}
      aria-valuenow={isDeterminate ? clamped : undefined}
      style={{ height }}
      className={`w-full overflow-hidden rounded-full bg-[var(--md-sys-color-primary-container)]/60 relative ${className}`}
    >
      {isDeterminate ? (
        <div
          className="h-full rounded-full bg-[var(--md-sys-color-primary)] transition-[width] duration-300 ease-out"
          style={{ width: `${clamped}%` }}
        />
      ) : (
        <div className="h-full w-2/5 rounded-full bg-[var(--md-sys-color-primary)] m3-linear-indeterminate absolute top-0 left-0" />
      )}
    </div>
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
  return (
    <div
      aria-hidden="true"
      className={`m3-skeleton ${rounded} ${className}`}
    />
  );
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
    <div
      role="status"
      aria-label={label}
      className={`space-y-2 ${className}`}
    >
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
              <div className="h-3 m3-skeleton rounded-md" style={{ width: widths[i % widths.length] }} />
            </div>
          );
        }

        if (variant === 'cards') {
          return (
            <div
              key={i}
              className="p-3 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/60 space-y-2"
            >
              <div className="flex items-center gap-2.5">
                <M3Skeleton className="w-7 h-7 shrink-0" rounded="rounded-full" />
                <div className="flex-1 space-y-1.5 min-w-0">
                  <div className="h-3 m3-skeleton rounded-md" style={{ width: widths[i % widths.length] }} />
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
              <div className="h-3 m3-skeleton rounded-md" style={{ width: widths[i % widths.length] }} />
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
 * (ZIP import/export, repo asset loading, initial app reveal).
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
      } flex items-center justify-center p-4 bg-[var(--md-sys-color-scrim)]/45 backdrop-blur-sm m3-backdrop-fade-in`}
    >
      <div className="w-full max-w-sm rounded-[28px] bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] p-6 shadow-2xl m3-dialog-smooth flex flex-col items-center text-center gap-4">
        <M3MorphLoader size={64} contained tone="primary" label={title} />

        <div className="space-y-1 w-full min-w-0">
          <h3 className="text-base font-bold tracking-tight text-[var(--md-sys-color-on-surface)]">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
              {subtitle}
            </p>
          )}
        </div>

        <div className="w-full space-y-2">
          <M3WavyLinearProgress
            value={progress}
            showValue={typeof progress === 'number'}
            label={title}
            height={12}
          />
          {(currentItem || countLabel) && (
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--md-sys-color-on-surface-variant)] px-0.5">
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
            className="mt-1 px-4 py-1.5 rounded-full bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 active:scale-95 transition-all"
          >
            <M3Icon name="close" size={14} />
            <span>{cancelLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
