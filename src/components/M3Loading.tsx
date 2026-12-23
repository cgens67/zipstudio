/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { M3Icon } from './M3Components';

/**
 * Web React + SVG + rAF adaptations of Material Design 3 Expressive
 * loading & wavy progress components.
 *
 * Note: These are custom web implementations (not native Android Compose APIs).
 * All components respect `prefers-reduced-motion: reduce` and expose proper
 * accessible progress/status semantics.
 */

const SAMPLE_COUNT = 96;
const CENTER = 50;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    setReduced(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  return reduced;
}

/** Smooth underdamped spring curve (0 -> ~1.09 overshoot -> 1.0 settle). */
function expressiveSpringEase(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped === 0) return 0;
  if (clamped === 1) return 1;
  const decay = 7.0;
  const omega = 10.2;
  const raw =
    1 -
    Math.exp(-decay * clamped) *
      (Math.cos(omega * clamped) + (decay / omega) * Math.sin(omega * clamped));
  // Normalize so raw(1) maps smoothly to 1
  const endVal =
    1 -
    Math.exp(-decay) *
      (Math.cos(omega) + (decay / omega) * Math.sin(omega));
  return raw / endVal;
}

/** Regular rounded polygon radius at angle theta via smooth Lp blending. */
function roundedPolygonRadius(
  theta: number,
  sides: number,
  outerRadius: number,
  cornerSoftness: number
): number {
  const sector = (2 * Math.PI) / sides;
  const local = ((theta % sector) + sector) % sector - sector / 2;
  const cosVal = Math.cos(local);
  const base = (outerRadius * Math.cos(Math.PI / sides)) / Math.max(0.25, cosVal);
  // Softly blend toward inscribed circle to create generous M3E rounded vertices
  return base * (1 - cornerSoftness) + outerRadius * 0.91 * cornerSoftness;
}

/** Rotated superellipse (soft pill / oval) radius at angle theta. */
function superellipseRadius(
  theta: number,
  rx: number,
  ry: number,
  exponent: number,
  rotation = 0
): number {
  const a = theta - rotation;
  const c = Math.abs(Math.cos(a)) / rx;
  const s = Math.abs(Math.sin(a)) / ry;
  const denom = Math.pow(Math.pow(c, exponent) + Math.pow(s, exponent), 1 / exponent);
  return denom > 0 ? 1 / denom : Math.min(rx, ry);
}

/**
 * 7 authentic M3 Expressive polygon shapes sampled at identical polar angles
 * so every frame morphs cleanly without vertex popping or distortion.
 */
const SHAPE_RADII: number[][] = (() => {
  const builders: Array<(theta: number) => number> = [
    // 1. Soft Burst (10-point rounded starburst)
    (t) => 36.5 + 6.4 * Math.cos(10 * t),
    // 2. Cookie 9-Sided (playful scalloped badge)
    (t) => 39.2 + 4.4 * Math.cos(9 * t),
    // 3. Soft Pentagon
    (t) => roundedPolygonRadius(t - Math.PI / 2, 5, 43.0, 0.34),
    // 4. Pill (horizontal rounded stadium)
    (t) => superellipseRadius(t, 44.0, 26.5, 2.9, 0),
    // 5. Sunny (8-ray rounded sun)
    (t) => 37.6 + 6.0 * Math.cos(8 * t),
    // 6. Cookie 4-Sided (rounded clover/quatrefoil)
    (t) => 37.2 + 7.2 * Math.cos(4 * t),
    // 7. Oval (gentle diagonal capsule)
    (t) => superellipseRadius(t, 43.0, 30.0, 2.1, -Math.PI / 5),
  ];

  return builders.map((fn) =>
    Array.from({ length: SAMPLE_COUNT }, (_, i) => fn((i / SAMPLE_COUNT) * Math.PI * 2))
  );
})();

const COS_TABLE = Array.from({ length: SAMPLE_COUNT }, (_, i) =>
  Math.cos((i / SAMPLE_COUNT) * Math.PI * 2)
);
const SIN_TABLE = Array.from({ length: SAMPLE_COUNT }, (_, i) =>
  Math.sin((i / SAMPLE_COUNT) * Math.PI * 2)
);

