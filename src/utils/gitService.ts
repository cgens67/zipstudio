/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { isBinaryExtension, getMimeType } from './fileSystem';

export interface VFileRef {
  path: string;
  name: string;
  content: string;
  isBinary: boolean;
  size: number;
  lastModified: number;
  mode?: string;
  sha?: string;
}

export interface GitCommit {
  id: string;
  shortId: string;
  message: string;
  description?: string;
  author: {
    name: string;
    email: string;
    avatarUrl?: string;
  };
  timestamp: number;
  branch: string;
  filesChanged: number;
}

export interface GitBranch {
  name: string;
  isCurrent: boolean;
  isDefault: boolean;
  commitSha: string;
}

export interface FileDiffLine {
  type: 'add' | 'delete' | 'normal';
  oldLineNumber?: number;
  newLineNumber?: number;
  content: string;
}

export interface FileDiff {
  path: string;
  status: 'modified' | 'added' | 'deleted';
  lines: FileDiffLine[];
  additions: number;
  deletions: number;
}

export interface GitHubComment {
  id: number | string;
  body: string;
  author: {
    login: string;
    avatarUrl?: string;
  };
  authorAssociation?: string;
  createdAt: number;
  updatedAt?: number;
  htmlUrl?: string;
  kind?: 'issue_comment' | 'pr_review_comment' | 'pr_review' | 'commit_comment';
  path?: string;
  line?: number;
  diffHunk?: string;
  reviewState?: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED';
}

export interface GitHubLabel {
  id: number | string;
  name: string;
  color: string;
}

export interface GitHubIssue {
  id: number;
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  author: {
    login: string;
    avatarUrl?: string;
  };
  labels: GitHubLabel[];
  commentsCount: number;
  createdAt: number;
  updatedAt?: number;
  htmlUrl?: string;
  comments?: GitHubComment[];
}

export interface PullRequestReview {
  id: string;
  author: string;
  avatarUrl?: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED';
  body: string;
  submittedAt: number;
}

export interface PullRequest {
  id: number;
  number: number;
  title: string;
  description: string;
  headBranch: string;
  baseBranch: string;
  state: 'open' | 'closed' | 'merged';
  author: {
    login: string;
    avatarUrl: string;
  };
  createdAt: number;
  updatedAt?: number;
  htmlUrl?: string;
  commentsCount?: number;
  reviews: PullRequestReview[];
  diffs: FileDiff[];
  comments?: GitHubComment[];
}

export interface GitHubUser {
  login: string;
  name: string;
  avatarUrl: string;
  htmlUrl: string;
  publicRepos: number;
  scopes?: string[];
}

export interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  description?: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
  updatedAt: string;
}

export function sanitizeGitHubToken(raw: string): string {
  if (!raw) return '';
  let token = raw.trim();
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'")) ||
    (token.startsWith('`') && token.endsWith('`'))
  ) {
    token = token.slice(1, -1).trim();
  }
  token = token.replace(/^Authorization:\s*/i, '').trim();
  token = token.replace(/^(Bearer|token)\s+/i, '').trim();
  token = token.replace(/[\s\r\n\u200B-\u200D\uFEFF]/g, '');
  return token;
}

export class GitHubApiError extends Error {
  status: number;
  isAuthError: boolean;
  isPermissionError: boolean;
  isRateLimitError: boolean;
  retryAfterSeconds?: number;
  rawMessage: string;
  documentationUrl?: string;

  constructor(
    status: number,
    message: string,
    rawMessage?: string,
    documentationUrl?: string,
    options?: { isRateLimitError?: boolean; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.isAuthError = status === 401;
    this.isRateLimitError = Boolean(options?.isRateLimitError) || status === 429;
    this.isPermissionError = status === 403 && !this.isRateLimitError;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.rawMessage = rawMessage || message;
    this.documentationUrl = documentationUrl;
  }
}

export function isGitHubAuthError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof GitHubApiError) return err.isAuthError;
  const msg = String((err as any)?.message || err).toLowerCase();
  return (
    msg.includes('bad credentials') ||
    msg.includes('401') ||
    msg.includes('requires authentication') ||
    msg.includes('token expired')
  );
}

/**
 * Computes a line-by-line diff between original content and current content.
 */
export function computeFileDiff(path: string, originalContent: string | null, currentContent: string | null): FileDiff {
  // Fast path for binary files (data URLs like images, jars, audio, video)
  const isOrigBinary = originalContent !== null && originalContent.startsWith('data:');
  const isCurrBinary = currentContent !== null && currentContent.startsWith('data:');
  if (isOrigBinary || isCurrBinary) {
    const isAdded = originalContent === null;
    const isDeleted = currentContent === null;
    return {
      path,
      status: isAdded ? 'added' : isDeleted ? 'deleted' : 'modified',
      lines: [],
      additions: isAdded ? 1 : 0,
      deletions: isDeleted ? 1 : 0,
    };
  }

  if (originalContent === null && currentContent !== null) {
    // Added file
    const newLines = currentContent.split('\n');
    const lines: FileDiffLine[] = newLines.slice(0, 1000).map((line, idx) => ({
      type: 'add',
      newLineNumber: idx + 1,
      content: line,
    }));
    return {
      path,
      status: 'added',
      lines,
      additions: newLines.length,
      deletions: 0,
    };
  }

  if (originalContent !== null && currentContent === null) {
    // Deleted file
    const oldLines = originalContent.split('\n');
    const lines: FileDiffLine[] = oldLines.slice(0, 1000).map((line, idx) => ({
      type: 'delete',
      oldLineNumber: idx + 1,
      content: line,
    }));
    return {
      path,
      status: 'deleted',
      lines,
      additions: 0,
      deletions: oldLines.length,
    };
  }

  const oldLines = (originalContent || '').split('\n');
  const newLines = (currentContent || '').split('\n');

  // Fast path for huge text files (> 2000 lines) to prevent freezing the UI
  if (oldLines.length > 2000 || newLines.length > 2000) {
    return {
      path,
      status: 'modified',
      lines: [
        {
          type: 'normal',
          oldLineNumber: 1,
          newLineNumber: 1,
          content: `[Large file: ${newLines.length} lines. Detailed inline diff truncated for performance]`,
        },
      ],
      additions: Math.max(0, newLines.length - oldLines.length),
      deletions: Math.max(0, oldLines.length - newLines.length),
    };
  }

  const diffLines: FileDiffLine[] = [];
  let additions = 0;
  let deletions = 0;

  // Simple Myers/LCS approximation for clean readable visual diffs
  let oldIdx = 0;
  let newIdx = 0;

  while (oldIdx < oldLines.length || newIdx < newLines.length) {
    if (oldIdx < oldLines.length && newIdx < newLines.length) {
      if (oldLines[oldIdx] === newLines[newIdx]) {
        diffLines.push({
          type: 'normal',
          oldLineNumber: oldIdx + 1,
          newLineNumber: newIdx + 1,
          content: oldLines[oldIdx],
        });
        oldIdx++;
        newIdx++;
      } else {
        // Lookahead to see if next line matches
        const nextMatchInNew = newLines.slice(newIdx, newIdx + 5).indexOf(oldLines[oldIdx]);
        const nextMatchInOld = oldLines.slice(oldIdx, oldIdx + 5).indexOf(newLines[newIdx]);

        if (nextMatchInNew > 0 && (nextMatchInOld === -1 || nextMatchInNew <= nextMatchInOld)) {
          // New lines were added
          diffLines.push({
            type: 'add',
            newLineNumber: newIdx + 1,
            content: newLines[newIdx],
          });
          newIdx++;
          additions++;
        } else if (nextMatchInOld > 0) {
          // Old lines were deleted
          diffLines.push({
            type: 'delete',
            oldLineNumber: oldIdx + 1,
            content: oldLines[oldIdx],
          });
          oldIdx++;
          deletions++;
        } else {
          // Changed line (delete old, add new)
          diffLines.push({
            type: 'delete',
            oldLineNumber: oldIdx + 1,
            content: oldLines[oldIdx],
          });
          oldIdx++;
          deletions++;

          diffLines.push({
            type: 'add',
            newLineNumber: newIdx + 1,
            content: newLines[newIdx],
          });
          newIdx++;
          additions++;
        }
      }
    } else if (oldIdx < oldLines.length) {
      diffLines.push({
        type: 'delete',
        oldLineNumber: oldIdx + 1,
        content: oldLines[oldIdx],
      });
      oldIdx++;
      deletions++;
    } else if (newIdx < newLines.length) {
      diffLines.push({
        type: 'add',
        newLineNumber: newIdx + 1,
        content: newLines[newIdx],
      });
      newIdx++;
      additions++;
    }
  }

  return {
    path,
    status: 'modified',
    lines: diffLines,
    additions,
    deletions,
  };
}

