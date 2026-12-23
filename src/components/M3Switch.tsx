/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import '@material/web/switch/switch.js';

// JSX augmentation for React 18 & 19 TypeScript support of <md-switch>
declare global {
  namespace JSX {
    interface IntrinsicElements {
      'md-switch': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        selected?: boolean;
        disabled?: boolean;
        icons?: boolean;
        'show-only-selected-icon'?: boolean;
        value?: string;
      };
    }
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'md-switch': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        selected?: boolean;
        disabled?: boolean;
        icons?: boolean;
        'show-only-selected-icon'?: boolean;
        value?: string;
      };
    }
  }
}

export interface M3SwitchProps {
  selected: boolean;
  onChange: (selected: boolean) => void;
  disabled?: boolean;
  icons?: boolean;
  label?: React.ReactNode;
  sublabel?: React.ReactNode;
  className?: string;
  id?: string;
}

/**
 * Material Design 3 Switch Component powered by @material/web.
 */
export function M3Switch({
  selected,
  onChange,
  disabled = false,
  icons = true,
  label,
  sublabel,
  className = '',
  id,
}: M3SwitchProps) {
  const switchRef = useRef<HTMLElement | null>(null);

  // Synchronize the web component's DOM property
  useEffect(() => {
    const el = switchRef.current as any;
    if (el) {
      if (el.selected !== selected) {
        el.selected = selected;
      }
      if (el.disabled !== disabled) {
        el.disabled = disabled;
      }
      if (el.icons !== icons) {
        el.icons = icons;
      }
    }
  }, [selected, disabled, icons]);

  // Listen to native change event from <md-switch>
  useEffect(() => {
    const el = switchRef.current;
    if (!el) return;

    const handleChange = (e: Event) => {
      const target = e.target as any;
      if (target && typeof target.selected === 'boolean') {
        onChange(target.selected);
      }
    };

    el.addEventListener('change', handleChange);
    return () => {
      el.removeEventListener('change', handleChange);
    };
  }, [onChange]);

  const handleContainerClick = () => {
    if (disabled) return;
    onChange(!selected);
  };

  return (
    <div
      onClick={label ? handleContainerClick : undefined}
      className={`inline-flex items-center gap-3 select-none ${
        disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
      } ${className}`}
    >
      <md-switch
        ref={switchRef}
        id={id}
        selected={selected}
        disabled={disabled}
        icons={icons}
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      />

      {(label || sublabel) && (
        <div className="flex flex-col text-left">
          {label && (
            <span className="text-xs font-medium text-[var(--md-sys-color-on-surface)]">
              {label}
            </span>
          )}
          {sublabel && (
            <span className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
              {sublabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
