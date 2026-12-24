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
  rawMessage: string;
  documentationUrl?: string;

  constructor(status: number, message: string, rawMessage?: string, documentationUrl?: string) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.isAuthError = status === 401;
    this.isPermissionError = status === 403;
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
  return {
    id,
    shortId: id.substring(0, 7),
    message,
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

/**
 * Client for GitHub REST API calls using Personal Access Token or OAuth Bearer.
 */
export class GitHubApiClient {
  private token: string;
  private lastScopes: string[] = [];

  constructor(token: string) {
    this.token = sanitizeGitHubToken(token);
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

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    this.throwIfAborted(options.signal);

    if (!this.token) {
      throw new GitHubApiError(
        401,
        'Bad credentials — GitHub token is missing or empty. Please reconnect with a valid Personal Access Token (PAT) or OAuth sign-in.',
        'Bad credentials'
      );
    }

    const res = await fetch(`https://api.github.com${endpoint}`, {
      ...options,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    this.throwIfAborted(options.signal);

    const scopesHeader = res.headers?.get?.('x-oauth-scopes');
    if (scopesHeader) {
      this.lastScopes = scopesHeader
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }

    if (!res.ok) {
      const errorBody = await res.json().catch(() => ({}));
      const rawMsg = errorBody?.message || `${res.status} ${res.statusText}`;

      if (res.status === 401) {
        throw new GitHubApiError(
          401,
          `${rawMsg}. Your GitHub token may have expired, been revoked, or been copied with extra characters. Reconnect with a fresh token below — your local files stay preserved.`,
          rawMsg,
          errorBody?.documentation_url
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

  async getBranches(owner: string, repo: string, signal?: AbortSignal): Promise<string[]> {
    const data: any[] = await this.request(`/repos/${owner}/${repo}/branches`, { signal });
    return data.map((b) => b.name);
  }

  async getPullRequests(owner: string, repo: string, signal?: AbortSignal): Promise<any[]> {
    return await this.request(`/repos/${owner}/${repo}/pulls?state=all&per_page=20`, { signal });
  }

  async createPullRequest(owner: string, repo: string, title: string, head: string, base: string, body: string): Promise<any> {
    return await this.request(`/repos/${owner}/${repo}/pulls`, {
      method: 'POST',
      body: JSON.stringify({ title, head, base, body }),
    });
  }

  async createBranch(owner: string, repo: string, branchName: string, baseBranch = 'main'): Promise<void> {
    const baseRef: any = await this.request(`/repos/${owner}/${repo}/git/ref/heads/${baseBranch}`);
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
    await this.request(`/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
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
    maxCommits = 400,
    signal?: AbortSignal
  ): Promise<GitCommit[]> {
    const allCommits: GitCommit[] = [];
    const perPage = 100;
    let page = 1;

    try {
      while (allCommits.length < maxCommits) {
        this.throwIfAborted(signal);
        const query = branch
          ? `?sha=${encodeURIComponent(branch)}&per_page=${perPage}&page=${page}`
          : `?per_page=${perPage}&page=${page}`;
        const data: any[] = await this.request(`/repos/${owner}/${repo}/commits${query}`, { signal });
        if (!Array.isArray(data) || data.length === 0) break;

        const mapped: GitCommit[] = data.map((item: any) => ({
          id: item.sha,
          shortId: item.sha.substring(0, 7),
          message: item.commit?.message?.split('\n')[0] || 'Commit',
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
        }));

        allCommits.push(...mapped);
        if (data.length < perPage) break;
        page++;
        if (page > 10) break;
      }
      return allCommits;
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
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
        `/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`,
        { signal }
      );

      this.throwIfAborted(signal);

      if (!treeData.tree || !Array.isArray(treeData.tree)) {
        return files;
      }

      // Filter blobs (files, not directories)
      const blobs = treeData.tree.filter((item: any) => item.type === 'blob');
      const total = blobs.length;
      let loaded = 0;
      const startTime = performance.now();

      // Initial progress report
      onProgress?.({
        loaded: 0,
        total,
        estimatedSecondsRemaining: Math.ceil(total * 0.08),
        currentFile: '',
      });

      // Fetch file contents in parallel batches of 8 to avoid rate limit spikes
      const batchSize = 8;
      for (let i = 0; i < blobs.length; i += batchSize) {
        this.throwIfAborted(signal);

        const batch = blobs.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (blobItem: any) => {
            this.throwIfAborted(signal);
            try {
              const blobRes: any = await this.request(
                `/repos/${owner}/${repo}/git/blobs/${blobItem.sha}`,
                { signal }
              );

              const path = blobItem.path;
              const name = path.split('/').pop() || path;
              const ext = name.split('.').pop() || '';
              let isBinary = isBinaryExtension(ext);

              let content = '';
              if (blobRes.encoding === 'base64') {
                const cleanBase64 = blobRes.content.replace(/\s/g, '');
                if (isBinary) {
                  const mime = getMimeType(ext);
                  content = `data:${mime};base64,${cleanBase64}`;
                } else {
                  // Attempt UTF-8 decoding
                  try {
                    const binaryString = atob(cleanBase64);
                    // Check if binaryString contains null bytes (binary file)
                    let isActuallyBinary = false;
                    const sample = Math.min(binaryString.length, 512);
                    for (let s = 0; s < sample; s++) {
                      if (binaryString.charCodeAt(s) === 0) {
                        isActuallyBinary = true;
                        break;
                      }
                    }

                    if (isActuallyBinary) {
                      isBinary = true;
                      const mime = getMimeType(ext);
                      content = `data:${mime};base64,${cleanBase64}`;
                    } else {
                      content = decodeURIComponent(
                        binaryString
                          .split('')
                          .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                          .join('')
                      );
                    }
                  } catch {
                    // Decoding failed: treat safely as binary data URL
                    isBinary = true;
                    const mime = getMimeType(ext);
                    content = `data:${mime};base64,${cleanBase64}`;
                  }
                }
              } else {
                content = blobRes.content || '';
              }

              files[path] = {
                path,
                name,
                content,
                isBinary,
                size: blobRes.size || content.length,
                lastModified: Date.now(),
                mode: blobItem.mode || (name === 'gradlew' || path.endsWith('.sh') ? '100755' : '100644'),
                sha: blobItem.sha,
              };
            } catch (blobErr: any) {
              if (blobErr?.name === 'AbortError' || signal?.aborted) {
                throw blobErr;
              }
              console.warn(`Failed to fetch blob ${blobItem.path}:`, blobErr);
            }
          })
        );

        this.throwIfAborted(signal);

        loaded = Math.min(total, i + batch.length);
        const elapsedSec = (performance.now() - startTime) / 1000;
        const avgTimePerFile = elapsedSec / (loaded || 1);
        const remaining = total - loaded;
        const estimatedSecondsRemaining = Math.max(0, Math.ceil(remaining * avgTimePerFile));

        onProgress?.({
          loaded,
          total,
          estimatedSecondsRemaining,
          currentFile: batch[batch.length - 1]?.path || '',
        });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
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
    if (blobRes.encoding === 'base64') {
      try {
        return decodeURIComponent(
          atob(blobRes.content.replace(/\s/g, ''))
            .split('')
            .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')
        );
      } catch {
        return atob(blobRes.content.replace(/\s/g, ''));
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
    forcePush = false
  ): Promise<string> {
    // 1. Get latest commit SHA on branch or use override
    let parentCommitSha = parentCommitShaOverride;
    if (!parentCommitSha) {
      const refData: any = await this.request(`/repos/${owner}/${repo}/git/ref/heads/${branch}`);
      parentCommitSha = refData.object.sha;
    }

    // 2. Get tree SHA of the parent commit
    const commitData: any = await this.request(`/repos/${owner}/${repo}/git/commits/${parentCommitSha}`);
    const baseTreeSha = commitData.tree.sha;

    // 3. Separate binary files that require blob creation from text files
    const entries = Object.entries(changedFiles);
    const binaryUploadEntries: Array<[string, VFileRef]> = [];
    const binaryExistingEntries: Array<[string, VFileRef]> = [];
    const textEntries: Array<[string, VFileRef]> = [];

    for (const [filePath, file] of entries) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const isBin = file.isBinary || isBinaryExtension(ext) || file.content.startsWith('data:');

      if (isBin) {
        if (file.content.startsWith('data:')) {
          binaryUploadEntries.push([filePath, file]);
        } else if (file.content && /^[A-Za-z0-9+/=\r\n]+$/.test(file.content.trim()) && file.content.trim().length % 4 === 0) {
          binaryUploadEntries.push([
            filePath,
            { ...file, content: `data:${getMimeType(ext)};base64,${file.content.trim()}` }
          ]);
        } else if (file.sha) {
          // Intact Git blob already exists on GitHub. Reuse SHA directly to preserve 100% binary fidelity!
          binaryExistingEntries.push([filePath, file]);
        } else {
          binaryUploadEntries.push([
            filePath,
            { ...file, content: `data:${getMimeType(ext)};base64,` }
          ]);
        }
      } else {
        textEntries.push([filePath, file]);
      }
    }

    // Upload new binary blobs in parallel batches of 6 for speed
    const uploadedBlobMap = new Map<string, string>();
    const batchSize = 6;
    for (let i = 0; i < binaryUploadEntries.length; i += batchSize) {
      const batch = binaryUploadEntries.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async ([filePath, file]) => {
          const base64Data = file.content.substring(file.content.indexOf(',') + 1);
          const blobRes: any = await this.request(`/repos/${owner}/${repo}/git/blobs`, {
            method: 'POST',
            body: JSON.stringify({ content: base64Data, encoding: 'base64' }),
          });
          uploadedBlobMap.set(filePath, blobRes.sha);
        })
      );
    }

    // Map existing intact binary blobs directly
    for (const [filePath, file] of binaryExistingEntries) {
      if (file.sha) {
        uploadedBlobMap.set(filePath, file.sha);
      }
    }

    // 4. Create tree items for changed files
    const treeItems: any[] = [];

    // Handle deleted files (setting sha to null tells GitHub to remove the path from base_tree)
    for (const delPath of deletedPaths) {
      treeItems.push({
        path: delPath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    }

    // Handle text files
    for (const [filePath, file] of textEntries) {
      const mode =
        file.mode ||
        (file.name === 'gradlew' || filePath.endsWith('.sh') || filePath.endsWith('.bash')
          ? '100755'
          : '100644');
      treeItems.push({
        path: filePath,
        mode,
        type: 'blob',
        content: file.content,
      });
    }

    // Handle binary files with their uploaded or existing blob SHAs
    for (const [filePath, file] of [...binaryUploadEntries, ...binaryExistingEntries]) {
      const blobSha = uploadedBlobMap.get(filePath);
      if (blobSha) {
        const mode =
          file.mode ||
          (file.name === 'gradlew' || filePath.endsWith('.sh') || filePath.endsWith('.bash')
            ? '100755'
            : '100644');
        treeItems.push({
          path: filePath,
          mode,
          type: 'blob',
          sha: blobSha,
        });
      }
    }

    // 5. Create new tree.
    // When cleanOverwrite is true, omit base_tree so that previous files in the repo are completely replaced!
    const treePayload: any = { tree: treeItems };
    if (!cleanOverwrite) {
      treePayload.base_tree = baseTreeSha;
    }

    const newTree: any = await this.request(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify(treePayload),
    });

    // 6. Create commit
    const newCommit: any = await this.request(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message,
        tree: newTree.sha,
        parents: [parentCommitSha],
      }),
    });

    // 7. Update branch reference
    await this.request(`/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommit.sha,
        force: cleanOverwrite || forcePush || Boolean(parentCommitShaOverride),
      }),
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
