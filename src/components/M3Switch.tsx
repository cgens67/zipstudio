/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Switch } from 'material/react';

export interface M3SwitchProps {
  selected: boolean;
  onChange: (selected: boolean) => void;
  disabled?: boolean;
  icons?: boolean;
  label?: React.ReactNode;
  sublabel?: React.ReactNode;
  ariaLabel?: string;
  className?: string;
  id?: string;
}

const CHECK_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

/**
 * Material Design 3 Expressive Switch backed by floor/material (`material/react`).
 */
export function M3Switch({
  selected,
  onChange,
  disabled = false,
  icons = true,
  label,
  sublabel,
  ariaLabel,
  className = '',
  id,
}: M3SwitchProps) {
  const resolvedAriaLabel =
    ariaLabel || (typeof label === 'string' && label.trim() ? label : undefined);

  const handleChange = (event: CustomEvent<{ checked: boolean }>) => {
    if (disabled) return;
    const next = typeof event.detail?.checked === 'boolean' ? event.detail.checked : !selected;
    if (next !== selected) {
      onChange(next);
    }
  };

  const handleContainerClick = (e: React.MouseEvent) => {
    if (disabled) return;
    // Ignore clicks originating directly on the <m-switch> control so it doesn't double-toggle
    const target = e.target as HTMLElement | null;
    if (target && target.closest('m-switch')) return;
    onChange(!selected);
  };

  return (
    <div
      onClick={label ? handleContainerClick : undefined}
      className={`inline-flex items-center gap-3 select-none ${
        disabled ? 'opacity-40 cursor-not-allowed' : label ? 'cursor-pointer' : ''
      } ${className}`}
    >
      <Switch
        id={id}
        checked={selected}
        disabled={disabled}
        aria-label={resolvedAriaLabel}
        icon={icons ? CHECK_ICON_SVG : undefined}
        onChange={handleChange}
      />

      {(label || sublabel) && (
        <div className="flex flex-col text-left">
          {label && (
            <span className="text-xs font-medium text-[var(--mtrl-sys-color-on-surface)]">
              {label}
            </span>
          )}
          {sublabel && (
            <span className="text-[11px] text-[var(--mtrl-sys-color-on-surface-variant)]">
              {sublabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
