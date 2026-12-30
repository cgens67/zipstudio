/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo, useDeferredValue } from 'react';
import {
  VFile,
  getLanguageFromFile,
  getFileExtension,
  isFontExtension,
  isAudioExtension,
  isVideoExtension,
  isImageExtension,
  formatBytes,
} from '../utils/fileSystem';
import { M3Icon, M3IconButton, M3Badge, M3Button } from './M3Components';
import { explainCodeInPlainEnglish, CodeBlockExplanation } from '../utils/codeExplainer';
import { Translations, TRANSLATIONS, SupportedLanguage } from '../utils/i18n';
import { highlightCode } from '../utils/syntaxHighlighter';
import { computeDocumentLineMetrics, measureWrappedLineMetrics } from '../utils/editorMetrics';
import { FontSpecimenViewer, MediaPlayer, BinaryAssetViewer } from './BinaryFileViewers';
import { collabService, RemoteCursor, FileUpdateEvent } from '../utils/collabService';
import { computeFileDiff } from '../utils/gitService';
import { DiffViewer } from './DiffViewer';

interface EditorProps {
  openTabs: string[];
  activeFilePath: string;
  files: Record<string, VFile>;
  baseFiles?: Record<string, VFile>;
  diffMode?: boolean;
  onToggleDiffMode?: (enabled: boolean) => void;
  onRevertFile?: (path: string) => void;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onUpdateContent: (path: string, newContent: string) => void;
  onSaveFile?: (path: string) => void;
  onFindInFiles?: () => void;
  targetLine?: number;
  t?: Translations;
  currentLang?: SupportedLanguage;
  onMaximize?: () => void;
  isMaximized?: boolean;
  settings?: {
    fontSize?: number;
    wordWrap?: boolean;
    lineNumbers?: boolean;
    tabSize?: number;
    fontFamily?: string;
  };
}