export type VFile = VFileRef;

/**
 * Computes all changed files between snapshot (base) and current files.
 */
export function computeWorkingTreeChanges(
  baseFiles: Record<string, VFileRef>,
  currentFiles: Record<string, VFileRef>
): FileDiff[] {
  const diffs: FileDiff[] = [];
  const allPaths = new Set([...Object.keys(baseFiles), ...Object.keys(currentFiles)]);

  for (const path of allPaths) {
    const base = baseFiles[path];
    const curr = currentFiles[path];

    if (!base && curr) {
      diffs.push(computeFileDiff(path, null, curr.content));
    } else if (base && !curr) {
      diffs.push(computeFileDiff(path, base.content || '', null));
    } else if (base && curr) {
      if (base === curr) continue;
      const isShaDiff = Boolean(base.sha && curr.sha && base.sha !== curr.sha);
      const isContentDiff = base.content !== curr.content;
      if (isShaDiff || isContentDiff) {
        diffs.push(computeFileDiff(path, base.content !== undefined ? base.content : null, curr.content));
      }
    }
  }

  return diffs;
}

/**
 * Generates an initial commit object.
 */
export function createCommit(
  message: string,
  branch: string,
  authorName = 'Developer',
  authorEmail = 'dev@example.com',
  filesChanged = 1
): GitCommit {
  const id = Array.from({ length: 40 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const rawLines = message.replace(/\r\n/g, '\n').split('\n');
  const title = rawLines[0]?.trim() || 'Commit';
  const desc = rawLines.slice(1).join('\n').trim();
  return {
    id,
    shortId: id.substring(0, 7),
    message: title,
    ...(desc ? { description: desc } : {}),
    author: {
      name: authorName,
      email: authorEmail,
      avatarUrl: `https://api.dicebear.com/7.x/bottts/svg?seed=${authorName}`,
    },
    timestamp: Date.now(),
    branch,
    filesChanged,
  };
}

export interface RepoLoadProgress {
  loaded: number;
  total: number;
  estimatedSecondsRemaining: number;
  currentFile: string;
}

export interface CommitPushProgress {
  phase: 'preparing' | 'uploading' | 'rate_limit' | 'finalizing';
  uploaded: number;
  total: number;
  reusedCount: number;
  currentFile: string;
  estimatedSecondsRemaining: number;
  rateLimitWaitSeconds?: number;
  detail?: string;
}

export interface CommitPushOptions {
  existingBaseFiles?: Record<string, VFileRef>;
  signal?: AbortSignal;
  onProgress?: (progress: CommitPushProgress) => void;
  minBlobDelayMs?: number;
}

const utf8TextDecoder = new TextDecoder('utf-8', { fatal: true });
const utf8TextEncoder = new TextEncoder();

function encodeGitRefPath(ref: string): string {
  return ref
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function decodeBase64ToBytes(cleanBase64: string): Uint8Array {
  const binaryString = atob(cleanBase64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function computeGitBlobSha1Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  try {
    const header = utf8TextEncoder.encode(`blob ${bytes.length}\0`);
    const payload = new Uint8Array(header.length + bytes.length);
    payload.set(header, 0);
    payload.set(bytes, header.length);
    const digest = await subtle.digest('SHA-1', payload);
    const hashBytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < hashBytes.length; i++) {
      hex += hashBytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return null;
  }
}

function hasNullByteSample(bytes: Uint8Array): boolean {
  const sample = Math.min(bytes.length, 512);
  for (let s = 0; s < sample; s++) {
    if (bytes[s] === 0) return true;
  }
  return false;
}

function isTransientNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { name?: string; message?: string };
  if (anyErr.name === 'AbortError') return false;
  if (err instanceof TypeError) return true;
  const msg = String(anyErr.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed')
  );
}

function isGitHubRateLimitResponse(
  status: number,
  rawMsg: string,
  headers?: Headers
): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  const msgLower = rawMsg.toLowerCase();
  if (
    msgLower.includes('secondary rate limit') ||
    msgLower.includes('rate limit exceeded') ||
    msgLower.includes('abuse detection') ||
    msgLower.includes('wait a few minutes')
  ) {
    return true;
  }
  const retryAfter = headers?.get?.('retry-after');
  if (retryAfter) return true;
  const remaining = headers?.get?.('x-ratelimit-remaining');
  if (remaining === '0') return true;
  return false;
}

function parseRetryAfterMs(headers: Headers | undefined): number | undefined {
  if (!headers?.get) return undefined;
  const retryAfter = headers.get('retry-after');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(90_000, Math.max(1000, Math.ceil(secs * 1000)));
    }
    const targetMs = Date.parse(retryAfter);
    if (Number.isFinite(targetMs)) {
      return Math.min(90_000, Math.max(1000, targetMs - Date.now()));
    }
  }
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  if (remaining === '0' && reset) {
    const resetEpochSec = Number(reset);
    if (Number.isFinite(resetEpochSec)) {
      const deltaMs = resetEpochSec * 1000 - Date.now();
      if (deltaMs > 0) {
        return Math.min(90_000, Math.max(1000, deltaMs));
      }
    }
  }
  return undefined;
}