/** Convert a closed array of radii into a C1-smooth Catmull-Rom cubic Bezier SVG path. */
function radiiToSmoothPath(radii: number[]): string {
  const n = radii.length;
  const xs = new Array<number>(n);
  const ys = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    xs[i] = CENTER + radii[i] * COS_TABLE[i];
    ys[i] = CENTER + radii[i] * SIN_TABLE[i];
  }

  let d = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let i = 0; i < n; i++) {
    const i0 = (i - 1 + n) % n;
    const i1 = i;
    const i2 = (i + 1) % n;
    const i3 = (i + 2) % n;

    const cp1x = xs[i1] + (xs[i2] - xs[i0]) / 6;
    const cp1y = ys[i1] + (ys[i2] - ys[i0]) / 6;
    const cp2x = xs[i2] - (xs[i3] - xs[i1]) / 6;
    const cp2y = ys[i2] - (ys[i3] - ys[i1]) / 6;

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${xs[i2].toFixed(2)} ${ys[i2].toFixed(2)}`;
  }
  return d + ' Z';
}

const STATIC_BURST_PATH = radiiToSmoothPath(SHAPE_RADII[0]);

export interface M3MorphLoaderProps {
  size?: number;
  contained?: boolean;
  label?: string;
  className?: string;
  tone?: 'primary' | 'secondary' | 'tertiary' | 'current';
}

/**
 * M3 Expressive Morphing Shape Loading Indicator (web React + SVG + rAF adaptation).
 * Smoothly morphs through 7 polar-matched expressive shapes with spring overshoot
 * and spring-kicked 90° rotational choreography.
 */
export function M3MorphLoader({
  size = 40,
  contained = false,
  label = 'Loading',
  className = '',
  tone = 'primary',
}: M3MorphLoaderProps) {
  const reducedMotion = usePrefersReducedMotion();
  const pathRef = useRef<SVGPathElement | null>(null);
  const groupRef = useRef<SVGGElement | null>(null);

  useEffect(() => {
    const pathEl = pathRef.current;
    const groupEl = groupRef.current;
    if (!pathEl || !groupEl) return;

    if (reducedMotion) {
      pathEl.setAttribute('d', STATIC_BURST_PATH);
      groupEl.setAttribute('transform', 'rotate(0 50 50)');
      return;
    }

    const STEP_MS = 650; // M3 Expressive cadence per morph step
    const MORPH_FRACTION = 0.78; // 507ms spring morph + 143ms crisp settle
    const totalShapes = SHAPE_RADII.length;
    const blended = new Array<number>(SAMPLE_COUNT);
    let startTime: number | null = null;
    let rafId = 0;

    const tick = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = Math.max(0, now - startTime);
      const stepIndex = Math.floor(elapsed / STEP_MS);
      const localProgress = (elapsed % STEP_MS) / STEP_MS;

      const fromIdx = ((stepIndex % totalShapes) + totalShapes) % totalShapes;
      const toIdx = (fromIdx + 1) % totalShapes;
      const fromShape = SHAPE_RADII[fromIdx];
      const toShape = SHAPE_RADII[toIdx];

      const morphT = Math.min(1, localProgress / MORPH_FRACTION);
      const eased = expressiveSpringEase(morphT);

      for (let i = 0; i < SAMPLE_COUNT; i++) {
        blended[i] = fromShape[i] + (toShape[i] - fromShape[i]) * eased;
      }

      // Spring-kicked 90° step rotation plus gentle continuous spin
      const baseAngle = stepIndex * 90 + eased * 90;
      const continuousSpin = (elapsed / 1000) * 28;
      const pulseScale = 1 + 0.045 * Math.sin(morphT * Math.PI);

      pathEl.setAttribute('d', radiiToSmoothPath(blended));
      groupEl.setAttribute(
        'transform',
        `translate(50 50) rotate(${(baseAngle + continuousSpin).toFixed(2)}) scale(${pulseScale.toFixed(3)}) translate(-50 -50)`
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion]);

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

  const svgSize = contained ? Math.round(size * 0.68) : size;

  const svg = (
    <svg
      width={svgSize}
      height={svgSize}
      viewBox="0 0 100 100"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <g ref={groupRef}>
        <path ref={pathRef} fill="currentColor" d={STATIC_BURST_PATH} />
      </g>
    </svg>
  );

  if (contained) {
    return (
      <span
        role="status"
        aria-label={label}
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center rounded-full shadow-sm shrink-0 ${toneClass} ${className}`}
      >
        {svg}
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
      {svg}
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Build a crisp pixel-space sinusoidal wave path from xStart to xEnd. */
function buildWaveSegmentPath(
  xStart: number,
  xEnd: number,
  midY: number,
  amplitude: number,
  wavelength: number,
  phase: number
): string {
  if (xEnd <= xStart) return '';
  const step = 2.5;
  const omega = (Math.PI * 2) / wavelength;
  let d = '';
  for (let x = xStart; x < xEnd; x += step) {
    const y = midY + amplitude * Math.sin(x * omega - phase);
    d += d ? ` L ${x.toFixed(1)} ${y.toFixed(2)}` : `M ${x.toFixed(1)} ${y.toFixed(2)}`;
  }
  const yEnd = midY + amplitude * Math.sin(xEnd * omega - phase);
  d += d ? ` L ${xEnd.toFixed(1)} ${yEnd.toFixed(2)}` : `M ${xEnd.toFixed(1)} ${yEnd.toFixed(2)}`;
  return d;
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
 * Authentic M3 Expressive Wavy Linear Progress Indicator (web ResizeObserver + SVG + rAF).
 * Uses 1:1 pixel coordinates so stroke thickness and circular endcaps stay razor-sharp
 * at any width, with true gaps between active wave and flat track plus a stop dot.
 */
export function M3WavyLinearProgress({
  value,
  label = 'Loading progress',
  showValue = false,
  height = 14,
  className = '',
  trackColorClass = 'text-[var(--md-sys-color-primary-container)]',
  indicatorColorClass = 'text-[var(--md-sys-color-primary)]',
}: M3WavyLinearProgressProps) {
  const reducedMotion = usePrefersReducedMotion();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(240);
  const [phase, setPhase] = useState(0);

  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, value)) : 0;
  const rounded = Math.round(clamped);

  // Measure actual pixel width so the sine wave is never stretched or distorted
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 12) setWidth(w);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Animate continuous wave phase (and indeterminate ribbon sweep)
  const indeterminateRef = useRef(0);
  const [indetClock, setIndetClock] = useState(0);

  useEffect(() => {
    if (reducedMotion) return;
    let rafId = 0;
    let last: number | null = null;

    const loop = (now: number) => {
      if (last === null) last = now;
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      setPhase((prev) => (prev + dt * 5.2) % (Math.PI * 200));
      if (!isDeterminate) {
        indeterminateRef.current = (indeterminateRef.current + dt * 0.62) % 1;
        setIndetClock(indeterminateRef.current);
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion, isDeterminate]);

  // Exact M3 Expressive geometry in CSS pixels
  const effectiveHeight = Math.max(10, height);
  const strokeW = Math.max(3, Math.min(4.5, effectiveHeight * 0.34));
  const midY = effectiveHeight / 2;
  const padX = strokeW / 2 + 1;
  const usable = Math.max(1, width - padX * 2);
  const gap = strokeW + 4;
  const maxAmp = Math.max(2.1, Math.min(3.5, (effectiveHeight - strokeW) / 2 - 0.5));
  const wavelength = Math.max(24, Math.min(40, effectiveHeight * 2.8));

  // Taper amplitude to 0 at 0% and 100% like Material 3 Expressive
  const ampScale = isDeterminate
    ? Math.min(1, clamped / 8, (100 - clamped) / 8)
    : 1;
  const amp = reducedMotion ? maxAmp * 0.65 * ampScale : maxAmp * ampScale;

  // Compute active wavy segment(s) & flat track segment(s) with true gaps
  const { activePaths, trackPaths, showStopDot } = useMemo(() => {
    const actives: string[] = [];
    const tracks: string[] = [];

    if (isDeterminate) {
      const ratio = clamped / 100;
      const activeEnd = padX + ratio * usable;

      if (ratio > 0.005) {
        actives.push(
          buildWaveSegmentPath(padX, Math.max(padX, activeEnd), midY, amp, wavelength, phase)
        );
      }

      const trackStart = ratio > 0.005 ? activeEnd + gap : padX;
      if (trackStart < width - padX) {
        tracks.push(`M ${trackStart.toFixed(1)} ${midY.toFixed(1)} L ${(width - padX).toFixed(1)} ${midY.toFixed(1)}`);
      }

      return { activePaths: actives, trackPaths: tracks, showStopDot: ratio < 0.99 };
    }

    // Indeterminate: M3 Expressive dual-segment wave sweeping left to right
    const cycle = reducedMotion ? 0.35 : indetClock;
    const easeCubic = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const segs: Array<[number, number]> = [];
    // Primary segment
    const h1 = Math.min(1, easeCubic(Math.min(1, cycle / 0.62)));
    const t1 = Math.min(1, easeCubic(Math.max(0, (cycle - 0.16) / 0.62)));
    const s1 = padX + t1 * usable;
    const e1 = padX + h1 * usable;
    if (e1 - s1 > strokeW) segs.push([s1, e1]);

    // Trailing secondary segment for seamless rhythmic continuity
    const c2 = (cycle + 0.5) % 1;
    const h2 = Math.min(1, easeCubic(Math.min(1, c2 / 0.62)));
    const t2 = Math.min(1, easeCubic(Math.max(0, (c2 - 0.16) / 0.62)));
    const s2 = padX + t2 * usable;
    const e2 = padX + h2 * usable;
    if (e2 - s2 > strokeW) segs.push([s2, e2]);

    // Sort segments and carve real gaps out of the flat track
    segs.sort((a, b) => a[0] - b[0]);
    let cursor = padX;
    for (const [start, end] of segs) {
      const clampedStart = Math.max(padX, start);
      const clampedEnd = Math.min(width - padX, end);
      if (clampedEnd <= clampedStart + 1) continue;

      if (clampedStart - gap > cursor + 1) {
        tracks.push(`M ${cursor.toFixed(1)} ${midY.toFixed(1)} L ${(clampedStart - gap).toFixed(1)} ${midY.toFixed(1)}`);
      }
      actives.push(buildWaveSegmentPath(clampedStart, clampedEnd, midY, amp, wavelength, phase));
      cursor = Math.max(cursor, clampedEnd + gap);
    }
    if (cursor < width - padX - 1) {
      tracks.push(`M ${cursor.toFixed(1)} ${midY.toFixed(1)} L ${(width - padX).toFixed(1)} ${midY.toFixed(1)}`);
    }

    return { activePaths: actives, trackPaths: tracks, showStopDot: false };
  }, [isDeterminate, clamped, padX, usable, width, midY, gap, amp, wavelength, phase, indetClock, reducedMotion, strokeW]);

  return (
    <div className={`w-full flex items-center gap-2.5 ${className}`}>
      <div
        ref={hostRef}
        role="progressbar"
        aria-label={label}
        aria-valuemin={isDeterminate ? 0 : undefined}
        aria-valuemax={isDeterminate ? 100 : undefined}
        aria-valuenow={isDeterminate ? rounded : undefined}
        className="relative flex-1 min-w-0 flex items-center"
        style={{ height: effectiveHeight }}
      >
        <svg
          width="100%"
          height={effectiveHeight}
          viewBox={`0 0 ${width} ${effectiveHeight}`}
          aria-hidden="true"
          className="overflow-visible block"
        >
          {/* Remaining Flat Track (with true gap before/after wave) */}
          {trackPaths.map((d, i) => (
            <path
              key={`t-${i}`}
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={strokeW}
              strokeLinecap="round"
              className={trackColorClass}
            />
          ))}

          {/* Active Wavy Segment(s) */}
          {activePaths.map((d, i) => (
            <path
              key={`a-${i}`}
              d={d}
              fill="none"
              stroke="currentColor"
              strokeWidth={strokeW}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={indicatorColorClass}
            />
          ))}

          {/* M3 Expressive Stop Indicator Dot */}
          {showStopDot && (
            <circle
              cx={width - padX}
              cy={midY}
              r={strokeW / 2}
              fill="currentColor"
              className={indicatorColorClass}
            />
          )}
        </svg>
      </div>

      {showValue && isDeterminate && (
        <span className="font-mono text-[11px] font-semibold text-[var(--md-sys-color-primary)] tabular-nums shrink-0 min-w-[34px] text-right">
          {rounded}%
        </span>
      )}
    </div>
  );
}

/** Build a wavy circular arc path around (cx, cy). Angles in radians. */
function buildPolarWaveArc(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  amplitude: number,
  waves: number,
  phase: number
): string {
  const span = endAngle - startAngle;
  if (span <= 0.01) return '';
  const segments = Math.max(18, Math.ceil(span * 22));
  let d = '';
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = startAngle + t * span;
    const r = radius + amplitude * Math.sin(waves * angle - phase);
    const x = cx + r * Math.cos(angle);
    const y = cy + r * Math.sin(angle);
    d += i === 0 ? `M ${x.toFixed(2)} ${y.toFixed(2)}` : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

/** Build a flat circular track arc path. Angles in radians. */
function buildCircleArc(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number
): string {
  const span = endAngle - startAngle;
  if (span <= 0.02) return '';
  if (span >= Math.PI * 2 - 0.02) {
    return `M ${(cx + radius).toFixed(2)} ${cy.toFixed(2)} A ${radius} ${radius} 0 1 1 ${(cx + radius - 0.01).toFixed(2)} ${cy.toFixed(2)}`;
  }
  const x1 = cx + radius * Math.cos(startAngle);
  const y1 = cy + radius * Math.sin(startAngle);
  const x2 = cx + radius * Math.cos(endAngle);
  const y2 = cy + radius * Math.sin(endAngle);
  const largeArc = span > Math.PI ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius.toFixed(2)} ${radius.toFixed(2)} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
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
 * Authentic M3 Expressive Wavy Circular Progress Indicator (web SVG + rAF adaptation).
 * Draws a true polar sinusoidal active arc with round caps and a real gap before
 * the flat remaining circular track.
 */
export function M3WavyCircularProgress({
  value,
  size = 28,
  strokeWidth = 3.2,
  label = 'Loading',
  className = '',
  showValue = false,
}: M3WavyCircularProgressProps) {
  const reducedMotion = usePrefersReducedMotion();
  const [animTime, setAnimTime] = useState(0);

  const isDeterminate = typeof value === 'number' && !Number.isNaN(value);
  const clamped = isDeterminate ? Math.max(0, Math.min(100, value)) : 0;
  const rounded = Math.round(clamped);

  useEffect(() => {
    if (reducedMotion) return;
    let rafId = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      if (start === null) start = now;
      setAnimTime(Math.max(0, (now - start) / 1000));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion]);

  const vb = 44;
  const cx = vb / 2;
  const cy = vb / 2;
  const waves = size <= 18 ? 6 : 8;
  const baseAmp = size <= 18 ? 1.15 : 1.7;
  const r = cx - strokeWidth / 2 - baseAmp - 1;
  const ampScale = isDeterminate ? Math.min(1, clamped / 8, (100 - clamped) / 8) : 1;
  const amp = baseAmp * ampScale;
  const gapAngle = (strokeWidth + 3.2) / r;

  const { activePath, trackPath } = useMemo(() => {
    const startBase = -Math.PI / 2;
    const phase = reducedMotion ? 0 : animTime * 4.5;

    if (isDeterminate) {
      const span = (clamped / 100) * Math.PI * 2;
      const aPath =
        span > 0.04
          ? buildPolarWaveArc(cx, cy, r, startBase, startBase + span, amp, waves, phase)
          : '';
      const tStart = span > 0.04 ? startBase + span + gapAngle : startBase;
      const tEnd = startBase + Math.PI * 2 - (span > 0.04 ? gapAngle : 0);
      const tPath = tEnd > tStart + 0.04 ? buildCircleArc(cx, cy, r, tStart, tEnd) : '';
      return { activePath: aPath, trackPath: tPath };
    }

    // Indeterminate: rotating + gently sweeping wavy arc with open track gap
    const rot = reducedMotion ? 0 : animTime * 2.55;
    const sweep = reducedMotion
      ? Math.PI * 1.15
      : Math.PI * (0.48 + 0.92 * (0.5 + 0.5 * Math.sin(animTime * 2.1)));
    const aStart = startBase + rot;
    const aEnd = aStart + sweep;
    const tStart = aEnd + gapAngle;
    const tEnd = aStart + Math.PI * 2 - gapAngle;

    return {
      activePath: buildPolarWaveArc(cx, cy, r, aStart, aEnd, amp, waves, phase),
      trackPath: tEnd > tStart + 0.04 ? buildCircleArc(cx, cy, r, tStart, tEnd) : '',
    };
  }, [isDeterminate, clamped, animTime, reducedMotion, cx, cy, r, amp, waves, gapAngle]);

  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={isDeterminate ? 0 : undefined}
      aria-valuemax={isDeterminate ? 100 : undefined}
      aria-valuenow={isDeterminate ? rounded : undefined}
      style={{ width: size, height: size }}
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${vb} ${vb}`}
        aria-hidden="true"
        className="overflow-visible block"
      >
        {trackPath && (
          <path
            d={trackPath}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            opacity="0.28"
          />
        )}
        {activePath && (
          <path
            d={activePath}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
      {showValue && isDeterminate && size >= 36 && (
        <span className="absolute text-[10px] font-mono font-bold tabular-nums">
          {rounded}
        </span>
      )}
    </span>
  );
}

/**
 * Slim crisp M3 Expressive wavy-inspired linear progress bar for headers and toolbars.
 * Uses the real M3WavyLinearProgress geometry for visual consistency across the app.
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
        <M3MorphLoader size={72} contained tone="primary" label={title} />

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
            height={16}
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
            className="m3-morph-btn mt-1 px-4 py-1.5 bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90"
          >
            <M3Icon name="close" size={14} />
            <span>{cancelLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