export function Editor({
  openTabs,
  activeFilePath,
  files,
  baseFiles = {},
  diffMode = false,
  onToggleDiffMode,
  onRevertFile,
  onSelectTab,
  onCloseTab,
  onUpdateContent,
  onSaveFile,
  onFindInFiles,
  targetLine,
  t = TRANSLATIONS.en,
  currentLang = 'en',
  onMaximize,
  isMaximized,
  settings,
}: EditorProps) {
  const activeFile = files[activeFilePath];
  const baseFile = baseFiles[activeFilePath];
  const [content, setContent] = useState(activeFile?.isBinary ? '' : (activeFile?.content || ''));
  const deferredContent = useDeferredValue(content);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [plainEnglishMode, setPlainEnglishMode] = useState(false);
  const [diffViewStyle, setDiffViewStyle] = useState<'inline' | 'side-by-side'>('inline');
  const [fontSize, setFontSize] = useState(settings?.fontSize ?? 13);
  const [wordWrap, setWordWrap] = useState(settings?.wordWrap ?? false);
  const [syntaxHighlighting, setSyntaxHighlighting] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const scrollRafRef = useRef<number | null>(null);

  const showLineNumbers = settings?.lineNumbers !== false;
  const tabSize = settings?.tabSize ?? 2;
  const resolvedFontFamily =
    settings?.fontFamily ||
    "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

  useEffect(() => {
    if (settings?.fontSize) setFontSize(settings.fontSize);
  }, [settings?.fontSize]);

  useEffect(() => {
    if (settings?.wordWrap !== undefined) setWordWrap(settings.wordWrap);
  }, [settings?.wordWrap]);

  // Live Collaboration state & remote cursors
  const [remoteCursors, setRemoteCursors] = useState<RemoteCursor[]>([]);
  const [collabNotice, setCollabNotice] = useState<string | null>(null);
  const isRemoteUpdatingRef = useRef(false);

  // In-file search & replace state
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [isReplaceOpen, setIsReplaceOpen] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  const [matchWholeWord, setMatchWholeWord] = useState(false);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);

  const [stageWidth, setStageWidth] = useState<number>(600);
  const [viewportHeight, setViewportHeight] = useState<number>(650);
  const [fontsLoadedTick, setFontsLoadedTick] = useState(0);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => setFontsLoadedTick((n) => n + 1)).catch(() => {});
    }
  }, []);

  // Undo / Redo history state
  const historyRef = useRef<Record<string, { stack: string[]; pointer: number }>>({});
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const lineHeight = Math.round(fontSize * 1.55);

  // Track exact stage width and viewport height for wrap line numbers & virtualization
  useEffect(() => {
    const stageEl = stageRef.current;
    const scrollEl = scrollContainerRef.current;
    if (!stageEl && !scrollEl) return;

    const updateDimensions = () => {
      if (stageEl) {
        setStageWidth(stageEl.clientWidth);
      }
      if (scrollEl) {
        setViewportHeight(scrollEl.clientHeight || 650);
      }
    };
    updateDimensions();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateDimensions);
    if (stageEl) ro.observe(stageEl);
    if (scrollEl) ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [activeFilePath, activeFile?.isBinary, wordWrap, showLineNumbers]);

  // Measure precise monospace glyph advance width matching resolvedFontFamily & fontSize
  const charWidth = useMemo(() => {
    if (typeof document !== 'undefined') {
      try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.font = `400 ${fontSize}px ${resolvedFontFamily}`;
          const measured = ctx.measureText('MMMMMMMMMM').width / 10;
          if (measured > 0) return measured;
        }
      } catch {
        // fallback below
      }
    }
    return fontSize * 0.6;
  }, [fontSize, resolvedFontFamily, fontsLoadedTick]);

  const maxCols = useMemo(() => {
    if (!wordWrap || stageWidth <= 32 || charWidth <= 0) return 0;
    return Math.max(8, Math.floor((stageWidth - 24) / charWidth));
  }, [wordWrap, stageWidth, charWidth]);

  const displayFile = activeFile || (diffMode ? baseFile : undefined);

  // Accurate file language detection using full filename and extension
  const lang = displayFile ? getLanguageFromFile(displayFile.name) : 'plaintext';

  // Compute live FileDiff vs baseline for Diff Mode & Editor toolbar badge (deferred for smooth typing)
  const fileDiff = useMemo(() => {
    if (!activeFilePath) return null;
    if (!activeFile && !baseFile) return null;
    const origContent = baseFile ? baseFile.content : null;
    const currContent = activeFile
      ? activeFile.isBinary
        ? activeFile.content
        : deferredContent
      : null;
    if (origContent === currContent) return null;
    return computeFileDiff(activeFilePath, origContent, currContent);
  }, [activeFilePath, activeFile, baseFile, deferredContent]);

  const isDiffActive = Boolean(diffMode && fileDiff);

  // Syntax highlighted HTML generated via PrismJS (deferred so typing never blocks the main thread)
  const highlightedHtml = useMemo(() => {
    if (!deferredContent || activeFile?.isBinary || isDiffActive) return '';
    return highlightCode(deferredContent, lang);
  }, [deferredContent, lang, activeFile?.isBinary, isDiffActive]);

  // Compute matches for in-file search (deferred)
  const matches = useMemo(() => {
    if (!findQuery || !deferredContent || activeFile?.isBinary) return [];
    try {
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = matchWholeWord ? `\\b${escaped}\\b` : escaped;
      const flags = matchCase ? 'g' : 'gi';
      const regex = new RegExp(pattern, flags);
      const results: Array<{ start: number; end: number; line: number }> = [];
      let match: RegExpExecArray | null;
      while ((match = regex.exec(deferredContent)) !== null) {
        const line = deferredContent.substring(0, match.index).split('\n').length;
        results.push({
          start: match.index,
          end: match.index + match[0].length,
          line,
        });
        if (!regex.global) break;
      }
      return results;
    } catch {
      return [];
    }
  }, [findQuery, deferredContent, matchCase, matchWholeWord, activeFile?.isBinary]);

  // Adjust match index if matches count changes
  useEffect(() => {
    if (matches.length === 0) {
      setCurrentMatchIndex(0);
    } else if (currentMatchIndex >= matches.length) {
      setCurrentMatchIndex(0);
    }
  }, [matches, currentMatchIndex]);

  // Compute exact document wrapping metrics for synchronized line numbers and scroll jumps (deferred)
  const lineMetrics = useMemo(() => {
    if (activeFile?.isBinary || !deferredContent) {
      return { rowsPerLine: [1], topOffsets: [0], totalVisualRows: 1 };
    }
    if (wordWrap && stageWidth > 32) {
      // Measure real browser-rendered line heights for files <= 2500 lines (zero drift)
      const approxLineCount = deferredContent.split('\n').length;
      if (approxLineCount <= 2500) {
        const exact = measureWrappedLineMetrics(deferredContent, {
          stageWidth,
          paddingX: 24,
          fontFamily: resolvedFontFamily,
          fontSize,
          lineHeight,
          tabSize,
        });
        if (exact) return exact;
      }
    }
    return computeDocumentLineMetrics(deferredContent, wordWrap, maxCols, tabSize);
  }, [
    deferredContent,
    wordWrap,
    maxCols,
    tabSize,
    activeFile?.isBinary,
    stageWidth,
    resolvedFontFamily,
    fontSize,
    lineHeight,
    fontsLoadedTick,
  ]);

  // Navigate to a specific match and select it in the editor
  const goToMatch = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const boundedIndex = (index + matches.length) % matches.length;
      setCurrentMatchIndex(boundedIndex);
      const m = matches[boundedIndex];
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(m.start, m.end);

        const visualRow = lineMetrics.topOffsets[m.line - 1] ?? m.line - 1;
        const targetScroll = Math.max(0, (visualRow - 3) * lineHeight);
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = targetScroll;
        }
        setScrollTop(targetScroll);
        setCursorPos({ line: m.line, col: 1 });
      }
    },
    [matches, lineHeight, lineMetrics]
  );

  // Replace current match in file
  const handleReplaceCurrent = useCallback(() => {
    if (matches.length === 0 || !activeFilePath) return;
    const m = matches[currentMatchIndex];
    if (!m) return;
    const newVal = content.substring(0, m.start) + replaceQuery + content.substring(m.end);
    setContent(newVal);
    onUpdateContent(activeFilePath, newVal);

    // Record history
    if (!historyRef.current[activeFilePath]) {
      historyRef.current[activeFilePath] = { stack: [newVal], pointer: 0 };
    } else {
      const fileHist = historyRef.current[activeFilePath];
      fileHist.stack.push(newVal);
      fileHist.pointer = fileHist.stack.length - 1;
    }
  }, [matches, currentMatchIndex, content, replaceQuery, activeFilePath, onUpdateContent]);

  // Replace all occurrences in this file
  const handleReplaceAllInFile = useCallback(() => {
    if (!findQuery || !activeFilePath || matches.length === 0) return;
    try {
      const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = matchWholeWord ? `\\b${escaped}\\b` : escaped;
      const flags = matchCase ? 'g' : 'gi';
      const regex = new RegExp(pattern, flags);
      const newVal = content.replace(regex, replaceQuery);
      setContent(newVal);
      onUpdateContent(activeFilePath, newVal);

      if (!historyRef.current[activeFilePath]) {
        historyRef.current[activeFilePath] = { stack: [newVal], pointer: 0 };
      } else {
        const fileHist = historyRef.current[activeFilePath];
        fileHist.stack.push(newVal);
        fileHist.pointer = fileHist.stack.length - 1;
      }
    } catch (e) {
      console.warn('Replace all error', e);
    }
  }, [findQuery, replaceQuery, content, matchCase, matchWholeWord, matches.length, activeFilePath, onUpdateContent]);

  // Open in-file search bar
  const openFindBar = useCallback(() => {
    setShowFindBar(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }, 50);
  }, []);

  // Initialize or restore history when active file changes
  useEffect(() => {
    if (activeFile) {
      if (activeFile.isBinary) {
        setContent('');
        setCanUndo(false);
        setCanRedo(false);
      } else {
        setContent(activeFile.content);
        if (!historyRef.current[activeFilePath]) {
          historyRef.current[activeFilePath] = {
            stack: [activeFile.content],
            pointer: 0,
          };
        }
        const hist = historyRef.current[activeFilePath];
        setCanUndo(hist ? hist.pointer > 0 : false);
        setCanRedo(hist ? hist.pointer < hist.stack.length - 1 : false);
      }
    }
  }, [activeFilePath, activeFile]);

  // Reset scroll & cursor cleanly when switching between files (unless jumping to targetLine)
  useEffect(() => {
    if (targetLine) return;
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
      scrollContainerRef.current.scrollLeft = 0;
    }
    if (textareaRef.current) {
      textareaRef.current.scrollTop = 0;
      textareaRef.current.scrollLeft = 0;
    }
    setScrollTop(0);
    setCursorPos({ line: 1, col: 1 });
  }, [activeFilePath, targetLine]);

  // Real-Time Live Collaboration: remote edits & remote cursors
  useEffect(() => {
    const unsubCursors = collabService.onCursors((allCursors) => {
      const myId = collabService.getProfile().id;
      const fileCursors = allCursors.filter(
        (c) => c.filePath === activeFilePath && c.peerId !== myId
      );
      setRemoteCursors(fileCursors);
    });

    const unsubFile = collabService.onFileUpdate((event: FileUpdateEvent) => {
      if (event.filePath === activeFilePath) {
        const myId = collabService.getProfile().id;
        if (event.senderId !== myId) {
          isRemoteUpdatingRef.current = true;
          setContent(event.content);
          onUpdateContent(event.filePath, event.content);
          setTimeout(() => {
            isRemoteUpdatingRef.current = false;
          }, 80);

          if (event.isConflictResolved) {
            setCollabNotice(event.conflictNote || 'Simultaneous edits reconciled by server');
          } else {
            setCollabNotice(`${event.senderName} edited this file`);
          }
          setTimeout(() => setCollabNotice(null), 3000);
        }
      }
    });

    return () => {
      unsubCursors();
      unsubFile();
    };
  }, [activeFilePath, onUpdateContent]);

  // Record history snapshot (debounced)
  const recordHistory = useCallback(
    (newVal: string) => {
      if (!activeFilePath) return;
      const fileHist = historyRef.current[activeFilePath] || { stack: [], pointer: -1 };
      const current = fileHist.stack[fileHist.pointer];
      if (current === newVal) return;

      const newStack = fileHist.stack.slice(0, fileHist.pointer + 1);
      if (newStack.length > 50) newStack.shift();
      newStack.push(newVal);

      const newPointer = newStack.length - 1;
      historyRef.current[activeFilePath] = {
        stack: newStack,
        pointer: newPointer,
      };
      setCanUndo(newPointer > 0);
      setCanRedo(false);
    },
    [activeFilePath]
  );

  // Undo action
  const handleUndo = useCallback(() => {
    if (!activeFilePath) return;
    const hist = historyRef.current[activeFilePath];
    if (hist && hist.pointer > 0) {
      hist.pointer -= 1;
      const prevVal = hist.stack[hist.pointer];
      setContent(prevVal);
      onUpdateContent(activeFilePath, prevVal);
      setCanUndo(hist.pointer > 0);
      setCanRedo(hist.pointer < hist.stack.length - 1);
    }
  }, [activeFilePath, onUpdateContent]);

  // Redo action
  const handleRedo = useCallback(() => {
    if (!activeFilePath) return;
    const hist = historyRef.current[activeFilePath];
    if (hist && hist.pointer < hist.stack.length - 1) {
      hist.pointer += 1;
      const nextVal = hist.stack[hist.pointer];
      setContent(nextVal);
      onUpdateContent(activeFilePath, nextVal);
      setCanUndo(hist.pointer > 0);
      setCanRedo(hist.pointer < hist.stack.length - 1);
    }
  }, [activeFilePath, onUpdateContent]);

  // Delete current line action
  const handleDeleteLine = useCallback(() => {
    if (!textareaRef.current || !activeFilePath) return;
    const text = textareaRef.current.value;
    const selStart = textareaRef.current.selectionStart;

    const lastNewlineBefore = text.lastIndexOf('\n', selStart - 1);
    const lineStart = lastNewlineBefore === -1 ? 0 : lastNewlineBefore + 1;

    const nextNewline = text.indexOf('\n', selStart);
    const lineEnd = nextNewline === -1 ? text.length : nextNewline + 1;

    const newVal = text.substring(0, lineStart) + text.substring(lineEnd);
    setContent(newVal);
    onUpdateContent(activeFilePath, newVal);
    recordHistory(newVal);

    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.selectionStart = textareaRef.current.selectionEnd = Math.min(lineStart, newVal.length);
        handleSelection();
      }
    }, 0);
  }, [activeFilePath, onUpdateContent, recordHistory]);

  // Scroll shared viewport cleanly when jumping to targetLine
  useEffect(() => {
    if (targetLine && textareaRef.current && activeFile && !activeFile.isBinary) {
      const lines = activeFile.content.split('\n');
      let charPos = 0;
      for (let i = 0; i < Math.min(targetLine - 1, lines.length); i++) {
        charPos += lines[i].length + 1;
      }
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(charPos, charPos + (lines[targetLine - 1]?.length || 0));
      const visualRow = lineMetrics.topOffsets[targetLine - 1] ?? targetLine - 1;
      const scrollPos = Math.max(0, (visualRow - 3) * lineHeight);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = scrollPos;
      }
      setScrollTop(scrollPos);
      setCursorPos({ line: targetLine, col: 1 });
    }
  }, [targetLine, activeFilePath, activeFile, lineHeight, lineMetrics]);

  const updateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const collabTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (updateTimerRef.current) clearTimeout(updateTimerRef.current);
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      if (collabTimerRef.current) clearTimeout(collabTimerRef.current);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setContent(val);
    if (activeFilePath) {
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
      historyTimerRef.current = setTimeout(() => {
        recordHistory(val);
      }, 300);

      if (updateTimerRef.current) clearTimeout(updateTimerRef.current);
      updateTimerRef.current = setTimeout(() => {
        onUpdateContent(activeFilePath, val);
      }, 200);

      // Debounced real-time edit broadcast to avoid serializing full file per keypress
      if (!isRemoteUpdatingRef.current && !activeFile?.isBinary) {
        if (collabTimerRef.current) clearTimeout(collabTimerRef.current);
        collabTimerRef.current = setTimeout(() => {
          collabService.sendFileEdit(activeFilePath, val);
        }, 250);
      }
    }
  };

  const handleSelection = () => {
    if (!textareaRef.current) return;
    const text = textareaRef.current.value;
    const selStart = textareaRef.current.selectionStart;
    const selEnd = textareaRef.current.selectionEnd;
    const lines = text.substring(0, selStart).split('\n');
    const line = lines.length;
    const col = lines[lines.length - 1].length + 1;
    setCursorPos({ line, col });

    // Real-time cursor position broadcast to peers
    if (activeFilePath && !activeFile?.isBinary) {
      collabService.sendCursorMove(activeFilePath, line, col, undefined, undefined, {
        start: selStart,
        end: selEnd,
      });
    }
  };

  const jumpToLineIndex = (index: number) => {
    if (!textareaRef.current) return;
    const lines = content.split('\n');
    let charPos = 0;
    for (let j = 0; j < index; j++) {
      charPos += lines[j].length + 1;
    }
    textareaRef.current.focus();
    textareaRef.current.setSelectionRange(charPos, charPos + (lines[index]?.length || 0));
    setCursorPos({ line: index + 1, col: 1 });
  };

  const lineCount = lineMetrics.rowsPerLine.length;

  // Binary search on topOffsets so even wrapped files virtualize cleanly
  const { startLineIndex, endLineIndex } = useMemo(() => {
    const topVisualRow = Math.max(0, Math.floor(scrollTop / lineHeight) - 8);
    const bottomVisualRow = topVisualRow + Math.ceil(viewportHeight / lineHeight) + 20;
    const offsets = lineMetrics.topOffsets;

    let lo = 0;
    let hi = offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (offsets[mid] <= topVisualRow) lo = mid;
      else hi = mid - 1;
    }
    const startIdx = Math.max(0, lo);

    let endIdx = startIdx;
    while (endIdx < offsets.length && offsets[endIdx] <= bottomVisualRow) {
      endIdx++;
    }
    return {
      startLineIndex: startIdx,
      endLineIndex: Math.min(offsets.length, Math.max(startIdx + 1, endIdx)),
    };
  }, [scrollTop, lineHeight, viewportHeight, lineMetrics.topOffsets]);

  const visibleLineNumbers = useMemo(() => {
    const list: number[] = [];
    for (let i = startLineIndex; i < endLineIndex; i++) {
      list.push(i + 1);
    }
    return list;
  }, [startLineIndex, endLineIndex]);

  const topGutterSpacerHeight = (lineMetrics.topOffsets[startLineIndex] ?? 0) * lineHeight;
  const endOffsetRows =
    endLineIndex < lineCount
      ? lineMetrics.topOffsets[endLineIndex]
      : lineMetrics.totalVisualRows;
  const bottomGutterSpacerHeight = Math.max(
    0,
    (lineMetrics.totalVisualRows - endOffsetRows) * lineHeight
  );

  // Trilingual plain language explanation (only computed if plainEnglishMode is open)
  const explanation = useMemo(() => {
    if (!plainEnglishMode || !activeFile || activeFile.isBinary) return null;
    return explainCodeInPlainEnglish(activeFile.name, deferredContent, currentLang);
  }, [plainEnglishMode, activeFile?.name, activeFile?.isBinary, deferredContent, currentLang]);

  if (!displayFile) {
    return (
      <div className="flex-1 h-full bg-[var(--md-sys-color-surface-container-lowest)] flex flex-col items-center justify-center text-[var(--md-sys-color-on-surface-variant)] p-8">
        <div className="w-16 h-16 rounded-[24px] bg-[var(--md-sys-color-primary-container)]/50 text-[var(--md-sys-color-primary)] flex items-center justify-center mb-4">
          <M3Icon name="code" size={36} />
        </div>
        <h3 className="text-base font-semibold text-[var(--md-sys-color-on-surface)] mb-1">{t.noFileOpen}</h3>
        <p className="text-xs max-w-sm text-center">{t.noFileOpenDesc}</p>
      </div>
    );
  }

  return (
    <div className="flex-1 h-full bg-[var(--md-sys-color-surface-container-lowest)] flex flex-col overflow-hidden select-none">
      {/* Tabs Bar */}
      <div className="h-10 bg-[var(--md-sys-color-surface-container)] border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center overflow-x-auto no-scrollbar shrink-0 px-1.5 gap-1">
        {openTabs.map((path) => {
          const liveFile = files[path];
          const deletedBaseFile = !liveFile ? baseFiles[path] : undefined;
          const tabFile = liveFile || deletedBaseFile;
          if (!tabFile) return null;
          const isActive = path === activeFilePath;
          return (
            <div
              key={path}
              onClick={() => onSelectTab(path)}
              className={`h-8 px-3 rounded-full flex items-center gap-2 text-xs cursor-pointer select-none group transition-all shrink-0 ${
                isActive
                  ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold shadow-xs'
                  : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70 hover:text-[var(--md-sys-color-on-surface)]'
              }`}
            >
              <M3Icon
                name={tabFile.isBinary ? 'image' : deletedBaseFile ? 'delete_outline' : 'description'}
                size={14}
                className={deletedBaseFile ? 'text-[var(--md-sys-color-error)]' : isActive ? 'text-[var(--md-sys-color-on-secondary-container)]' : 'text-[var(--md-sys-color-on-surface-variant)]'}
              />
              <span
                className={`truncate max-w-[140px] font-mono text-[11px] ${
                  deletedBaseFile ? 'line-through opacity-80' : ''
                }`}
              >
                {tabFile.name}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(path);
                }}
                className="w-4 h-4 rounded-full flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-[var(--md-sys-color-on-surface)]/12 text-xs cursor-pointer"
                title={t.close}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>

      {/* Editor Controls & Hotkeys Bar */}
      <div className="min-h-10 py-1.5 sm:py-0 sm:h-10 px-2.5 sm:px-3 bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/50 flex flex-wrap sm:flex-nowrap items-center justify-between text-xs shrink-0 gap-x-2 gap-y-1.5">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
          <span
            className="text-[var(--md-sys-color-primary)] font-mono font-semibold truncate min-w-0"
            title={displayFile.path}
          >
            {displayFile.path}
          </span>
          <M3Badge variant="secondary" className="shrink-0">
            {lang.toUpperCase()}
          </M3Badge>
          {displayFile.isBinary ? (
            <span className="text-[var(--md-sys-color-on-surface-variant)] text-[11px] shrink-0 font-mono">
              {formatBytes(displayFile.size)}
            </span>
          ) : (
            <span className="text-[var(--md-sys-color-on-surface-variant)] text-[11px] shrink-0 font-mono">
              {lineCount} {t.linesLabel}
            </span>
          )}

          {/* Live Collaborators in this file */}
          {remoteCursors.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--md-sys-color-surface-container-highest)] border border-[var(--md-sys-color-outline-variant)] shrink-0">
              <div className="flex -space-x-1.5 overflow-hidden">
                {remoteCursors.map((c) => (
                  <div
                    key={c.peerId}
                    style={{ backgroundColor: c.color }}
                    title={`${c.name} (Line ${c.line})`}
                    className="no-morph w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold text-[#001d3d] ring-1 ring-[var(--md-sys-color-surface)]"
                  >
                    {c.name.charAt(0).toUpperCase()}
                  </div>
                ))}
              </div>
              <span className="text-[10px] text-[var(--md-sys-color-primary)] font-mono font-medium">
                {remoteCursors.length} {remoteCursors.length === 1 ? 'co-editor' : 'co-editors'}
              </span>
            </div>
          )}

          {/* Conflict resolution / real-time sync notification */}
          {collabNotice && (
            <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--md-sys-color-primary-container)] border border-[var(--md-sys-color-primary)]/30 text-[var(--md-sys-color-on-primary-container)] text-[10px] font-medium shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#146c2e] dark:bg-[#3ddc84]" />
              <span>{collabNotice}</span>
            </div>
          )}
        </div>

        <div
          className={`flex items-center gap-1 shrink-0 ${
            displayFile.isBinary
              ? ''
              : 'w-full sm:w-auto justify-between sm:justify-end overflow-x-auto no-scrollbar'
          }`}
        >
          {!displayFile.isBinary && (
            <>
              {/* Undo / Redo */}
              <M3IconButton
                size="sm"
                icon="undo"
                label={t.undo}
                disabled={!canUndo}
                onClick={handleUndo}
              />
              <M3IconButton
                size="sm"
                icon="redo"
                label={t.redo}
                disabled={!canRedo}
                onClick={handleRedo}
              />
              <M3IconButton size="sm" icon="content_cut" label={t.deleteLine} onClick={handleDeleteLine} />
            </>
          )}

          {/* Diff Mode Toggle (shown whenever active file has working-tree changes) */}
          {fileDiff && onToggleDiffMode && (
            <button
              type="button"
              onClick={() => onToggleDiffMode(!isDiffActive)}
              aria-pressed={isDiffActive}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer shrink-0 ${
                isDiffActive
                  ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-semibold shadow-xs'
                  : 'bg-[#fef3c7] text-[#78350f] border border-[#d97706]/30 hover:bg-[#fde68a] dark:bg-[var(--md-sys-color-surface-container-highest)] dark:text-[#ffd54f] dark:border-[#ffd54f]/30 dark:hover:text-white'
              }`}
              title={isDiffActive ? 'Exit Diff Mode and edit code' : 'View Diff against baseline'}
            >
              <M3Icon name="difference" size={13} />
              <span>{t.diff || 'Diff'}</span>
            </button>
          )}

          {!displayFile.isBinary && (
            <>
              {/* In-File Search Button (Does NOT open global Search in Code!) */}
              <M3IconButton
                size="sm"
                icon="search"
                label={`${t.findInFile} (Ctrl+F)`}
                variant={showFindBar ? 'filled' : 'standard'}
                disabled={isDiffActive}
                onClick={() => {
                  if (showFindBar) {
                    setShowFindBar(false);
                  } else {
                    openFindBar();
                  }
                }}
              />

              <div className="w-[1px] h-3.5 bg-[#43474e]/50 mx-0.5 shrink-0" />

              {/* Syntax Highlighting Toggle */}
              <button
                type="button"
                onClick={() => setSyntaxHighlighting(!syntaxHighlighting)}
                aria-label={t.syntaxHighlighting}
                aria-pressed={syntaxHighlighting}
                className={`px-2 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer shrink-0 ${
                  syntaxHighlighting
                    ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-semibold'
                    : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                }`}
                title={t.syntaxHighlighting}
              >
                <M3Icon name="palette" size={14} />
                <span className="hidden 2xl:inline">{t.syntaxHighlighting}</span>
              </button>

              {/* Plain English Mode Toggle (Trilingual) */}
              <button
                type="button"
                onClick={() => setPlainEnglishMode(!plainEnglishMode)}
                aria-label={t.plainEnglish}
                aria-pressed={plainEnglishMode}
                className={`px-2 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 transition-all cursor-pointer shrink-0 ${
                  plainEnglishMode
                    ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-semibold'
                    : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                }`}
                title={t.plainEnglishDesc}
              >
                <M3Icon name="translate" size={14} />
                <span className="hidden 2xl:inline">{t.plainEnglish}</span>
              </button>

              {/* Font Size controls */}
              <M3IconButton
                size="sm"
                icon="remove"
                label={t.decreaseFont}
                onClick={() => setFontSize(Math.max(11, fontSize - 1))}
              />
              <span className="text-[11px] text-[#8e9199] w-4 text-center font-mono shrink-0">{fontSize}</span>
              <M3IconButton
                size="sm"
                icon="add"
                label={t.increaseFont}
                onClick={() => setFontSize(Math.min(22, fontSize + 1))}
              />

              {/* Word Wrap Toggle */}
              <M3IconButton
                size="sm"
                icon={wordWrap ? 'wrap_text' : 'format_align_left'}
                label={t.toggleWordWrap}
                onClick={() => setWordWrap(!wordWrap)}
              />
            </>
          )}

          {/* Maximize / Restore Editor Button */}
          {onMaximize && (
            <M3IconButton
              size="sm"
              icon={isMaximized ? 'collapse_content' : 'fullscreen'}
              label={isMaximized ? t.restore : t.maximizeEditor}
              onClick={onMaximize}
            />
          )}
        </div>
      </div>

      {/* Trilingual Plain Language Explanation Banner */}
      {plainEnglishMode && explanation && (
        <div className="bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)] p-3.5 animate-fadeIn shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span className="px-2 py-0.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0">
                  <M3Icon name="psychology" size={14} />
                  {t.plainEnglish}
                </span>
                <h4 className="text-xs font-bold text-[var(--md-sys-color-on-surface)]">
                  {explanation.title}
                </h4>
              </div>
              <p className="text-xs text-[var(--md-sys-color-primary)] italic mb-2 leading-relaxed">
                &ldquo;{explanation.simpleAnalogy}&rdquo;
              </p>
              <p className="text-xs text-[var(--md-sys-color-on-surface)]/90 mb-2 leading-relaxed">
                {explanation.whatItDoes}
              </p>
              <ul className="space-y-1 text-xs text-[var(--md-sys-color-on-surface-variant)]">
                {explanation.details.map((d, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <M3Icon name="check_circle" size={14} className="text-[var(--md-sys-color-primary)] shrink-0 mt-0.5" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>
            <M3IconButton
              size="sm"
              icon="close"
              label={t.close}
              onClick={() => setPlainEnglishMode(false)}
            />
          </div>
        </div>
      )}

      {/* Editor Body */}
      <div className="flex-1 flex overflow-hidden relative">
        {isDiffActive && fileDiff ? (
          <DiffViewer
            diff={fileDiff}
            hasWorkingFile={Boolean(activeFile)}
            viewStyle={diffViewStyle}
            onChangeViewStyle={setDiffViewStyle}
            onExitDiffMode={onToggleDiffMode ? () => onToggleDiffMode(false) : undefined}
            onRevertFile={(path) => onRevertFile?.(path)}
            fontSize={fontSize}
            fontFamily={resolvedFontFamily}
            t={t}
          />
        ) : activeFile?.isBinary ? (
          (() => {
            const ext = getFileExtension(activeFile.name).toLowerCase();
            if (isFontExtension(ext)) {
              return <FontSpecimenViewer file={activeFile} t={t} />;
            }
            if (isAudioExtension(ext) || isVideoExtension(ext)) {
              return <MediaPlayer file={activeFile} t={t} />;
            }
            if (activeFile.content.startsWith('data:image/') || isImageExtension(ext)) {
              return (
                <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 bg-[#121316] overflow-y-auto">
                  <div className="w-full max-w-md border border-[#43474e] rounded-2xl p-2 bg-[#1e1f22] shadow-2xl">
                    <img
                      src={activeFile.content}
                      alt={activeFile.name}
                      className="max-h-[45vh] max-w-full w-auto mx-auto object-contain rounded-xl"
                    />
                  </div>
                  <p className="text-xs text-[#8e9199] mt-3 font-mono text-center break-all max-w-full px-2">
                    {activeFile.name} ({formatBytes(activeFile.size)})
                  </p>
                </div>
              );
            }
            return <BinaryAssetViewer file={activeFile} t={t} />;
          })()
        ) : (
          <div className="editor-viewport flex-1 flex overflow-hidden relative bg-[#121316]">
            {/* Single Unified Scroll Container locking Gutter, <pre>, and <textarea> */}
            <div
              ref={scrollContainerRef}
              onScroll={(e) => {
                const nextTop = e.currentTarget.scrollTop;
                if (scrollRafRef.current !== null) return;
                scrollRafRef.current = requestAnimationFrame(() => {
                  scrollRafRef.current = null;
                  setScrollTop(nextTop);
                });
              }}
              className="flex-1 w-full h-full min-h-0 overflow-auto relative"
            >
              {/* Inner auto-height flex row so tall documents are NEVER clamped to viewport height */}
              <div
                className={`flex items-stretch min-h-full ${
                  wordWrap ? 'w-full min-w-0' : 'min-w-full w-max'
                }`}
              >
                {/* Synchronized Sticky Line Numbers Gutter */}
                {showLineNumbers && (
                  <div
                    title={t.jumpToLine}
                    className="editor-gutter sticky left-0 z-20 w-12 bg-[#18191c] border-r border-[#43474e]/30 select-none shrink-0 cursor-default py-3 pr-2 text-right"
                    style={{
                      fontSize: `${fontSize}px`,
                      lineHeight: `${lineHeight}px`,
                      fontFamily: resolvedFontFamily,
                      minHeight: `${lineMetrics.totalVisualRows * lineHeight + 24}px`,
                    }}
                  >
                    <div
                      style={{
                        paddingTop: `${topGutterSpacerHeight}px`,
                        paddingBottom: `${bottomGutterSpacerHeight}px`,
                      }}
                    >
                      {visibleLineNumbers.map((lineNum) => {
                        const isCurrentLine = lineNum === cursorPos.line;
                        const rows = lineMetrics.rowsPerLine[lineNum - 1] ?? 1;
                        return (
                          <div
                            key={lineNum}
                            onClick={() => jumpToLineIndex(lineNum - 1)}
                            style={{
                              height: `${rows * lineHeight}px`,
                              lineHeight: `${lineHeight}px`,
                            }}
                            className={`transition-colors cursor-pointer rounded-xs px-1 hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-on-surface)]/10 ${
                              isCurrentLine
                                ? 'text-[var(--md-sys-color-primary)] font-bold bg-[var(--md-sys-color-primary-container)]/60'
                                : 'text-[#6e7179]'
                            }`}
                          >
                            {lineNum}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Document-Sized Stage: <pre> drives full document dimensions; <textarea> overlays 1:1 */}
                <div
                  ref={stageRef}
                  className={`editor-code-container relative flex-1 min-h-full bg-[#121316] ${
                    wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max'
                  }`}
                >
                  {/* Syntax Highlighted Code Layer underneath (sizes the stage to full document height) */}
                  <pre
                    ref={highlightRef}
                    aria-hidden="true"
                    style={{
                      minWidth: 0,
                      width: '100%',
                      fontSize: `${fontSize}px`,
                      lineHeight: `${lineHeight}px`,
                      tabSize,
                      fontFamily: resolvedFontFamily,
                      whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                      overflowWrap: wordWrap ? 'break-word' : 'normal',
                      wordBreak: 'normal',
                      visibility: syntaxHighlighting ? 'visible' : 'hidden',
                    }}
                    className="editor-pre pointer-events-none py-3 px-3 m-0 border-none select-none"
                    dangerouslySetInnerHTML={{
                      __html:
                        (content.endsWith('\n')
                          ? highlightedHtml + '\u200b'
                          : highlightedHtml) || '\u200b',
                    }}
                  />

                  {/* Editable Textarea locked 1:1 over entire document stage */}
                  <textarea
                    ref={textareaRef}
                    value={content}
                    onChange={handleChange}
                    onKeyUp={handleSelection}
                    onClick={handleSelection}
                    onSelect={handleSelection}
                    onScroll={(e) => {
                      const ta = e.currentTarget;
                      if (ta.scrollTop !== 0 || ta.scrollLeft !== 0) {
                        if (scrollContainerRef.current) {
                          scrollContainerRef.current.scrollTop += ta.scrollTop;
                          scrollContainerRef.current.scrollLeft += ta.scrollLeft;
                        }
                        ta.scrollTop = 0;
                        ta.scrollLeft = 0;
                      }
                    }}
                    onKeyDown={(e) => {
                      // Tab indentation
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        const start = e.currentTarget.selectionStart;
                        const end = e.currentTarget.selectionEnd;
                        const val = e.currentTarget.value;
                        const tabSpaces = ' '.repeat(tabSize);
                        const newVal = val.substring(0, start) + tabSpaces + val.substring(end);
                        setContent(newVal);
                        if (activeFilePath) onUpdateContent(activeFilePath, newVal);
                        recordHistory(newVal);
                        setTimeout(() => {
                          if (textareaRef.current) {
                            textareaRef.current.selectionStart = textareaRef.current.selectionEnd = start + tabSize;
                          }
                        }, 0);
                      }
                      // In-File Find (Ctrl+F / Cmd+F)
                      else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F') && !e.shiftKey) {
                        e.preventDefault();
                        openFindBar();
                      }
                      // Find in Files / Workspace Search (Ctrl+Shift+F / Cmd+Shift+F)
                      else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
                        e.preventDefault();
                        if (onFindInFiles) onFindInFiles();
                      }
                      // Save hotkey (Ctrl+S / Cmd+S)
                      else if ((e.ctrlKey || e.metaKey) && e.key === 's') {
                        e.preventDefault();
                        if (onSaveFile && activeFilePath) {
                          onSaveFile(activeFilePath);
                        }
                      }
                      // Delete Line (Ctrl+Shift+K / Cmd+Shift+K or Ctrl+D)
                      else if (
                        ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) ||
                        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'k' || e.key === 'K'))
                      ) {
                        e.preventDefault();
                        handleDeleteLine();
                      }
                      // Undo (Ctrl+Z / Cmd+Z without Shift)
                      else if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
                        e.preventDefault();
                        handleUndo();
                      }
                      // Redo (Ctrl+Y or Ctrl+Shift+Z)
                      else if (
                        ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) ||
                        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z'))
                      ) {
                        e.preventDefault();
                        handleRedo();
                      }
                    }}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    wrap={wordWrap ? 'soft' : 'off'}
                    className={`editor-textarea absolute inset-0 w-full h-full bg-transparent py-3 px-3 m-0 resize-none focus:outline-none border-none overflow-hidden z-10 ${
                      syntaxHighlighting
                        ? 'has-highlight text-transparent caret-white'
                        : 'text-[#e2e2e6] caret-[#a8c7fa] selection:bg-[#a8c7fa]/30'
                    }`}
                    style={{
                      backgroundColor: 'transparent',
                      color: syntaxHighlighting ? 'transparent' : undefined,
                      WebkitTextFillColor: syntaxHighlighting ? 'transparent' : undefined,
                      fontSize: `${fontSize}px`,
                      lineHeight: `${lineHeight}px`,
                      tabSize,
                      fontFamily: resolvedFontFamily,
                      whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                      overflowWrap: wordWrap ? 'break-word' : 'normal',
                      wordBreak: 'normal',
                    }}
                  />

                  {/* Live Collaborative Remote Cursors Overlay */}
                  <div className="absolute inset-0 pointer-events-none overflow-hidden z-20">
                    {remoteCursors.map((c) => {
                      const visualRow = lineMetrics.topOffsets[c.line - 1] ?? c.line - 1;
                      const topPos = visualRow * lineHeight + 12;
                      const leftPos = Math.max(12, (c.col - 1) * charWidth + 12);

                      if (
                        topPos < scrollTop - 40 ||
                        topPos > scrollTop + viewportHeight + 100
                      ) {
                        return null;
                      }

                      return (
                        <div
                          key={c.peerId}
                          style={{
                            transform: `translate3d(${leftPos}px, ${topPos}px, 0)`,
                            transition: 'transform 0.05s ease-out',
                          }}
                          className="absolute top-0 left-0 flex flex-col pointer-events-none will-change-transform z-30 select-none"
                        >
                          {/* Name Badge */}
                          <div
                            style={{ backgroundColor: c.color }}
                            className="px-1.5 py-0.2 rounded text-[10px] font-bold text-[#001d3d] shadow-lg flex items-center gap-1 w-max -translate-y-4"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#001d3d] animate-pulse" />
                            <span>{c.name}</span>
                          </div>

                          {/* Blinking Caret */}
                          <div
                            style={{
                              backgroundColor: c.color,
                              height: `${lineHeight}px`,
                              boxShadow: `0 0 6px ${c.color}`,
                            }}
                            className="w-[2px] rounded-full animate-pulse"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Floating Material 3 In-File Search Bar (pinned cleanly over viewport) */}
            {showFindBar && (
                <div className="absolute top-2 right-4 z-30 max-w-sm w-[92%] sm:w-80 bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-xl p-2 shadow-xl animate-fadeIn">
                  {/* Find Row */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setIsReplaceOpen(!isReplaceOpen)}
                      className="p-1 rounded text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] cursor-pointer"
                      title={t.replaceInFile}
                    >
                      <M3Icon
                        name={isReplaceOpen ? 'expand_more' : 'chevron_right'}
                        size={16}
                      />
                    </button>

                    <div className="flex-1 relative flex items-center bg-[var(--md-sys-color-surface-container-lowest)] rounded-lg border border-[var(--md-sys-color-outline-variant)] px-2 py-1">
                      <input
                        ref={findInputRef}
                        type="text"
                        value={findQuery}
                        onChange={(e) => setFindQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (e.shiftKey) {
                              goToMatch(currentMatchIndex - 1);
                            } else {
                              goToMatch(currentMatchIndex + 1);
                            }
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setShowFindBar(false);
                            textareaRef.current?.focus();
                          }
                        }}
                        placeholder={`${t.findInFile}...`}
                        className="w-full bg-transparent border-none text-xs text-[var(--md-sys-color-on-surface)] placeholder-[var(--md-sys-color-on-surface-variant)]/70 focus:outline-none font-mono"
                      />
                      {findQuery && (
                        <span className="text-[10px] text-[var(--md-sys-color-on-surface-variant)] font-mono shrink-0 pl-1 select-none">
                          {matches.length > 0
                            ? `${currentMatchIndex + 1}/${matches.length}`
                            : t.noMatches}
                        </span>
                      )}
                    </div>

                    {/* Match Navigation Buttons */}
                    <M3IconButton
                      size="sm"
                      icon="arrow_upward"
                      label={t.prevMatch}
                      disabled={matches.length === 0}
                      onClick={() => goToMatch(currentMatchIndex - 1)}
                    />
                    <M3IconButton
                      size="sm"
                      icon="arrow_downward"
                      label={t.nextMatch}
                      disabled={matches.length === 0}
                      onClick={() => goToMatch(currentMatchIndex + 1)}
                    />

                    {/* Match Case Toggle */}
                    <button
                      type="button"
                      onClick={() => setMatchCase(!matchCase)}
                      className={`w-6 h-6 rounded flex items-center justify-center font-mono text-xs cursor-pointer transition-colors ${
                        matchCase
                          ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold'
                          : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]'
                      }`}
                      title={t.matchCase}
                    >
                      Aa
                    </button>

                    {/* Match Whole Word Toggle */}
                    <button
                      type="button"
                      onClick={() => setMatchWholeWord(!matchWholeWord)}
                      className={`w-6 h-6 rounded flex items-center justify-center font-mono text-[10px] cursor-pointer transition-colors ${
                        matchWholeWord
                          ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold'
                          : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]'
                      }`}
                      title={t.matchWholeWord}
                    >
                      \b
                    </button>

                    {/* Close Search Bar */}
                    <M3IconButton
                      size="sm"
                      icon="close"
                      label={t.close}
                      onClick={() => {
                        setShowFindBar(false);
                        textareaRef.current?.focus();
                      }}
                    />
                  </div>

                  {/* Expandable Replace Row */}
                  {isReplaceOpen && (
                    <div className="flex items-center gap-1.5 mt-2 pl-6 animate-fadeIn">
                      <div className="flex-1 bg-[var(--md-sys-color-surface-container-lowest)] rounded-lg border border-[var(--md-sys-color-outline-variant)] px-2 py-1">
                        <input
                          type="text"
                          value={replaceQuery}
                          onChange={(e) => setReplaceQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleReplaceCurrent();
                            }
                          }}
                          placeholder={`${t.replaceInFile}...`}
                          className="w-full bg-transparent border-none text-xs text-[var(--md-sys-color-on-surface)] placeholder-[var(--md-sys-color-on-surface-variant)]/70 focus:outline-none font-mono"
                        />
                      </div>

                      <M3Button
                        size="sm"
                        variant="tonal"
                        disabled={matches.length === 0}
                        onClick={handleReplaceCurrent}
                        className="text-[11px] px-2 py-1"
                      >
                        {t.replaceInFile}
                      </M3Button>

                      <M3Button
                        size="sm"
                        variant="filled"
                        disabled={matches.length === 0}
                        onClick={handleReplaceAllInFile}
                        className="text-[11px] px-2 py-1"
                      >
                        {t.replaceAll}
                      </M3Button>
                    </div>
                  )}
                </div>
              )}
          </div>
        )}
      </div>

      {/* Editor Status Bar */}
      <div className="h-6 px-3 bg-[var(--md-sys-color-surface-container-low)] border-t border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between text-[11px] text-[var(--md-sys-color-on-surface-variant)] shrink-0 font-mono whitespace-nowrap overflow-x-auto no-scrollbar gap-4">
        <div className="flex items-center gap-3 shrink-0">
          {isDiffActive && fileDiff ? (
            <span className="text-[var(--md-sys-color-primary)] font-semibold">
              DIFF MODE (+{fileDiff.additions} / -{fileDiff.deletions})
            </span>
          ) : displayFile.isBinary ? (
            <>
              <span className="text-[var(--md-sys-color-primary)] font-medium">
                Binary Asset
              </span>
              <span>{formatBytes(displayFile.size)}</span>
            </>
          ) : (
            <>
              <span className="text-[var(--md-sys-color-primary)] font-medium">
                {t.linesLabel} {cursorPos.line}, {t.spaces} {cursorPos.col}
              </span>
              <span>{t.spaces}: {tabSize}</span>
              <span>UTF-8</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-[var(--md-sys-color-on-surface)] font-semibold">{lang.toUpperCase()}</span>
          <span className="flex items-center gap-1 text-[#0a6640] dark:text-[#b4f3b7]">
            <M3Icon name="cloud_done" size={12} /> {t.ready}
          </span>
        </div>
      </div>
    </div>
  );
}
