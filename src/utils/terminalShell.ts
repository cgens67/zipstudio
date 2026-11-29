/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import JSZip from 'jszip';
import {
  VFile,
  extractZipInBrowser,
  formatBytes,
  getFileExtension,
  getFileName,
  isBinaryExtension,
} from './fileSystem';
import {
  FileDiff,
  GitBranch,
  GitCommit,
  GitHubRepo,
  computeFileDiff,
  computeWorkingTreeChanges,
} from './gitService';
import { formatUnifiedDiff } from './diffUtils';

export const WORKSPACE_ROOT_DISPLAY = '/workspace/project';

export interface ShellStashFileChange {
  path: string;
  action: 'modified' | 'added' | 'deleted';
  /** Snapshot of the working-tree file before stashing (absent when deleted) */
  file?: VFile;
}

export interface ShellStashEntry {
  id: string;
  message: string;
  branch: string;
  createdAt: number;
  changes: ShellStashFileChange[];
}

export interface ShellContext {
  files: Record<string, VFile>;
  baseFiles: Record<string, VFile>;
  cwd: string; // "" means root of workspace; "src/components" means subfolder
  prevCwd: string;
  env: Record<string, string>;
  activeBranch: string;
  branches: GitBranch[];
  commits: GitCommit[];
  diffs: FileDiff[];
  stashes?: ShellStashEntry[];
  selectedRepo?: GitHubRepo | null;
  softResetTarget?: GitCommit | null;
  commandHistory: string[];
  gitUser?: { name?: string; login?: string } | null;
  onOpenFile?: (path: string) => void;
  onSwitchBranch?: (branch: string) => Promise<void>;
  onCreateBranch?: (branch: string) => Promise<void>;
  onDeleteBranch?: (branch: string) => Promise<void>;
  onGitReset?: (mode: 'soft' | 'mixed' | 'hard', count: number, forcePushRemote: boolean) => Promise<void>;
  onCommit?: (message: string) => Promise<void>;
  onCleanBuild?: () => void;
}

export interface ShellExecutionResult {
  outputLines: string[];
  nextCwd: string;
  nextPrevCwd: string;
  nextEnv: Record<string, string>;
  nextFiles: Record<string, VFile>;
  nextStashes: ShellStashEntry[];
  stashesChanged: boolean;
  filesChanged: boolean;
  deletedPaths: string[];
  openedFile?: string;
  clearRequested: boolean;
  clearCommandHistoryRequested: boolean;
  exitCode: number;
}

interface RawToken {
  text: string;
  quoted: boolean;
  op?: ';' | '&&' | '||' | '|' | '>' | '>>' | '<';
}

interface CommandInvocation {
  tokens: Array<{ text: string; quoted: boolean }>;
  stdinFile?: string;
  stdoutFile?: string;
  stdoutAppend?: boolean;
}

interface PipelineSegment {
  condition: 'always' | 'and' | 'or';
  commands: CommandInvocation[];
}

export const KNOWN_COMMANDS = [
  'ls', 'cd', 'pwd', 'tree', 'cat', 'head', 'tail', 'grep', 'find', 'wc',
  'sort', 'uniq', 'cut', 'tr', 'sed', 'diff', 'stat', 'du', 'mkdir', 'touch',
  'cp', 'mv', 'rm', 'rmdir', 'zip', 'unzip', 'tee', 'xargs', 'basename',
  'dirname', 'realpath', 'echo', 'printf', 'env', 'export', 'printenv', 'unset',
  'which', 'type', 'whoami', 'id', 'uname', 'date', 'history', 'base64', 'jq',
  'json', 'node', 'open', 'code', 'git', 'npm', './gradlew', 'gradlew', 'build',
  'clear', 'help', 'true', 'false',
];

/**
 * Displays the current working directory nicely for prompts / pwd.
 */
export function formatDisplayCwd(cwd: string): string {
  return cwd ? `${WORKSPACE_ROOT_DISPLAY}/${cwd}` : WORKSPACE_ROOT_DISPLAY;
}

export function formatPromptCwd(cwd: string): string {
  return cwd ? `~/${cwd}` : '~';
}

/**
 * Resolves any user path (relative, ., .., ~, /, /workspace/project/...) into a normalized virtual workspace path ("" = root).
 */
export function resolveVirtualPath(cwd: string, rawPath: string): string {
  if (!rawPath || rawPath === '~') return '';

  let cleaned = rawPath.replace(/\\/g, '/').trim();
  let startFromRoot = false;

  if (cleaned === WORKSPACE_ROOT_DISPLAY || cleaned.startsWith(`${WORKSPACE_ROOT_DISPLAY}/`)) {
    cleaned = cleaned.slice(WORKSPACE_ROOT_DISPLAY.length).replace(/^\/+/, '');
    startFromRoot = true;
  } else if (cleaned.startsWith('~/')) {
    cleaned = cleaned.slice(2);
    startFromRoot = true;
  } else if (cleaned.startsWith('/')) {
    cleaned = cleaned.replace(/^\/+/, '');
    startFromRoot = true;
  }

  const baseSegments = startFromRoot || !cwd ? [] : cwd.split('/').filter(Boolean);
  const inputSegments = cleaned.split('/').filter(Boolean);

  for (const seg of inputSegments) {
    if (seg === '.') continue;
    if (seg === '..') {
      baseSegments.pop();
    } else {
      baseSegments.push(seg);
    }
  }

  return baseSegments.join('/');
}

/**
 * Checks whether a virtual directory exists ("" always exists; any dir with at least one descendant file exists).
 */
export function virtualDirExists(files: Record<string, VFile>, dirPath: string): boolean {
  if (dirPath === '') return true;
  const prefix = `${dirPath}/`;
  return Object.keys(files).some((k) => k.startsWith(prefix));
}

/**
 * Returns direct child directory names and file entries inside dirPath (or all files/dirs matching path).
 */
export function listDirectChildren(
  files: Record<string, VFile>,
  dirPath: string,
  includeHidden = false
): Array<{ name: string; fullPath: string; isDir: boolean; file?: VFile }> {
  const prefix = dirPath ? `${dirPath}/` : '';
  const dirsSeen = new Set<string>();
  const entries: Array<{ name: string; fullPath: string; isDir: boolean; file?: VFile }> = [];

  for (const [path, file] of Object.entries(files)) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (!rest) continue;

    const slashIdx = rest.indexOf('/');
    if (slashIdx === -1) {
      if (!includeHidden && rest.startsWith('.')) continue;
      entries.push({ name: rest, fullPath: path, isDir: false, file });
    } else {
      const folderName = rest.slice(0, slashIdx);
      if (!includeHidden && folderName.startsWith('.')) continue;
      if (!dirsSeen.has(folderName)) {
        dirsSeen.add(folderName);
        entries.push({
          name: folderName,
          fullPath: prefix ? `${prefix}${folderName}` : folderName,
          isDir: true,
        });
      }
    }
  }

  entries.sort((a, b) => {
    if (a.isDir && !b.isDir) return -1;
    if (!a.isDir && b.isDir) return 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return entries;
}

function globToRegex(
  glob: string,
  caseInsensitive = false,
  wildcardMatchesSlash = false
): RegExp {
  let pattern = '^';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        pattern += '.*';
        i++;
      } else {
        pattern += wildcardMatchesSlash ? '.*' : '[^/]*';
      }
    } else if (c === '?') {
      pattern += wildcardMatchesSlash ? '.' : '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(c)) {
      pattern += '\\' + c;
    } else {
      pattern += c;
    }
  }
  pattern += '$';
  return new RegExp(pattern, caseInsensitive ? 'i' : '');
}

/**
 * Expands unquoted glob patterns (e.g. `*.js` or `src/*.ts`) against files and folders.
 */
function expandGlobToken(
  token: string,
  cwd: string,
  files: Record<string, VFile>
): string[] {
  if (!token.includes('*') && !token.includes('?')) {
    return [token];
  }

  const candidateDirs = new Set<string>();
  for (const path of Object.keys(files)) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      candidateDirs.add(parts.slice(0, i).join('/'));
    }
  }

  const allPaths = [...Object.keys(files), ...Array.from(candidateDirs)];
  const resolvedGlob = resolveVirtualPath(cwd, token);
  const regex = globToRegex(resolvedGlob);

  const matches = allPaths.filter((p) => regex.test(p)).sort();
  return matches.length > 0 ? matches : [token];
}

function expandEnvVars(text: string, env: Record<string, string>): string {
  return text.replace(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g, (_, p1, p2) => {
    const key = p1 || p2;
    return env[key] !== undefined ? env[key] : '';
  });
}

/**
 * Tokenizes a shell command line into words and shell operators.
 */
function tokenizeShellLine(line: string, env: Record<string, string>): RawToken[] {
  const tokens: RawToken[] = [];
  let i = 0;
  const n = line.length;

  while (i < n) {
    // Skip whitespace
    while (i < n && /\s/.test(line[i])) i++;
    if (i >= n) break;

    // Comment (starts with # at any token boundary)
    if (line[i] === '#') break;

    // Ignore 2>&1 noise cleanly
    if (line.slice(i, i + 4) === '2>&1') {
      i += 4;
      continue;
    }

    // Check operators
    const twoChar = line.slice(i, i + 2);
    if (twoChar === '&&' || twoChar === '||' || twoChar === '>>') {
      tokens.push({ text: twoChar, quoted: false, op: twoChar });
      i += 2;
      continue;
    }
    const oneChar = line[i];
    if (oneChar === ';' || oneChar === '|' || oneChar === '>' || oneChar === '<') {
      tokens.push({ text: oneChar, quoted: false, op: oneChar });
      i += 1;
      continue;
    }

    // Read word token (may combine adjacent quoted/unquoted parts)
    let word = '';
    let wasQuoted = false;

    while (i < n && !/\s/.test(line[i]) && ![';', '|', '&', '>', '<'].includes(line[i])) {
      const ch = line[i];
      if (ch === "'") {
        wasQuoted = true;
        i++;
        while (i < n && line[i] !== "'") {
          word += line[i++];
        }
        if (i < n && line[i] === "'") i++;
      } else if (ch === '"') {
        wasQuoted = true;
        i++;
        let inner = '';
        while (i < n && line[i] !== '"') {
          if (line[i] === '\\' && i + 1 < n) {
            const next = line[i + 1];
            if (next === '"' || next === '\\' || next === '$') {
              inner += next;
              i += 2;
              continue;
            }
          }
          inner += line[i++];
        }
        if (i < n && line[i] === '"') i++;
        word += expandEnvVars(inner, env);
      } else if (ch === '\\' && i + 1 < n) {
        word += line[i + 1];
        i += 2;
      } else {
        // Handle single & without matching && cleanly inside words
        let rawChunk = '';
        while (
          i < n &&
          !/\s/.test(line[i]) &&
          ![';', '|', '>', '<', "'", '"', '\\'].includes(line[i])
        ) {
          if (line.slice(i, i + 2) === '&&') break;
          rawChunk += line[i++];
        }
        word += expandEnvVars(rawChunk, env);
      }
    }

    if (word.length > 0 || wasQuoted) {
      tokens.push({ text: word, quoted: wasQuoted });
    }
  }

  return tokens;
}

function parsePipelineSegments(rawTokens: RawToken[]): PipelineSegment[] {
  const segments: PipelineSegment[] = [];
  let currentCondition: 'always' | 'and' | 'or' = 'always';
  let currentCommands: CommandInvocation[] = [];
  let currentCmd: CommandInvocation = { tokens: [] };

  const flushCmd = () => {
    if (currentCmd.tokens.length > 0 || currentCmd.stdoutFile || currentCmd.stdinFile) {
      currentCommands.push(currentCmd);
    }
    currentCmd = { tokens: [] };
  };

  const flushSegment = (nextCond: 'always' | 'and' | 'or') => {
    flushCmd();
    if (currentCommands.length > 0) {
      segments.push({ condition: currentCondition, commands: currentCommands });
    }
    currentCommands = [];
    currentCondition = nextCond;
  };

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (tok.op === ';') {
      flushSegment('always');
    } else if (tok.op === '&&') {
      flushSegment('and');
    } else if (tok.op === '||') {
      flushSegment('or');
    } else if (tok.op === '|') {
      flushCmd();
    } else if (tok.op === '>' || tok.op === '>>') {
      const target = rawTokens[i + 1];
      if (target && !target.op) {
        currentCmd.stdoutFile = target.text;
        currentCmd.stdoutAppend = tok.op === '>>';
        i++;
      }
    } else if (tok.op === '<') {
      const target = rawTokens[i + 1];
      if (target && !target.op) {
        currentCmd.stdinFile = target.text;
        i++;
      }
    } else {
      currentCmd.tokens.push({ text: tok.text, quoted: tok.quoted });
    }
  }

  flushSegment('always');
  return segments;
}

function makeTextFile(path: string, content: string): VFile {
  return {
    path,
    name: getFileName(path),
    content,
    isBinary: false,
    size: content.length,
    lastModified: Date.now(),
    mode: path.endsWith('.sh') || path.endsWith('gradlew') ? '100755' : '100644',
  };
}

function getAllDirectories(files: Record<string, VFile>): string[] {
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      dirs.add(parts.slice(0, i).join('/'));
    }
  }
  return Array.from(dirs).sort();
}

function unescapeEchoString(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\\\/g, '\\');
}

function formatPrintf(fmt: string, args: string[]): string {
  let argIdx = 0;
  const unescaped = unescapeEchoString(fmt);
  return unescaped.replace(/%([sdif%])/g, (_, spec) => {
    if (spec === '%') return '%';
    const raw = args[argIdx++] ?? '';
    if (spec === 'd' || spec === 'i') {
      const num = parseInt(raw, 10);
      return Number.isNaN(num) ? '0' : String(num);
    }
    if (spec === 'f') {
      const num = parseFloat(raw);
      return Number.isNaN(num) ? '0.000000' : num.toFixed(6);
    }
    return raw;
  });
}

function renderTree(
  files: Record<string, VFile>,
  rootDir: string,
  maxDepth: number
): string[] {
  const lines: string[] = [rootDir ? rootDir : '.'];
  let fileCount = 0;
  let dirCount = 0;

  const walk = (dir: string, prefix: string, depth: number) => {
    if (depth > maxDepth) return;
    const entries = listDirectChildren(files, dir, false);
    entries.forEach((entry, idx) => {
      const isLast = idx === entries.length - 1;
      const branch = isLast ? '└── ' : '├── ';
      lines.push(`${prefix}${branch}${entry.name}${entry.isDir ? '/' : ''}`);
      if (entry.isDir) {
        dirCount++;
        walk(entry.fullPath, prefix + (isLast ? '    ' : '│   '), depth + 1);
      } else {
        fileCount++;
      }
    });
  };

  walk(rootDir, '', 1);
  lines.push('', `${dirCount} directories, ${fileCount} files`);
  return lines;
}

/**
 * Executes a full multi-statement / piped / redirected shell command line against a workspace snapshot.
 */