/**
 * Client for GitHub REST API calls using Personal Access Token or OAuth Bearer.
 */
export class GitHubApiClient {
  private static blobCache = new Map<
    string,
    { content: string; isBinary: boolean; size: number }
  >();
  private static blobCacheTotalChars = 0;
  private static readonly MAX_BLOB_CACHE_CHARS = 48 * 1024 * 1024;
  private static readonly MAX_SINGLE_CACHED_BLOB_CHARS = 6 * 1024 * 1024;

  private token: string;
  private lastScopes: string[] = [];
  private rateLimitBaseDelayMs: number;

  constructor(token: string, options?: { rateLimitBaseDelayMs?: number }) {
    this.token = sanitizeGitHubToken(token);
    this.rateLimitBaseDelayMs =
      typeof options?.rateLimitBaseDelayMs === 'number' && options.rateLimitBaseDelayMs >= 0
        ? options.rateLimitBaseDelayMs
        : 4500;
  }

  private static readBlobCache(
    key: string
  ): { content: string; isBinary: boolean; size: number } | undefined {
    return GitHubApiClient.blobCache.get(key);
  }

  private static writeBlobCache(
    key: string,
    entry: { content: string; isBinary: boolean; size: number }
  ): void {
    const cost = entry.content.length;
    if (cost > GitHubApiClient.MAX_SINGLE_CACHED_BLOB_CHARS) return;
    const prev = GitHubApiClient.blobCache.get(key);
    if (prev) {
      GitHubApiClient.blobCacheTotalChars -= prev.content.length;
      GitHubApiClient.blobCache.delete(key);
    }
    while (
      GitHubApiClient.blobCache.size > 0 &&
      (GitHubApiClient.blobCacheTotalChars + cost >
        GitHubApiClient.MAX_BLOB_CACHE_CHARS ||
        GitHubApiClient.blobCache.size >= 1500)
    ) {
      const oldestKey = GitHubApiClient.blobCache.keys().next().value;
      if (!oldestKey) break;
      const oldest = GitHubApiClient.blobCache.get(oldestKey);
      if (oldest) {
        GitHubApiClient.blobCacheTotalChars -= oldest.content.length;
      }
      GitHubApiClient.blobCache.delete(oldestKey);
    }
    GitHubApiClient.blobCache.set(key, entry);
    GitHubApiClient.blobCacheTotalChars += cost;
  }

  getToken(): string {
    return this.token;
  }

  getGrantedScopes(): string[] {
    return this.lastScopes;
  }

  private throwIfAborted(signal?: AbortSignal | null) {
    if (signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }
  }

  private async sleepWithAbort(ms: number, signal?: AbortSignal | null): Promise<void> {
    this.throwIfAborted(signal);
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Request aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit & {
      onRateLimitWait?: (info: { waitMs: number; attempt: number; maxAttempts: number; message: string }) => void;
    } = {}
  ): Promise<T> {
    this.throwIfAborted(options.signal);

    if (!this.token) {
      throw new GitHubApiError(
        401,
        'Bad credentials. GitHub token is missing or empty. Reconnect with a valid Personal Access Token (PAT) or OAuth sign-in.',
        'Bad credentials'
      );
    }

    const { onRateLimitWait, ...fetchOptions } = options;
    const isWriteRequest = Boolean(
      fetchOptions.method &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(fetchOptions.method.toUpperCase())
    );
    const maxAttempts = isWriteRequest ? 5 : 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      this.throwIfAborted(fetchOptions.signal);

      let res: Response;
      try {
        res = await fetch(`https://api.github.com${endpoint}`, {
          ...fetchOptions,
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            Authorization: `Bearer ${this.token}`,
            'Content-Type': 'application/json',
            ...(fetchOptions.headers || {}),
          },
        });
      } catch (err: any) {
        if (err?.name === 'AbortError' || fetchOptions.signal?.aborted) {
          throw err;
        }
        lastError = err;
        if (attempt < maxAttempts && isTransientNetworkError(err)) {
          const backoffMs = 250 * attempt + Math.floor(Math.random() * 120);
          await this.sleepWithAbort(backoffMs, fetchOptions.signal);
          continue;
        }
        const rawMsg = err?.message || 'Failed to fetch';
        throw new GitHubApiError(
          0,
          `Network error contacting GitHub API (${rawMsg}). Check your connection, ensure oversized files aren't exceeding browser/API payload limits, or retry.`,
          rawMsg
        );
      }

      this.throwIfAborted(fetchOptions.signal);

