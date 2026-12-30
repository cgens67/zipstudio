/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { M3Icon, M3IconButton, M3WavyLinearProgress, M3MorphLoader } from './M3Components';
import { M3Dropdown } from './M3Dropdown';
import { VFile } from '../utils/fileSystem';
import { FileDiff, GitBranch, GitCommit, GitHubRepo } from '../utils/gitService';
import { Translations, TRANSLATIONS } from '../utils/i18n';
import {
  executeShellCommandLine,
  formatPromptCwd,
  getAutocompleteSuggestions,
  ShellStashEntry,
  virtualDirExists,
} from '../utils/terminalShell';

const TERMINAL_HISTORY_STORAGE_KEY = 'zipstudio_terminal_history';
const TERMINAL_STASH_STORAGE_KEY = 'zipstudio_git_stashes';
const MAX_PERSISTED_HISTORY = 200;

function loadPersistedCommandHistory(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TERMINAL_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(-MAX_PERSISTED_HISTORY);
  } catch {
    return [];
  }
}

function savePersistedCommandHistory(entries: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      TERMINAL_HISTORY_STORAGE_KEY,
      JSON.stringify(entries.slice(-MAX_PERSISTED_HISTORY))
    );
  } catch {
    // ignore storage quota failures
  }
}

function loadPersistedStashes(): ShellStashEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TERMINAL_STASH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ShellStashEntry[]) : [];
  } catch {
    return [];
  }
}

function savePersistedStashes(entries: ShellStashEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TERMINAL_STASH_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage quota failures
  }
}

export interface ConsoleLogEntry {
  id: string;
  type: 'log' | 'warn' | 'error' | 'info';
  message: string;
  timestamp: number;
}

interface TerminalProps {
  files: Record<string, VFile>;
  baseFiles?: Record<string, VFile>;
  diffs?: FileDiff[];
  selectedRepo?: GitHubRepo | null;
  gitUser?: { name?: string; login?: string } | null;
  logs: ConsoleLogEntry[];
  gitLogs: string[];
  activeBranch: string;
  branches: GitBranch[];
  commits: GitCommit[];
  onClearLogs: () => void;
  onClearGitLogs: () => void;
  onClose: () => void;
  onRunGitCommand?: (cmd: string) => void;
  onGitReset?: (mode: 'soft' | 'mixed' | 'hard', count: number, forcePushRemote: boolean) => Promise<void>;
  onCommit?: (message: string) => Promise<void>;
  onDeleteFile?: (path: string) => void;
  onCleanBuild?: () => void;
  onApplyFilesFromTerminal?: (
    nextFiles: Record<string, VFile>,
    meta?: { deletedPaths?: string[]; openedFile?: string }
  ) => void;
  onOpenFile?: (path: string) => void;
  onSwitchBranch?: (branchName: string) => Promise<void>;
  onCreateBranch?: (branchName: string) => Promise<void>;
  onDeleteBranch?: (branchName: string) => Promise<void>;
  diffsCount?: number;
  softResetTarget?: GitCommit | null;
  t?: Translations;
  height?: number;
  onResizeStart?: (e: React.MouseEvent) => void;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onMinimize?: () => void;
  isMobile?: boolean;
}