export async function executeShellCommandLine(
  rawLine: string,
  context: ShellContext
): Promise<ShellExecutionResult> {
  const workingFiles: Record<string, VFile> = { ...context.files };
  let workingStashes: ShellStashEntry[] = [...(context.stashes || [])];
  let stashesChanged = false;
  let activeBranch = context.activeBranch;
  let workingBranches: GitBranch[] = context.branches.map((b) => ({ ...b }));
  let cwd = context.cwd;
  let prevCwd = context.prevCwd;
  const env: Record<string, string> = {
    HOME: WORKSPACE_ROOT_DISPLAY,
    USER: context.gitUser?.login || 'developer',
    SHELL: '/bin/bash',
    BRANCH: activeBranch,
    ...context.env,
    PWD: formatDisplayCwd(cwd),
  };

  let filesChanged = false;
  const deletedPaths: string[] = [];
  let openedFile: string | undefined;
  let clearRequested = false;
  let clearCommandHistoryRequested = false;
  const outputLines: string[] = [];

  const tokens = tokenizeShellLine(rawLine, env);
  const segments = parsePipelineSegments(tokens);

  let lastExitCode = 0;

  for (const segment of segments) {
    if (segment.condition === 'and' && lastExitCode !== 0) continue;
    if (segment.condition === 'or' && lastExitCode === 0) continue;

    let pipeData: string | null = null;

    for (let cmdIdx = 0; cmdIdx < segment.commands.length; cmdIdx++) {
      const inv = segment.commands[cmdIdx];
      if (inv.tokens.length === 0) continue;

      const cmdName = inv.tokens[0].text;
      // Expand unquoted wildcards for args
      const expandedArgs: string[] = [];
      for (let t = 1; t < inv.tokens.length; t++) {
        const argTok = inv.tokens[t];
        if (!argTok.quoted && (argTok.text.includes('*') || argTok.text.includes('?'))) {
          expandedArgs.push(...expandGlobToken(argTok.text, cwd, workingFiles));
        } else {
          expandedArgs.push(argTok.text);
        }
      }

      // Handle `< inputFile` if no pipe data
      if (pipeData === null && inv.stdinFile) {
        const stdinPath = resolveVirtualPath(cwd, inv.stdinFile);
        const f = workingFiles[stdinPath];
        if (!f) {
          outputLines.push(`bash: ${inv.stdinFile}: No such file or directory`);
          lastExitCode = 1;
          break;
        }
        pipeData = f.isBinary ? '' : f.content;
      }

      const runtimeState: SingleCmdRuntime = {
        workingFiles,
        baseFiles: context.baseFiles,
        stashes: workingStashes,
        cwd,
        prevCwd,
        env,
        activeBranch,
        branches: workingBranches,
        commits: context.commits,
        diffs: context.diffs,
        selectedRepo: context.selectedRepo,
        softResetTarget: context.softResetTarget,
        commandHistory: context.commandHistory,
        gitUser: context.gitUser,
        onOpenFile: context.onOpenFile,
        onSwitchBranch: context.onSwitchBranch,
        onCreateBranch: context.onCreateBranch,
        onDeleteBranch: context.onDeleteBranch,
        onGitReset: context.onGitReset,
        onCommit: context.onCommit,
        onCleanBuild: context.onCleanBuild,
      };

      const res = await runSingleCommand(cmdName, expandedArgs, pipeData, runtimeState);

      cwd = res.nextCwd;
      prevCwd = res.nextPrevCwd;
      activeBranch = runtimeState.activeBranch;
      workingBranches = runtimeState.branches;
      env.PWD = formatDisplayCwd(cwd);
      env.BRANCH = activeBranch;

      if (res.filesChanged) filesChanged = true;
      if (res.stashesChanged) {
        stashesChanged = true;
        workingStashes = res.nextStashes;
      }
      if (res.deletedPaths.length > 0) deletedPaths.push(...res.deletedPaths);
      if (res.openedFile) openedFile = res.openedFile;
      if (res.clearRequested) {
        clearRequested = true;
        outputLines.length = 0;
      }
      if (res.clearCommandHistoryRequested) {
        clearCommandHistoryRequested = true;
      }

      lastExitCode = res.exitCode;
      const hasNextPipe = cmdIdx < segment.commands.length - 1;

      if (inv.stdoutFile) {
        const outPath = resolveVirtualPath(cwd, inv.stdoutFile);
        if (!outPath) {
          outputLines.push(`bash: ${inv.stdoutFile}: Invalid file path`);
          lastExitCode = 1;
        } else {
          const textToWrite = res.stdout.endsWith('\n') || res.stdout === ''
            ? res.stdout
            : `${res.stdout}\n`;
          const existing = workingFiles[outPath];
          const finalContent =
            inv.stdoutAppend && existing && !existing.isBinary
              ? existing.content + textToWrite
              : textToWrite;
          workingFiles[outPath] = makeTextFile(outPath, finalContent);
          filesChanged = true;
        }
        pipeData = '';
      } else if (hasNextPipe) {
        pipeData = res.stdout;
      } else {
        if (res.stdout) {
          outputLines.push(...res.stdout.replace(/\n$/, '').split('\n'));
        }
        pipeData = null;
      }

      if (res.stderr) {
        outputLines.push(...res.stderr.replace(/\n$/, '').split('\n'));
      }
    }
  }

  return {
    outputLines,
    nextCwd: cwd,
    nextPrevCwd: prevCwd,
    nextEnv: env,
    nextFiles: workingFiles,
    nextStashes: workingStashes,
    stashesChanged,
    filesChanged,
    deletedPaths,
    openedFile,
    clearRequested,
    clearCommandHistoryRequested,
    exitCode: lastExitCode,
  };
}

interface SingleCmdRuntime {
  workingFiles: Record<string, VFile>;
  baseFiles: Record<string, VFile>;
  stashes: ShellStashEntry[];
  cwd: string;
  prevCwd: string;
  env: Record<string, string>;
  activeBranch: string;
  branches: GitBranch[];
  commits: GitCommit[];
  diffs: FileDiff[];
  selectedRepo?: GitHubRepo | null;
  softResetTarget?: GitCommit | null;
  commandHistory: string[];
  gitUser?: { name?: string; login?: string } | null;
  onOpenFile?: (path: string) => void;
  onSwitchBranch?: (branch: string) => Promise<void>;
  onCreateBranch?: (branch: string) => Promise<void>;
  onDeleteBranch?: (branch: string) => Promise<void>;
  onGitReset?: (mode: 'soft' | 'mixed' | 'hard', count: number, forcePushRemote: boolean) => Promise<void>;
  onCommit?: (message: string) => Promise<void>;
  onCleanBuild?: () => void;
}

interface SingleCmdResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  nextCwd: string;
  nextPrevCwd: string;
  nextStashes: ShellStashEntry[];
  stashesChanged: boolean;
  filesChanged: boolean;
  deletedPaths: string[];
  openedFile?: string;
  clearRequested: boolean;
  clearCommandHistoryRequested: boolean;
}