      const scopesHeader = res.headers?.get?.('x-oauth-scopes');
      if (scopesHeader) {
        this.lastScopes = scopesHeader
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      if (!res.ok) {
        // Retry transient 502/503/504 gateway errors automatically
        if (attempt < maxAttempts && (res.status === 502 || res.status === 503 || res.status === 504)) {
          const backoffMs = 300 * attempt + Math.floor(Math.random() * 150);
          await this.sleepWithAbort(backoffMs, fetchOptions.signal);
          continue;
        }

        const errorBody = await res.json().catch(() => ({}));
        const rawMsg = errorBody?.message || `${res.status} ${res.statusText}`;

        if (res.status === 401) {
          throw new GitHubApiError(
            401,
            `${rawMsg}. Your GitHub token may have expired, been revoked, or include extra characters. Reconnect with a new token below; your local files stay saved.`,
            rawMsg,
            errorBody?.documentation_url
          );
        }

        const isRateLimit = isGitHubRateLimitResponse(res.status, rawMsg, res.headers);
        if (isRateLimit) {
          const headerDelayMs = parseRetryAfterMs(res.headers);
          const exponentialMs =
            this.rateLimitBaseDelayMs === 0
              ? 0
              : Math.min(60_000, this.rateLimitBaseDelayMs * Math.pow(2, attempt - 1)) +
                Math.floor(Math.random() * Math.min(1000, this.rateLimitBaseDelayMs * 0.25));
          const waitMs = headerDelayMs ?? exponentialMs;

          if (attempt < maxAttempts) {
            onRateLimitWait?.({
              waitMs,
              attempt,
              maxAttempts,
              message: rawMsg,
            });
            if (waitMs > 0) {
              await this.sleepWithAbort(waitMs, fetchOptions.signal);
            }
            continue;
          }

          const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
          throw new GitHubApiError(
            res.status,
            `${rawMsg} GitHub temporarily throttled upload requests. Wait about a minute before trying again; your workspace changes remain saved locally.`,
            rawMsg,
            errorBody?.documentation_url,
            { isRateLimitError: true, retryAfterSeconds }
          );
        }

        if (res.status === 403) {
          throw new GitHubApiError(
            403,
            `${rawMsg}. Ensure your GitHub token includes the "repo" scope (classic PAT) or Contents & Issues Read/Write permissions (fine-grained PAT).`,
            rawMsg,
            errorBody?.documentation_url
          );
        }

        throw new GitHubApiError(
          res.status,
          rawMsg || `GitHub API error: ${res.status} ${res.statusText}`,
          rawMsg,
          errorBody?.documentation_url
        );
      }

      if (res.status === 204) {
        return undefined as T;
      }

      return res.json();
    }

