/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useId } from 'react';
import { M3Icon } from './M3Components';

export interface DropdownOption<T = string> {
  value: T;
  label: string;
  sublabel?: string;
  icon?: string;
  iconColor?: string;
  disabled?: boolean;
}

export interface M3DropdownProps<T = string> {
  options: DropdownOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
  placeholder?: string;
  icon?: string;
  iconColor?: string;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
  searchable?: boolean;
  size?: 'sm' | 'md';
}

/**
 * Material Design 3 Expressive In-UI Dropdown / Select.
 * Completely eliminates native OS <select> popups, offering customized dark theme
 * styling, spring animations, search filtering, and keyboard navigation.
 */
export function M3Dropdown<T = string>({
  options,
  value,
  onChange,
  label,
  placeholder = 'Select option...',
  icon,
  iconColor = 'text-[var(--md-sys-color-primary)]',
  disabled = false,
  className = '',
  menuClassName = '',
  searchable = false,
  size = 'md',
}: M3DropdownProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dropdownId = useId();

  const selectedOption = options.find((opt) => opt.value === value);

  // Filter options if searchable
  const filteredOptions = searchable && searchQuery.trim()
    ? options.filter(
        (opt) =>
          opt.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (opt.sublabel && opt.sublabel.toLowerCase().includes(searchQuery.toLowerCase()))
      )
    : options;

  // Click outside listener
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  // Focus search input on open
  useEffect(() => {
    if (isOpen && searchable && searchInputRef.current) {
      setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);
    }
  }, [isOpen, searchable]);

  // Reset search when closed
  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      setHighlightedIndex(-1);
    }
  }, [isOpen]);

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1 < filteredOptions.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filteredOptions.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
        const option = filteredOptions[highlightedIndex];
        if (!option.disabled) {
          onChange(option.value);
          setIsOpen(false);
        }
      }
    }
  };

  const isSmall = size === 'sm';

  return (
    <div
      ref={containerRef}
      onKeyDown={handleKeyDown}
      className={`relative inline-block text-left select-none ${className}`}
    >
      {label && (
        <label
          htmlFor={dropdownId}
          className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)] mb-1"
        >
          {label}
        </label>
      )}

      {/* Trigger Button */}
      <button
        id={dropdownId}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        className={`w-full flex items-center justify-between gap-2 rounded-2xl border bg-[var(--md-sys-color-surface-container-low)] text-left transition-all duration-200 cursor-pointer ${
          isSmall ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
        } ${
          isOpen
            ? 'border-[var(--md-sys-color-primary)] ring-2 ring-[var(--md-sys-color-primary)]/20 bg-[var(--md-sys-color-surface-container-high)]'
            : 'border-[var(--md-sys-color-outline-variant)] hover:border-[var(--md-sys-color-outline)] hover:bg-[var(--md-sys-color-surface-container)]'
        } ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-2 truncate">
          {(selectedOption?.icon || icon) && (
            <M3Icon
              name={selectedOption?.icon || icon || ''}
              size={isSmall ? 15 : 16}
              className={`shrink-0 ${selectedOption?.iconColor || iconColor}`}
            />
          )}
          <span
            className={`truncate font-medium ${
              selectedOption
                ? 'text-[var(--md-sys-color-on-surface)]'
                : 'text-[var(--md-sys-color-on-surface-variant)]'
            }`}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </div>

        <M3Icon
          name="expand_more"
          size={isSmall ? 15 : 17}
          className={`transition-transform duration-200 shrink-0 ${
            isOpen
              ? 'rotate-180 text-[var(--md-sys-color-primary)]'
              : 'text-[var(--md-sys-color-on-surface-variant)]'
          }`}
        />
      </button>

      {/* In-UI Dropdown Popover */}
      {isOpen && (
        <div
          className={`absolute left-0 mt-1.5 w-full min-w-[180px] max-w-[340px] z-50 rounded-[20px] bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] shadow-2xl p-1.5 m3-menu-spring ${menuClassName}`}
          style={{ maxHeight: '280px' }}
        >
          {/* Optional In-Menu Search Input */}
          {searchable && (
            <div className="p-1 mb-1 border-b border-[var(--md-sys-color-outline-variant)]/70">
              <div className="flex items-center gap-1.5 bg-[var(--md-sys-color-surface-container-lowest)] px-2.5 py-1.5 rounded-full border border-[var(--md-sys-color-outline-variant)] focus-within:border-[var(--md-sys-color-primary)]">
                <M3Icon name="search" size={14} className="text-[var(--md-sys-color-on-surface-variant)]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter options..."
                  className="w-full bg-transparent text-xs text-[var(--md-sys-color-on-surface)] placeholder-[var(--md-sys-color-on-surface-variant)]/70 focus:outline-none font-mono"
                  onClick={(e) => e.stopPropagation()}
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear filter"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSearchQuery('');
                    }}
                    className="text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] cursor-pointer"
                  >
                    <M3Icon name="close" size={13} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Options List */}
          <div
            ref={listRef}
            role="listbox"
            className="overflow-y-auto max-h-[200px] space-y-0.5 pr-0.5 no-scrollbar"
          >
            {filteredOptions.length === 0 ? (
              <div className="py-3 px-3 text-center text-xs text-[var(--md-sys-color-on-surface-variant)] italic">
                No matching options
              </div>
            ) : (
              filteredOptions.map((opt, index) => {
                const isSelected = opt.value === value;
                const isHighlighted = index === highlightedIndex;

                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onClick={() => {
                      if (!opt.disabled) {
                        onChange(opt.value);
                        setIsOpen(false);
                      }
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      opt.disabled
                        ? 'opacity-35 cursor-not-allowed'
                        : isSelected
                        ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                        : isHighlighted
                        ? 'bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface)]'
                        : 'text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      {opt.icon && (
                        <M3Icon
                          name={opt.icon}
                          size={15}
                          className={`shrink-0 ${
                            opt.iconColor ||
                            (isSelected
                              ? 'text-[var(--md-sys-color-on-secondary-container)]'
                              : 'text-[var(--md-sys-color-primary)]')
                          }`}
                        />
                      )}
                      <div className="flex flex-col truncate">
                        <span className="truncate">{opt.label}</span>
                        {opt.sublabel && (
                          <span className="text-[10px] text-[var(--md-sys-color-on-surface-variant)] font-normal truncate">
                            {opt.sublabel}
                          </span>
                        )}
                      </div>
                    </div>

                    {isSelected && (
                      <M3Icon
                        name="check"
                        size={15}
                        className="text-[var(--md-sys-color-primary)] shrink-0"
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