async function runSingleCommand(
  cmdRaw: string,
  args: string[],
  stdin: string | null,
  rt: SingleCmdRuntime
): Promise<SingleCmdResult> {
  const { workingFiles } = rt;
  let nextCwd = rt.cwd;
  let nextPrevCwd = rt.prevCwd;
  let nextStashes = rt.stashes;
  let stashesChanged = false;
  let filesChanged = false;
  const deletedPaths: string[] = [];
  let openedFile: string | undefined;
  let clearRequested = false;
  let clearCommandHistoryRequested = false;

  const ok = (stdout = '', stderr = ''): SingleCmdResult => ({
    stdout,
    stderr,
    exitCode: 0,
    nextCwd,
    nextPrevCwd,
    nextStashes,
    stashesChanged,
    filesChanged,
    deletedPaths,
    openedFile,
    clearRequested,
    clearCommandHistoryRequested,
  });

  const fail = (stderr: string, code = 1, stdout = ''): SingleCmdResult => ({
    stdout,
    stderr,
    exitCode: code,
    nextCwd,
    nextPrevCwd,
    nextStashes,
    stashesChanged,
    filesChanged,
    deletedPaths,
    openedFile,
    clearRequested,
    clearCommandHistoryRequested,
  });

  // Handle inline VAR=val assignment
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(cmdRaw) && args.length === 0) {
    const eqIdx = cmdRaw.indexOf('=');
    const key = cmdRaw.slice(0, eqIdx);
    const val = cmdRaw.slice(eqIdx + 1);
    rt.env[key] = val;
    return ok('');
  }

  const cmd = cmdRaw.toLowerCase();

  // Helper to read text contents from files or stdin
  const readTextSources = (fileArgs: string[], commandLabel: string): { texts: Array<{ label: string; content: string }>; err?: string } => {
    const cleanArgs = fileArgs.filter((a) => a !== '-');
    if (cleanArgs.length === 0) {
      if (stdin !== null) {
        return { texts: [{ label: '(stdin)', content: stdin }] };
      }
      return { texts: [], err: `${commandLabel}: missing file operand` };
    }
    const texts: Array<{ label: string; content: string }> = [];
    const errors: string[] = [];
    for (const arg of cleanArgs) {
      const p = resolveVirtualPath(rt.cwd, arg);
      const file = workingFiles[p];
      if (!file) {
        if (virtualDirExists(workingFiles, p)) {
          errors.push(`${commandLabel}: ${arg}: Is a directory`);
        } else {
          errors.push(`${commandLabel}: ${arg}: No such file or directory`);
        }
        continue;
      }
      if (file.isBinary || file.content.startsWith('data:')) {
        texts.push({
          label: p,
          content: `[Binary file: ${p} (${formatBytes(file.size)})]\n`,
        });
      } else {
        texts.push({ label: p, content: file.content });
      }
    }
    return { texts, err: errors.length > 0 ? errors.join('\n') : undefined };
  };

  const executeGrep = (
    grepArgs: string[],
    opts: { defaultRecursive: boolean; forceFilename: boolean }
  ): SingleCmdResult => {
    let ignoreCase = false;
    let lineNumbers = false;
    let recursive = opts.defaultRecursive;
    let invert = false;
    let countOnly = false;
    let filesWithMatches = false;
    let extendedRegex = true;
    let wholeWord = false;
    let noFilename = false;
    let forceFilename = opts.forceFilename;
    let quiet = false;
    const explicitPatterns: string[] = [];
    const includeGlobs: RegExp[] = [];
    const excludeGlobs: RegExp[] = [];
    const positional: string[] = [];
    const postDashPaths: string[] = [];
    let afterDashDash = false;

    for (let i = 0; i < grepArgs.length; i++) {
      const a = grepArgs[i];
      if (afterDashDash) {
        postDashPaths.push(a);
        continue;
      }
      if (a === '--') {
        afterDashDash = true;
        continue;
      }
      if (a === '--or' || a === '--no-index') {
        continue;
      } else if (a === '-e' && grepArgs[i + 1] !== undefined) {
        explicitPatterns.push(grepArgs[++i]);
      } else if (a.startsWith('-e') && a.length > 2) {
        explicitPatterns.push(a.slice(2));
      } else if (a === '--regexp' && grepArgs[i + 1] !== undefined) {
        explicitPatterns.push(grepArgs[++i]);
      } else if (a.startsWith('--regexp=')) {
        explicitPatterns.push(a.slice(9));
      } else if (a.startsWith('--include=')) {
        includeGlobs.push(globToRegex(a.slice(10), true));
      } else if (a === '--include' && grepArgs[i + 1]) {
        includeGlobs.push(globToRegex(grepArgs[++i], true));
      } else if (a.startsWith('--exclude=')) {
        excludeGlobs.push(globToRegex(a.slice(10), true));
      } else if (a === '--exclude' && grepArgs[i + 1]) {
        excludeGlobs.push(globToRegex(grepArgs[++i], true));
      } else if (a === '--line-number') {
        lineNumbers = true;
      } else if (a === '--ignore-case') {
        ignoreCase = true;
      } else if (a === '--extended-regexp') {
        extendedRegex = true;
      } else if (a === '--fixed-strings') {
        extendedRegex = false;
      } else if (a === '--word-regexp') {
        wholeWord = true;
      } else if (a === '--invert-match') {
        invert = true;
      } else if (a === '--count') {
        countOnly = true;
      } else if (a === '--files-with-matches' || a === '--name-only') {
        filesWithMatches = true;
      } else if (a === '--no-filename') {
        noFilename = true;
      } else if (a === '--with-filename') {
        forceFilename = true;
      } else if (a === '--recursive') {
        recursive = true;
      } else if (a === '--quiet' || a === '--silent') {
        quiet = true;
      } else if (a.startsWith('-') && a.length > 1) {
        if (a.includes('i')) ignoreCase = true;
        if (a.includes('n')) lineNumbers = true;
        if (a.includes('r') || a.includes('R')) recursive = true;
        if (a.includes('v')) invert = true;
        if (a.includes('c')) countOnly = true;
        if (a.includes('l')) filesWithMatches = true;
        if (a.includes('F')) extendedRegex = false;
        if (a.includes('E')) extendedRegex = true;
        if (a.includes('w')) wholeWord = true;
        if (a.includes('h')) noFilename = true;
        if (a.includes('H')) forceFilename = true;
        if (a.includes('q')) quiet = true;
      } else {
        positional.push(a);
      }
    }

    const patternsToUse =
      explicitPatterns.length > 0
        ? explicitPatterns
        : positional[0] !== undefined
        ? [positional[0]]
        : [];
    if (patternsToUse.length === 0) {
      return fail(`${opts.defaultRecursive ? 'git grep' : 'grep'}: missing search pattern`);
    }

    const targetPaths = [
      ...(explicitPatterns.length > 0 ? positional : positional.slice(1)),
      ...postDashPaths,
    ];

    let regex: RegExp;
    try {
      const alts = patternsToUse.map((p) => {
        const base = extendedRegex ? p : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return wholeWord ? `\\b(?:${base})\\b` : `(?:${base})`;
      });
      regex = new RegExp(alts.join('|'), ignoreCase ? 'i' : '');
    } catch (e: any) {
      return fail(`${opts.defaultRecursive ? 'git grep' : 'grep'}: invalid pattern: ${e.message}`);
    }

    const matchesFileFilter = (filePath: string): boolean => {
      const name = getFileName(filePath);
      if (includeGlobs.length > 0 && !includeGlobs.some((r) => r.test(name) || r.test(filePath))) {
        return false;
      }
      if (excludeGlobs.length > 0 && excludeGlobs.some((r) => r.test(name) || r.test(filePath))) {
        return false;
      }
      return true;
    };

    const candidates: Array<{ label: string; content: string }> = [];
    const seenLabels = new Set<string>();

    const pushCandidate = (label: string, content: string) => {
      if (seenLabels.has(label)) return;
      seenLabels.add(label);
      candidates.push({ label, content });
    };

    if (targetPaths.length === 0) {
      if (stdin !== null && !opts.defaultRecursive) {
        candidates.push({ label: '', content: stdin });
      } else if (recursive) {
        const prefix = rt.cwd ? `${rt.cwd}/` : '';
        for (const k of Object.keys(workingFiles).sort()) {
          const f = workingFiles[k];
          if (k.startsWith(prefix) && !f.isBinary && !f.content.startsWith('data:') && matchesFileFilter(k)) {
            pushCandidate(k, f.content);
          }
        }
      } else {
        return fail('grep: missing file operand (use -r or pipe stdin)');
      }
    } else {
      for (const tp of targetPaths) {
        if (tp.includes('*') || tp.includes('?')) {
          const resolvedGlob = resolveVirtualPath(rt.cwd, tp);
          const fullRegex = globToRegex(resolvedGlob, false, true);
          const nameRegex = !tp.includes('/') ? globToRegex(tp, false, false) : null;
          const prefix = rt.cwd ? `${rt.cwd}/` : '';
          for (const k of Object.keys(workingFiles).sort()) {
            const gf = workingFiles[k];
            if (gf.isBinary || gf.content.startsWith('data:') || !matchesFileFilter(k)) continue;
            if (prefix && !k.startsWith(prefix)) continue;
            const fileName = getFileName(k);
            if (fullRegex.test(k) || (nameRegex && nameRegex.test(fileName))) {
              pushCandidate(k, gf.content);
            }
          }
          continue;
        }

        const resolved = resolveVirtualPath(rt.cwd, tp);
        const f = workingFiles[resolved];
        if (f) {
          if (!f.isBinary && !f.content.startsWith('data:') && matchesFileFilter(resolved)) {
            pushCandidate(resolved, f.content);
          }
        } else if (virtualDirExists(workingFiles, resolved)) {
          if (!recursive) {
            return fail(`grep: ${tp}: Is a directory (use -r)`);
          }
          const prefix = resolved ? `${resolved}/` : '';
          for (const k of Object.keys(workingFiles).sort()) {
            const df = workingFiles[k];
            if (k.startsWith(prefix) && !df.isBinary && !df.content.startsWith('data:') && matchesFileFilter(k)) {
              pushCandidate(k, df.content);
            }
          }
        } else {
          return fail(`${opts.defaultRecursive ? 'git grep' : 'grep'}: ${tp}: No such file or directory`);
        }
      }
    }

    const showPrefix = !noFilename && (forceFilename || candidates.length > 1 || recursive);
    const matches: string[] = [];
    let totalMatches = 0;

    for (const item of candidates) {
      const lines = item.content.split('\n');
      let fileCount = 0;
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        const isMatch = regex.test(line);
        if (invert ? !isMatch : isMatch) {
          fileCount++;
          totalMatches++;
          if (quiet) return ok('');
          if (filesWithMatches) {
            matches.push(item.label || '(standard input)');
            break;
          }
          if (!countOnly) {
            const prefixParts: string[] = [];
            if (showPrefix && item.label) prefixParts.push(item.label);
            if (lineNumbers) prefixParts.push(String(idx + 1));
            matches.push(prefixParts.length > 0 ? `${prefixParts.join(':')}:${line}` : line);
          }
        }
      }
      if (countOnly && !filesWithMatches) {
        matches.push(showPrefix && item.label ? `${item.label}:${fileCount}` : String(fileCount));
      }
    }

    if (totalMatches === 0 && !countOnly) {
      return fail('', 1, '');
    }
    const maxOutput = filesWithMatches ? 5000 : 1000;
    return ok(matches.slice(0, maxOutput).join('\n'));
  };

  switch (cmd) {
    case 'help': {
      const topic = args[0]?.toLowerCase();
      if (topic === 'git') {
        return ok(
          [
            'Git commands:',
            '  git status [-s]                   Show working tree status and changed files',
            '  git grep [-n -i -E -l -w] <pat>   Search tracked workspace files',
            '  git diff [file] [--stat]          Show unified line-by-line diff against baseline',
            '  git branch [-a|-v|name|-d name]   List, create, or delete branches',
            '  git checkout [-b] <branch|file>   Switch/create branch or revert <file>',
            '  git restore <file>                Discard working tree changes in <file>',
            '  git switch [-c] <branch>          Switch to or create a branch',
            '  git stash [push|list|show|apply|pop|drop|clear]  Stash or restore changes',
            '  git add <path | .>                Stage files for commit',
            '  git commit -m "<msg>"             Commit and publish changes',
            '  git log [-n N] [--oneline]        Display commit history',
            '  git show [sha]                    Show commit summary',
            '  git rev-parse [--short] HEAD      Show HEAD commit/branch ref',
            '  git remote [-v]                   Show connected GitHub remote URL',
            '  git reset [--soft|--hard] HEAD~N  Reset HEAD commit history',
          ].join('\n')
        );
      }
      return ok(
        [
          'ZipStudio Interactive Shell — Supported Commands:',
          '  Navigation & Files:',
          '    pwd, cd [dir|-], ls [-l -a -R], tree [-L n], mkdir [-p], touch,',
          '    cp [-r], mv, rm [-rf], rmdir, stat, du [-sh], open/code <file>',
          '  Archives & Text Processing:',
          '    zip [-r] <out.zip> <paths...>, unzip [-l] <in.zip> [-d dir],',
          '    cat [-n], head [-n|-c], tail [-n|-c], grep [-r -n -i -w -v -c -l -E],',
          '    find [-name -iname -path -type -maxdepth -empty], wc [-l -w -c],',
          '    sort [-r -u -n], uniq [-c -d], cut -d<sep> -f<list>, tr, sed [-i] [-E] [-e],',
          '    diff [-u -i -w -q -r], jq, base64 [-d], xargs [-0 -I -n -r], tee [-a]',
          '  Shell & Utilities:',
          '    echo [-n -e], printf, basename, dirname, realpath, export, env, unset,',
          '    which, whoami, uname, date, history [-c], node [-e code | file.js], clear',
          '    Supports pipes (|), chains (&&, ||, ;), globs (*, ?), quotes, > and >> redirection.',
          '  Git & Build Tools:',
          '    git (type "help git" for all subcommands), npm [test|run|ls],',
          '    ./gradlew [clean|build|test|tasks|--version], build',
        ].join('\n')
      );
    }

    case 'clear': {
      clearRequested = true;
      return ok('');
    }

    case 'true':
      return ok('');

    case 'false':
      return fail('', 1);

    case 'pwd':
      return ok(formatDisplayCwd(rt.cwd));

    case 'cd': {
      const target = args[0] || '~';
      if (target === '-') {
        const swapped = rt.prevCwd;
        nextPrevCwd = rt.cwd;
        nextCwd = swapped;
        return ok(formatDisplayCwd(nextCwd));
      }
      const resolved = resolveVirtualPath(rt.cwd, target);
      if (workingFiles[resolved] && !virtualDirExists(workingFiles, resolved)) {
        return fail(`bash: cd: ${target}: Not a directory`);
      }
      if (!virtualDirExists(workingFiles, resolved)) {
        return fail(`bash: cd: ${target}: No such file or directory`);
      }
      nextPrevCwd = rt.cwd;
      nextCwd = resolved;
      return ok('');
    }

    case 'ls': {
      let longFmt = false;
      let showAll = false;
      let recursive = false;
      const targets: string[] = [];

      for (const a of args) {
        if (a.startsWith('-') && a.length > 1) {
          if (a.includes('l')) longFmt = true;
          if (a.includes('a') || a.includes('A')) showAll = true;
          if (a.includes('R')) recursive = true;
        } else {
          targets.push(a);
        }
      }

      if (targets.length === 0) targets.push('.');

      const sections: string[] = [];
      for (let tIdx = 0; tIdx < targets.length; tIdx++) {
        const rawT = targets[tIdx];
        const resolved = resolveVirtualPath(rt.cwd, rawT);
        const directFile = workingFiles[resolved];

        if (directFile && !virtualDirExists(workingFiles, resolved)) {
          if (longFmt) {
            const d = new Date(directFile.lastModified).toISOString().slice(0, 16).replace('T', ' ');
            sections.push(`${directFile.mode === '100755' ? '-rwxr-xr-x' : '-rw-r--r--'}  ${formatBytes(directFile.size).padStart(8)}  ${d}  ${directFile.name}`);
          } else {
            sections.push(directFile.name);
          }
          continue;
        }

        if (!virtualDirExists(workingFiles, resolved)) {
          return fail(`ls: cannot access '${rawT}': No such file or directory`);
        }

        if (recursive) {
          const prefix = resolved ? `${resolved}/` : '';
          const matching = Object.keys(workingFiles)
            .filter((k) => k.startsWith(prefix))
            .sort();
          if (matching.length === 0) {
            sections.push('(empty directory)');
          } else if (longFmt) {
            for (const p of matching) {
              const f = workingFiles[p];
              const d = new Date(f.lastModified).toISOString().slice(0, 16).replace('T', ' ');
              sections.push(`${f.mode === '100755' ? '-rwxr-xr-x' : '-rw-r--r--'}  ${formatBytes(f.size).padStart(8)}  ${d}  ${p}`);
            }
          } else {
            sections.push(...matching);
          }
          continue;
        }

        const children = listDirectChildren(workingFiles, resolved, showAll);
        if (targets.length > 1) {
          sections.push(`${rawT}:`);
        }
        if (children.length === 0) {
          if (Object.keys(workingFiles).length === 0) {
            sections.push('(empty workspace)');
          }
        } else if (longFmt) {
          for (const entry of children) {
            if (entry.isDir) {
              sections.push(`drwxr-xr-x  ${'-'.padStart(8)}                    ${entry.name}/`);
            } else if (entry.file) {
              const d = new Date(entry.file.lastModified).toISOString().slice(0, 16).replace('T', ' ');
              sections.push(`${entry.file.mode === '100755' ? '-rwxr-xr-x' : '-rw-r--r--'}  ${formatBytes(entry.file.size).padStart(8)}  ${d}  ${entry.name}`);
            }
          }
        } else {
          sections.push(children.map((c) => (c.isDir ? `${c.name}/` : c.name)).join('   '));
        }
      }

      return ok(sections.join('\n'));
    }

    case 'tree': {
      let maxDepth = Infinity;
      let targetArg = '.';
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '-L' && args[i + 1]) {
          const parsed = parseInt(args[i + 1], 10);
          if (!Number.isNaN(parsed) && parsed > 0) maxDepth = parsed;
          i++;
        } else if (!args[i].startsWith('-')) {
          targetArg = args[i];
        }
      }
      const resolved = resolveVirtualPath(rt.cwd, targetArg);
      if (!virtualDirExists(workingFiles, resolved)) {
        return fail(`tree: '${targetArg}': No such directory`);
      }
      return ok(renderTree(workingFiles, resolved, maxDepth).join('\n'));
    }

    case 'mkdir': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length === 0) return fail('mkdir: missing operand');
      for (const rawTarget of targets) {
        const resolved = resolveVirtualPath(rt.cwd, rawTarget);
        if (!resolved) continue;
        if (workingFiles[resolved]) {
          return fail(`mkdir: cannot create directory '${rawTarget}': File exists`);
        }
        if (!virtualDirExists(workingFiles, resolved)) {
          const keepPath = `${resolved}/.gitkeep`;
          workingFiles[keepPath] = makeTextFile(keepPath, '');
          filesChanged = true;
        }
      }
      return ok('');
    }

    case 'touch': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length === 0) return fail('touch: missing file operand');
      for (const rawTarget of targets) {
        const resolved = resolveVirtualPath(rt.cwd, rawTarget);
        if (!resolved) return fail(`touch: invalid path '${rawTarget}'`);
        if (workingFiles[resolved]) {
          workingFiles[resolved] = {
            ...workingFiles[resolved],
            lastModified: Date.now(),
          };
        } else {
          workingFiles[resolved] = makeTextFile(resolved, '');
        }
        filesChanged = true;
      }
      return ok('');
    }

    case 'cp': {
      let recursive = false;
      const operands: string[] = [];
      for (const a of args) {
        if (a.startsWith('-') && (a.includes('r') || a.includes('R') || a.includes('a'))) {
          recursive = true;
        } else if (!a.startsWith('-')) {
          operands.push(a);
        }
      }
      if (operands.length < 2) return fail('cp: missing destination file operand');

      const dstRaw = operands[operands.length - 1];
      const dstResolved = resolveVirtualPath(rt.cwd, dstRaw);
      const sources = operands.slice(0, -1);
      const dstIsDir =
        dstRaw.endsWith('/') ||
        virtualDirExists(workingFiles, dstResolved) ||
        sources.length > 1;

      for (const srcRaw of sources) {
        const srcResolved = resolveVirtualPath(rt.cwd, srcRaw);
        const srcFile = workingFiles[srcResolved];
        const srcIsDir = virtualDirExists(workingFiles, srcResolved);

        if (!srcFile && !srcIsDir) {
          return fail(`cp: cannot stat '${srcRaw}': No such file or directory`);
        }
        if (srcIsDir && !recursive) {
          return fail(`cp: -r not specified; omitting directory '${srcRaw}'`);
        }

        if (srcFile) {
          const targetPath = dstIsDir
            ? (dstResolved ? `${dstResolved}/${getFileName(srcResolved)}` : getFileName(srcResolved))
            : dstResolved;
          workingFiles[targetPath] = {
            ...srcFile,
            path: targetPath,
            name: getFileName(targetPath),
            lastModified: Date.now(),
          };
          filesChanged = true;
        } else if (srcIsDir) {
          const prefix = `${srcResolved}/`;
          const baseName = getFileName(srcResolved);
          const targetBase = dstIsDir && dstResolved && virtualDirExists(workingFiles, dstResolved)
            ? `${dstResolved}/${baseName}`
            : dstResolved;
          for (const [k, f] of Object.entries({ ...workingFiles })) {
            if (k.startsWith(prefix)) {
              const rel = k.slice(prefix.length);
              const targetPath = targetBase ? `${targetBase}/${rel}` : rel;
              workingFiles[targetPath] = {
                ...f,
                path: targetPath,
                name: getFileName(targetPath),
                lastModified: Date.now(),
              };
            }
          }
          filesChanged = true;
        }
      }
      return ok('');
    }

    case 'mv': {
      const operands = args.filter((a) => !a.startsWith('-'));
      if (operands.length < 2) return fail('mv: missing destination file operand');

      const dstRaw = operands[operands.length - 1];
      const dstResolved = resolveVirtualPath(rt.cwd, dstRaw);
      const sources = operands.slice(0, -1);
      const dstIsDir =
        dstRaw.endsWith('/') ||
        virtualDirExists(workingFiles, dstResolved) ||
        sources.length > 1;

      for (const srcRaw of sources) {
        const srcResolved = resolveVirtualPath(rt.cwd, srcRaw);
        const srcFile = workingFiles[srcResolved];
        const srcIsDir = virtualDirExists(workingFiles, srcResolved);

        if (!srcFile && !srcIsDir) {
          return fail(`mv: cannot stat '${srcRaw}': No such file or directory`);
        }

        if (srcFile) {
          const targetPath = dstIsDir
            ? (dstResolved ? `${dstResolved}/${getFileName(srcResolved)}` : getFileName(srcResolved))
            : dstResolved;
          if (targetPath !== srcResolved) {
            workingFiles[targetPath] = {
              ...srcFile,
              path: targetPath,
              name: getFileName(targetPath),
              lastModified: Date.now(),
            };
            delete workingFiles[srcResolved];
            deletedPaths.push(srcResolved);
            filesChanged = true;
          }
        } else if (srcIsDir) {
          const prefix = `${srcResolved}/`;
          const baseName = getFileName(srcResolved);
          const targetBase = dstIsDir && virtualDirExists(workingFiles, dstResolved)
            ? (dstResolved ? `${dstResolved}/${baseName}` : baseName)
            : dstResolved;

          if (targetBase.startsWith(`${srcResolved}/`)) {
            return fail(`mv: cannot move '${srcRaw}' to a subdirectory of itself, '${dstRaw}'`);
          }

          for (const [k, f] of Object.entries({ ...workingFiles })) {
            if (k.startsWith(prefix)) {
              const rel = k.slice(prefix.length);
              const targetPath = targetBase ? `${targetBase}/${rel}` : rel;
              delete workingFiles[k];
              deletedPaths.push(k);
              workingFiles[targetPath] = {
                ...f,
                path: targetPath,
                name: getFileName(targetPath),
                lastModified: Date.now(),
              };
            }
          }
          filesChanged = true;
        }
      }
      return ok('');
    }

    case 'rm': {
      let isForce = false;
      let isRecursive = false;
      const targets: string[] = [];

      for (const a of args) {
        if (a.startsWith('-')) {
          if (a.includes('f') || a.includes('F')) isForce = true;
          if (a.includes('r') || a.includes('R')) isRecursive = true;
        } else {
          targets.push(a);
        }
      }

      if (targets.length === 0) return fail('rm: missing operand');

      const out: string[] = [];
      for (const target of targets) {
        const resolved = resolveVirtualPath(rt.cwd, target);
        if (!resolved) {
          return fail("rm: refusing to remove root workspace directory");
        }
        const isFile = Boolean(workingFiles[resolved]);
        const isDir = virtualDirExists(workingFiles, resolved);

        if (!isFile && !isDir) {
          if (!isForce) {
            return fail(`rm: cannot remove '${target}': No such file or directory`);
          }
          continue;
        }

        if (isDir && !isFile && !isRecursive) {
          return fail(`rm: cannot remove '${target}': Is a directory`);
        }

        if (isFile) {
          delete workingFiles[resolved];
          deletedPaths.push(resolved);
          filesChanged = true;
          out.push(`removed '${target}'`);
        }
        if (isDir && isRecursive) {
          const prefix = `${resolved}/`;
          for (const k of Object.keys(workingFiles)) {
            if (k.startsWith(prefix)) {
              delete workingFiles[k];
              deletedPaths.push(k);
            }
          }
          filesChanged = true;
          out.push(`removed '${target}'`);
        }
      }
      return ok(out.join('\n'));
    }

    case 'rmdir': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length === 0) return fail('rmdir: missing operand');
      for (const t of targets) {
        const resolved = resolveVirtualPath(rt.cwd, t);
        if (!resolved || !virtualDirExists(workingFiles, resolved)) {
          return fail(`rmdir: failed to remove '${t}': No such file or directory`);
        }
        const prefix = `${resolved}/`;
        const inside = Object.keys(workingFiles).filter((k) => k.startsWith(prefix));
        const onlyGitkeep = inside.length === 1 && inside[0] === `${resolved}/.gitkeep`;
        if (inside.length > 0 && !onlyGitkeep) {
          return fail(`rmdir: failed to remove '${t}': Directory not empty`);
        }
        if (onlyGitkeep) {
          delete workingFiles[`${resolved}/.gitkeep`];
          deletedPaths.push(`${resolved}/.gitkeep`);
          filesChanged = true;
        }
      }
      return ok('');
    }

    case 'cat': {
      let numbered = false;
      const fileArgs: string[] = [];
      for (const a of args) {
        if (a === '-n') numbered = true;
        else if (!a.startsWith('-')) fileArgs.push(a);
      }
      const { texts, err } = readTextSources(fileArgs, 'cat');
      if (err && texts.length === 0) return fail(err);
      let combined = texts.map((t) => t.content).join('');
      if (numbered) {
        combined = combined
          .split('\n')
          .map((line, i) => `${String(i + 1).padStart(5)}  ${line}`)
          .join('\n');
      }
      return err ? fail(err, 1, combined) : ok(combined);
    }

    case 'head':
    case 'tail': {
      let count = 10;
      let tailFromLine: number | null = null;
      let byteMode = false;
      const fileArgs: string[] = [];

      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-n' && args[i + 1]) {
          const rawVal = args[++i];
          if (cmd === 'tail' && rawVal.startsWith('+')) {
            const parsed = parseInt(rawVal.slice(1), 10);
            if (!Number.isNaN(parsed) && parsed >= 1) tailFromLine = parsed;
          } else {
            const parsed = parseInt(rawVal, 10);
            if (!Number.isNaN(parsed) && parsed >= 0) count = parsed;
          }
        } else if (a.startsWith('-n') && a.length > 2) {
          const rawVal = a.slice(2);
          if (cmd === 'tail' && rawVal.startsWith('+')) {
            const parsed = parseInt(rawVal.slice(1), 10);
            if (!Number.isNaN(parsed) && parsed >= 1) tailFromLine = parsed;
          } else {
            const parsed = parseInt(rawVal, 10);
            if (!Number.isNaN(parsed) && parsed >= 0) count = parsed;
          }
        } else if (a === '-c' && args[i + 1]) {
          byteMode = true;
          const parsed = parseInt(args[++i], 10);
          if (!Number.isNaN(parsed) && parsed >= 0) count = parsed;
        } else if (a.startsWith('-c') && a.length > 2) {
          byteMode = true;
          const parsed = parseInt(a.slice(2), 10);
          if (!Number.isNaN(parsed) && parsed >= 0) count = parsed;
        } else if (/^-\d+$/.test(a)) {
          count = parseInt(a.slice(1), 10);
        } else if (!a.startsWith('-')) {
          fileArgs.push(a);
        }
      }

      const { texts, err } = readTextSources(fileArgs, cmd);
      if (err && texts.length === 0) return fail(err);

      const blocks = texts.map((t) => {
        if (byteMode) {
          const body = cmd === 'head' ? t.content.slice(0, count) : (count === 0 ? '' : t.content.slice(-count));
          return texts.length > 1 ? `==> ${t.label} <==\n${body}` : body;
        }
        if (t.content === '') {
          return texts.length > 1 ? `==> ${t.label} <==\n` : '';
        }
        const lines = t.content.replace(/\n$/, '').split('\n');
        let sliced: string[];
        if (cmd === 'head') {
          sliced = lines.slice(0, count);
        } else if (tailFromLine !== null) {
          sliced = lines.slice(tailFromLine - 1);
        } else {
          sliced = count === 0 ? [] : lines.slice(-count);
        }
        const body = sliced.join('\n');
        return texts.length > 1 ? `==> ${t.label} <==\n${body}` : body;
      });
      return err ? fail(err, 1, blocks.join('\n')) : ok(blocks.join('\n'));
    }

    case 'wc': {
      let showL = false;
      let showW = false;
      let showC = false;
      const fileArgs: string[] = [];
      for (const a of args) {
        if (a.startsWith('-')) {
          if (a.includes('l')) showL = true;
          if (a.includes('w')) showW = true;
          if (a.includes('c')) showC = true;
        } else {
          fileArgs.push(a);
        }
      }
      if (!showL && !showW && !showC) {
        showL = showW = showC = true;
      }

      const { texts, err } = readTextSources(fileArgs, 'wc');
      if (err && texts.length === 0) return fail(err);

      const rows: string[] = [];
      let totalL = 0;
      let totalW = 0;
      let totalC = 0;

      for (const t of texts) {
        const l = t.content === '' ? 0 : t.content.split('\n').length - (t.content.endsWith('\n') ? 1 : 0);
        const w = t.content.trim() ? t.content.trim().split(/\s+/).length : 0;
        const c = t.content.length;
        totalL += l;
        totalW += w;
        totalC += c;
        const parts: string[] = [];
        if (showL) parts.push(String(l).padStart(6));
        if (showW) parts.push(String(w).padStart(6));
        if (showC) parts.push(String(c).padStart(6));
        if (t.label !== '(stdin)') parts.push(` ${t.label}`);
        rows.push(parts.join(' '));
      }

      if (texts.length > 1) {
        const parts: string[] = [];
        if (showL) parts.push(String(totalL).padStart(6));
        if (showW) parts.push(String(totalW).padStart(6));
        if (showC) parts.push(String(totalC).padStart(6));
        parts.push(' total');
        rows.push(parts.join(' '));
      }

      return err ? fail(err, 1, rows.join('\n')) : ok(rows.join('\n'));
    }

    case 'grep':
      return executeGrep(args, { defaultRecursive: false, forceFilename: false });

    case 'find': {
      const startArgs: string[] = [];
      let nameGlob: string | null = null;
      let nameInsensitive = false;
      let pathGlob: string | null = null;
      let pathInsensitive = false;
      let typeFilter: 'f' | 'd' | null = null;
      let maxDepth = Infinity;
      let minDepth = 0;
      let emptyOnly = false;

      let i = 0;
      while (i < args.length && !args[i].startsWith('-') && args[i] !== '!' && args[i] !== '(') {
        startArgs.push(args[i]);
        i++;
      }
      if (startArgs.length === 0) startArgs.push('.');

      for (; i < args.length; i++) {
        if (args[i] === '-name' && args[i + 1]) {
          nameGlob = args[++i];
          nameInsensitive = false;
        } else if (args[i] === '-iname' && args[i + 1]) {
          nameGlob = args[++i];
          nameInsensitive = true;
        } else if (args[i] === '-path' && args[i + 1]) {
          pathGlob = args[++i];
          pathInsensitive = false;
        } else if (args[i] === '-ipath' && args[i + 1]) {
          pathGlob = args[++i];
          pathInsensitive = true;
        } else if (args[i] === '-type' && args[i + 1]) {
          const t = args[++i];
          if (t === 'f' || t === 'd') typeFilter = t;
        } else if (args[i] === '-maxdepth' && args[i + 1]) {
          const d = parseInt(args[++i], 10);
          if (!Number.isNaN(d)) maxDepth = d;
        } else if (args[i] === '-mindepth' && args[i + 1]) {
          const d = parseInt(args[++i], 10);
          if (!Number.isNaN(d)) minDepth = d;
        } else if (args[i] === '-empty') {
          emptyOnly = true;
        }
      }

      const nameRegex = nameGlob ? globToRegex(nameGlob, nameInsensitive) : null;
      const pathRegex = pathGlob
        ? globToRegex(pathGlob.replace(/^\.\//, ''), pathInsensitive, true)
        : null;

      const allDirs = getAllDirectories(workingFiles);
      const resultSet = new Set<string>();

      const matchesFilters = (relPath: string, isDir: boolean, depth: number): boolean => {
        if (depth < minDepth || depth > maxDepth) return false;
        const name = relPath === '.' ? '.' : getFileName(relPath);
        if (nameRegex && !nameRegex.test(name)) return false;
        if (pathRegex && !pathRegex.test(relPath) && !pathRegex.test(`./${relPath}`)) return false;
        if (emptyOnly) {
          if (isDir) {
            const children = listDirectChildren(workingFiles, relPath === '.' ? '' : relPath, true);
            if (children.length > 0) return false;
          } else {
            const f = workingFiles[relPath];
            if (!f || f.size > 0) return false;
          }
        }
        return true;
      };

      for (const baseArg of startArgs) {
        const baseResolved = resolveVirtualPath(rt.cwd, baseArg);
        if (!virtualDirExists(workingFiles, baseResolved) && !workingFiles[baseResolved]) {
          return fail(`find: '${baseArg}': No such file or directory`);
        }

        const prefix = baseResolved ? `${baseResolved}/` : '';
        const baseDepth = baseResolved ? baseResolved.split('/').length : 0;

        if (typeFilter !== 'f') {
          if (!baseResolved) {
            if (matchesFilters('.', true, 0)) resultSet.add('.');
          } else if (allDirs.includes(baseResolved)) {
            if (matchesFilters(baseResolved, true, 0)) resultSet.add(baseResolved);
          }
          for (const d of allDirs) {
            if (d === baseResolved) continue;
            if (baseResolved && !d.startsWith(prefix)) continue;
            const depth = d.split('/').length - baseDepth;
            if (matchesFilters(d, true, depth)) resultSet.add(d);
          }
        }

        if (typeFilter !== 'd') {
          for (const fPath of Object.keys(workingFiles).sort()) {
            if (baseResolved && fPath !== baseResolved && !fPath.startsWith(prefix)) continue;
            const depth = fPath === baseResolved ? 0 : fPath.split('/').length - baseDepth;
            if (matchesFilters(fPath, false, depth)) resultSet.add(fPath);
          }
        }
      }

      return ok(Array.from(resultSet).sort().slice(0, 500).join('\n'));
    }

    case 'sort': {
      let reverse = false;
      let unique = false;
      let numeric = false;
      const fileArgs: string[] = [];
      for (const a of args) {
        if (a.startsWith('-') && a.length > 1) {
          if (a.includes('r')) reverse = true;
          if (a.includes('u')) unique = true;
          if (a.includes('n')) numeric = true;
        } else {
          fileArgs.push(a);
        }
      }
      const { texts, err } = readTextSources(fileArgs, 'sort');
      if (err && texts.length === 0) return fail(err);
      let lines = texts
        .map((t) => t.content.replace(/\n$/, ''))
        .join('\n')
        .split('\n');
      if (unique) lines = Array.from(new Set(lines));
      lines.sort((a, b) => {
        if (numeric) {
          return (parseFloat(a) || 0) - (parseFloat(b) || 0);
        }
        return a.localeCompare(b);
      });
      if (reverse) lines.reverse();
      return ok(lines.join('\n'));
    }

    case 'uniq': {
      let countFlag = false;
      let dupOnly = false;
      const fileArgs: string[] = [];
      for (const a of args) {
        if (a === '-c') countFlag = true;
        else if (a === '-d') dupOnly = true;
        else if (!a.startsWith('-')) fileArgs.push(a);
      }
      const { texts, err } = readTextSources(fileArgs, 'uniq');
      if (err && texts.length === 0) return fail(err);
      const lines = texts.map((t) => t.content.replace(/\n$/, '')).join('\n').split('\n');
      const groups: Array<{ line: string; count: number }> = [];
      for (const line of lines) {
        const prev = groups[groups.length - 1];
        if (prev && prev.line === line) {
          prev.count++;
        } else {
          groups.push({ line, count: 1 });
        }
      }
      const out = groups
        .filter((g) => (!dupOnly || g.count > 1))
        .map((g) => (countFlag ? `${String(g.count).padStart(6)} ${g.line}` : g.line));
      return ok(out.join('\n'));
    }

    case 'cut': {
      let delim = '\t';
      let fieldsSpec = '';
      const fileArgs: string[] = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith('-d')) {
          delim = a.length > 2 ? a.slice(2) : (args[++i] || '\t');
        } else if (a.startsWith('-f')) {
          fieldsSpec = a.length > 2 ? a.slice(2) : (args[++i] || '');
        } else if (!a.startsWith('-')) {
          fileArgs.push(a);
        }
      }
      if (!fieldsSpec) return fail('cut: you must specify a list of fields (-f)');
      const fieldIndices = fieldsSpec
        .split(',')
        .map((n) => parseInt(n.trim(), 10) - 1)
        .filter((n) => !Number.isNaN(n) && n >= 0);

      const { texts, err } = readTextSources(fileArgs, 'cut');
      if (err && texts.length === 0) return fail(err);
      const lines = texts.map((t) => t.content.replace(/\n$/, '')).join('\n').split('\n');
      const out = lines.map((line) => {
        const parts = line.split(delim);
        return fieldIndices.map((idx) => parts[idx] ?? '').join(delim);
      });
      return ok(out.join('\n'));
    }

    case 'tr': {
      let deleteMode = false;
      const positional: string[] = [];
      for (const a of args) {
        if (a === '-d') deleteMode = true;
        else if (!a.startsWith('-')) positional.push(a);
      }
      if (stdin === null) return fail('tr: expects piped stdin');
      const set1 = positional[0] || '';
      const set2 = positional[1] || '';
      if (!set1) return fail('tr: missing operand');

      let result = '';
      for (const ch of stdin) {
        const idx = set1.indexOf(ch);
        if (idx !== -1) {
          if (!deleteMode) {
            result += set2[Math.min(idx, Math.max(0, set2.length - 1))] ?? ch;
          }
        } else {
          result += ch;
        }
      }
      return ok(result);
    }

    case 'sed': {
      let inPlace = false;
      let backupExt: string | null = null;
      let extendedRegex = false;
      let quiet = false;
      const expressions: string[] = [];
      const rawNonFlagArgs: string[] = [];
      let afterDashDash = false;

      const looksLikeSedExpr = (val: string): boolean => {
        if (!val || val.length < 4) return false;
        if (val.startsWith('s') && val[1] && !/[A-Za-z0-9]/.test(val[1])) {
          return true;
        }
        return /^\/\S+\/d$/.test(val);
      };

      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (afterDashDash) {
          rawNonFlagArgs.push(a);
          continue;
        }
        if (a === '--') {
          afterDashDash = true;
          continue;
        }
        if (a === '-e' && args[i + 1] !== undefined) {
          expressions.push(args[++i]);
        } else if (a.startsWith('-e') && a.length > 2) {
          expressions.push(a.slice(2));
        } else if (a === '-i') {
          inPlace = true;
          const next = args[i + 1];
          if (next === '') {
            // macOS `sed -i ''` empty backup extension
            backupExt = '';
            i++;
          } else if (
            next !== undefined &&
            next.startsWith('.') &&
            !looksLikeSedExpr(next) &&
            args[i + 2] !== undefined
          ) {
            backupExt = next;
            i++;
          }
        } else if (a.startsWith('-i') && a.length > 2) {
          inPlace = true;
          backupExt = a.slice(2);
        } else if (a === '--in-place') {
          inPlace = true;
        } else if (a.startsWith('--in-place=')) {
          inPlace = true;
          backupExt = a.slice(11);
        } else if (a === '-E' || a === '-r' || a === '--regexp-extended') {
          extendedRegex = true;
        } else if (a === '-n' || a === '--quiet' || a === '--silent') {
          quiet = true;
        } else if (a.startsWith('-') && a.length > 1) {
          let consumedNext = false;
          for (let fIdx = 1; fIdx < a.length; fIdx++) {
            const flag = a[fIdx];
            if (flag === 'i') {
              inPlace = true;
              const rest = a.slice(fIdx + 1);
              if (rest.length > 0 && rest.startsWith('.')) {
                backupExt = rest;
                break;
              }
              if (fIdx === a.length - 1 && args[i + 1] === '') {
                backupExt = '';
                consumedNext = true;
              }
            } else if (flag === 'E' || flag === 'r') {
              extendedRegex = true;
            } else if (flag === 'n') {
              quiet = true;
            }
          }
          if (consumedNext) i++;
        } else {
          rawNonFlagArgs.push(a);
        }
      }

      const fileArgs = [...rawNonFlagArgs];
      if (expressions.length === 0) {
        const firstExpr = fileArgs.shift();
        if (!firstExpr) return fail('sed: missing script expression');
        expressions.push(firstExpr);
      }

      type SedAction =
        | { kind: 'sub'; regex: RegExp; rep: string; printMatch: boolean }
        | { kind: 'delete'; regex: RegExp };

      const splitSedEscaped = (body: string, delim: string): string[] => {
        const parts: string[] = [];
        let cur = '';
        for (let i = 0; i < body.length; i++) {
          const ch = body[i];
          if (ch === '\\' && i + 1 < body.length) {
            const next = body[i + 1];
            if (next === delim) {
              cur += delim;
              i++;
              continue;
            }
            cur += ch + next;
            i++;
            continue;
          }
          if (ch === delim) {
            parts.push(cur);
            cur = '';
          } else {
            cur += ch;
          }
        }
        parts.push(cur);
        return parts;
      };

      const expandSedRep = (repTemplate: string, matchStr: string, groups: string[]): string => {
        let out = '';
        for (let i = 0; i < repTemplate.length; i++) {
          const ch = repTemplate[i];
          if (ch === '\\' && i + 1 < repTemplate.length) {
            const next = repTemplate[i + 1];
            if (next >= '1' && next <= '9') {
              out += groups[parseInt(next, 10) - 1] ?? '';
              i++;
              continue;
            }
            if (next === 'n') {
              out += '\n';
              i++;
              continue;
            }
            if (next === 't') {
              out += '\t';
              i++;
              continue;
            }
            out += next;
            i++;
            continue;
          }
          if (ch === '&') {
            out += matchStr;
          } else {
            out += ch;
          }
        }
        return out;
      };

      const normalizeSedPattern = (pat: string): string => {
        if (extendedRegex) return pat;
        // Translate basic BRE escaped grouping/quantifiers cleanly to JS regex
        return pat
          .replace(/\\([+?|()])/g, '$1');
      };

      const actions: SedAction[] = [];
      for (const expr of expressions) {
        const trimmedExpr = expr.trim();
        if (trimmedExpr.startsWith('s') && trimmedExpr.length >= 2) {
          const delim = trimmedExpr[1];
          const parts = splitSedEscaped(trimmedExpr.slice(2), delim);
          if (parts.length < 2) {
            return fail(`sed: unterminated \`s' command: '${expr}'`);
          }
          const pat = normalizeSedPattern(parts[0] || '');
          const rep = parts[1] ?? '';
          const rawFlags = parts[2] || '';
          const regexFlags =
            (rawFlags.includes('g') ? 'g' : '') +
            (rawFlags.toLowerCase().includes('i') ? 'i' : '');
          const printMatch = rawFlags.includes('p');
          try {
            actions.push({ kind: 'sub', regex: new RegExp(pat, regexFlags), rep, printMatch });
          } catch (e: any) {
            return fail(`sed: invalid regex: ${e.message}`);
          }
        } else if (/^\/(?:\\.|[^/])+\/d$/.test(trimmedExpr)) {
          const inner = trimmedExpr.slice(1, -2);
          try {
            actions.push({ kind: 'delete', regex: new RegExp(normalizeSedPattern(inner)) });
          } catch (e: any) {
            return fail(`sed: invalid regex: ${e.message}`);
          }
        } else {
          return fail(`sed: unsupported expression '${expr}' (use s|pattern|replacement|g)`);
        }
      }

      const transformText = (inputText: string): string => {
        const hadTrailingNewline = inputText.endsWith('\n');
        const body = hadTrailingNewline ? inputText.slice(0, -1) : inputText;
        const lines = body === '' && !hadTrailingNewline ? [] : body.split('\n');
        const outLines: string[] = [];

        for (const origLine of lines) {
          let line = origLine;
          let deleted = false;
          let matchedPrint = false;

          for (const act of actions) {
            if (act.kind === 'delete') {
              act.regex.lastIndex = 0;
              if (act.regex.test(line)) {
                deleted = true;
                break;
              }
            } else {
              act.regex.lastIndex = 0;
              if (act.regex.test(line)) {
                act.regex.lastIndex = 0;
                line = line.replace(act.regex, (...cbArgs) => {
                  const fullMatch = String(cbArgs[0]);
                  const capGroups = cbArgs.slice(1, -2).map((g) => (g === undefined ? '' : String(g)));
                  return expandSedRep(act.rep, fullMatch, capGroups);
                });
                if (act.printMatch) matchedPrint = true;
              }
            }
          }

          if (deleted) continue;
          if (!quiet) {
            outLines.push(line);
          }
          if (matchedPrint) {
            outLines.push(line);
          }
        }

        if (outLines.length === 0) return '';
        return hadTrailingNewline ? `${outLines.join('\n')}\n` : outLines.join('\n');
      };

      if (inPlace) {
        if (fileArgs.length === 0) {
          return fail('sed: -i requires at least one input file');
        }
        for (const arg of fileArgs) {
          const resolved = resolveVirtualPath(rt.cwd, arg);
          const f = workingFiles[resolved];
          if (!f) {
            if (virtualDirExists(workingFiles, resolved)) {
              return fail(`sed: couldn't edit ${arg}: not a regular file`);
            }
            return fail(`sed: can't read ${arg}: No such file or directory`);
          }
          if (f.isBinary || f.content.startsWith('data:')) continue;
          const updated = transformText(f.content);
          if (backupExt) {
            const bakPath = `${resolved}${backupExt}`;
            workingFiles[bakPath] = makeTextFile(bakPath, f.content);
            filesChanged = true;
          }
          if (updated !== f.content) {
            workingFiles[resolved] = makeTextFile(resolved, updated);
            filesChanged = true;
          }
        }
        return ok('');
      }

      const { texts, err } = readTextSources(fileArgs, 'sed');
      if (err && texts.length === 0) return fail(err);
      const transformed = texts.map((t) => transformText(t.content)).join('');
      return err ? fail(err, 1, transformed) : ok(transformed);
    }

    case 'diff': {
      let unified = true;
      let ignoreCase = false;
      let ignoreSpace = false;
      let briefOnly = false;
      let recursive = false;
      const positional: string[] = [];

      for (const a of args) {
        if (a === '--unified') unified = true;
        else if (a === '--brief') briefOnly = true;
        else if (a.startsWith('-') && a.length > 1) {
          if (a.includes('u')) unified = true;
          if (a.includes('i')) ignoreCase = true;
          if (a.includes('w') || a.includes('b')) ignoreSpace = true;
          if (a.includes('q')) briefOnly = true;
          if (a.includes('r')) recursive = true;
        } else {
          positional.push(a);
        }
      }

      if (positional.length < 2) return fail('diff: missing operand after diff');
      const p1 = resolveVirtualPath(rt.cwd, positional[0]);
      const p2 = resolveVirtualPath(rt.cwd, positional[1]);
      const f1 = workingFiles[p1];
      const f2 = workingFiles[p2];
      const d1 = virtualDirExists(workingFiles, p1);
      const d2 = virtualDirExists(workingFiles, p2);

      const normalizeText = (s: string) => {
        let res = s;
        if (ignoreCase) res = res.toLowerCase();
        if (ignoreSpace) {
          res = res
            .split('\n')
            .map((line) => line.replace(/\s+/g, ' ').trim())
            .join('\n');
        }
        return res;
      };

      if (d1 && d2 && (!f1 || !f2)) {
        if (!recursive) return fail(`Common subdirectories or directories given (use -r for recursive diff)`);
        const pref1 = p1 ? `${p1}/` : '';
        const pref2 = p2 ? `${p2}/` : '';
        const rels1 = new Map<string, VFile>();
        const rels2 = new Map<string, VFile>();
        for (const [k, f] of Object.entries(workingFiles)) {
          if (k.startsWith(pref1)) rels1.set(k.slice(pref1.length), f);
          if (k.startsWith(pref2)) rels2.set(k.slice(pref2.length), f);
        }
        const allRels = Array.from(new Set([...rels1.keys(), ...rels2.keys()])).sort();
        const outLines: string[] = [];
        for (const rel of allRels) {
          const aFile = rels1.get(rel);
          const bFile = rels2.get(rel);
          if (aFile && !bFile) {
            outLines.push(`Only in ${p1 || '.'}: ${rel}`);
          } else if (!aFile && bFile) {
            outLines.push(`Only in ${p2 || '.'}: ${rel}`);
          } else if (aFile && bFile) {
            const left = normalizeText(aFile.content);
            const right = normalizeText(bFile.content);
            if (left !== right) {
              if (briefOnly) {
                outLines.push(`Files ${aFile.path} and ${bFile.path} differ`);
              } else {
                const fileDiff = computeFileDiff(rel, left, right);
                outLines.push(
                  ...formatUnifiedDiff(fileDiff, {
                    leftLabel: aFile.path,
                    rightLabel: bFile.path,
                    gitHeader: false,
                  })
                );
              }
            }
          }
        }
        if (outLines.length === 0) return ok('');
        return fail('', 1, outLines.join('\n'));
      }

      if (!f1) return fail(`diff: ${positional[0]}: No such file or directory`, 2);
      if (!f2) return fail(`diff: ${positional[1]}: No such file or directory`, 2);

      const leftText = f1.isBinary ? f1.content : normalizeText(f1.content);
      const rightText = f2.isBinary ? f2.content : normalizeText(f2.content);
      const rawDiff = computeFileDiff(p2, leftText, rightText);
      const changed = rawDiff.lines.filter((l) => l.type !== 'normal');
      if (changed.length === 0 && rawDiff.additions === 0 && rawDiff.deletions === 0) {
        return ok('');
      }
      if (briefOnly) {
        return fail('', 1, `Files ${p1} and ${p2} differ`);
      }
      if (unified) {
        const formatted = formatUnifiedDiff(rawDiff, {
          leftLabel: p1,
          rightLabel: p2,
          gitHeader: false,
        });
        return fail('', 1, formatted.join('\n'));
      }
      const fallback = [`--- ${p1}`, `+++ ${p2}`];
      for (const line of rawDiff.lines) {
        if (line.type === 'delete') fallback.push(`< ${line.content}`);
        else if (line.type === 'add') fallback.push(`> ${line.content}`);
      }
      return fail('', 1, fallback.join('\n'));
    }

    case 'zip': {
      let quiet = false;
      const positional: string[] = [];
      for (const a of args) {
        if (a.startsWith('-')) {
          if (a.includes('q')) quiet = true;
        } else {
          positional.push(a);
        }
      }
      if (positional.length < 2) {
        return fail('zip error: Invalid command arguments (usage: zip [-r] <archive.zip> <paths...>)');
      }
      const rawArchive = positional[0];
      const outPath = resolveVirtualPath(rt.cwd, rawArchive.endsWith('.zip') ? rawArchive : `${rawArchive}.zip`);
      const targets = positional.slice(1);
      const zip = new JSZip();
      const addedLogs: string[] = [];
      const seenFiles = new Set<string>();

      const addVFileToZip = (file: VFile) => {
        if (seenFiles.has(file.path) || file.path === outPath) return;
        seenFiles.add(file.path);
        const isBin =
          file.isBinary ||
          isBinaryExtension(getFileExtension(file.path)) ||
          file.content.startsWith('data:');
        if (file.content.startsWith('data:')) {
          const commaIdx = file.content.indexOf(',');
          const b64 = file.content.slice(commaIdx + 1);
          zip.file(file.path, b64, { base64: true });
        } else if (
          isBin &&
          file.content &&
          /^[A-Za-z0-9+/=\r\n]+$/.test(file.content.trim()) &&
          file.content.trim().length % 4 === 0
        ) {
          zip.file(file.path, file.content.trim(), { base64: true });
        } else {
          zip.file(file.path, file.content);
        }
        addedLogs.push(`  adding: ${file.path} (${formatBytes(file.size)})`);
      };

      for (const target of targets) {
        const resolved = resolveVirtualPath(rt.cwd, target);
        if (workingFiles[resolved]) {
          addVFileToZip(workingFiles[resolved]);
        } else if (virtualDirExists(workingFiles, resolved)) {
          const prefix = resolved ? `${resolved}/` : '';
          for (const k of Object.keys(workingFiles).sort()) {
            if (k.startsWith(prefix)) {
              addVFileToZip(workingFiles[k]);
            }
          }
        } else {
          return fail(`zip warning: name not matched: ${target}`, 12);
        }
      }

      if (seenFiles.size === 0) {
        return fail('zip error: Nothing to do!');
      }

      const uint8 = await zip.generateAsync({
        type: 'uint8array',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      let binaryStr = '';
      for (let i = 0; i < uint8.length; i++) {
        binaryStr += String.fromCharCode(uint8[i]);
      }
      const b64 = btoa(binaryStr);
      workingFiles[outPath] = {
        path: outPath,
        name: getFileName(outPath),
        content: `data:application/zip;base64,${b64}`,
        isBinary: true,
        size: uint8.length,
        lastModified: Date.now(),
        mode: '100644',
      };
      filesChanged = true;

      if (quiet) return ok('');
      return ok([...addedLogs, `Created ${outPath} (${formatBytes(uint8.length)})`].join('\n'));
    }

    case 'unzip': {
      let listOnly = false;
      let overwrite = true;
      let quiet = false;
      let destDir = '';
      let archiveArg = '';

      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-l') listOnly = true;
        else if (a === '-o') overwrite = true;
        else if (a === '-n') overwrite = false;
        else if (a === '-q') quiet = true;
        else if (a === '-d' && args[i + 1]) {
          destDir = resolveVirtualPath(rt.cwd, args[++i]);
        } else if (!a.startsWith('-')) {
          if (!archiveArg) archiveArg = a;
        }
      }

      if (!archiveArg) {
        return fail('Usage: unzip [-l] [-o|-n] <archive.zip> [-d dest_dir]');
      }
      const zipPath = resolveVirtualPath(rt.cwd, archiveArg);
      const zipFile = workingFiles[zipPath];
      if (!zipFile) {
        return fail(`unzip: cannot find or open ${archiveArg}`);
      }

      let rawBase64 = zipFile.content;
      if (rawBase64.startsWith('data:')) {
        const commaIdx = rawBase64.indexOf(',');
        rawBase64 = rawBase64.slice(commaIdx + 1);
      }

      let bytes: Uint8Array;
      try {
        const bin = atob(rawBase64.replace(/\s+/g, ''));
        bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      } catch (e: any) {
        return fail(`unzip: invalid archive encoding (${e.message})`);
      }

      try {
        const extracted = await extractZipInBrowser(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        const entries = Object.values(extracted).sort((a, b) => a.path.localeCompare(b.path));

        if (listOnly) {
          const listOut = [`Archive:  ${zipPath}`, '  Length      Name', '---------  ----'];
          let totalBytes = 0;
          for (const entry of entries) {
            totalBytes += entry.size;
            listOut.push(`${String(entry.size).padStart(9)}  ${entry.path}`);
          }
          listOut.push('---------  ----', `${String(totalBytes).padStart(9)}  ${entries.length} files`);
          return ok(listOut.join('\n'));
        }

        const outLogs: string[] = [`Archive:  ${zipPath}`];
        for (const entry of entries) {
          const targetPath = destDir ? `${destDir}/${entry.path}` : entry.path;
          if (!overwrite && workingFiles[targetPath]) {
            outLogs.push(`  skipping: ${targetPath}`);
            continue;
          }
          workingFiles[targetPath] = {
            ...entry,
            path: targetPath,
            name: getFileName(targetPath),
            lastModified: Date.now(),
          };
          outLogs.push(`  inflating: ${targetPath}`);
          filesChanged = true;
        }
        return ok(quiet ? '' : outLogs.join('\n'));
      } catch (e: any) {
        return fail(`unzip: failed to read zip archive: ${e.message}`);
      }
    }

    case 'tee': {
      let append = false;
      const targets: string[] = [];
      for (const a of args) {
        if (a === '-a' || a === '--append') append = true;
        else if (!a.startsWith('-')) targets.push(a);
      }
      const input = stdin ?? '';
      for (const target of targets) {
        const resolved = resolveVirtualPath(rt.cwd, target);
        if (!resolved) continue;
        const prev = workingFiles[resolved];
        const nextContent = append && prev && !prev.isBinary ? prev.content + input : input;
        workingFiles[resolved] = makeTextFile(resolved, nextContent);
        filesChanged = true;
      }
      return ok(input);
    }

    case 'basename': {
      const target = args[0];
      if (!target) return fail('basename: missing operand');
      const clean = target.replace(/\/+$/, '');
      const base = clean.split('/').pop() || clean;
      const suffix = args[1];
      if (suffix && base.endsWith(suffix)) {
        return ok(base.slice(0, base.length - suffix.length));
      }
      return ok(base);
    }

    case 'dirname': {
      const target = args[0];
      if (!target) return fail('dirname: missing operand');
      const clean = target.replace(/\/+$/, '');
      const idx = clean.lastIndexOf('/');
      return ok(idx <= 0 ? (clean.startsWith('/') ? '/' : '.') : clean.slice(0, idx));
    }

    case 'realpath': {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length === 0) return ok(formatDisplayCwd(rt.cwd));
      return ok(
        targets
          .map((t) => {
            const rel = resolveVirtualPath(rt.cwd, t);
            return rel ? `${WORKSPACE_ROOT_DISPLAY}/${rel}` : WORKSPACE_ROOT_DISPLAY;
          })
          .join('\n')
      );
    }

    case 'xargs': {
      if (stdin === null) return ok('');
      let nullDelim = false;
      let customDelim: string | null = null;
      let maxArgs: number | null = null;
      let replaceToken: string | null = null;
      let idx = 0;

      while (idx < args.length) {
        const a = args[idx];
        if (a === '--') {
          idx++;
          break;
        } else if (a === '-0' || a === '--null') {
          nullDelim = true;
          idx++;
        } else if (a === '-r' || a === '--no-run-if-empty') {
          idx++;
        } else if ((a === '-d' || a === '--delimiter') && args[idx + 1] !== undefined) {
          customDelim = unescapeEchoString(args[idx + 1]);
          idx += 2;
        } else if (a.startsWith('-d') && a.length > 2) {
          customDelim = unescapeEchoString(a.slice(2));
          idx++;
        } else if (a === '-n' && args[idx + 1] !== undefined) {
          const parsed = parseInt(args[idx + 1], 10);
          if (!Number.isNaN(parsed) && parsed > 0) maxArgs = parsed;
          idx += 2;
        } else if (a.startsWith('-n') && a.length > 2) {
          const parsed = parseInt(a.slice(2), 10);
          if (!Number.isNaN(parsed) && parsed > 0) maxArgs = parsed;
          idx++;
        } else if (a === '-I' && args[idx + 1] !== undefined) {
          replaceToken = args[idx + 1];
          idx += 2;
        } else if (a.startsWith('-I') && a.length > 2) {
          replaceToken = a.slice(2);
          idx++;
        } else {
          break;
        }
      }

      let items: string[];
      if (nullDelim) {
        items = stdin.split('\0').filter((s) => s.length > 0);
      } else if (customDelim !== null) {
        items = stdin.split(customDelim).map((s) => s.trim()).filter(Boolean);
      } else {
        // Split lines; keep lines containing spaces intact if they directly match a workspace file path
        const lines = stdin.split(/\r?\n/);
        items = [];
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          if (/\s/.test(trimmed) && workingFiles[resolveVirtualPath(rt.cwd, trimmed)]) {
            items.push(trimmed);
          } else {
            items.push(...trimmed.split(/\s+/).filter(Boolean));
          }
        }
      }

      if (items.length === 0) return ok('');

      const subCmd = args[idx] || 'echo';
      const baseSubArgs = args.slice(idx + 1);

      const batches: string[][] = [];
      if (replaceToken !== null) {
        for (const item of items) {
          batches.push(baseSubArgs.map((a) => (a.includes(replaceToken!) ? a.split(replaceToken!).join(item) : a)));
        }
      } else if (maxArgs !== null) {
        for (let b = 0; b < items.length; b += maxArgs) {
          batches.push([...baseSubArgs, ...items.slice(b, b + maxArgs)]);
        }
      } else {
        batches.push([...baseSubArgs, ...items]);
      }

      const combinedStdout: string[] = [];
      const combinedStderr: string[] = [];
      let aggExitCode = 0;

      for (const subArgs of batches) {
        const subRes = await runSingleCommand(subCmd, subArgs, null, rt);
        if (subRes.filesChanged) filesChanged = true;
        if (subRes.stashesChanged) {
          stashesChanged = true;
          nextStashes = subRes.nextStashes;
        }
        if (subRes.deletedPaths.length > 0) deletedPaths.push(...subRes.deletedPaths);
        if (subRes.openedFile) openedFile = subRes.openedFile;
        if (subRes.clearRequested) clearRequested = true;
        if (subRes.clearCommandHistoryRequested) clearCommandHistoryRequested = true;
        nextCwd = subRes.nextCwd;
        nextPrevCwd = subRes.nextPrevCwd;
        if (subRes.stdout) combinedStdout.push(subRes.stdout);
        if (subRes.stderr) combinedStderr.push(subRes.stderr);
        if (subRes.exitCode !== 0) aggExitCode = subRes.exitCode;
      }

      return aggExitCode === 0
        ? ok(combinedStdout.join('\n'), combinedStderr.join('\n'))
        : fail(combinedStderr.join('\n'), aggExitCode, combinedStdout.join('\n'));
    }

    case 'stat': {
      if (args.length === 0) return fail('stat: missing operand');
      const out: string[] = [];
      for (const a of args) {
        const resolved = resolveVirtualPath(rt.cwd, a);
        const f = workingFiles[resolved];
        if (f) {
          out.push(
            `  File: ${resolved}`,
            `  Size: ${f.size} (${formatBytes(f.size)})   Type: ${f.isBinary ? 'binary' : 'regular text file'}`,
            `  Mode: ${f.mode || '100644'}   Modified: ${new Date(f.lastModified).toISOString()}`
          );
        } else if (virtualDirExists(workingFiles, resolved)) {
          out.push(`  File: ${resolved || '/'}   Type: directory`);
        } else {
          return fail(`stat: cannot stat '${a}': No such file or directory`);
        }
      }
      return ok(out.join('\n'));
    }

    case 'du': {
      let human = false;
      let summaryOnly = false;
      const targets: string[] = [];
      for (const a of args) {
        if (a.startsWith('-')) {
          if (a.includes('h')) human = true;
          if (a.includes('s')) summaryOnly = true;
        } else {
          targets.push(a);
        }
      }
      if (targets.length === 0) targets.push('.');

      const lines: string[] = [];
      for (const t of targets) {
        const resolved = resolveVirtualPath(rt.cwd, t);
        const prefix = resolved ? `${resolved}/` : '';
        const matching = Object.values(workingFiles).filter(
          (f) => f.path === resolved || f.path.startsWith(prefix)
        );
        if (matching.length === 0 && !virtualDirExists(workingFiles, resolved)) {
          return fail(`du: cannot access '${t}': No such file or directory`);
        }
        const fmt = (bytes: number) => (human ? formatBytes(bytes).padEnd(9) : `${Math.ceil(bytes / 1024)}K`.padEnd(8));
        if (!summaryOnly) {
          for (const f of matching) {
            lines.push(`${fmt(f.size)} ${f.path}`);
          }
        }
        const totalBytes = matching.reduce((acc, f) => acc + f.size, 0);
        lines.push(`${fmt(totalBytes)} ${t}`);
      }
      return ok(lines.join('\n'));
    }

    case 'open':
    case 'code': {
      const target = args[0];
      if (!target) return fail(`Usage: ${cmd} <filename>`);
      const resolved = resolveVirtualPath(rt.cwd, target);
      if (!workingFiles[resolved]) {
        return fail(`${cmd}: ${target}: No such file`);
      }
      openedFile = resolved;
      rt.onOpenFile?.(resolved);
      return ok(`Opened ${resolved} in Editor.`);
    }

    case 'echo': {
      let noNewline = false;
      let interpEscapes = false;
      let startIdx = 0;
      while (startIdx < args.length && (args[startIdx] === '-n' || args[startIdx] === '-e')) {
        if (args[startIdx] === '-n') noNewline = true;
        if (args[startIdx] === '-e') interpEscapes = true;
        startIdx++;
      }
      let outStr = args.slice(startIdx).join(' ');
      if (interpEscapes) outStr = unescapeEchoString(outStr);
      return ok(noNewline ? outStr : `${outStr}\n`);
    }

    case 'printf': {
      if (args.length === 0) return fail('printf: usage: printf format [arguments]');
      return ok(formatPrintf(args[0], args.slice(1)));
    }

    case 'env':
    case 'printenv': {
      if (cmd === 'printenv' && args[0]) {
        const v = rt.env[args[0]];
        return v !== undefined ? ok(v) : fail('', 1);
      }
      return ok(
        Object.entries(rt.env)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}=${v}`)
          .join('\n')
      );
    }

    case 'export': {
      if (args.length === 0) {
        return ok(
          Object.entries(rt.env)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `declare -x ${k}="${v}"`)
            .join('\n')
        );
      }
      for (const a of args) {
        const eqIdx = a.indexOf('=');
        if (eqIdx > 0) {
          rt.env[a.slice(0, eqIdx)] = a.slice(eqIdx + 1);
        }
      }
      return ok('');
    }

    case 'unset': {
      for (const a of args) {
        delete rt.env[a];
      }
      return ok('');
    }

    case 'which':
    case 'type': {
      if (args.length === 0) return fail('', 1);
      const found: string[] = [];
      let allFound = true;
      for (const target of args) {
        if (KNOWN_COMMANDS.includes(target.toLowerCase())) {
          found.push(cmd === 'type' ? `${target} is a ZipStudio shell builtin` : `/usr/bin/${target}`);
        } else {
          found.push(`${target} not found`);
          allFound = false;
        }
      }
      return allFound ? ok(found.join('\n')) : fail(found.join('\n'));
    }

    case 'whoami':
      return ok(rt.env.USER || 'developer');

    case 'id':
      return ok(`uid=1000(${rt.env.USER || 'developer'}) gid=1000(workspace) groups=1000(workspace)`);

    case 'uname':
      return ok(
        args.includes('-a')
          ? 'ZipStudio-BrowserOS 6.8.0-wasm #1 SMP WebWorker x86_64/wasm32 GNU/Linux'
          : 'ZipStudio-BrowserOS'
      );

    case 'date':
      return ok(new Date().toString());

    case 'history': {
      if (args.includes('-c')) {
        clearCommandHistoryRequested = true;
        return ok('');
      }
      const limitArg = args.find((a) => /^\d+$/.test(a));
      const limit = limitArg ? parseInt(limitArg, 10) : rt.commandHistory.length;
      const sliceStart = Math.max(0, rt.commandHistory.length - limit);
      return ok(
        rt.commandHistory
          .slice(sliceStart)
          .map((c, idx) => `${String(sliceStart + idx + 1).padStart(4)}  ${c}`)
          .join('\n')
      );
    }

    case 'base64': {
      let decode = false;
      const fileArgs: string[] = [];
      for (const a of args) {
        if (a === '-d' || a === '--decode') decode = true;
        else if (!a.startsWith('-')) fileArgs.push(a);
      }

      if (fileArgs.length === 0 && stdin === null) {
        return fail('base64: missing file operand or stdin');
      }

      try {
        if (fileArgs.length > 0) {
          const outputs: string[] = [];
          for (const arg of fileArgs) {
            const p = resolveVirtualPath(rt.cwd, arg);
            const f = workingFiles[p];
            if (!f) {
              return fail(`base64: ${arg}: No such file or directory`);
            }
            if (decode) {
              const rawContent = f.content.startsWith('data:')
                ? f.content.slice(f.content.indexOf(',') + 1)
                : f.content;
              const binary = atob(rawContent.replace(/\s+/g, ''));
              const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
              outputs.push(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
            } else if (f.content.startsWith('data:')) {
              outputs.push(f.content.slice(f.content.indexOf(',') + 1));
            } else if (f.isBinary) {
              outputs.push(f.content);
            } else {
              const bytes = new TextEncoder().encode(f.content);
              let bin = '';
              for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
              outputs.push(btoa(bin));
            }
          }
          return ok(outputs.join('\n'));
        }

        const input = stdin || '';
        if (decode) {
          const clean = input.replace(/\s+/g, '');
          const binary = atob(clean);
          const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
          return ok(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
        } else {
          const bytes = new TextEncoder().encode(input);
          let bin = '';
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
          return ok(btoa(bin));
        }
      } catch (e: any) {
        return fail(`base64: invalid input (${e.message})`);
      }
    }

    case 'jq':
    case 'json': {
      let filter = '.';
      const fileArgs: string[] = [];
      for (const a of args) {
        if (a.startsWith('.') && a !== '.') {
          filter = a;
        } else if (a === '.') {
          filter = '.';
        } else if (!a.startsWith('-')) {
          fileArgs.push(a);
        }
      }
      const { texts, err } = readTextSources(fileArgs, cmd);
      if (err && texts.length === 0) return fail(err);
      const raw = texts.map((t) => t.content).join('');
      try {
        let parsed = JSON.parse(raw);
        if (filter !== '.') {
          const parts = filter.replace(/^\./, '').split('.').filter(Boolean);
          for (const key of parts) {
            if (parsed && typeof parsed === 'object') {
              parsed = parsed[key];
            } else {
              parsed = null;
              break;
            }
          }
        }
        return ok(JSON.stringify(parsed, null, 2));
      } catch (e: any) {
        return fail(`${cmd}: parse error: ${e.message}`);
      }
    }

    case 'node': {
      if (args.length === 0) {
        return fail('Usage: node -e "<javascript>" OR node <script.js>');
      }
      let code = '';
      if (args[0] === '-e' || args[0] === '--eval') {
        code = args.slice(1).join(' ');
      } else {
        const resolved = resolveVirtualPath(rt.cwd, args[0]);
        const file = workingFiles[resolved];
        if (!file) return fail(`node: cannot find module '${args[0]}'`);
        if (file.isBinary) return fail(`node: '${args[0]}' is a binary file`);
        code = file.content;
      }

      const logs: string[] = [];
      const fmtVal = (v: unknown): string => {
        if (typeof v === 'string') return v;
        try {
          return JSON.stringify(v, null, 2);
        } catch {
          return String(v);
        }
      };
      const virtualConsole = {
        log: (...v: unknown[]) => logs.push(v.map(fmtVal).join(' ')),
        info: (...v: unknown[]) => logs.push(v.map(fmtVal).join(' ')),
        warn: (...v: unknown[]) => logs.push(`[warn] ${v.map(fmtVal).join(' ')}`),
        error: (...v: unknown[]) => logs.push(`[error] ${v.map(fmtVal).join(' ')}`),
      };
      const requireMock = (mod: string) => {
        const rel = resolveVirtualPath(rt.cwd, mod);
        const jsonFile = workingFiles[rel] || workingFiles[`${rel}.json`];
        if (jsonFile && !jsonFile.isBinary) {
          return JSON.parse(jsonFile.content);
        }
        throw new Error(`Cannot find module '${mod}' in browser sandbox`);
      };

      try {
        const fn = new Function('console', 'require', 'process', code);
        const ret = fn(virtualConsole, requireMock, {
          env: rt.env,
          cwd: () => formatDisplayCwd(rt.cwd),
          argv: ['node', ...args],
        });
        if (ret !== undefined && logs.length === 0) {
          logs.push(fmtVal(ret));
        }
        return ok(logs.join('\n'));
      } catch (e: any) {
        return fail(`Uncaught ${e.name || 'Error'}: ${e.message}`, 1, logs.join('\n'));
      }
    }

    case './gradlew':
    case 'gradlew':
    case './gradle':
    case 'gradle': {
      const task = args[0] || 'tasks';
      const settingsFile = workingFiles['settings.gradle.kts'] || workingFiles['settings.gradle'];
      const moduleMatches = settingsFile
        ? Array.from(settingsFile.content.matchAll(/include\s*\(?\s*["'](:[^"']+)["']/g)).map((m) => m[1])
        : [':app'];
      const modules = moduleMatches.length > 0 ? moduleMatches : [':app'];

      if (task === 'clean') {
        rt.onCleanBuild?.();
        const lines = [
          '> Task :clean UP-TO-DATE',
          ...modules.map((m) => `> Task ${m}:clean`),
          '',
          'BUILD SUCCESSFUL in 1s',
          `${modules.length + 1} actionable tasks: ${modules.length} executed, 1 up-to-date`,
        ];
        return ok(lines.join('\n'));
      }
      if (task === 'build' || task === 'assemble' || task === 'assembleDebug' || task === 'assembleRelease') {
        const lines = [
          ...modules.map((m) => `> Task ${m}:compileKotlin`),
          `> Task ${modules[0]}:${task === 'build' ? 'assemble' : task}`,
          '',
          'BUILD SUCCESSFUL in 2s',
          `${modules.length + 1} actionable tasks: ${modules.length + 1} executed`,
        ];
        return ok(lines.join('\n'));
      }
      if (task === 'test') {
        return ok(
          [
            ...modules.map((m) => `> Task ${m}:test`),
            'BUILD SUCCESSFUL in 1s',
          ].join('\n')
        );
      }
      if (task === 'tasks') {
        return ok(
          [
            `Detected Gradle modules: ${modules.join(', ')}`,
            'Build tasks: assemble, assembleDebug, assembleRelease, build, clean',
            'Verification tasks: check, test',
          ].join('\n')
        );
      }
      if (task === '--version' || task === '-v') {
        return ok(
          [
            '------------------------------------------------------------',
            'Gradle 8.5',
            '------------------------------------------------------------',
            'Kotlin:       1.9.22',
            'Groovy:       3.0.17',
            'JVM:          17.0.9',
          ].join('\n')
        );
      }
      return ok(`> Task :${task}\nBUILD SUCCESSFUL in 850ms`);
    }

    case 'npm': {
      const sub = args[0] || '--help';
      const pkgFile = workingFiles['package.json'];
      let pkg: any = null;
      if (pkgFile && !pkgFile.isBinary) {
        try {
          pkg = JSON.parse(pkgFile.content);
        } catch {
          pkg = null;
        }
      }

      if (sub === '--version' || sub === '-v') return ok('10.8.2');
      if (sub === 'test' || (sub === 'run' && args[1] === 'test')) {
        return ok(
          [
            `> ${pkg?.name || 'project'}@${pkg?.version || '1.0.0'} test`,
            '✔ Virtual file system valid',
            '✔ All checks passed',
          ].join('\n')
        );
      }
      if (sub === 'ls' || sub === 'list') {
        if (!pkg) return fail('npm error: no package.json found in workspace root');
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        const entries = Object.entries(deps);
        if (entries.length === 0) return ok(`${pkg.name || 'project'}@${pkg.version || '1.0.0'}\n(empty)`);
        return ok(
          [
            `${pkg.name || 'project'}@${pkg.version || '1.0.0'}`,
            ...entries.map(([k, v], i) => `${i === entries.length - 1 ? '└──' : '├──'} ${k}@${v}`),
          ].join('\n')
        );
      }
      if (sub === 'run') {
        const scriptName = args[1];
        if (!scriptName) {
          const scripts = pkg?.scripts ? Object.entries(pkg.scripts) : [];
          if (scripts.length === 0) return ok('No scripts defined in package.json.');
          return ok(
            ['Lifecycle scripts available in package.json:', ...scripts.map(([k, v]) => `  ${k}: ${v}`)].join('\n')
          );
        }
        const scriptCmd = pkg?.scripts?.[scriptName];
        if (!scriptCmd) {
          return fail(`npm error: Missing script: "${scriptName}"`);
        }
        return ok(`> ${pkg?.name || 'project'} ${scriptName}\n> ${scriptCmd}\n✔ Script "${scriptName}" completed.`);
      }
      return ok(`npm: simulated '${args.join(' ')}'`);
    }

    case 'build': {
      const totalKB = Math.round(
        Object.values(workingFiles).reduce((a, b) => a + b.size, 0) / 1024
      );
      return ok(
        [
          'Validating project assets...',
          `✔ ${Object.keys(workingFiles).length} files indexed (${totalKB} KB total)`,
          'Ready for commit or .zip export.',
        ].join('\n')
      );
    }

    case 'git': {
      const sub = args[0];
      if (!sub || sub === '--help') {
        return runSingleCommand('help', ['git'], null, rt);
      }

      if (sub === 'grep') {
        return executeGrep(args.slice(1), { defaultRecursive: true, forceFilename: true });
      }

      if (sub === 'status') {
        const liveDiffs = computeWorkingTreeChanges(rt.baseFiles, workingFiles);
        const isShort = args.includes('-s') || args.includes('--short');
        if (isShort) {
          if (liveDiffs.length === 0) return ok('');
          return ok(
            liveDiffs
              .map((d) => `${d.status === 'added' ? 'A ' : d.status === 'deleted' ? 'D ' : ' M'} ${d.path}`)
              .join('\n')
          );
        }
        const out = [`On branch ${rt.activeBranch}`];
        if (rt.softResetTarget) {
          out.push(
            `HEAD rewound to [${rt.softResetTarget.shortId}] ${rt.softResetTarget.message}`,
            `  (use "git commit -m <message>" to publish squashed workspace)`,
            `  ${Object.keys(workingFiles).length} workspace files staged`
          );
        } else if (liveDiffs.length > 0) {
          out.push('Changes not staged / ready for commit:');
          liveDiffs.slice(0, 50).forEach((d) => {
            out.push(`  ${d.status.padEnd(9)} ${d.path}`);
          });
          if (liveDiffs.length > 50) {
            out.push(`  ... and ${liveDiffs.length - 50} more files`);
          }
        } else {
          out.push('nothing to commit, working tree clean');
        }
        return ok(out.join('\n'));
      }

      if (sub === 'diff') {
        const showStat = args.includes('--stat');
        const nameOnly = args.includes('--name-only');
        const nameStatus = args.includes('--name-status');
        const targetArg = args
          .slice(1)
          .find((a) => !a.startsWith('-') && a !== 'HEAD' && a !== '--');

        const liveDiffs = computeWorkingTreeChanges(rt.baseFiles, workingFiles);
        const filterPath = targetArg ? resolveVirtualPath(rt.cwd, targetArg) : null;
        const selectedDiffs = filterPath
          ? liveDiffs.filter((d) => d.path === filterPath || d.path.startsWith(`${filterPath}/`))
          : liveDiffs;

        if (selectedDiffs.length === 0) return ok('');
        if (nameOnly) {
          return ok(selectedDiffs.map((d) => d.path).join('\n'));
        }
        if (nameStatus) {
          return ok(
            selectedDiffs
              .map((d) => `${d.status === 'added' ? 'A' : d.status === 'deleted' ? 'D' : 'M'}\t${d.path}`)
              .join('\n')
          );
        }
        if (showStat) {
          return ok(
            selectedDiffs
              .map((d) => ` ${d.path} | +${d.additions} -${d.deletions} (${d.status})`)
              .join('\n')
          );
        }

        const chunks: string[] = [];
        for (const d of selectedDiffs.slice(0, 20)) {
          chunks.push(...formatUnifiedDiff(d, { contextLines: 3 }));
        }
        if (selectedDiffs.length > 20) {
          chunks.push(`... (${selectedDiffs.length - 20} more changed files omitted; run git diff <file>)`);
        }
        return ok(chunks.join('\n'));
      }

      if (sub === 'branch') {
        const deleteFlag = args.includes('-d') || args.includes('-D');
        const verboseFlag = args.includes('-v') || args.includes('-vv');
        const targetBranch = args.slice(1).find((a) => !a.startsWith('-'));

        if (deleteFlag) {
          if (!targetBranch) {
            return fail('fatal: branch name required');
          }
          if (targetBranch === rt.activeBranch) {
            return fail(`error: Cannot delete branch '${targetBranch}' checked out at '${WORKSPACE_ROOT_DISPLAY}'.`);
          }
          if (!rt.branches.some((b) => b.name === targetBranch)) {
            return fail(`error: branch '${targetBranch}' not found.`);
          }
          if (rt.onDeleteBranch) {
            try {
              await rt.onDeleteBranch(targetBranch);
            } catch (e: any) {
              return fail(`fatal: could not delete branch '${targetBranch}': ${e.message}`);
            }
          }
          rt.branches = rt.branches.filter((b) => b.name !== targetBranch);
          return ok(`Deleted branch ${targetBranch}.`);
        }

        if (!targetBranch) {
          const latestMsg = rt.commits[0]?.message || 'Workspace baseline';
          const latestSha = rt.commits[0]?.shortId || 'HEAD';
          return ok(
            rt.branches
              .map((b) => {
                const marker = b.name === rt.activeBranch ? '* ' : '  ';
                if (verboseFlag) {
                  return `${marker}${b.name.padEnd(18)} ${latestSha} ${latestMsg}`;
                }
                return `${marker}${b.name}`;
              })
              .join('\n')
          );
        }

        if (rt.branches.some((b) => b.name === targetBranch)) {
          return fail(`fatal: a branch named '${targetBranch}' already exists`);
        }
        if (rt.onCreateBranch) {
          try {
            await rt.onCreateBranch(targetBranch);
          } catch (e: any) {
            return fail(`fatal: could not create branch '${targetBranch}': ${e.message}`);
          }
        }
        rt.branches = [
          ...rt.branches.map((b) => ({ ...b, isCurrent: false })),
          {
            name: targetBranch,
            isCurrent: true,
            isDefault: false,
            commitSha: rt.commits[0]?.shortId || 'HEAD',
          },
        ];
        rt.activeBranch = targetBranch;
        return ok(`Created branch '${targetBranch}'`);
      }

      if (sub === 'restore' || sub === 'checkout' || sub === 'switch') {
        const dashDashIdx = args.indexOf('--');
        const createFlag = args.includes('-b') || args.includes('-c');
        const restorePaths = (targets: string[]): SingleCmdResult => {
          const restored: string[] = [];
          for (const rawTarget of targets) {
            const resolved = resolveVirtualPath(rt.cwd, rawTarget);
            if (rawTarget === '.' || virtualDirExists(workingFiles, resolved) || virtualDirExists(rt.baseFiles, resolved)) {
              const prefix = rawTarget === '.' || !resolved ? '' : `${resolved}/`;
              const liveChanges = computeWorkingTreeChanges(rt.baseFiles, workingFiles);
              for (const ch of liveChanges) {
                if (!prefix || ch.path === resolved || ch.path.startsWith(prefix)) {
                  if (rt.baseFiles[ch.path]) {
                    workingFiles[ch.path] = { ...rt.baseFiles[ch.path] };
                  } else {
                    delete workingFiles[ch.path];
                    deletedPaths.push(ch.path);
                  }
                  restored.push(ch.path);
                  filesChanged = true;
                }
              }
              continue;
            }

            const inBase = rt.baseFiles[resolved];
            const inCurr = workingFiles[resolved];
            if (!inBase && !inCurr) {
              return fail(`error: pathspec '${rawTarget}' did not match any file(s) known to git`);
            }
            if (inBase) {
              workingFiles[resolved] = { ...inBase };
              filesChanged = true;
              restored.push(resolved);
            } else if (inCurr) {
              delete workingFiles[resolved];
              deletedPaths.push(resolved);
              filesChanged = true;
              restored.push(resolved);
            }
          }
          return ok(
            restored.length > 0
              ? `Updated ${restored.length} path(s) from index baseline:\n  ${restored.join('\n  ')}`
              : 'Nothing to restore.'
          );
        };

        if (sub === 'restore') {
          const targets = args.slice(1).filter((a) => !a.startsWith('-'));
          if (targets.length === 0) return fail('fatal: you must specify path(s) to restore');
          return restorePaths(targets);
        }

        if (sub === 'checkout' && dashDashIdx !== -1) {
          const targets = args.slice(dashDashIdx + 1);
          if (targets.length === 0) return fail('fatal: missing pathspec after "--"');
          return restorePaths(targets);
        }

        const targetArg = args.slice(1).find((a) => !a.startsWith('-'));
        if (!targetArg) {
          return fail(`git ${sub}: missing branch name`);
        }
        if (createFlag) {
          if (rt.branches.some((b) => b.name === targetArg)) {
            return fail(`fatal: a branch named '${targetArg}' already exists`);
          }
          if (rt.onCreateBranch) {
            try {
              await rt.onCreateBranch(targetArg);
            } catch (e: any) {
              return fail(`fatal: ${e.message}`);
            }
          }
          rt.branches = [
            ...rt.branches.map((b) => ({ ...b, isCurrent: false })),
            {
              name: targetArg,
              isCurrent: true,
              isDefault: false,
              commitSha: rt.commits[0]?.shortId || 'HEAD',
            },
          ];
          rt.activeBranch = targetArg;
          return ok(`Switched to a new branch '${targetArg}'`);
        }

        const existsAsBranch = rt.branches.some((b) => b.name === targetArg);
        if (!existsAsBranch && sub === 'checkout') {
          const resolved = resolveVirtualPath(rt.cwd, targetArg);
          if (
            targetArg === '.' ||
            workingFiles[resolved] ||
            rt.baseFiles[resolved] ||
            virtualDirExists(workingFiles, resolved) ||
            virtualDirExists(rt.baseFiles, resolved)
          ) {
            return restorePaths(args.slice(1).filter((a) => !a.startsWith('-')));
          }
          return fail(`error: pathspec '${targetArg}' did not match any branch or file (use -b to create branch)`);
        }

        if (!existsAsBranch) {
          return fail(`error: invalid branch '${targetArg}' (use -c to create)`);
        }
        if (rt.onSwitchBranch) {
          try {
            await rt.onSwitchBranch(targetArg);
          } catch (e: any) {
            return fail(`fatal: ${e.message}`);
          }
        }
        rt.activeBranch = targetArg;
        rt.branches = rt.branches.map((b) => ({ ...b, isCurrent: b.name === targetArg }));
        return ok(`Switched to branch '${targetArg}'`);
      }

      if (sub === 'stash') {
        const subCmd = args[1] && !args[1].startsWith('-') ? args[1].toLowerCase() : 'push';

        const parseStashIndex = (ref?: string): number => {
          if (!ref) return 0;
          const m = ref.match(/^stash@\{(\d+)\}$/);
          if (m) return parseInt(m[1], 10);
          if (/^\d+$/.test(ref)) return parseInt(ref, 10);
          return 0;
        };

        if (subCmd === 'list') {
          if (nextStashes.length === 0) return ok('');
          return ok(
            nextStashes
              .map((s, idx) => `stash@{${idx}}: ${s.message}`)
              .join('\n')
          );
        }

        if (subCmd === 'clear') {
          nextStashes = [];
          stashesChanged = true;
          return ok('Cleared all stash entries.');
        }

        if (subCmd === 'drop') {
          if (nextStashes.length === 0) return fail('error: No stash entries found.');
          const idx = parseStashIndex(args[2]);
          if (idx < 0 || idx >= nextStashes.length) return fail(`error: stash@{${idx}} is not a valid reference`);
          const removed = nextStashes[idx];
          nextStashes = nextStashes.filter((_, i) => i !== idx);
          stashesChanged = true;
          return ok(`Dropped stash@{${idx}} (${removed.id})`);
        }

        if (subCmd === 'show') {
          if (nextStashes.length === 0) return fail('error: No stash entries found.');
          const idx = parseStashIndex(args[2]);
          const entry = nextStashes[idx];
          if (!entry) return fail(`error: stash@{${idx}} is not a valid reference`);
          if (args.includes('-p')) {
            const patchLines: string[] = [];
            for (const ch of entry.changes) {
              const orig = rt.baseFiles[ch.path]?.content ?? null;
              const curr = ch.file?.content ?? null;
              patchLines.push(...formatUnifiedDiff(computeFileDiff(ch.path, orig, curr)));
            }
            return ok(patchLines.join('\n'));
          }
          return ok(
            [
              ...entry.changes.map((c) => ` ${c.path} | (${c.action})`),
              ` ${entry.changes.length} file(s) changed`,
            ].join('\n')
          );
        }

        if (subCmd === 'apply' || subCmd === 'pop') {
          if (nextStashes.length === 0) return fail('error: No stash entries found.');
          const idx = parseStashIndex(args[2]);
          const entry = nextStashes[idx];
          if (!entry) return fail(`error: stash@{${idx}} is not a valid reference`);

          for (const ch of entry.changes) {
            if (ch.action === 'deleted') {
              delete workingFiles[ch.path];
              deletedPaths.push(ch.path);
            } else if (ch.file) {
              workingFiles[ch.path] = { ...ch.file, lastModified: Date.now() };
            }
            filesChanged = true;
          }

          if (subCmd === 'pop') {
            nextStashes = nextStashes.filter((_, i) => i !== idx);
            stashesChanged = true;
            return ok(`Restored ${entry.changes.length} file(s) and dropped stash@{${idx}} (${entry.id}).`);
          }
          return ok(`Applied stash@{${idx}} (${entry.changes.length} file(s) updated).`);
        }

        // stash / stash push
        let customMsg = '';
        const mIdx = args.indexOf('-m');
        if (mIdx !== -1 && args[mIdx + 1]) customMsg = args[mIdx + 1];
        else {
          const longMsg = args.find((a) => a.startsWith('--message='));
          if (longMsg) customMsg = longMsg.slice(10);
        }

        const liveDiffs = computeWorkingTreeChanges(rt.baseFiles, workingFiles);
        if (liveDiffs.length === 0) {
          return ok('No local changes to save');
        }

        const changes: ShellStashFileChange[] = [];
        for (const d of liveDiffs) {
          if (d.status === 'deleted') {
            changes.push({ path: d.path, action: 'deleted' });
            if (rt.baseFiles[d.path]) {
              workingFiles[d.path] = { ...rt.baseFiles[d.path] };
            }
          } else {
            const currFile = workingFiles[d.path];
            if (currFile) {
              changes.push({
                path: d.path,
                action: d.status,
                file: { ...currFile },
              });
            }
            if (d.status === 'added') {
              delete workingFiles[d.path];
              deletedPaths.push(d.path);
            } else if (rt.baseFiles[d.path]) {
              workingFiles[d.path] = { ...rt.baseFiles[d.path] };
            }
          }
        }
        filesChanged = true;

        const id = Math.random().toString(16).slice(2, 9);
        const latestCommit = rt.commits[0];
        const defaultLabel = latestCommit
          ? `WIP on ${rt.activeBranch}: ${latestCommit.shortId} ${latestCommit.message}`
          : `WIP on ${rt.activeBranch}: working tree snapshot`;
        const entry: ShellStashEntry = {
          id,
          message: customMsg ? `On ${rt.activeBranch}: ${customMsg}` : defaultLabel,
          branch: rt.activeBranch,
          createdAt: Date.now(),
          changes,
        };
        nextStashes = [entry, ...nextStashes];
        stashesChanged = true;

        return ok(`Saved working directory and index state ${entry.message}`);
      }

      if (sub === 'add') {
        const target = args[1];
        if (!target) return fail('Nothing specified, nothing added.\nMaybe you wanted to say "git add ."?');
        return ok(`Staged '${target}' for commit (${rt.diffs.length} changed file(s) tracked).`);
      }

      if (sub === 'remote') {
        if (!rt.selectedRepo) return ok('(no remote repository selected; local workspace)');
        const url = rt.selectedRepo.htmlUrl !== '#'
          ? `${rt.selectedRepo.htmlUrl}.git`
          : `local://${rt.selectedRepo.fullName}`;
        if (args.includes('-v')) {
          return ok(`origin  ${url} (fetch)\norigin  ${url} (push)`);
        }
        return ok('origin');
      }

      if (sub === 'rev-parse') {
        if (args.includes('--abbrev-ref')) return ok(rt.activeBranch);
        const head = rt.commits[0];
        if (!head) return ok('HEAD');
        return ok(args.includes('--short') ? head.shortId : head.id);
      }

      if (sub === 'show') {
        const sha = args[1] && args[1] !== 'HEAD' ? args[1] : null;
        const c = sha
          ? rt.commits.find((cm) => cm.shortId.startsWith(sha) || cm.id.startsWith(sha))
          : rt.commits[0];
        if (!c) return fail(`fatal: bad object ${sha || 'HEAD'}`);
        return ok(
          [
            `commit ${c.id}`,
            `Author: ${c.author.name} <${c.author.email}>`,
            `Date:   ${new Date(c.timestamp).toLocaleString()}`,
            `Branch: ${c.branch}`,
            `Files changed: ${c.filesChanged}`,
            '',
            `    ${c.message}`,
          ].join('\n')
        );
      }

      if (sub === 'log') {
        let limit = 15;
        let oneline = args.includes('--oneline');
        let grepQuery = '';

        for (let i = 1; i < args.length; i++) {
          if (args[i] === '-n' && args[i + 1]) {
            const p = parseInt(args[++i], 10);
            if (!Number.isNaN(p) && p > 0) limit = p;
          } else if (/^-\d+$/.test(args[i])) {
            limit = parseInt(args[i].slice(1), 10);
          } else if (args[i].startsWith('--grep=')) {
            grepQuery = args[i].slice(7).toLowerCase();
          }
        }

        const matching = grepQuery
          ? rt.commits.filter((c) => c.message.toLowerCase().includes(grepQuery))
          : rt.commits;
        const shown = matching.slice(0, limit);
        if (shown.length === 0) return ok('(No matching commits recorded)');

        if (oneline) {
          return ok(shown.map((c) => `${c.shortId} ${c.message}`).join('\n'));
        }
        const out: string[] = [];
        shown.forEach((c) => {
          out.push(
            `commit ${c.shortId} (${c.branch})`,
            `Author: ${c.author.name} <${c.author.email}>`,
            `Date:   ${new Date(c.timestamp).toLocaleString()}`,
            `    ${c.message}`,
            ''
          );
        });
        if (matching.length > limit) {
          out.push(`... and ${matching.length - limit} more commits. (Use 'git log -n ${matching.length}' to show all)`);
        }
        return ok(out.join('\n'));
      }

      if (sub === 'reset') {
        let mode: 'soft' | 'mixed' | 'hard' = 'mixed';
        let count = 1;
        let forcePush = false;

        for (const a of args.slice(1)) {
          if (a === '--soft') mode = 'soft';
          else if (a === '--hard') mode = 'hard';
          else if (a === '--mixed') mode = 'mixed';
          else if (a === '--force' || a === '-f') forcePush = true;
          else if (/^HEAD~\d+$/i.test(a)) {
            const num = parseInt(a.replace(/head~/i, ''), 10);
            if (!Number.isNaN(num) && num > 0) count = num;
          } else if (a.startsWith('~')) {
            const num = parseInt(a.slice(1), 10);
            if (!Number.isNaN(num) && num > 0) count = num;
          } else if (/^\d+$/.test(a)) {
            count = parseInt(a, 10);
          } else if (!a.startsWith('-')) {
            const idx = rt.commits.findIndex((c) => c.shortId.startsWith(a) || c.id.startsWith(a));
            if (idx >= 0) count = idx + 1;
          }
        }

        if (rt.onGitReset) {
          try {
            await rt.onGitReset(mode, count, forcePush);
            const target = rt.commits[count] || rt.commits[rt.commits.length - 1];
            const targetMsg = target
              ? `HEAD is now at ${target.shortId} ${target.message}`
              : `HEAD is now at HEAD~${count}`;
            return ok(
              [
                targetMsg,
                mode === 'soft'
                  ? `✔ Workspace files preserved (${Object.keys(workingFiles).length} files staged from ${count} commit(s)).`
                  : mode === 'hard'
                  ? '✔ Workspace tree reset to target commit.'
                  : '✔ Unstaged changes in working tree.',
              ].join('\n')
            );
          } catch (e: any) {
            return fail(`fatal: git reset error: ${e.message}`);
          }
        }
        return ok(`git: reset executed for ${count} commit(s).`);
      }

      if (sub === 'commit') {
        let message = '';
        const mIdx = args.indexOf('-m');
        if (mIdx !== -1 && args[mIdx + 1]) {
          message = args[mIdx + 1];
        } else {
          message = 'Update workspace changes';
        }
        if (rt.onCommit) {
          try {
            await rt.onCommit(message);
            return ok(`[${rt.activeBranch}] Committed "${message}"`);
          } catch (e: any) {
            return fail(`fatal: commit failed: ${e.message}`);
          }
        }
        return ok(`git commit: "${message}"`);
      }

      if (sub === 'push') {
        return ok(`Everything up-to-date on branch '${rt.activeBranch}'.`);
      }

      return fail(`git: '${sub}' is not supported. Type 'help git' for supported subcommands.`);
    }

    default:
      return fail(`bash: ${cmdRaw}: command not found. Type 'help' for available commands.`, 127);
  }
}