    throw lastError instanceof Error
      ? lastError
      : new GitHubApiError(0, 'Failed to fetch from GitHub API.', 'Failed to fetch');
  }

  async getAuthenticatedUser(): Promise<GitHubUser> {
    const data: any = await this.request('/user');
    return {
      login: data.login,
      name: data.name || data.login,
      avatarUrl: data.avatar_url,
      htmlUrl: data.html_url,
      publicRepos: data.public_repos || 0,
      scopes: this.lastScopes.length > 0 ? this.lastScopes : undefined,
    };
  }

  async getUserRepos(): Promise<GitHubRepo[]> {
    const data: any[] = await this.request('/user/repos?sort=updated&per_page=50');
    return data.map((r) => ({
      id: r.id,
      name: r.name,
      fullName: r.full_name,
      description: r.description,
      defaultBranch: r.default_branch || 'main',
      private: r.private,
      htmlUrl: r.html_url,
      updatedAt: r.updated_at,
    }));
  }

  async createRepo(name: string, description: string, isPrivate = false): Promise<GitHubRepo> {
    const data: any = await this.request('/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name,
        description,
        private: isPrivate,
        auto_init: true,
      }),
    });
    return {
      id: data.id,
      name: data.name,
      fullName: data.full_name,
      description: data.description,
      defaultBranch: data.default_branch || 'main',
      private: data.private,
      htmlUrl: data.html_url,
      updatedAt: data.updated_at,
    };
  }

  async updateRepoVisibility(owner: string, repo: string, isPrivate: boolean): Promise<GitHubRepo> {
    const data: any = await this.request(`/repos/${owner}/${repo}`, {
      method: 'PATCH',
      body: JSON.stringify({
        private: isPrivate,
      }),
    });
    return {
      id: data.id,
      name: data.name,
      fullName: data.full_name,
      description: data.description,
      defaultBranch: data.default_branch || 'main',
      private: Boolean(data.private),
      htmlUrl: data.html_url,
      updatedAt: data.updated_at,
    };
  }

  async getBranches(owner: string, repo: string, signal?: AbortSignal): Promise<string[]> {
    const data: any[] = await this.request(`/repos/${owner}/${repo}/branches?per_page=100`, { signal });
    return data.map((b) => b.name);
  }

  async getPullRequests(owner: string, repo: string, signal?: AbortSignal): Promise<any[]> {
    return await this.request(`/repos/${owner}/${repo}/pulls?state=all&per_page=30`, { signal });
  }

  async createPullRequest(owner: string, repo: string, title: string, head: string, base: string, body: string): Promise<any> {
    return await this.request(`/repos/${owner}/${repo}/pulls`, {
      method: 'POST',
      body: JSON.stringify({ title, head, base, body }),
    });
  }

  async createBranch(owner: string, repo: string, branchName: string, baseBranch = 'main'): Promise<void> {
    const baseRef: any = await this.request(
      `/repos/${owner}/${repo}/git/ref/heads/${encodeGitRefPath(baseBranch)}`
    );
    const sha = baseRef.object.sha;
    await this.request(`/repos/${owner}/${repo}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha,
      }),
    });
  }

  async resetBranch(owner: string, repo: string, branch: string, commitSha: string, force = true): Promise<void> {
    await this.request(`/repos/${owner}/${repo}/git/refs/heads/${encodeGitRefPath(branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        sha: commitSha,
        force,
      }),
    });
  }

  async getRepoCommits(
    owner: string,
    repo: string,
    branch?: string,
    maxCommits = 100,
    signal?: AbortSignal
  ): Promise<GitCommit[]> {
    const allCommits: GitCommit[] = [];
    const perPage = Math.min(100, Math.max(1, maxCommits));
    let page = 1;

    try {
      while (allCommits.length < maxCommits) {
        this.throwIfAborted(signal);
        const query = branch
          ? `?sha=${encodeURIComponent(branch)}&per_page=${perPage}&page=${page}`
          : `?per_page=${perPage}&page=${page}`;
        const data: any[] = await this.request(`/repos/${owner}/${repo}/commits${query}`, { signal });
        if (!Array.isArray(data) || data.length === 0) break;

        const mapped: GitCommit[] = data.map((item: any) => {
          const rawMsg = String(item.commit?.message || 'Commit').replace(/\r\n/g, '\n');
          const lines = rawMsg.split('\n');
          const subject = lines[0]?.trim() || 'Commit';
          const body = lines.slice(1).join('\n').trim();
          return {
            id: item.sha,
            shortId: item.sha.substring(0, 7),
            message: subject,
            ...(body ? { description: body } : {}),
            author: {
              name: item.commit?.author?.name || item.author?.login || 'Developer',
              email: item.commit?.author?.email || 'dev@example.com',
              avatarUrl:
                item.author?.avatar_url ||
                `https://api.dicebear.com/7.x/bottts/svg?seed=${item.commit?.author?.name || 'Developer'}`,
            },
            timestamp: new Date(
              item.commit?.author?.date || item.commit?.committer?.date || Date.now()
            ).getTime(),
            branch: branch || 'main',
            filesChanged: item.stats?.total || 1,
          };
        });

        allCommits.push(...mapped);
        if (data.length < perPage) break;
        page++;
        if (page > 10) break;
      }
      return allCommits;
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted || isGitHubAuthError(err)) {
        throw err;
      }
      console.warn(`Could not load commits for ${owner}/${repo}:`, err.message);
      return allCommits;
    }
  }

  async fetchRepoTree(
    owner: string,
    repo: string,
    branch: string,
    onProgress?: (progress: RepoLoadProgress) => void,
    signal?: AbortSignal
  ): Promise<Record<string, VFileRef>> {
    const files: Record<string, VFileRef> = {};
    try {
      this.throwIfAborted(signal);

      const treeData: any = await this.request(
        `/repos/${owner}/${repo}/git/trees/${encodeGitRefPath(branch)}?recursive=1`,
        { signal }
      );

      this.throwIfAborted(signal);

      if (!treeData.tree || !Array.isArray(treeData.tree)) {
        return files;
      }

      // Filter blobs (files, not directories) and load small source/text files first so workspace opens faster
      const blobs = treeData.tree
        .filter((item: any) => item.type === 'blob')
        .sort((a: any, b: any) => (a.size || 0) - (b.size || 0));

      const total = blobs.length;
      if (total === 0) {
        onProgress?.({ loaded: 0, total: 0, estimatedSecondsRemaining: 0, currentFile: '' });
        return files;
      }

      let loaded = 0;
      let nextIndex = 0;
      let activeLargeDownloads = 0;
      const startTime = performance.now();
      let lastProgressEmit = 0;

      onProgress?.({
        loaded: 0,
        total,
        estimatedSecondsRemaining: Math.ceil(total * 0.05),
        currentFile: '',
      });

      const emitProgress = (currentPath: string, force = false) => {
        const now = performance.now();
        if (!force && now - lastProgressEmit < 75 && loaded < total) return;
        lastProgressEmit = now;
        const elapsedSec = (now - startTime) / 1000;
        const avgTimePerFile = elapsedSec / (loaded || 1);
        const remaining = total - loaded;
        const estimatedSecondsRemaining = Math.max(0, Math.ceil(remaining * avgTimePerFile));
        onProgress?.({
          loaded,
          total,
          estimatedSecondsRemaining,
          currentFile: currentPath,
        });
      };

      const fetchSingleBlob = async (blobItem: any) => {
        this.throwIfAborted(signal);
        const path = blobItem.path;
        const name = path.split('/').pop() || path;
        const ext = name.split('.').pop() || '';
        const baseIsBinary = isBinaryExtension(ext);
        const cacheKey = `${blobItem.sha}:${baseIsBinary ? 'bin' : 'txt'}`;
        const cached = GitHubApiClient.readBlobCache(cacheKey);

        if (cached) {
          files[path] = {
            path,
            name,
            content: cached.content,
            isBinary: cached.isBinary,
            size: cached.size,
            lastModified: Date.now(),
            mode: blobItem.mode || (name === 'gradlew' || path.endsWith('.sh') ? '100755' : '100644'),
            sha: blobItem.sha,
          };
          loaded++;
          emitProgress(path, loaded === total);
          return;
        }

        const isLargeBlob = (blobItem.size || 0) > 2 * 1024 * 1024;
        while (isLargeBlob && activeLargeDownloads >= 3) {
          await this.sleepWithAbort(40, signal);
        }
        if (isLargeBlob) activeLargeDownloads++;

        try {
          const blobRes: any = await this.request(
            `/repos/${owner}/${repo}/git/blobs/${blobItem.sha}`,
            { signal }
          );

          let isBinary = baseIsBinary;
          let content = '';

          if (blobRes.encoding === 'base64' && typeof blobRes.content === 'string') {
            const cleanBase64 = blobRes.content.replace(/\s/g, '');
            if (isBinary) {
              const mime = getMimeType(ext);
              content = `data:${mime};base64,${cleanBase64}`;
            } else {
              try {
                const bytes = decodeBase64ToBytes(cleanBase64);
                if (hasNullByteSample(bytes)) {
                  isBinary = true;
                  const mime = getMimeType(ext);
                  content = `data:${mime};base64,${cleanBase64}`;
                } else {
                  content = utf8TextDecoder.decode(bytes);
                }
              } catch {
                isBinary = true;
                const mime = getMimeType(ext);
                content = `data:${mime};base64,${cleanBase64}`;
              }
            }
          } else {
            content = blobRes.content || '';
          }

          const size = blobRes.size || content.length;
          GitHubApiClient.writeBlobCache(cacheKey, { content, isBinary, size });

          files[path] = {
            path,
            name,
            content,
            isBinary,
            size,
            lastModified: Date.now(),
            mode: blobItem.mode || (name === 'gradlew' || path.endsWith('.sh') ? '100755' : '100644'),
            sha: blobItem.sha,
          };
        } catch (blobErr: any) {
          if (blobErr?.name === 'AbortError' || signal?.aborted || isGitHubAuthError(blobErr)) {
            throw blobErr;
          }
          console.warn(`Failed to fetch blob ${blobItem.path}:`, blobErr);
        } finally {
          if (isLargeBlob) activeLargeDownloads = Math.max(0, activeLargeDownloads - 1);
          loaded++;
          emitProgress(path, loaded === total);
        }
      };

      // High-throughput sliding worker pool (prevents large blobs blocking fast code files)
      const workerCount = Math.min(blobs.length, 16);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (nextIndex < blobs.length) {
            this.throwIfAborted(signal);
            const idx = nextIndex++;
            if (idx >= blobs.length) break;
            await fetchSingleBlob(blobs[idx]);
          }
        })
      );

      this.throwIfAborted(signal);
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted || isGitHubAuthError(err)) {
        throw err;
      }
      console.warn(`Could not load tree for ${owner}/${repo}@${branch}:`, err.message);
    }
    return files;
  }

  async fetchCommitTreeSummary(
    owner: string,
    repo: string,
    commitSha: string
  ): Promise<Array<{ path: string; mode: string; type: string; sha: string; size?: number }>> {
    const commitData: any = await this.request(`/repos/${owner}/${repo}/git/commits/${commitSha}`);
    const treeSha = commitData.tree?.sha || commitSha;
    const treeData: any = await this.request(`/repos/${owner}/${repo}/git/trees/${treeSha}?recursive=1`);
    if (!treeData.tree || !Array.isArray(treeData.tree)) {
      return [];
    }
    return treeData.tree.filter((item: any) => item.type === 'blob');
  }

  async fetchBlobContent(owner: string, repo: string, blobSha: string): Promise<string> {
    const blobRes: any = await this.request(`/repos/${owner}/${repo}/git/blobs/${blobSha}`);
    if (blobRes.encoding === 'base64' && typeof blobRes.content === 'string') {
      const cleanBase64 = blobRes.content.replace(/\s/g, '');
      try {
        return utf8TextDecoder.decode(decodeBase64ToBytes(cleanBase64));
      } catch {
        return atob(cleanBase64);
      }
    }
    return blobRes.content || '';
  }

  async commitAndPushFiles(
    owner: string,
    repo: string,
    branch: string,
    message: string,
    changedFiles: Record<string, VFileRef>,
    cleanOverwrite = false,
    deletedPaths: string[] = [],
    parentCommitShaOverride?: string,
    forcePush = false,
    options?: CommitPushOptions
  ): Promise<string> {
    const signal = options?.signal;
    const onProgress = options?.onProgress;
    this.throwIfAborted(signal);

    const encodedBranch = encodeGitRefPath(branch);
    const existingBaseFiles = options?.existingBaseFiles;
    const entries = Object.entries(changedFiles);

    onProgress?.({
      phase: 'preparing',
      uploaded: 0,
      total: entries.length,
      reusedCount: 0,
      currentFile: '',
      estimatedSecondsRemaining: 0,
      detail: 'Resolving repository state and checking unchanged files...',
    });

    // 1. Resolve parent commit & base tree first (read-only GETs) so we can match remote blob SHAs
    let parentCommitSha = parentCommitShaOverride;
    if (!parentCommitSha) {
      const refData: any = await this.request(
        `/repos/${owner}/${repo}/git/ref/heads/${encodedBranch}`,
        { signal }
      );
      parentCommitSha = refData?.object?.sha;
    }
    if (!parentCommitSha) {
      throw new GitHubApiError(
        422,
        `Could not resolve HEAD commit SHA for branch "${branch}". Ensure the branch exists on GitHub.`,
        'Missing parent commit SHA'
      );
    }

    const commitData: any = await this.request(
      `/repos/${owner}/${repo}/git/commits/${parentCommitSha}`,
      { signal }
    );
    const baseTreeSha = commitData?.tree?.sha;
    if (!baseTreeSha) {
      throw new GitHubApiError(
        422,
        `Could not resolve base tree SHA for commit ${parentCommitSha.substring(0, 7)}.`,
        'Missing tree SHA'
      );
    }

    // Fetch existing remote tree once to skip uploading unchanged files after ZIP imports
    const remoteBlobShaSet = new Set<string>();
    const remotePathToSha = new Map<string, string>();
    if (entries.length > 0) {
      try {
        const remoteTree: any = await this.request(
          `/repos/${owner}/${repo}/git/trees/${baseTreeSha}?recursive=1`,
          { signal }
        );
        if (remoteTree?.tree && Array.isArray(remoteTree.tree)) {
          for (const item of remoteTree.tree) {
            if (item?.type === 'blob' && item.sha) {
              remoteBlobShaSet.add(item.sha);
              if (item.path) remotePathToSha.set(item.path, item.sha);
            }
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted || isGitHubAuthError(err)) {
          throw err;
        }
        // Optional optimization; proceed normally if tree lookup fails
      }
    }

    this.throwIfAborted(signal);

    // 2. Classify files: reuse remote SHAs (either cached or matched via SHA-1), inline small text, offload large/binary blobs
    interface BlobUploadCandidate {
      path: string;
      mode: string;
      payloadContent: string;
      encoding: 'base64' | 'utf-8';
      byteSize: number;
      dedupeKey: string;
    }

    const candidateBlobs: BlobUploadCandidate[] = [];
    const existingShaEntries: Array<{ path: string; mode: string; sha: string }> = [];
    const inlineTextEntries: Array<{ path: string; mode: string; content: string }> = [];

    let inlineTextBytes = 0;
    const LARGE_SINGLE_TEXT_LIMIT = 128 * 1024;
    const MAX_INLINE_TREE_BYTES = 2.4 * 1024 * 1024;
    let reusedCount = 0;

    for (const [filePath, file] of entries) {
      this.throwIfAborted(signal);
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const mode =
        file.mode ||
        (file.name === 'gradlew' || filePath.endsWith('.sh') || filePath.endsWith('.bash')
          ? '100755'
          : '100644');
      const isBin = file.isBinary || isBinaryExtension(ext) || file.content.startsWith('data:');

      // Fast path: reuse intact SHA recorded when loading remote branch
      const baseMatch = existingBaseFiles?.[filePath];
      if (file.sha && baseMatch?.sha === file.sha && baseMatch.content === file.content) {
        existingShaEntries.push({ path: filePath, mode, sha: file.sha });
        reusedCount++;
        continue;
      }

      if (isBin) {
        let base64Data = '';
        let byteSize = 0;
        if (file.content.startsWith('data:')) {
          const commaIndex = file.content.indexOf(',');
          base64Data = commaIndex >= 0 ? file.content.substring(commaIndex + 1) : '';
          byteSize = Math.ceil((base64Data.length * 3) / 4);
        } else if (
          file.content &&
          /^[A-Za-z0-9+/=\r\n]+$/.test(file.content.trim()) &&
          file.content.trim().length % 4 === 0
        ) {
          base64Data = file.content.trim();
          byteSize = Math.ceil((base64Data.length * 3) / 4);
        } else if (file.sha) {
          existingShaEntries.push({ path: filePath, mode, sha: file.sha });
          reusedCount++;
          continue;
        }

        let computedSha: string | null = null;
        if (remoteBlobShaSet.size > 0 || entries.length > 5) {
          try {
            const rawBytes = base64Data ? decodeBase64ToBytes(base64Data.replace(/\s/g, '')) : new Uint8Array(0);
            computedSha = await computeGitBlobSha1Hex(rawBytes);
          } catch {
            computedSha = null;
          }
        }

        if (computedSha && remoteBlobShaSet.has(computedSha)) {
          existingShaEntries.push({ path: filePath, mode, sha: computedSha });
          reusedCount++;
          continue;
        }

        candidateBlobs.push({
          path: filePath,
          mode,
          payloadContent: base64Data,
          encoding: 'base64',
          byteSize,
          dedupeKey: computedSha || `b64:${byteSize}:${filePath}`,
        });
      } else {
        // Compute Git blob SHA-1 for text files when checking against existing remote tree
        let computedSha: string | null = null;
        if (remoteBlobShaSet.size > 0 || entries.length > 5) {
          const rawBytes = utf8TextEncoder.encode(file.content);
          computedSha = await computeGitBlobSha1Hex(rawBytes);
          if (computedSha && remoteBlobShaSet.has(computedSha)) {
            existingShaEntries.push({ path: filePath, mode, sha: computedSha });
            reusedCount++;
            continue;
          }
        }

        const textLen = file.content.length;
        if (
          textLen > LARGE_SINGLE_TEXT_LIMIT ||
          inlineTextBytes + textLen > MAX_INLINE_TREE_BYTES
        ) {
          candidateBlobs.push({
            path: filePath,
            mode,
            payloadContent: file.content,
            encoding: 'utf-8',
            byteSize: textLen,
            dedupeKey: computedSha || `txt:${textLen}:${filePath}`,
          });
        } else {
          inlineTextBytes += textLen;
          inlineTextEntries.push({ path: filePath, mode, content: file.content });
        }
      }
    }

    // Group candidate blobs by content SHA/key so identical files upload only once
    const uniqueGroups = new Map<
      string,
      {
        payloadContent: string;
        encoding: 'base64' | 'utf-8';
        byteSize: number;
        items: BlobUploadCandidate[];
      }
    >();
    for (const candidate of candidateBlobs) {
      const existingGroup = uniqueGroups.get(candidate.dedupeKey);
      if (existingGroup) {
        existingGroup.items.push(candidate);
      } else {
        uniqueGroups.set(candidate.dedupeKey, {
          payloadContent: candidate.payloadContent,
          encoding: candidate.encoding,
          byteSize: candidate.byteSize,
          items: [candidate],
        });
      }
    }

    const uploadQueue = Array.from(uniqueGroups.values()).sort((a, b) => a.byteSize - b.byteSize);
    const uploadedBlobMap = new Map<string, string>();
    const totalToUpload = uploadQueue.length;

    if (totalToUpload > 0) {
      // Upload blobs SERIALLY to comply with GitHub secondary rate limits on mutative POST requests
      const startTime = performance.now();
      let minDelayMs =
        options?.minBlobDelayMs !== undefined
          ? Math.max(0, options.minBlobDelayMs)
          : totalToUpload > 50
          ? 320
          : totalToUpload > 12
          ? 160
          : 40;

      for (let i = 0; i < totalToUpload; i++) {
        this.throwIfAborted(signal);
        const group = uploadQueue[i];
        const displayPath = group.items[0]?.path || '';

        const elapsedSec = (performance.now() - startTime) / 1000;
        const avgPerBlob = i > 0 ? elapsedSec / i : Math.max(0.25, minDelayMs / 1000);
        const estRemaining = Math.max(0, Math.ceil((totalToUpload - i) * avgPerBlob));

        onProgress?.({
          phase: 'uploading',
          uploaded: i,
          total: totalToUpload,
          reusedCount,
          currentFile: displayPath,
          estimatedSecondsRemaining: estRemaining,
        });

        const blobRes: any = await this.request(`/repos/${owner}/${repo}/git/blobs`, {
          method: 'POST',
          signal,
          body: JSON.stringify({
            content: group.payloadContent,
            encoding: group.encoding,
          }),
          onRateLimitWait: ({ waitMs }) => {
            // Slow down remaining uploads after hitting a secondary rate limit
            if (options?.minBlobDelayMs === undefined) {
              minDelayMs = Math.min(1200, Math.max(minDelayMs + 250, 450));
            }
            onProgress?.({
              phase: 'rate_limit',
              uploaded: i,
              total: totalToUpload,
              reusedCount,
              currentFile: displayPath,
              estimatedSecondsRemaining: estRemaining + Math.ceil(waitMs / 1000),
              rateLimitWaitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
              detail: `GitHub rate limit pause; retrying in ${Math.max(1, Math.ceil(waitMs / 1000))}s...`,
            });
          },
        });

        if (!blobRes?.sha) {
          throw new GitHubApiError(
            502,
            `GitHub did not return a blob SHA for "${displayPath}".`,
            'Missing blob SHA'
          );
        }

        for (const item of group.items) {
          uploadedBlobMap.set(item.path, blobRes.sha);
        }

        if (minDelayMs > 0 && i < totalToUpload - 1) {
          await this.sleepWithAbort(minDelayMs, signal);
        }
      }
    }

    onProgress?.({
      phase: 'finalizing',
      uploaded: totalToUpload,
      total: totalToUpload,
      reusedCount,
      currentFile: '',
      estimatedSecondsRemaining: 1,
      detail: 'Creating Git tree and updating branch...',
    });

    // 3. Assemble tree items for changed / deleted / reused files
    const treeItems: any[] = [];

    for (const delPath of deletedPaths) {
      treeItems.push({
        path: delPath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    }

    for (const item of inlineTextEntries) {
      treeItems.push({
        path: item.path,
        mode: item.mode,
        type: 'blob',
        content: item.content,
      });
    }

    for (const item of candidateBlobs) {
      const blobSha = uploadedBlobMap.get(item.path);
      if (blobSha) {
        treeItems.push({
          path: item.path,
          mode: item.mode,
          type: 'blob',
          sha: blobSha,
        });
      }
    }

    for (const item of existingShaEntries) {
      treeItems.push({
        path: item.path,
        mode: item.mode,
        type: 'blob',
        sha: item.sha,
      });
    }

    // 4. Create tree -> commit -> update ref
    const treePayload: any = { tree: treeItems };
    if (!cleanOverwrite) {
      treePayload.base_tree = baseTreeSha;
    }

    const newTree: any = await this.request(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      signal,
      body: JSON.stringify(treePayload),
      onRateLimitWait: ({ waitMs }) => {
        onProgress?.({
          phase: 'rate_limit',
          uploaded: totalToUpload,
          total: totalToUpload,
          reusedCount,
          currentFile: '',
          estimatedSecondsRemaining: Math.ceil(waitMs / 1000),
          rateLimitWaitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
          detail: `GitHub rate limit pause; retrying tree creation in ${Math.max(1, Math.ceil(waitMs / 1000))}s...`,
        });
      },
    });

    const newCommit: any = await this.request(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      signal,
      body: JSON.stringify({
        message,
        tree: newTree.sha,
        parents: [parentCommitSha],
      }),
      onRateLimitWait: ({ waitMs }) => {
        onProgress?.({
          phase: 'rate_limit',
          uploaded: totalToUpload,
          total: totalToUpload,
          reusedCount,
          currentFile: '',
          estimatedSecondsRemaining: Math.ceil(waitMs / 1000),
          rateLimitWaitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
          detail: `GitHub rate limit pause; retrying commit in ${Math.max(1, Math.ceil(waitMs / 1000))}s...`,
        });
      },
    });

    await this.request(`/repos/${owner}/${repo}/git/refs/heads/${encodedBranch}`, {
      method: 'PATCH',
      signal,
      body: JSON.stringify({
        sha: newCommit.sha,
        force: cleanOverwrite || forcePush || Boolean(parentCommitShaOverride),
      }),
      onRateLimitWait: ({ waitMs }) => {
        onProgress?.({
          phase: 'rate_limit',
          uploaded: totalToUpload,
          total: totalToUpload,
          reusedCount,
          currentFile: '',
          estimatedSecondsRemaining: Math.ceil(waitMs / 1000),
          rateLimitWaitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
          detail: `GitHub rate limit pause; retrying branch update in ${Math.max(1, Math.ceil(waitMs / 1000))}s...`,
        });
      },
    });

    return newCommit.sha;
  }

  async submitPullRequestReview(owner: string, repo: string, pullNumber: number, event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', body: string): Promise<any> {
    return await this.request(`/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`, {
      method: 'POST',
      body: JSON.stringify({ event, body }),
    });
  }

  // -------------------------------------------------------------
  // GITHUB ISSUES & COMMENTS API
  // -------------------------------------------------------------

  private mapComment(item: any, kind: GitHubComment['kind'] = 'issue_comment'): GitHubComment {
    return {
      id: item.id,
      body: item.body || '',
      author: {
        login: item.user?.login || 'github-user',
        avatarUrl: item.user?.avatar_url,
      },
      authorAssociation: item.author_association,
      createdAt: new Date(item.created_at || item.submitted_at || Date.now()).getTime(),
      updatedAt: item.updated_at ? new Date(item.updated_at).getTime() : undefined,
      htmlUrl: item.html_url,
      kind,
      path: item.path,
      line: typeof item.line === 'number' ? item.line : typeof item.original_line === 'number' ? item.original_line : undefined,
      diffHunk: item.diff_hunk,
      reviewState: item.state,
    };
  }

  private mapIssue(item: any): GitHubIssue {
    return {
      id: item.id,
      number: item.number,
      title: item.title || '',
      body: item.body || '',
      state: item.state === 'closed' ? 'closed' : 'open',
      author: {
        login: item.user?.login || 'github-user',
        avatarUrl: item.user?.avatar_url,
      },
      labels: Array.isArray(item.labels)
        ? item.labels.map((lbl: any) => ({
            id: lbl.id || lbl.name,
            name: lbl.name,
            color: lbl.color || '0b57d0',
          }))
        : [],
      commentsCount: typeof item.comments === 'number' ? item.comments : 0,
      createdAt: new Date(item.created_at || Date.now()).getTime(),
      updatedAt: item.updated_at ? new Date(item.updated_at).getTime() : undefined,
      htmlUrl: item.html_url,
    };
  }

  async getIssues(
    owner: string,
    repo: string,
    state: 'open' | 'closed' | 'all' = 'all',
    signal?: AbortSignal
  ): Promise<GitHubIssue[]> {
    const data: any[] = await this.request(
      `/repos/${owner}/${repo}/issues?state=${state}&sort=updated&direction=desc&per_page=50`,
      { signal }
    );
    if (!Array.isArray(data)) return [];
    // GitHub's /issues endpoint returns PRs too (marked with `pull_request`); filter them out
    return data.filter((item) => !item.pull_request).map((item) => this.mapIssue(item));
  }

  async createIssue(
    owner: string,
    repo: string,
    title: string,
    body: string,
    labels: string[] = []
  ): Promise<GitHubIssue> {
    const payload: Record<string, any> = { title, body };
    if (labels.length > 0) payload.labels = labels;
    const data: any = await this.request(`/repos/${owner}/${repo}/issues`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return this.mapIssue(data);
  }

  async updateIssueState(
    owner: string,
    repo: string,
    issueNumber: number,
    state: 'open' | 'closed'
  ): Promise<GitHubIssue> {
    const data: any = await this.request(`/repos/${owner}/${repo}/issues/${issueNumber}`, {
      method: 'PATCH',
      body: JSON.stringify({ state }),
    });
    return this.mapIssue(data);
  }

  async getIssueComments(
    owner: string,
    repo: string,
    issueNumber: number,
    signal?: AbortSignal
  ): Promise<GitHubComment[]> {
    const data: any[] = await this.request(
      `/repos/${owner}/${repo}/issues/${issueNumber}/comments?per_page=100`,
      { signal }
    );
    return Array.isArray(data) ? data.map((c) => this.mapComment(c, 'issue_comment')) : [];
  }

  async createIssueComment(
    owner: string,
    repo: string,
    issueNumber: number,
    body: string
  ): Promise<GitHubComment> {
    const data: any = await this.request(
      `/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({ body }),
      }
    );
    return this.mapComment(data, 'issue_comment');
  }

  async getPullRequestReviewComments(
    owner: string,
    repo: string,
    pullNumber: number,
    signal?: AbortSignal
  ): Promise<GitHubComment[]> {
    const data: any[] = await this.request(
      `/repos/${owner}/${repo}/pulls/${pullNumber}/comments?per_page=100`,
      { signal }
    );
    return Array.isArray(data) ? data.map((c) => this.mapComment(c, 'pr_review_comment')) : [];
  }

  async getPullRequestReviews(
    owner: string,
    repo: string,
    pullNumber: number,
    signal?: AbortSignal
  ): Promise<GitHubComment[]> {
    const data: any[] = await this.request(
      `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews?per_page=100`,
      { signal }
    );
    if (!Array.isArray(data)) return [];
    return data
      .filter((r) => Boolean(r.body?.trim()) || r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED')
      .map((r) => this.mapComment(r, 'pr_review'));
  }

  async getCommitComments(
    owner: string,
    repo: string,
    commitSha: string,
    signal?: AbortSignal
  ): Promise<GitHubComment[]> {
    const data: any[] = await this.request(
      `/repos/${owner}/${repo}/commits/${commitSha}/comments?per_page=100`,
      { signal }
    );
    return Array.isArray(data) ? data.map((c) => this.mapComment(c, 'commit_comment')) : [];
  }

  async createCommitComment(
    owner: string,
    repo: string,
    commitSha: string,
    body: string,
    path?: string,
    line?: number
  ): Promise<GitHubComment> {
    const payload: Record<string, any> = { body };
    if (path) payload.path = path;
    if (typeof line === 'number') line > 0 && (payload.line = line);
    const data: any = await this.request(
      `/repos/${owner}/${repo}/commits/${commitSha}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return this.mapComment(data, 'commit_comment');
  }
}