export function Terminal({
  files,
  baseFiles = {},
  diffs = [],
  selectedRepo = null,
  gitUser = null,
  logs,
  gitLogs,
  activeBranch,
  branches,
  commits,
  onClearLogs,
  onClearGitLogs,
  onClose,
  onGitReset,
  onCommit,
  onDeleteFile,
  onCleanBuild,
  onApplyFilesFromTerminal,
  onOpenFile,
  onSwitchBranch,
  onCreateBranch,
  onDeleteBranch,
  softResetTarget = null,
  t = TRANSLATIONS.en,
  height = 220,
  onResizeStart,
  isMaximized = false,
  onToggleMaximize,
  onMinimize,
  isMobile = false,
}: TerminalProps) {
  const [activeTab, setActiveTab] = useState<'terminal' | 'console' | 'git' | 'problems'>('terminal');
  const [internalMaximized, setInternalMaximized] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'error' | 'warn' | 'log'>('all');

  // If parent controls maximize, use isMaximized, otherwise use internalMaximized
  const maximized = onToggleMaximize ? isMaximized : internalMaximized;
  const toggleMaximize = onToggleMaximize || (() => setInternalMaximized(!internalMaximized));

  // Interactive virtual terminal state
  const [cwd, setCwd] = useState('');
  const [prevCwd, setPrevCwd] = useState('');
  const [shellEnv, setShellEnv] = useState<Record<string, string>>({});
  const [stashes, setStashes] = useState<ShellStashEntry[]>(() => loadPersistedStashes());
  const [history, setHistory] = useState<string[]>([
    t.welcomeTerminal,
    t.typeHelp,
    `${t.connectedWorkspace} ${activeBranch}`,
  ]);
  const [inputVal, setInputVal] = useState('');
  const [commandHistory, setCommandHistory] = useState<string[]>(() => loadPersistedCommandHistory());
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isRunningCmd, setIsRunningCmd] = useState(false);
  const terminalBottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const draftInputRef = useRef<string>('');

  // Reset cwd safely if current directory disappears (e.g. repo switch or zip upload)
  useEffect(() => {
    if (cwd && !virtualDirExists(files, cwd)) {
      setCwd('');
    }
  }, [files, cwd]);

  useEffect(() => {
    terminalBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history, logs, gitLogs]);

  const executeCommand = async (rawCmd: string) => {
    const rawLines = rawCmd.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
    if (rawLines.length === 0) return;

    let updatedCmdHistory = [...commandHistory];
    for (const entry of rawLines) {
      if (updatedCmdHistory[updatedCmdHistory.length - 1] !== entry) {
        updatedCmdHistory.push(entry);
      }
    }
    updatedCmdHistory = updatedCmdHistory.slice(-MAX_PERSISTED_HISTORY);

    setCommandHistory(updatedCmdHistory);
    savePersistedCommandHistory(updatedCmdHistory);
    setHistoryIndex(-1);
    draftInputRef.current = '';
    setInputVal('');
    setIsRunningCmd(true);

    let runningCwd = cwd;
    let runningPrevCwd = prevCwd;
    let runningEnv = shellEnv;
    let workingFiles = { ...files };
    let runningStashes = stashes;
    let historyCleared = false;
    let cleared = false;
    const batchLines: string[] = [];

    try {
      for (const trimmed of rawLines) {
        if (trimmed.startsWith('#')) {
          batchLines.push(trimmed);
          continue;
        }

        const promptLabel = `zipstudio:${formatPromptCwd(runningCwd)} (${activeBranch})$`;
        batchLines.push(`${promptLabel} ${trimmed}`);

        const result = await executeShellCommandLine(trimmed, {
          files: workingFiles,
          baseFiles,
          cwd: runningCwd,
          prevCwd: runningPrevCwd,
          env: runningEnv,
          activeBranch,
          branches,
          commits,
          diffs,
          selectedRepo,
          softResetTarget,
          commandHistory: historyCleared ? [] : updatedCmdHistory,
          stashes: runningStashes,
          gitUser,
          onOpenFile,
          onSwitchBranch,
          onCreateBranch,
          onDeleteBranch,
          onGitReset,
          onCommit,
          onCleanBuild,
        });

        runningCwd = result.nextCwd;
        runningPrevCwd = result.nextPrevCwd;
        runningEnv = result.nextEnv;

        if (result.clearCommandHistoryRequested) {
          historyCleared = true;
          updatedCmdHistory = [];
          setCommandHistory([]);
          savePersistedCommandHistory([]);
        }

        if (result.stashesChanged) {
          runningStashes = result.nextStashes;
          setStashes(result.nextStashes);
          savePersistedStashes(result.nextStashes);
        }

        if (result.clearRequested) {
          cleared = true;
          batchLines.length = 0;
        }
        if (result.outputLines.length > 0) {
          batchLines.push(...result.outputLines);
        }

        if (result.filesChanged) {
          workingFiles = result.nextFiles;
          if (onApplyFilesFromTerminal) {
            onApplyFilesFromTerminal(result.nextFiles, {
              deletedPaths: result.deletedPaths,
              openedFile: result.openedFile,
            });
          } else if (onDeleteFile) {
            result.deletedPaths.forEach((p) => onDeleteFile(p));
          }
        } else if (result.openedFile && onOpenFile) {
          onOpenFile(result.openedFile);
        }
      }

      setCwd(runningCwd);
      setPrevCwd(runningPrevCwd);
      setShellEnv(runningEnv);

      if (cleared) {
        setHistory(batchLines);
      } else {
        setHistory((prev) => [...prev, ...batchLines]);
      }
    } catch (err: any) {
      setHistory((prev) => [...prev, ...batchLines, `fatal: ${err?.message || 'Shell execution error'}`]);
    } finally {
      setIsRunningCmd(false);
    }
  };

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isRunningCmd) {
      executeCommand(inputVal);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const { completedInput, candidates } = getAutocompleteSuggestions(inputVal, cwd, files);
      if (completedInput !== null) {
        setInputVal(completedInput);
      } else if (candidates.length > 1) {
        setHistory((prev) => [...prev, candidates.join('   ')]);
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setHistory([]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (commandHistory.length === 0) return;
      if (historyIndex === -1) {
        draftInputRef.current = inputVal;
      }
      const nextIndex = historyIndex + 1;
      if (nextIndex < commandHistory.length) {
        setHistoryIndex(nextIndex);
        setInputVal(commandHistory[commandHistory.length - 1 - nextIndex]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex > 0) {
        const nextIndex = historyIndex - 1;
        setHistoryIndex(nextIndex);
        setInputVal(commandHistory[commandHistory.length - 1 - nextIndex]);
      } else if (historyIndex === 0) {
        setHistoryIndex(-1);
        setInputVal(draftInputRef.current);
      }
    }
  };

  const filteredLogs = logs.filter((l) => {
    if (logFilter === 'all') return true;
    if (logFilter === 'error') return l.type === 'error';
    if (logFilter === 'warn') return l.type === 'warn';
    if (logFilter === 'log') return l.type === 'log' || l.type === 'info';
    return true;
  });

  return (
    <div
      style={isMobile ? undefined : { height: maximized ? '75vh' : `${height}px` }}
      className={`bg-[var(--md-sys-color-surface-container-low)] text-[var(--md-sys-color-on-surface)] flex flex-col select-none relative ${
        isMobile
          ? 'h-full w-full flex-1 min-h-0'
          : 'border-t border-[var(--md-sys-color-outline-variant)]/60 transition-[height] duration-150 shrink-0'
      }`}
    >
      {/* Mouse Drag Resize Handle on Top Edge (Desktop only) */}
      {!isMobile && onResizeStart && (
        <div
          onMouseDown={onResizeStart}
          title={t.resizeTerminal}
          className="absolute -top-1.5 inset-x-0 h-3 cursor-row-resize z-30 group flex items-center justify-center hover:bg-[var(--md-sys-color-primary)]/15 transition-colors"
        >
          <div className="w-16 h-1 rounded-full bg-[var(--md-sys-color-outline-variant)] group-hover:bg-[var(--md-sys-color-primary)] group-active:bg-[var(--md-sys-color-primary)] transition-colors" />
        </div>
      )}

      {/* Terminal Header Tabs Bar */}
      <div className="relative h-10 px-2.5 bg-[var(--md-sys-color-surface-container)] border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between text-xs shrink-0 overflow-x-auto no-scrollbar gap-2">
        <div className="flex items-center gap-1 h-full shrink-0 py-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('terminal')}
            className={`px-3 py-1 rounded-full font-medium flex items-center gap-1.5 cursor-pointer transition-all ${
              activeTab === 'terminal'
                ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70 hover:text-[var(--md-sys-color-on-surface)]'
            }`}
          >
            <M3Icon name="terminal" size={14} />
            <span>{t.terminal}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('console')}
            className={`px-3 py-1 rounded-full font-medium flex items-center gap-1.5 cursor-pointer transition-all relative ${
              activeTab === 'console'
                ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70 hover:text-[var(--md-sys-color-on-surface)]'
            }`}
          >
            <M3Icon name="dvr" size={14} />
            <span>{t.logs}</span>
            {logs.length > 0 && (
              <span className="min-w-[16px] h-4 px-1 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold text-[9px] flex items-center justify-center">
                {logs.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('git')}
            className={`px-3 py-1 rounded-full font-medium flex items-center gap-1.5 cursor-pointer transition-all ${
              activeTab === 'git'
                ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70 hover:text-[var(--md-sys-color-on-surface)]'
            }`}
          >
            <M3Icon name="commit" size={14} />
            <span>{t.gitOutput}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('problems')}
            className={`px-3 py-1 rounded-full font-medium flex items-center gap-1.5 cursor-pointer transition-all ${
              activeTab === 'problems'
                ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70 hover:text-[var(--md-sys-color-on-surface)]'
            }`}
          >
            <M3Icon name="error_outline" size={14} />
            <span>{t.diagnostics}</span>
          </button>
        </div>

        {/* Right Action Icons */}
        <div className="flex items-center gap-1">
          {activeTab === 'console' && (
            <div className="flex items-center gap-1.5 mr-2">
              <div className="w-32">
                <M3Dropdown<'all' | 'error' | 'warn' | 'log'>
                  size="sm"
                  value={logFilter}
                  onChange={(val) => setLogFilter(val)}
                  options={[
                    { value: 'all', label: t.allLogs, icon: 'list' },
                    { value: 'error', label: t.errorsOnly, icon: 'error', iconColor: 'text-[#ba1a1a] dark:text-[#f2b8b5]' },
                    { value: 'warn', label: t.warnings, icon: 'warning', iconColor: 'text-[#9a6700] dark:text-[#ffd54f]' },
                    { value: 'log', label: t.infoLogs, icon: 'info', iconColor: 'text-[#0b57d0] dark:text-[#a8c7fa]' },
                  ]}
                />
              </div>
              <M3IconButton
                size="sm"
                icon="block"
                label={t.clearLogs}
                onClick={onClearLogs}
              />
            </div>
          )}

          {activeTab === 'terminal' && (
            <M3IconButton
              size="sm"
              icon="delete_sweep"
              label={t.clearTerminal}
              onClick={() => setHistory([])}
            />
          )}

          {activeTab === 'git' && (
            <M3IconButton
              size="sm"
              icon="clear_all"
              label={t.clearGitLogs}
              onClick={onClearGitLogs}
            />
          )}

          {onMinimize && (
            <M3IconButton
              size="sm"
              icon="keyboard_arrow_down"
              label={t.minimizeTerminal}
              onClick={onMinimize}
            />
          )}

          <M3IconButton
            size="sm"
            icon={maximized ? 'collapse_content' : 'expand_content'}
            label={maximized ? t.restoreTerminal : t.maximizeTerminal}
            onClick={toggleMaximize}
          />

          <M3IconButton
            size="sm"
            icon="close"
            label={t.close}
            onClick={onClose}
          />
        </div>
      </div>

      {/* Wavy command-running indicator */}
      {isRunningCmd && (
        <div className="px-2.5 py-0.5 bg-[var(--md-sys-color-surface-container)]/70 border-b border-[var(--md-sys-color-outline-variant)]/40 shrink-0">
          <M3WavyLinearProgress label="Executing terminal command" height={12} />
        </div>
      )}

      {/* Tab Contents */}
      <div
        onClick={() => {
          if (activeTab === 'terminal' && typeof window !== 'undefined' && !window.getSelection()?.toString()) {
            inputRef.current?.focus();
          }
        }}
        className="flex-1 overflow-y-auto p-3 font-mono text-xs text-[var(--md-sys-color-on-surface)]"
      >
        {/* Terminal Tab */}
        {activeTab === 'terminal' && (
          <div className="space-y-1 select-text">
            {history.map((line, idx) => {
              const isPromptLine = line.startsWith('zipstudio:') || line.startsWith('$');
              const isDiffAdd = line.startsWith('+') && !line.startsWith('+++');
              const isDiffDel = line.startsWith('-') && !line.startsWith('---');
              return (
                <div
                  key={idx}
                  className={`whitespace-pre-wrap break-words leading-relaxed ${
                    isPromptLine
                      ? 'text-[#0b57d0] dark:text-[#a8c7fa] font-semibold'
                      : isDiffAdd
                      ? 'text-[#0a6640] dark:text-[#b4f3b7]'
                      : isDiffDel
                      ? 'text-[#ba1a1a] dark:text-[#ffb4ab]'
                      : 'text-[#44474e] dark:text-[#c4c6d0]'
                  }`}
                >
                  {line}
                </div>
              );
            })}
            {/* Quick Command Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-2 pb-1 select-none">
              {[
                'ls -la',
                'find . -maxdepth 2',
                'git status',
                'git diff',
                'git branch',
                'git stash list',
                'history',
                'help',
              ].map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    executeCommand(cmd);
                  }}
                  className="px-2.5 py-1 rounded-full bg-[#f0f2f8] dark:bg-[#2b2d30] hover:bg-[#e4e7ef] dark:hover:bg-[#383a3e] active:scale-95 text-[#0b57d0] dark:text-[#a8c7fa] text-[11px] font-mono border border-[#d8dae5] dark:border-[#43474e]/40 shrink-0 cursor-pointer transition-all shadow-xs"
                >
                  {cmd}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleCommandSubmit}
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 mt-1.5 bg-[var(--md-sys-color-surface-container-lowest)] rounded-2xl px-3 py-1.5 border border-[var(--md-sys-color-outline-variant)] focus-within:border-[var(--md-sys-color-primary)] select-none transition-colors"
            >
              {isRunningCmd && (
                <M3MorphLoader size={16} tone="primary" label="Command running" className="shrink-0" />
              )}
              <span className="text-[var(--md-sys-color-primary)] font-bold text-xs select-none shrink-0 max-w-[45%] truncate">
                zipstudio:{formatPromptCwd(cwd)} ({activeBranch})$
              </span>
              <input
                ref={inputRef}
                type="text"
                aria-label="Terminal command input"
                value={inputVal}
                onChange={(e) => {
                  if (historyIndex === -1) {
                    draftInputRef.current = e.target.value;
                  }
                  setInputVal(e.target.value);
                }}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData('text');
                  if (pasted && /[\r\n]/.test(pasted)) {
                    e.preventDefault();
                    if (!isRunningCmd) {
                      executeCommand(pasted);
                    }
                  }
                }}
                onKeyDown={handleKeyDown}
                placeholder={isRunningCmd ? 'Running...' : t.typeCommandPrompt}
                disabled={isRunningCmd}
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                className="flex-1 bg-transparent border-none text-[#191c20] dark:text-[#e2e2e6] focus:outline-none font-mono text-xs min-w-0"
              />
              {inputVal.trim() && (
                <button
                  type="submit"
                  disabled={isRunningCmd}
                  className="w-7 h-7 rounded-full bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#003062] flex items-center justify-center shrink-0 cursor-pointer active:scale-90 transition-transform shadow-xs"
                  title="Run command"
                >
                  <M3Icon name="arrow_forward" size={16} />
                </button>
              )}
            </form>
            <div ref={terminalBottomRef} />
          </div>
        )}

        {/* Preview Logs Tab */}
        {activeTab === 'console' && (
          <div className="space-y-1">
            {filteredLogs.length === 0 ? (
              <div className="text-[#74777f] dark:text-[#8e9199] italic">{t.noLogs}</div>
            ) : (
              filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className={`flex items-start gap-2 py-0.5 border-b border-[#d8dae5]/50 dark:border-[#43474e]/20 ${
                    log.type === 'error'
                      ? 'text-[#ba1a1a] dark:text-[#ff8585] bg-[#ffdad6]/20 dark:bg-[#690005]/15'
                      : log.type === 'warn'
                      ? 'text-[#7e5700] dark:text-[#ffd54f] bg-[#ffdf99]/20 dark:bg-[#ff8f00]/10'
                      : 'text-[#191c20] dark:text-[#c4c6d0]'
                  }`}
                >
                  <span className="text-[#74777f] dark:text-[#8e9199] text-[10px] shrink-0 font-mono">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                  <span className="font-bold shrink-0 text-[10px] uppercase">
                    [{log.type}]
                  </span>
                  <span className="whitespace-pre-wrap break-all flex-1">{log.message}</span>
                </div>
              ))
            )}
          </div>
        )}

        {/* Git Output Tab */}
        {activeTab === 'git' && (
          <div className="space-y-1 font-mono text-[11px]">
            {gitLogs.length === 0 ? (
              <div className="text-[#74777f] dark:text-[#8e9199] italic">{t.noGitLogs}</div>
            ) : (
              gitLogs.map((log, idx) => (
                <div key={idx} className="text-[#041e49] dark:text-[#a8c7fa] leading-relaxed">
                  {log}
                </div>
              ))
            )}
          </div>
        )}

        {/* Diagnostics Tab */}
        {activeTab === 'problems' && (
          <div className="space-y-2 text-xs">
            <div className="p-3 bg-[#e6f4ea] dark:bg-[#1e1f22] rounded-lg border border-[#a5d6a7] dark:border-[#43474e]/40 flex items-center gap-2 text-[#0a6640] dark:text-[#b4f3b7] font-semibold">
              <M3Icon name="verified" size={18} className="text-[#137333] dark:text-[#b4f3b7]" />
              <span>{t.noDiagnostics}</span>
            </div>
            <div className="text-[11px] text-[#44474e] dark:text-[#8e9199] space-y-1">
              <div>• HTML parser: Active</div>
              <div>• ES module loader: Ready</div>
              <div>• Sandboxed preview bridge: Online</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
