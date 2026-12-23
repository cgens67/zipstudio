/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Estimates visual wrapped row count for a single logical line under
 * CSS `white-space: pre-wrap; overflow-wrap: break-word; word-break: normal`.
 */
export function estimateWrappedRows(
  line: string,
  maxCols: number,
  tabSize = 2
): number {
  if (maxCols <= 0 || line.length === 0) return 1;

  // Expand tabs cleanly to match CSS tab-size metrics
  const expanded = line.includes('\t')
    ? expandTabs(line, tabSize)
    : line;

  if (expanded.length <= maxCols) return 1;

  let rows = 1;
  let col = 0;
  let i = 0;

  while (i < expanded.length) {
    const ch = expanded[i];
    if (ch === ' ') {
      // Spaces can advance col; in pre-wrap trailing spaces usually hang until overflow
      col += 1;
      if (col > maxCols) {
        rows += 1;
        col = 1;
      }
      i += 1;
      continue;
    }

    // Consume a non-space word chunk (also allow breaking after hyphens like CSS pre-wrap)
    let wordEnd = i + 1;
    while (wordEnd < expanded.length && expanded[wordEnd] !== ' ') {
      if (expanded[wordEnd - 1] === '-' && expanded[wordEnd] !== '-') {
        break;
      }
      wordEnd += 1;
    }
    const wordLen = wordEnd - i;

    if (col > 0 && col + wordLen > maxCols) {
      // Word wraps onto a new visual row before overflow-wrap breaks it
      rows += 1;
      col = 0;
    }

    if (wordLen <= maxCols) {
      col += wordLen;
    } else {
      // Very long continuous token breaks across multiple rows
      const extraRows = Math.floor((col + wordLen - 1) / maxCols);
      rows += extraRows;
      col = (col + wordLen) % maxCols;
      if (col === 0) col = maxCols;
    }

    i = wordEnd;
  }

  return Math.max(1, rows);
}

function expandTabs(line: string, tabSize: number): string {
  let out = '';
  let col = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\t') {
      const spaces = tabSize - (col % tabSize);
      out += ' '.repeat(spaces);
      col += spaces;
    } else {
      out += line[i];
      col += 1;
    }
  }
  return out;
}

export interface LineLayoutMetrics {
  rowsPerLine: number[];
  topOffsets: number[]; // cumulative visual rows before each line (length = lineCount)
  totalVisualRows: number;
}

export function computeDocumentLineMetrics(
  content: string,
  wordWrap: boolean,
  maxCols: number,
  tabSize = 2
): LineLayoutMetrics {
  if (!content) {
    return {
      rowsPerLine: [1],
      topOffsets: [0],
      totalVisualRows: 1,
    };
  }

  const lines = content.split('\n');
  const rowsPerLine = new Array<number>(lines.length);
  const topOffsets = new Array<number>(lines.length);

  let cumulative = 0;
  // Performance guard: for massive files (> 6000 lines), fast-estimate wrapping
  const useSimpleDivision = wordWrap && lines.length > 6000 && maxCols > 0;

  for (let i = 0; i < lines.length; i++) {
    topOffsets[i] = cumulative;
    let rows = 1;
    if (wordWrap && maxCols > 0) {
      rows = useSimpleDivision
        ? Math.max(1, Math.ceil(lines[i].length / maxCols))
        : estimateWrappedRows(lines[i], maxCols, tabSize);
    }
    rowsPerLine[i] = rows;
    cumulative += rows;
  }

  return {
    rowsPerLine,
    topOffsets,
    totalVisualRows: Math.max(1, cumulative),
  };
}

/**
 * Measures exact browser-rendered visual row counts per logical line under
 * `white-space: pre-wrap; overflow-wrap: break-word; word-break: normal`.
 * Eliminates mobile & desktop gutter drift caused by Unicode line-break rules
 * (hyphens, URLs, slashes, punctuation, hanging spaces, font metrics).
 */
export function measureWrappedLineMetrics(
  content: string,
  options: {
    stageWidth: number;
    paddingX?: number;
    fontFamily: string;
    fontSize: number;
    lineHeight: number;
    tabSize: number;
  }
): LineLayoutMetrics | null {
  if (typeof document === 'undefined' || !content || options.stageWidth <= 24) {
    return null;
  }

  const lines = content.split('\n');
  const paddingX = options.paddingX ?? 24;
  const contentWidth = Math.max(16, options.stageWidth - paddingX);
  const lh = Math.max(1, options.lineHeight);

  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = [
    'position:fixed',
    'left:-99999px',
    'top:0',
    'visibility:hidden',
    'pointer-events:none',
    'contain:layout style',
    'box-sizing:border-box',
    `width:${contentWidth}px`,
    'padding:0',
    'margin:0',
    'border:0',
    `font-family:${options.fontFamily}`,
    `font-size:${options.fontSize}px`,
    `line-height:${lh}px`,
    'font-weight:400',
    'font-style:normal',
    'font-variant-ligatures:none',
    'font-feature-settings:"liga" 0, "calt" 0',
    'font-kerning:none',
    'letter-spacing:0',
    'word-spacing:0',
    `tab-size:${options.tabSize}`,
    'white-space:pre-wrap',
    'overflow-wrap:break-word',
    'word-break:normal',
    '-webkit-text-size-adjust:100%',
    'text-size-adjust:100%',
  ].join(';');

  const frag = document.createDocumentFragment();
  const nodes = new Array<HTMLDivElement>(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const row = document.createElement('div');
    row.textContent = lines[i] || '\u200b';
    nodes[i] = row;
    frag.appendChild(row);
  }
  probe.appendChild(frag);
  document.body.appendChild(probe);

  const rowsPerLine = new Array<number>(lines.length);
  const topOffsets = new Array<number>(lines.length);
  let cumulative = 0;

  try {
    for (let i = 0; i < lines.length; i++) {
      topOffsets[i] = cumulative;
      const h = nodes[i].getBoundingClientRect().height;
      const rows = Math.max(1, Math.round(h / lh));
      rowsPerLine[i] = rows;
      cumulative += rows;
    }
  } finally {
    document.body.removeChild(probe);
  }

  return {
    rowsPerLine,
    topOffsets,
    totalVisualRows: Math.max(1, cumulative),
  };
}