/**
 * Provides bash-style Tab autocomplete for command names or workspace paths.
 */
export function getAutocompleteSuggestions(
  input: string,
  cwd: string,
  files: Record<string, VFile>
): { completedInput: string | null; candidates: string[] } {
  // Find the active word at the end of the input
  const match = input.match(/(?:^|\s)([^\s]*)$/);
  if (!match) return { completedInput: null, candidates: [] };
  const partial = match[1];
  const prefixBefore = input.slice(0, input.length - partial.length);
  const beforeTrimmed = prefixBefore.trim();

  const isCommandPosition =
    beforeTrimmed === '' ||
    beforeTrimmed.endsWith('&&') ||
    beforeTrimmed.endsWith('||') ||
    beforeTrimmed.endsWith(';') ||
    beforeTrimmed.endsWith('|');

  if (isCommandPosition) {
    const matches = KNOWN_COMMANDS.filter((c) => c.startsWith(partial.toLowerCase())).sort();
    if (matches.length === 1) {
      return { completedInput: `${prefixBefore}${matches[0]} `, candidates: [] };
    }
    if (matches.length > 1) {
      const common = longestCommonPrefix(matches);
      return {
        completedInput: common.length > partial.length ? `${prefixBefore}${common}` : null,
        candidates: matches,
      };
    }
    return { completedInput: null, candidates: [] };
  }

  // Path completion relative to cwd
  const lastSlash = partial.lastIndexOf('/');
  const dirPart = lastSlash >= 0 ? partial.slice(0, lastSlash) : '';
  const namePrefix = lastSlash >= 0 ? partial.slice(lastSlash + 1) : partial;
  const targetDir = dirPart ? resolveVirtualPath(cwd, dirPart) : cwd;

  const children = listDirectChildren(files, targetDir, true);
  const matchingEntries = children
    .filter((c) => c.name.startsWith(namePrefix))
    .map((c) => (c.isDir ? `${c.name}/` : c.name));

  if (matchingEntries.length === 1) {
    const replacement = dirPart ? `${dirPart}/${matchingEntries[0]}` : matchingEntries[0];
    const trailingSpace = matchingEntries[0].endsWith('/') ? '' : ' ';
    return { completedInput: `${prefixBefore}${replacement}${trailingSpace}`, candidates: [] };
  }

  if (matchingEntries.length > 1) {
    const common = longestCommonPrefix(matchingEntries);
    const replacement = dirPart ? `${dirPart}/${common}` : common;
    return {
      completedInput: common.length > namePrefix.length ? `${prefixBefore}${replacement}` : null,
      candidates: matchingEntries,
    };
  }

  return { completedInput: null, candidates: [] };
}

function longestCommonPrefix(items: string[]): string {
  if (items.length === 0) return '';
  let prefix = items[0];
  for (let i = 1; i < items.length; i++) {
    while (!items[i].startsWith(prefix) && prefix.length > 0) {
      prefix = prefix.slice(0, -1);
    }
  }
  return prefix;
}
