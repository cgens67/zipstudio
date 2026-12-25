/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  M3Icon,
  M3IconButton,
  M3Button,
  M3Badge,
  M3MorphLoader,
  M3WavyLinearProgress,
  M3WavyCircularProgress,
} from './M3Components';
import { M3Switch } from './M3Switch';
import { M3Dropdown, DropdownOption } from './M3Dropdown';
import {
  GitBranch,
  GitCommit,
  FileDiff,
  PullRequest,
  GitHubUser,
  GitHubRepo,
  GitHubIssue,
  GitHubComment,
  RepoLoadProgress,
} from '../utils/gitService';
import {
  CONVENTIONAL_COMMIT_TYPES,
  COMMIT_ACTION_VERBS,
  DEFAULT_COMMIT_TEMPLATES,
  CommitTemplatePreset,
  formatCommitTemplate,
  applyCommitTemplateToMessage,
  composeCommitMessage,
  extractSuggestedScopes,
  loadCustomCommitTemplates,
  saveCustomCommitTemplates,
} from '../utils/commitTemplates';
import { Translations } from '../utils/i18n';
import { useDialogAnimation } from '../utils/useDialogAnimation';

type CommentsTarget =
  | { type: 'issue'; issue: GitHubIssue }
  | { type: 'pr'; pr: PullRequest }
  | { type: 'commit'; commit: GitCommit };

interface GitHubPanelProps {
  isAuthenticated: boolean;
  authSessionExpired?: boolean;
  user: GitHubUser | null;
  repos: GitHubRepo[];
  selectedRepo: GitHubRepo | null;
  branches: GitBranch[];
  activeBranch: string;
  diffs: FileDiff[];
  commits: GitCommit[];
  pullRequests: PullRequest[];
  issues?: GitHubIssue[];
  commitCommentsMap?: Record<string, GitHubComment[]>;
  oauthConfigured: boolean;
  callbackUrl: string;
  t: Translations;
  isCleanZipImport?: boolean;
  isLoadingRepo?: boolean;
  repoLoadProgress?: RepoLoadProgress | null;
  onConnectOAuth: () => void;
  onConnectToken: (token: string) => Promise<void>;
  onOpenAuthRecovery?: () => void;
  onDisconnect: () => void;
  onSelectRepo: (repo: GitHubRepo) => void;
  onLoadRepoFiles: () => Promise<void>;
  onCancelRepoLoad?: () => void;
  onCreateRepo: (name: string, description: string, isPrivate: boolean) => Promise<void>;
  onToggleRepoVisibility?: (makePrivate: boolean) => Promise<void>;
  onSwitchBranch: (branchName: string) => Promise<void>;
  onCreateBranch: (branchName: string) => Promise<void>;
  onCommitAndPush: (message: string) => Promise<void>;
  onCreatePullRequest: (title: string, head: string, base: string, body: string) => Promise<void>;
  onSubmitPRReview: (prId: number, state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED', body: string) => Promise<void>;
  onRefreshCommits?: () => Promise<void>;
  onRefreshIssues?: () => Promise<void>;
  onCreateIssue?: (title: string, body: string, labels: string[]) => Promise<GitHubIssue>;
  onToggleIssueState?: (issueNumber: number, nextState: 'open' | 'closed') => Promise<void>;
  onFetchIssueComments?: (issueNumber: number) => Promise<GitHubComment[]>;
  onPostIssueComment?: (issueNumber: number, body: string) => Promise<GitHubComment>;
  onFetchPRComments?: (prNumber: number) => Promise<GitHubComment[]>;
  onPostPRComment?: (prNumber: number, body: string) => Promise<GitHubComment>;
  onFetchCommitComments?: (commitSha: string) => Promise<GitHubComment[]>;
  onPostCommitComment?: (commitSha: string, body: string) => Promise<GitHubComment>;
  onGitReset?: (mode: 'soft' | 'mixed' | 'hard', count: number, forcePushRemote: boolean) => Promise<void>;
  softResetTarget?: GitCommit | null;
  onClearSoftReset?: () => void;
  onOpenFileDiff?: (path: string) => void;
  onRevertFile?: (path: string) => void;
}

export function GitHubPanel({
  isAuthenticated,
  authSessionExpired = false,
  user,
  repos,
  selectedRepo,
  branches,
  activeBranch,
  diffs,
  commits,
  pullRequests,
  issues = [],
  commitCommentsMap = {},
  oauthConfigured,
  callbackUrl,
  t,
  isCleanZipImport,
  isLoadingRepo,
  repoLoadProgress,
  onConnectOAuth,
  onConnectToken,
  onOpenAuthRecovery,
  onDisconnect,
  onSelectRepo,
  onLoadRepoFiles,
  onCancelRepoLoad,
  onCreateRepo,
  onToggleRepoVisibility,
  onSwitchBranch,
  onCreateBranch,
  onCommitAndPush,
  onCreatePullRequest,
  onSubmitPRReview,
  onRefreshCommits,
  onRefreshIssues,
  onCreateIssue,
  onToggleIssueState,
  onFetchIssueComments,
  onPostIssueComment,
  onFetchPRComments,
  onPostPRComment,
  onFetchCommitComments,
  onPostCommitComment,
  onGitReset,
  softResetTarget,
  onClearSoftReset,
  onOpenFileDiff,
  onRevertFile,
}: GitHubPanelProps) {
  const [activeSubTab, setActiveSubTab] = useState<'changes' | 'issues' | 'prs' | 'commits'>('changes');
  const [commitMessage, setCommitMessage] = useState('');
  const [commitDescription, setCommitDescription] = useState('');
  const [isCommitting, setIsCommitting] = useState(false);
  const [isTogglingVisibility, setIsTogglingVisibility] = useState(false);
  const [confirmVisibilityTarget, setConfirmVisibilityTarget] = useState<boolean | null>(null);
  const [isConnectingToken, setIsConnectingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string>('');
  const [selectedDiff, setSelectedDiff] = useState<FileDiff | null>(null);
  const [confirmRevertPath, setConfirmRevertPath] = useState<string | null>(null);
  const [copiedSha, setCopiedSha] = useState<string | null>(null);
  const [isRefreshingCommits, setIsRefreshingCommits] = useState(false);

  useEffect(() => {
    setConfirmVisibilityTarget(null);
  }, [selectedRepo?.fullName]);

  // Git Reset UI state
  const [showResetUI, setShowResetUI] = useState(false);
  const [resetMode, setResetMode] = useState<'soft' | 'mixed' | 'hard'>('soft');
  const [resetCountInput, setResetCountInput] = useState<string>(commits.length > 0 ? '1' : '');
  const [forcePushRemote, setForcePushRemote] = useState(false);
  const [isExecutingReset, setIsExecutingReset] = useState(false);

  const resetCount = Math.max(0, parseInt(resetCountInput, 10) || 0);

  // Commit Search & Windowing state (for searching and preventing lag)
  const [commitSearchQuery, setCommitSearchQuery] = useState('');
  const [visibleCommitCount, setVisibleCommitCount] = useState(40);

  const filteredCommits = React.useMemo(() => {
    if (!commitSearchQuery.trim()) return commits;
    const q = commitSearchQuery.toLowerCase().trim();
    return commits.filter(
      (c) =>
        c.message.toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q) ||
        c.author.name.toLowerCase().includes(q) ||
        c.author.email.toLowerCase().includes(q) ||
        c.shortId.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
    );
  }, [commits, commitSearchQuery]);

  // Authentication inputs
  const [patInput, setPatInput] = useState('');
  const [showOAuthInfo, setShowOAuthInfo] = useState(false);

  // Modal states
  const [showNewRepoModal, setShowNewRepoModal] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoDesc, setNewRepoDesc] = useState('');
  const [newRepoPrivate, setNewRepoPrivate] = useState(false);

  const [showNewBranchModal, setShowNewBranchModal] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  const [showNewPRModal, setShowNewPRModal] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prHead, setPrHead] = useState(activeBranch);
  const [prBase, setPrBase] = useState('main');

  const [activePRToReview, setActivePRToReview] = useState<PullRequest | null>(null);
  const [reviewComment, setReviewComment] = useState('');

  // GitHub Issues & Read Comments state
  const [issueFilter, setIssueFilter] = useState<'open' | 'closed' | 'all'>('open');
  const [issueSearchQuery, setIssueSearchQuery] = useState('');
  const [isRefreshingIssues, setIsRefreshingIssues] = useState(false);
  const [togglingIssueNumber, setTogglingIssueNumber] = useState<number | null>(null);
  const [showNewIssueModal, setShowNewIssueModal] = useState(false);
  const [commentsTarget, setCommentsTarget] = useState<CommentsTarget | null>(null);

  const filteredIssues = useMemo(() => {
    const q = issueSearchQuery.toLowerCase().trim();
    return issues.filter((issue) => {
      if (issueFilter !== 'all' && issue.state !== issueFilter) return false;
      if (!q) return true;
      return (
        issue.title.toLowerCase().includes(q) ||
        (issue.body || '').toLowerCase().includes(q) ||
        `#${issue.number}`.includes(q) ||
        issue.author.login.toLowerCase().includes(q) ||
        issue.labels.some((l) => l.name.toLowerCase().includes(q))
      );
    });
  }, [issues, issueFilter, issueSearchQuery]);

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim()) return;
    setIsConnectingToken(true);
    setTokenError('');
    try {
      await onConnectToken(patInput.trim());
      setPatInput('');
    } catch (err: any) {
      setTokenError(err.message || 'Failed to authenticate with GitHub token');
    } finally {
      setIsConnectingToken(false);
    }
  };

  const handleCommitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fullMessage = composeCommitMessage(commitMessage, commitDescription);
    if (!fullMessage) return;
    setIsCommitting(true);
    try {
      await onCommitAndPush(fullMessage);
      setCommitMessage('');
      setCommitDescription('');
      setSelectedDiff(null);
    } catch {
      // Preserve typed commit name & description if push fails (e.g. expired credentials opening recovery dialog)
    } finally {
      setIsCommitting(false);
    }
  };

  const handleCreateRepoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    await onCreateRepo(newRepoName.trim(), newRepoDesc.trim(), newRepoPrivate);
    setShowNewRepoModal(false);
    setNewRepoName('');
    setNewRepoDesc('');
  };

  const handleCreateBranchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    await onCreateBranch(newBranchName.trim());
    setShowNewBranchModal(false);
    setNewBranchName('');
  };

  const handleCreatePRSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prTitle.trim()) return;
    await onCreatePullRequest(prTitle.trim(), prHead, prBase, prBody.trim());
    setShowNewPRModal(false);
    setPrTitle('');
    setPrBody('');
  };

  const handleReviewAction = async (state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED') => {
    if (!activePRToReview) return;
    await onSubmitPRReview(activePRToReview.id, state, reviewComment || `${state} review submitted via ZipStudio.`);
    setReviewComment('');
    setActivePRToReview(null);
  };

  // -------------------------------------------------------------
  // REAL AUTHENTICATION GATE
  // -------------------------------------------------------------
  if (!isAuthenticated) {
    return (
      <aside className="w-full h-full bg-white dark:bg-[#18191c] border-r border-[#d8dae5] dark:border-[#43474e]/40 flex flex-col p-4 shrink-0 overflow-y-auto text-[#191c20] dark:text-[#e2e2e6]">
        <div className="flex items-center gap-2 border-b border-[#d8dae5] dark:border-[#43474e]/30 pb-3 mb-4">
          <M3Icon name="lock" size={20} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[#191c20] dark:text-white">GitHub Access Required</h2>
        </div>

        {authSessionExpired && (
          <div className="mb-3 p-3 rounded-2xl bg-[var(--md-sys-color-error-container)]/85 border border-[var(--md-sys-color-error)]/40 text-[var(--md-sys-color-on-error-container)] text-xs space-y-2">
            <div className="flex items-start gap-2">
              <M3Icon name="gpp_maybe" size={18} className="shrink-0 mt-0.5 text-[var(--md-sys-color-error)]" />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-xs">{t.reconnectGitHubTitle}</div>
                <p className="text-[11px] opacity-90 mt-0.5 leading-snug">{t.authExpiredNotice}</p>
              </div>
            </div>
            {onOpenAuthRecovery && (
              <M3Button
                variant="filled"
                size="sm"
                icon="key"
                onClick={onOpenAuthRecovery}
                className="w-full"
              >
                {t.reconnectGitHubTitle}
              </M3Button>
            )}
          </div>
        )}

        <div className="bg-[#f8fafd] dark:bg-[#1e1f22] border border-[#d8dae5] dark:border-[#43474e]/50 rounded-2xl p-4 mb-4 text-center">
          <div className="w-12 h-12 rounded-full bg-[#d3e3fd] text-[#041e49] dark:bg-[#00468b]/30 dark:text-[#a8c7fa] flex items-center justify-center mx-auto mb-3">
            <M3Icon name="sync_lock" size={26} />
          </div>
          <h3 className="text-sm font-bold text-[#191c20] dark:text-white mb-1">Real GitHub Integration</h3>
          <p className="text-xs text-[#44474e] dark:text-[#c4c6d0] mb-4 leading-relaxed">
            Connect your real GitHub account to view repositories, switch branches, review pull requests, and commit code directly.
          </p>

          {/* Real Token Login (Recommended & Instant) */}
          <form onSubmit={handleTokenSubmit} className="text-left space-y-2 mb-4 bg-white dark:bg-[#2b2d30] p-3 rounded-xl border border-[#d8dae5] dark:border-[#43474e]/40">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#191c20] dark:text-white flex items-center gap-1">
                <M3Icon name="key" size={14} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
                Personal Access Token (PAT)
              </label>
              <a
                href="https://github.com/settings/tokens"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] text-[#0b57d0] dark:text-[#a8c7fa] hover:underline"
              >
                {t.generateTokenLink}
              </a>
            </div>
            <p className="text-[11px] text-[#5d6168] dark:text-[#8e9199]">
              {t.createTokenNotice}
            </p>
            <input
              type="password"
              placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
              value={patInput}
              onChange={(e) => setPatInput(e.target.value)}
              className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2.5 py-1.5 text-xs text-[#191c20] dark:text-white font-mono focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
            />
            {tokenError && (
              <div className="text-[11px] text-[#ba1a1a] dark:text-[#ff8585] bg-[#ffdad6]/40 dark:bg-[#690005]/20 p-1.5 rounded border border-[#ff8585]/30">
                {tokenError}
              </div>
            )}
            <M3Button
              variant="filled"
              size="sm"
              type="submit"
              className="w-full"
              loading={isConnectingToken}
              disabled={!patInput.trim()}
            >
              {t.connectWithToken}
            </M3Button>
          </form>

          {/* OAuth Alternative */}
          <div className="pt-2 border-t border-[#d8dae5] dark:border-[#43474e]/30">
            <M3Button
              variant="outlined"
              size="sm"
              icon="open_in_new"
              className="w-full mb-2"
              onClick={onConnectOAuth}
            >
              {t.oauthSignIn}
            </M3Button>

            <button
              type="button"
              onClick={() => setShowOAuthInfo(!showOAuthInfo)}
              className="text-[11px] text-[#5d6168] dark:text-[#8e9199] hover:text-[#0b57d0] dark:hover:text-[#a8c7fa] underline cursor-pointer"
            >
              {showOAuthInfo ? t.hideOAuthInfo : t.viewOAuthInfo}
            </button>

            {showOAuthInfo && (
              <div className="mt-2 text-left bg-[#f0f4f9] dark:bg-[#121316] p-2.5 rounded-lg border border-[#d8dae5] dark:border-[#43474e]/40 text-[11px] text-[#191c20] dark:text-[#c4c6d0] space-y-1.5 animate-fadeIn">
                <div className="font-semibold text-[#191c20] dark:text-white">{t.oauthSignIn}:</div>
                <div>Status: {oauthConfigured ? <span className="text-[#0a6640] dark:text-[#b4f3b7] font-semibold">{t.oauthConfiguredLabel}</span> : <span className="text-[#7e5700] dark:text-[#ffd54f] font-semibold">{t.oauthNotConfiguredLabel}</span>}</div>
                <div>{t.callbackUrlLabel}:</div>
                <div className="p-1 bg-white dark:bg-[#1e1f22] border border-[#d8dae5] dark:border-transparent rounded font-mono text-[10px] break-all text-[#0b57d0] dark:text-[#a8c7fa] select-all">
                  {callbackUrl}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Local Working Tree Changes (available immediately offline) */}
        <div className="bg-[#f8fafd] dark:bg-[#1e1f22] border border-[#d8dae5] dark:border-[#43474e]/50 rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5d6168] dark:text-[#8e9199] flex items-center gap-1.5">
              <M3Icon name="difference" size={14} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
              <span>Local Changes ({diffs.length})</span>
            </span>
          </div>

          {diffs.length === 0 ? (
            <p className="text-[11px] text-[#5d6168] dark:text-[#8e9199] py-1">
              Working tree clean. Edit any file to inspect diffs or revert changes here.
            </p>
          ) : (
            <div className="space-y-1.5">
              {diffs.map((diff) => (
                <div
                  key={diff.path}
                  className="p-2 rounded-lg bg-white dark:bg-[#2b2d30] border border-[#d8dae5] dark:border-[#43474e]/40 flex items-center justify-between gap-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenFileDiff) {
                        onOpenFileDiff(diff.path);
                      } else {
                        setSelectedDiff(diff);
                      }
                    }}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer hover:opacity-85"
                    title={`Open ${diff.path} in Diff Mode`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <M3Icon
                        name={diff.status === 'added' ? 'add_circle' : diff.status === 'deleted' ? 'remove_circle' : 'edit'}
                        size={14}
                        className={diff.status === 'added' ? 'text-[#0a6640] dark:text-[#b4f3b7]' : diff.status === 'deleted' ? 'text-[#ba1a1a] dark:text-[#ff8585]' : 'text-[#7e5700] dark:text-[#ffd54f]'}
                      />
                      <span className="truncate font-mono text-[#191c20] dark:text-white">{diff.path}</span>
                    </span>
                    <span className="flex items-center gap-1 text-[10px] font-mono shrink-0 font-semibold">
                      {diff.additions > 0 && <span className="text-[#0a6640] dark:text-[#b4f3b7]">+{diff.additions}</span>}
                      {diff.deletions > 0 && <span className="text-[#ba1a1a] dark:text-[#ff8585]">-{diff.deletions}</span>}
                    </span>
                  </button>

                  {onRevertFile && (
                    confirmRevertPath === diff.path ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRevertPath(null);
                            onRevertFile(diff.path);
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#ba1a1a] text-white text-[10px] font-semibold cursor-pointer"
                        >
                          Revert
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevertPath(null)}
                          className="px-1 py-0.5 rounded text-[10px] text-[#5d6168] dark:text-[#8e9199] cursor-pointer"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <M3IconButton
                        size="sm"
                        icon="undo"
                        label={`Revert ${diff.path}`}
                        onClick={() => setConfirmRevertPath(diff.path)}
                      />
                    )
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <AnimatedDiffModal
          diff={selectedDiff}
          onClose={() => setSelectedDiff(null)}
          t={t}
        />
      </aside>
    );
  }

  // -------------------------------------------------------------
  // REAL AUTHENTICATED VIEW
  // -------------------------------------------------------------
  return (
    <aside className="w-full h-full m3-surface-panel flex flex-col shrink-0 overflow-hidden text-[var(--md-sys-color-on-surface)]">
      {/* Real GitHub User Header */}
      <div className="p-3 bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between">
        <a
          href={user?.htmlUrl || 'https://github.com'}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 hover:opacity-85 transition-opacity truncate"
        >
          {user?.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.login}
              className="w-7 h-7 rounded-full border border-[#0b57d0] dark:border-[#a8c7fa]"
            />
          ) : (
            <div className="w-7 h-7 rounded-full bg-[#d3e3fd] dark:bg-[#00468b] text-[#041e49] dark:text-[#d6e3ff] flex items-center justify-center font-bold text-xs">
              {user?.login?.charAt(0).toUpperCase() || 'U'}
            </div>
          )}
          <div className="truncate text-left">
            <div className="text-xs font-semibold text-[#191c20] dark:text-white leading-tight truncate">
              {user?.name || user?.login}
            </div>
            <div className="text-[10px] text-[#5d6168] dark:text-[#8e9199]">@{user?.login}</div>
          </div>
        </a>
        <div className="flex items-center gap-1 shrink-0">
          {onOpenAuthRecovery && (
            <M3IconButton
              size="sm"
              icon="key"
              label="Update GitHub Token"
              onClick={onOpenAuthRecovery}
            />
          )}
          <M3IconButton
            size="sm"
            icon="logout"
            label="Disconnect Account"
            onClick={onDisconnect}
          />
        </div>
      </div>

      {authSessionExpired && (
        <div className="mx-2.5 mt-2.5 p-2.5 rounded-xl bg-[var(--md-sys-color-error-container)]/80 border border-[var(--md-sys-color-error)]/40 text-[var(--md-sys-color-on-error-container)] text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <M3Icon name="gpp_maybe" size={16} className="shrink-0 text-[var(--md-sys-color-error)]" />
            <span className="text-[11px] font-medium truncate">{t.authExpiredNotice}</span>
          </div>
          {onOpenAuthRecovery && (
            <button
              type="button"
              onClick={onOpenAuthRecovery}
              className="px-2.5 py-1 rounded-full bg-[var(--md-sys-color-error)] text-[var(--md-sys-color-on-error)] text-[10px] font-semibold shrink-0 cursor-pointer hover:opacity-90"
            >
              Reconnect
            </button>
          )}
        </div>
      )}

      {/* Real Repository Selector */}
      <div className="p-2.5 bg-[#f0f4f9] dark:bg-[#121316]/60 border-b border-[#d8dae5] dark:border-[#43474e]/30">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-semibold text-[#44474e] dark:text-[#8e9199] uppercase tracking-wider flex items-center gap-1">
            <M3Icon name="bookmark" size={13} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
            Target Repository
          </span>
          <button
            onClick={() => setShowNewRepoModal(true)}
            className="text-[11px] text-[#0b57d0] dark:text-[#a8c7fa] hover:underline flex items-center gap-0.5 cursor-pointer font-medium"
          >
            <M3Icon name="add" size={12} />
            New Repo
          </button>
        </div>

        {repos.length > 0 ? (
          <M3Dropdown<string>
            searchable
            options={repos.map((r) => ({
              value: r.fullName,
              label: r.fullName,
              description: `default: ${r.defaultBranch}`,
              icon: r.private ? 'lock' : 'folder_open',
              iconColor: r.private ? 'text-[#7e5700] dark:text-[#ffd54f]' : 'text-[#0b57d0] dark:text-[#a8c7fa]',
            }))}
            value={selectedRepo?.fullName || ''}
            onChange={(val) => {
              const r = repos.find((repo) => repo.fullName === val);
              if (r) onSelectRepo(r);
            }}
            placeholder="Select a repository..."
          />
        ) : (
          <div className="text-xs text-[#5d6168] dark:text-[#8e9199] py-1">
            No repositories found. Click &quot;New Repo&quot; to create one.
          </div>
        )}

        {repos.length > 0 && selectedRepo && (
          <>
            {/* Repository visibility & GitHub link row */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium border ${
                    selectedRepo.private
                      ? 'bg-[#ffdf99]/35 dark:bg-[#5b3f00]/35 border-[#7e5700]/30 text-[#7e5700] dark:text-[#ffd54f]'
                      : 'bg-[var(--md-sys-color-primary-container)]/50 border-[var(--md-sys-color-primary)]/25 text-[var(--md-sys-color-on-primary-container)]'
                  }`}
                >
                  <M3Icon name={selectedRepo.private ? 'lock' : 'public'} size={12} />
                  <span>{selectedRepo.private ? 'Private' : 'Public'}</span>
                </span>
                {selectedRepo.htmlUrl && selectedRepo.htmlUrl !== '#' && (
                  <a
                    href={selectedRepo.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open ${selectedRepo.fullName} on GitHub`}
                    className="inline-flex items-center gap-0.5 text-[10px] text-[var(--md-sys-color-primary)] hover:underline font-medium px-1"
                  >
                    <span>Open on GitHub</span>
                    <M3Icon name="open_in_new" size={11} />
                  </a>
                )}
              </div>

              {onToggleRepoVisibility && (
                <button
                  type="button"
                  disabled={isTogglingVisibility}
                  onClick={() => setConfirmVisibilityTarget(!selectedRepo.private)}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] border border-[var(--md-sys-color-outline-variant)]/60 text-[10px] font-semibold text-[var(--md-sys-color-on-surface)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isTogglingVisibility ? (
                    <M3WavyCircularProgress size={11} strokeWidth={2} label="Updating visibility" />
                  ) : (
                    <M3Icon name={selectedRepo.private ? 'public' : 'lock'} size={12} />
                  )}
                  <span>{selectedRepo.private ? 'Make Public' : 'Make Private'}</span>
                </button>
              )}
            </div>

            {confirmVisibilityTarget !== null && onToggleRepoVisibility && (
              <div className="mt-2 p-2.5 rounded-xl bg-[var(--md-sys-color-surface-container)] border border-[var(--md-sys-color-outline-variant)] text-[11px] space-y-2 m3-dialog-bounce">
                <p className="text-[var(--md-sys-color-on-surface)] leading-snug">
                  {confirmVisibilityTarget
                    ? `Make ${selectedRepo.fullName} private? Only you and repository collaborators will be able to access it.`
                    : `Make ${selectedRepo.fullName} public? Anyone on GitHub will be able to view this repository.`}
                </p>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={isTogglingVisibility}
                    onClick={() => setConfirmVisibilityTarget(null)}
                    className="px-2.5 py-1 rounded-full text-[10px] font-medium text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-high)] cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="button"
                    disabled={isTogglingVisibility}
                    onClick={async () => {
                      const nextPrivate = confirmVisibilityTarget;
                      setIsTogglingVisibility(true);
                      try {
                        await onToggleRepoVisibility(nextPrivate);
                        setConfirmVisibilityTarget(null);
                      } catch {
                        // Error dialog is shown by App handler
                      } finally {
                        setIsTogglingVisibility(false);
                      }
                    }}
                    className="px-3 py-1 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 disabled:opacity-50"
                  >
                    {isTogglingVisibility && (
                      <M3WavyCircularProgress size={11} strokeWidth={2} label="Updating" />
                    )}
                    <span>{confirmVisibilityTarget ? 'Make Private' : 'Make Public'}</span>
                  </button>
                </div>
              </div>
            )}

            {isLoadingRepo ? (
              <div className="w-full mt-2.5 p-3 rounded-2xl bg-[var(--md-sys-color-primary-container)]/35 border border-[var(--md-sys-color-primary)]/30 text-xs space-y-2">
                <div className="flex items-center justify-between text-[var(--md-sys-color-primary)] font-semibold gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <M3MorphLoader size={20} tone="primary" label={t.loadingRepo} className="shrink-0" />
                    <span className="truncate">{t.loadingRepo}</span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {repoLoadProgress && (
                      <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface)]">
                        {repoLoadProgress.loaded}/{repoLoadProgress.total}
                      </span>
                    )}
                    {onCancelRepoLoad && (
                      <button
                        type="button"
                        onClick={onCancelRepoLoad}
                        title={t.cancel}
                        className="px-2.5 py-0.5 rounded-full bg-[var(--md-sys-color-error-container)] hover:opacity-90 text-[var(--md-sys-color-on-error-container)] text-[10px] font-semibold cursor-pointer transition-opacity"
                      >
                        {t.cancel}
                      </button>
                    )}
                  </div>
                </div>
                <M3WavyLinearProgress
                  value={
                    repoLoadProgress && repoLoadProgress.total > 0
                      ? Math.round((repoLoadProgress.loaded / repoLoadProgress.total) * 100)
                      : undefined
                  }
                  showValue={Boolean(repoLoadProgress && repoLoadProgress.total > 0)}
                  height={12}
                  label={t.loadingRepo}
                />
                {repoLoadProgress && (
                  <div className="flex items-center justify-between text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                    <span className="truncate max-w-[140px] font-mono" title={repoLoadProgress.currentFile}>
                      {repoLoadProgress.currentFile ? repoLoadProgress.currentFile.split('/').pop() : ''}
                    </span>
                    <span className="shrink-0 text-[var(--md-sys-color-tertiary)] font-mono font-medium">
                      ~{repoLoadProgress.estimatedSecondsRemaining}s {t.estimatedRemaining}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={onLoadRepoFiles}
                className="w-full mt-2.5 h-8 px-3 rounded-full bg-[var(--md-sys-color-secondary-container)] hover:opacity-90 text-[var(--md-sys-color-on-secondary-container)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95"
              >
                <M3Icon name="cloud_download" size={15} />
                <span className="truncate">{t.loadRepoFiles} ({selectedRepo.name})</span>
              </button>
            )}
          </>
        )}
      </div>

      {/* Real Branch Switcher & Creator */}
      <div className="p-2.5 bg-[#f8fafd] dark:bg-[#18191c] border-b border-[#d8dae5] dark:border-[#43474e]/30">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-semibold text-[#44474e] dark:text-[#8e9199] uppercase tracking-wider flex items-center gap-1">
            <M3Icon name="fork_right" size={13} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
            Active Branch
          </span>
          <button
            onClick={() => setShowNewBranchModal(true)}
            className="text-[11px] text-[#0b57d0] dark:text-[#a8c7fa] hover:underline flex items-center gap-0.5 cursor-pointer font-medium"
          >
            <M3Icon name="add" size={12} />
            New Branch
          </button>
        </div>

        <M3Dropdown<string>
          searchable
          icon="fork_right"
          options={branches.map((b) => ({
            value: b.name,
            label: b.name,
            description: b.name === activeBranch ? 'Active branch' : undefined,
            icon: 'fork_right',
            iconColor: b.name === activeBranch ? 'text-[#0b57d0] dark:text-[#a8c7fa]' : 'text-[#74777f] dark:text-[#8e9199]',
          }))}
          value={activeBranch}
          onChange={(branchName) => onSwitchBranch(branchName)}
          placeholder="Switch branch..."
        />
      </div>

      {/* Sub Tabs */}
      <div className="h-9 bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/40 flex items-center px-1 text-[11px]">
        <button
          type="button"
          onClick={() => setActiveSubTab('changes')}
          className={`flex-1 min-w-0 truncate px-1 py-1.5 text-center font-medium border-b-2 transition-colors cursor-pointer ${
            activeSubTab === 'changes'
              ? 'border-[#0b57d0] dark:border-[#a8c7fa] text-[#0b57d0] dark:text-[#a8c7fa] font-semibold'
              : 'border-transparent text-[#5d6168] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white'
          }`}
        >
          Changes ({diffs.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('issues')}
          className={`flex-1 min-w-0 truncate px-1 py-1.5 text-center font-medium border-b-2 transition-colors cursor-pointer ${
            activeSubTab === 'issues'
              ? 'border-[#0b57d0] dark:border-[#a8c7fa] text-[#0b57d0] dark:text-[#a8c7fa] font-semibold'
              : 'border-transparent text-[#5d6168] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white'
          }`}
        >
          {t.issues} ({issues.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('prs')}
          className={`flex-1 min-w-0 truncate px-1 py-1.5 text-center font-medium border-b-2 transition-colors cursor-pointer ${
            activeSubTab === 'prs'
              ? 'border-[#0b57d0] dark:border-[#a8c7fa] text-[#0b57d0] dark:text-[#a8c7fa] font-semibold'
              : 'border-transparent text-[#5d6168] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white'
          }`}
        >
          PRs ({pullRequests.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('commits')}
          className={`flex-1 min-w-0 truncate px-1 py-1.5 text-center font-medium border-b-2 transition-colors cursor-pointer ${
            activeSubTab === 'commits'
              ? 'border-[#0b57d0] dark:border-[#a8c7fa] text-[#0b57d0] dark:text-[#a8c7fa] font-semibold'
              : 'border-transparent text-[#5d6168] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white'
          }`}
        >
          History
        </button>
      </div>

      {/* Sub Tab Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {/* CHANGES TAB */}
        {activeSubTab === 'changes' && (
          <div className="space-y-3">
            {/* Soft Reset / Squash Active Banner */}
            {softResetTarget && (
              <div className="p-3.5 rounded-xl bg-[#e7f8ed] dark:bg-[#0f5223]/30 border-2 border-[#308745]/60 text-[#0f5223] dark:text-[#b4f3b7] text-xs space-y-2 shadow-xs m3-dialog-bounce">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <M3Icon name="restore" size={18} className="shrink-0 mt-0.5 text-[#0f5223] dark:text-[#b4f3b7]" />
                    <div>
                      <div className="font-bold text-xs uppercase tracking-wide">Soft Reset Active (Squash Mode)</div>
                      <p className="text-[11px] mt-0.5 leading-snug">
                        HEAD rewound to <span className="font-mono font-bold">{softResetTarget.shortId}</span> ({softResetTarget.message}).
                      </p>
                      <p className="text-[11px] mt-1 opacity-90 leading-snug">
                        All your changes and files in ZipStudio are safely preserved. Committing below will publish all files as a single clean commit on GitHub, discarding the previous intermediate commits.
                      </p>
                    </div>
                  </div>
                  {onClearSoftReset && (
                    <button
                      type="button"
                      onClick={onClearSoftReset}
                      title="Cancel soft reset"
                      className="p-1 rounded text-[#0f5223] dark:text-[#b4f3b7] hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <M3Icon name="close" size={14} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {diffs.length === 0 && !softResetTarget ? (
              <div className="space-y-3">
                <div className="text-center py-4 text-xs text-[#5d6168] dark:text-[#8e9199]">
                  <M3Icon name="check_circle" size={32} className="mx-auto mb-2 text-[#137333] dark:text-[#b4f3b7]" />
                  <p className="font-semibold text-[#191c20] dark:text-white">Working tree clean</p>
                  <p className="mt-1 text-[11px]">All current files match your local baseline.</p>
                </div>
                {/* Allow pushing a fresh project commit directly */}
                <form onSubmit={handleCommitSubmit} className="pt-2 border-t border-[#d8dae5] dark:border-[#43474e]/30 space-y-2">
                  <CommitMessageComposer
                    headerTitle={
                      <div className="text-[11px] font-semibold text-[#0b57d0] dark:text-[#a8c7fa] flex items-center gap-1 min-w-0">
                        <M3Icon name="cloud_upload" size={14} className="shrink-0" />
                        <span className="truncate">Push Project Snapshot to GitHub</span>
                      </div>
                    }
                    commitMessage={commitMessage}
                    onChangeCommitMessage={setCommitMessage}
                    commitDescription={commitDescription}
                    onChangeCommitDescription={setCommitDescription}
                    placeholder="Commit name (e.g. Sync imported zip files)"
                    descriptionPlaceholder="Add an optional description..."
                    diffs={diffs}
                    commits={commits}
                    submitLabel={`Commit & Push to GitHub (${activeBranch})`}
                    isCommitting={isCommitting}
                    disabled={!commitMessage.trim()}
                  />
                </form>
              </div>
            ) : (
              <>
                {isCleanZipImport && !softResetTarget && (
                  <div className="p-2.5 rounded-lg bg-[#d3e3fd]/40 dark:bg-[#00468b]/30 border border-[#0b57d0]/30 dark:border-[#a8c7fa]/40 text-[#041e49] dark:text-[#d6e3ff] text-[11px] flex items-start gap-2">
                    <M3Icon name="auto_delete" size={16} className="text-[#0b57d0] dark:text-[#a8c7fa] shrink-0 mt-0.5" />
                    <span>{t.cleanOverwriteNotice}</span>
                  </div>
                )}
                {diffs.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold uppercase text-[#5d6168] dark:text-[#8e9199] mb-1">
                      Staged Files ({diffs.length})
                    </div>
                    {diffs.map((diff) => (
                      <div
                        key={diff.path}
                        className={`p-2 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                          selectedDiff?.path === diff.path
                            ? 'bg-[#d3e3fd] dark:bg-[#00468b]/30 border border-[#0b57d0]/40 dark:border-[#a8c7fa]/50'
                            : 'bg-[#f0f2f8] hover:bg-[#e4e7ef] dark:bg-[#2b2d30] dark:hover:bg-[#383a3e]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenFileDiff) {
                              onOpenFileDiff(diff.path);
                            } else {
                              setSelectedDiff(diff);
                            }
                          }}
                          className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
                          title={`Open ${diff.path} in Diff Mode`}
                        >
                          <div className="flex items-center gap-1.5 truncate">
                            <M3Icon
                              name={diff.status === 'added' ? 'add_circle' : diff.status === 'deleted' ? 'remove_circle' : 'edit'}
                              size={14}
                              className={diff.status === 'added' ? 'text-[#0a6640] dark:text-[#b4f3b7]' : diff.status === 'deleted' ? 'text-[#ba1a1a] dark:text-[#ff8585]' : 'text-[#7e5700] dark:text-[#ffd54f]'}
                            />
                            <span className="truncate font-mono text-[#191c20] dark:text-white">{diff.path}</span>
                          </div>
                          <div className="flex items-center gap-1 text-[10px] font-mono shrink-0 ml-2 font-semibold">
                            {diff.additions > 0 && <span className="text-[#0a6640] dark:text-[#b4f3b7]">+{diff.additions}</span>}
                            {diff.deletions > 0 && <span className="text-[#ba1a1a] dark:text-[#ff8585]">-{diff.deletions}</span>}
                          </div>
                        </button>

                        {onRevertFile && (
                          confirmRevertPath === diff.path ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRevertPath(null);
                                  onRevertFile(diff.path);
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#ba1a1a] text-white text-[10px] font-semibold cursor-pointer"
                              >
                                Revert
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRevertPath(null)}
                                className="px-1 py-0.5 rounded text-[10px] text-[#5d6168] dark:text-[#8e9199] cursor-pointer"
                              >
                                ✕
                              </button>
                            </div>
                          ) : (
                            <M3IconButton
                              size="sm"
                              icon="undo"
                              label={`Revert ${diff.path}`}
                              onClick={() => setConfirmRevertPath(diff.path)}
                            />
                          )
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Commit Form */}
                <form onSubmit={handleCommitSubmit} className="pt-2 border-t border-[#d8dae5] dark:border-[#43474e]/30 space-y-2">
                  <CommitMessageComposer
                    headerTitle={
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5d6168] dark:text-[#8e9199]">
                        Commit Message
                      </span>
                    }
                    commitMessage={commitMessage}
                    onChangeCommitMessage={setCommitMessage}
                    commitDescription={commitDescription}
                    onChangeCommitDescription={setCommitDescription}
                    placeholder={
                      softResetTarget
                        ? `Commit name for squashed commit (e.g. Squash previous commits into ${activeBranch})`
                        : "Commit name (e.g. fix(playback): update buffer handling)"
                    }
                    descriptionPlaceholder="Add an optional description..."
                    diffs={diffs}
                    commits={commits}
                    submitLabel={
                      softResetTarget
                        ? `Publish Squashed Commit to GitHub (${activeBranch})`
                        : `Commit & Push to GitHub (${activeBranch})`
                    }
                    isCommitting={isCommitting}
                    disabled={!commitMessage.trim() || (!softResetTarget && diffs.length === 0)}
                  />
                </form>
              </>
            )}
          </div>
        )}

        {/* ISSUES TAB */}
        {activeSubTab === 'issues' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center bg-[var(--md-sys-color-surface-container-low)] rounded-full p-0.5 border border-[var(--md-sys-color-outline-variant)]/60 text-[11px]">
                {(
                  [
                    { id: 'open', label: t.openIssues },
                    { id: 'closed', label: t.closedIssues },
                    { id: 'all', label: t.allIssues },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setIssueFilter(item.id)}
                    className={`px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer ${
                      issueFilter === item.id
                        ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                        : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onRefreshIssues && (
                  <button
                    type="button"
                    disabled={isRefreshingIssues}
                    onClick={async () => {
                      setIsRefreshingIssues(true);
                      try {
                        await onRefreshIssues();
                      } finally {
                        setIsRefreshingIssues(false);
                      }
                    }}
                    title="Refresh GitHub Issues"
                    className="w-8 h-8 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-primary)] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isRefreshingIssues ? (
                      <M3WavyCircularProgress size={16} strokeWidth={2.5} label="Refreshing issues" />
                    ) : (
                      <M3Icon name="refresh" size={16} />
                    )}
                  </button>
                )}
                {onCreateIssue && (
                  <M3Button
                    variant="tonal"
                    size="sm"
                    icon="add"
                    onClick={() => setShowNewIssueModal(true)}
                  >
                    {t.newIssue}
                  </M3Button>
                )}
              </div>
            </div>

            {/* Search Issues Input */}
            <div className="relative">
              <M3Icon
                name="search"
                size={15}
                className="absolute left-2.5 top-2 text-[var(--md-sys-color-on-surface-variant)]"
              />
              <input
                type="text"
                value={issueSearchQuery}
                onChange={(e) => setIssueSearchQuery(e.target.value)}
                placeholder="Search issues by title, #number, label, or author..."
                className="w-full bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] rounded-xl pl-8 pr-7 py-1.5 text-xs text-[var(--md-sys-color-on-surface)] placeholder-[var(--md-sys-color-on-surface-variant)] focus:outline-none focus:border-[var(--md-sys-color-primary)]"
              />
              {issueSearchQuery && (
                <button
                  type="button"
                  onClick={() => setIssueSearchQuery('')}
                  aria-label="Clear issue search"
                  className="absolute right-2 top-1.5 text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] cursor-pointer"
                >
                  <M3Icon name="close" size={14} />
                </button>
              )}
            </div>

            {filteredIssues.length === 0 ? (
              <div className="text-center py-6 text-xs text-[var(--md-sys-color-on-surface-variant)] bg-[var(--md-sys-color-surface-container-low)] rounded-2xl border border-[var(--md-sys-color-outline-variant)]/40 p-4 space-y-2">
                <M3Icon name="adjust" size={32} className="mx-auto text-[var(--md-sys-color-primary)]/45" />
                <p>{t.noIssues}</p>
                {onCreateIssue && (
                  <M3Button
                    variant="tonal"
                    size="sm"
                    icon="add"
                    onClick={() => setShowNewIssueModal(true)}
                  >
                    {t.newIssue}
                  </M3Button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredIssues.map((issue) => (
                  <div
                    key={issue.id || issue.number}
                    className="p-3 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/60 hover:border-[var(--md-sys-color-primary)]/50 transition-all space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--md-sys-color-on-surface)] leading-snug">
                        #{issue.number} {issue.title}
                      </span>
                      <M3Badge variant={issue.state === 'open' ? 'success' : 'secondary'}>
                        {issue.state}
                      </M3Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--md-sys-color-on-surface-variant)]">
                      <span className="font-mono font-medium">@{issue.author.login}</span>
                      <span>•</span>
                      <span>{new Date(issue.createdAt).toLocaleDateString()}</span>
                      {issue.labels.map((label) => {
                        const safeHex = /^[0-9a-fA-F]{6}$/.test(label.color) ? label.color : null;
                        return (
                          <span
                            key={label.id}
                            style={
                              safeHex
                                ? {
                                    borderColor: `#${safeHex}66`,
                                    backgroundColor: `#${safeHex}1f`,
                                  }
                                : undefined
                            }
                            className="px-2 py-0.5 rounded-full border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] text-[10px] font-medium"
                          >
                            {label.name}
                          </span>
                        );
                      })}
                    </div>

                    {issue.body && (
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)] line-clamp-2 whitespace-pre-wrap">
                        {issue.body}
                      </p>
                    )}

                    <div className="pt-2 border-t border-[var(--md-sys-color-outline-variant)]/40 flex flex-wrap items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCommentsTarget({ type: 'issue', issue })}
                        className="px-2.5 py-1 rounded-full bg-[var(--md-sys-color-secondary-container)] hover:opacity-90 text-[var(--md-sys-color-on-secondary-container)] text-[11px] font-semibold flex items-center gap-1 transition-opacity cursor-pointer"
                      >
                        <M3Icon name="forum" size={14} />
                        <span>
                          {t.readComments} ({issue.commentsCount})
                        </span>
                      </button>

                      {onToggleIssueState && (
                        <button
                          type="button"
                          disabled={togglingIssueNumber === issue.number}
                          onClick={async () => {
                            setTogglingIssueNumber(issue.number);
                            try {
                              await onToggleIssueState(
                                issue.number,
                                issue.state === 'open' ? 'closed' : 'open'
                              );
                            } finally {
                              setTogglingIssueNumber(null);
                            }
                          }}
                          className="px-2.5 py-1 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface)] border border-[var(--md-sys-color-outline-variant)]/60 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {togglingIssueNumber === issue.number ? (
                            <M3WavyCircularProgress size={12} strokeWidth={2} label="Updating issue" />
                          ) : (
                            <M3Icon
                              name={issue.state === 'open' ? 'check_circle_outline' : 'replay'}
                              size={13}
                            />
                          )}
                          <span>{issue.state === 'open' ? t.closeIssue : t.reopenIssue}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* PULL REQUESTS TAB */}
        {activeSubTab === 'prs' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#191c20] dark:text-white">Pull Requests</span>
              <M3Button
                variant="tonal"
                size="sm"
                icon="add"
                onClick={() => setShowNewPRModal(true)}
              >
                New PR
              </M3Button>
            </div>

            {pullRequests.length === 0 ? (
              <div className="text-center py-6 text-xs text-[#5d6168] dark:text-[#8e9199]">
                <M3Icon name="merge" size={32} className="mx-auto mb-2 text-[#0b57d0]/40 dark:text-[#a8c7fa]/40" />
                <p>No pull requests found for this repo.</p>
              </div>
            ) : (
              pullRequests.map((pr) => {
                const prCommentTotal = pr.comments?.length ?? pr.commentsCount ?? 0;
                return (
                  <div
                    key={pr.id}
                    className="p-3 rounded-xl bg-[#f8fafd] dark:bg-[#2b2d30] border border-[#d8dae5] dark:border-[#43474e]/50 hover:border-[#0b57d0]/50 dark:hover:border-[#a8c7fa]/50 transition-all space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-[#191c20] dark:text-white">#{pr.number} {pr.title}</span>
                      <M3Badge variant={pr.state === 'open' ? 'success' : 'secondary'}>
                        {pr.state}
                      </M3Badge>
                    </div>
                    <div className="text-[11px] text-[#5d6168] dark:text-[#8e9199] flex items-center gap-1 font-mono">
                      <span>{pr.headBranch}</span>
                      <M3Icon name="arrow_forward" size={12} />
                      <span>{pr.baseBranch}</span>
                    </div>
                    {pr.description && (
                      <p className="text-xs text-[#44474e] dark:text-[#c4c6d0] line-clamp-2">{pr.description}</p>
                    )}

                    {/* Review & Comments Actions */}
                    <div className="pt-2 border-t border-[#d8dae5] dark:border-[#43474e]/30 flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] text-[#5d6168] dark:text-[#8e9199]">
                        {pr.reviews.length} {t.reviews}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCommentsTarget({ type: 'pr', pr })}
                          className="px-2.5 py-1 rounded bg-[var(--md-sys-color-secondary-container)] hover:opacity-90 text-[var(--md-sys-color-on-secondary-container)] text-xs font-semibold flex items-center gap-1 transition-opacity cursor-pointer"
                        >
                          <M3Icon name="forum" size={14} />
                          <span>
                            {t.readComments}
                            {prCommentTotal > 0 ? ` (${prCommentTotal})` : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActivePRToReview(pr)}
                          className="px-2.5 py-1 rounded bg-[#d3e3fd] hover:bg-[#c2e7ff] text-[#041e49] dark:bg-[#a8c7fa]/20 dark:hover:bg-[#a8c7fa]/30 dark:text-[#a8c7fa] text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <M3Icon name="rate_review" size={14} />
                          {t.reviewPR}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* COMMITS HISTORY TAB */}
        {activeSubTab === 'commits' && (
          <div className="space-y-3">
            {/* Header explaining commit history */}
            <div className="p-3 rounded-xl bg-[#f8fafd] dark:bg-[#1e1f22] border border-[#d8dae5] dark:border-[#43474e]/40 shadow-xs flex items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#191c20] dark:text-white">
                  <M3Icon name="history" size={16} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
                  <span>Repository Commit History</span>
                </div>
                <p className="text-[11px] text-[#5d6168] dark:text-[#8e9199] mt-0.5">
                  Commits from {selectedRepo ? selectedRepo.fullName : 'workspace'} on branch{' '}
                  <span className="text-[#0b57d0] dark:text-[#a8c7fa] font-mono font-medium">{activeBranch}</span>
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => setShowResetUI(!showResetUI)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border ${
                    showResetUI
                      ? 'bg-[#0b57d0] text-white border-[#0b57d0] dark:bg-[#a8c7fa] dark:text-[#003062]'
                      : 'bg-[#f0f2f8] hover:bg-[#e4e7ef] text-[#0b57d0] dark:bg-[#2b2d30] dark:hover:bg-[#383a3e] dark:text-[#a8c7fa] border-[#d8dae5] dark:border-[#43474e]/50'
                  }`}
                  title="Rewind / Reset HEAD (e.g. git reset --soft HEAD~N)"
                >
                  <M3Icon name="restore" size={15} />
                  <span>Git Reset</span>
                </button>

                <button
                  onClick={async () => {
                    if (onRefreshCommits) {
                      setIsRefreshingCommits(true);
                      try {
                        await onRefreshCommits();
                      } finally {
                        setIsRefreshingCommits(false);
                      }
                    } else {
                      await onLoadRepoFiles();
                    }
                  }}
                  disabled={isRefreshingCommits}
                  title="Refresh commit history from remote repository"
                  className="w-8 h-8 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-primary)] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {isRefreshingCommits ? (
                    <M3WavyCircularProgress size={16} strokeWidth={2.5} label="Refreshing commits" />
                  ) : (
                    <M3Icon name="refresh" size={16} />
                  )}
                </button>
              </div>
            </div>

            {/* Dedicated Git Reset Panel */}
            {showResetUI && (
              <div className="p-4 rounded-xl bg-white dark:bg-[#1e1f22] border-2 border-[#0b57d0]/40 dark:border-[#a8c7fa]/40 shadow-md space-y-3.5 m3-dialog-bounce">
                <div className="flex items-center justify-between border-b border-[#d8dae5] dark:border-[#43474e]/30 pb-2.5">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#00468b]/20 dark:bg-[#00468b]/40 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center">
                      <M3Icon name="restore" size={16} />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-[#191c20] dark:text-white">Git Reset HEAD</h4>
                      <p className="text-[10px] text-[#5d6168] dark:text-[#8e9199]">Rewind history / squash recent commits</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowResetUI(false)}
                    className="p-1 rounded-md text-[#5d6168] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white transition-colors cursor-pointer"
                  >
                    <M3Icon name="close" size={16} />
                  </button>
                </div>

                {/* Reset Mode Selector */}
                <div>
                  <label className="text-[11px] font-semibold text-[#5d6168] dark:text-[#8e9199] uppercase tracking-wider block mb-1.5">
                    Reset Mode
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setResetMode('soft')}
                      className={`p-2 rounded-xl text-left border transition-all cursor-pointer ${
                        resetMode === 'soft'
                          ? 'bg-[#d3e3fd] dark:bg-[#00468b]/40 border-[#0b57d0] dark:border-[#a8c7fa] text-[#041e49] dark:text-[#a8c7fa] font-semibold shadow-xs'
                          : 'bg-[#f0f2f8] dark:bg-[#121316] border-[#d8dae5] dark:border-[#43474e]/40 text-[#5d6168] dark:text-[#8e9199]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-mono font-bold text-xs">--soft</span>
                        <span className="text-[9px] px-1 py-0.2 bg-[#0f5223] text-[#b4f3b7] rounded font-sans">SAFE</span>
                      </div>
                      <p className="text-[10px] opacity-80 leading-tight">Keep changes staged</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setResetMode('mixed')}
                      className={`p-2 rounded-xl text-left border transition-all cursor-pointer ${
                        resetMode === 'mixed'
                          ? 'bg-[#d3e3fd] dark:bg-[#00468b]/40 border-[#0b57d0] dark:border-[#a8c7fa] text-[#041e49] dark:text-[#a8c7fa] font-semibold shadow-xs'
                          : 'bg-[#f0f2f8] dark:bg-[#121316] border-[#d8dae5] dark:border-[#43474e]/40 text-[#5d6168] dark:text-[#8e9199]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-mono font-bold text-xs">--mixed</span>
                      </div>
                      <p className="text-[10px] opacity-80 leading-tight">Unstage in editor</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setResetMode('hard')}
                      className={`p-2 rounded-xl text-left border transition-all cursor-pointer ${
                        resetMode === 'hard'
                          ? 'bg-[#ffdad6] dark:bg-[#690005]/40 border-[#ba1a1a] dark:border-[#ff8585] text-[#410002] dark:text-[#ffdad6] font-semibold shadow-xs'
                          : 'bg-[#f0f2f8] dark:bg-[#121316] border-[#d8dae5] dark:border-[#43474e]/40 text-[#5d6168] dark:text-[#8e9199]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-mono font-bold text-xs">--hard</span>
                        <span className="text-[9px] px-1 py-0.2 bg-[#ba1a1a] text-white rounded font-sans">DANGER</span>
                      </div>
                      <p className="text-[10px] opacity-80 leading-tight">Discard changes</p>
                    </button>
                  </div>
                </div>

                {/* Commit Count (HEAD~N) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[11px] font-semibold text-[#5d6168] dark:text-[#8e9199] uppercase tracking-wider">
                      Number of Commits to Rewind (HEAD~N)
                    </label>
                    <span className="font-mono text-xs font-bold text-[#0b57d0] dark:text-[#a8c7fa]">
                      {resetCount > 0 ? `HEAD~${resetCount}` : commits.length === 0 ? '0 commits' : 'HEAD~...'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder={commits.length === 0 ? '0' : '1'}
                      value={resetCountInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '') {
                          setResetCountInput('');
                          return;
                        }
                        const clean = raw.replace(/[^0-9]/g, '');
                        setResetCountInput(clean);
                      }}
                      className="w-24 bg-[#f0f2f8] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-[#191c20] dark:text-white focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
                    />

                    {/* Quick Preset Buttons */}
                    <div className="flex items-center gap-1 flex-wrap">
                      {[1, 2, 3, 5, 10, 38, 41, 96].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setResetCountInput(num.toString())}
                          className={`px-2 py-1 rounded-lg text-[10px] font-mono transition-colors cursor-pointer border ${
                            resetCount === num
                              ? 'bg-[#0b57d0] text-white border-[#0b57d0] dark:bg-[#a8c7fa] dark:text-[#003062]'
                              : 'bg-[#f0f2f8] hover:bg-[#e4e7ef] dark:bg-[#121316] dark:hover:bg-[#2b2d30] text-[#191c20] dark:text-[#c4c6d0] border-[#d8dae5] dark:border-[#43474e]/40'
                          }`}
                        >
                          ~{num}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Target Commit Preview if available */}
                {commits[resetCount] && (
                  <div className="p-2.5 rounded-xl bg-[#f0f2f8] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e]/40 text-xs">
                    <span className="text-[10px] text-[#5d6168] dark:text-[#8e9199] block mb-0.5">HEAD will land on:</span>
                    <div className="flex items-center gap-2 truncate">
                      <span className="font-mono font-bold text-[#0b57d0] dark:text-[#a8c7fa] shrink-0 text-[11px]">
                        {commits[resetCount].shortId}
                      </span>
                      <span className="text-[#191c20] dark:text-white truncate text-[11px]">
                        {commits[resetCount].message}
                      </span>
                    </div>
                  </div>
                )}

                {/* Live Command Banner */}
                <div className="p-2.5 rounded-xl bg-[#f0f2f8] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e]/40 font-mono text-xs flex items-center justify-between gap-2 overflow-x-auto text-[#0b57d0] dark:text-[#a8c7fa]">
                  <span className="truncate">
                    git reset --{resetMode} HEAD~{resetCount}{forcePushRemote && selectedRepo ? ' && git push origin HEAD --force' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`git reset --${resetMode} HEAD~${resetCount}${forcePushRemote && selectedRepo ? ' && git push origin HEAD --force' : ''}`);
                    }}
                    title="Copy command"
                    className="p-1 rounded text-[#5d6168] dark:text-[#8e9199] hover:text-[#0b57d0] dark:hover:text-[#a8c7fa] transition-colors cursor-pointer shrink-0"
                  >
                    <M3Icon name="content_copy" size={14} />
                  </button>
                </div>

                {/* Explanation Box */}
                <div className={`p-3 rounded-xl border text-xs leading-relaxed ${
                  resetMode === 'soft'
                    ? 'bg-[#e7f8ed] dark:bg-[#0f5223]/20 border-[#308745]/40 text-[#0f5223] dark:text-[#b4f3b7]'
                    : resetMode === 'mixed'
                    ? 'bg-[#f0f2f8] dark:bg-[#121316] border-[#d8dae5] dark:border-[#43474e]/40 text-[#5d6168] dark:text-[#c4c6d0]'
                    : 'bg-[#ffdad6] dark:bg-[#690005]/20 border-[#ba1a1a]/40 text-[#690005] dark:text-[#ffdad6]'
                }`}>
                  {resetMode === 'soft' && (
                    <p>
                      <strong>git reset --soft:</strong> Undoes {resetCount} commit(s) from history. All code and modifications stay intact and staged in your workspace, ideal for squashing commits together or fixing messages without losing any work!
                    </p>
                  )}
                  {resetMode === 'mixed' && (
                    <p>
                      <strong>git reset --mixed:</strong> Undoes {resetCount} commit(s) and unstages them. Changes stay preserved as modified files in your editor.
                    </p>
                  )}
                  {resetMode === 'hard' && (
                    <p>
                      <strong>git reset --hard:</strong> Destructive! Completely resets HEAD and discards changes made in the last {resetCount} commit(s).
                    </p>
                  )}
                </div>

                {/* Optional Force Push to GitHub Remote */}
                {selectedRepo && isAuthenticated && (
                  <label className="flex items-center gap-2 text-xs text-[#191c20] dark:text-white cursor-pointer select-none pt-1">
                    <input
                      type="checkbox"
                      checked={forcePushRemote}
                      onChange={(e) => setForcePushRemote(e.target.checked)}
                      className="rounded accent-[#0b57d0] dark:accent-[#a8c7fa] cursor-pointer"
                    />
                    <span>Force push to GitHub remote branch (<strong>{activeBranch}</strong>)</span>
                  </label>
                )}

                {/* Action button */}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowResetUI(false)}
                    className="px-3 py-1.5 rounded-xl text-xs text-[#5d6168] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!onGitReset || resetCount <= 0) return;
                      setIsExecutingReset(true);
                      try {
                        await onGitReset(resetMode, resetCount, forcePushRemote);
                        setShowResetUI(false);
                      } finally {
                        setIsExecutingReset(false);
                      }
                    }}
                    disabled={isExecutingReset || resetCount <= 0}
                    className={`px-4 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm disabled:opacity-40 ${
                      resetMode === 'hard'
                        ? 'bg-[#ba1a1a] hover:bg-[#93000a] text-white'
                        : 'bg-[#0b57d0] hover:bg-[#0842a0] text-white'
                    }`}
                  >
                    {isExecutingReset ? (
                      <>
                        <M3WavyCircularProgress size={14} strokeWidth={2} label="Executing reset" />
                        <span>Resetting...</span>
                      </>
                    ) : (
                      <>
                        <M3Icon name="check" size={14} />
                        <span>Execute git reset --{resetMode} HEAD~{resetCount > 0 ? resetCount : 1}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {commits.length === 0 ? (
              <div className="text-center py-8 text-xs text-[#5d6168] dark:text-[#8e9199] bg-[#f8fafd] dark:bg-[#1e1f22]/50 rounded-xl border border-[#d8dae5] dark:border-[#43474e]/30 p-4">
                <M3Icon name="history_toggle_off" size={32} className="mx-auto mb-2 text-[#0b57d0]/40 dark:text-[#a8c7fa]/40" />
                <p className="font-medium text-[#191c20] dark:text-white mb-1">No commits recorded yet</p>
                <p className="text-[11px] text-[#5d6168] dark:text-[#8e9199] max-w-xs mx-auto">
                  Connect a GitHub repository to load its commit history, or stage and commit changes above to build your timeline.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* Search Commits Bar */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <M3Icon
                      name="search"
                      size={16}
                      className="absolute left-2.5 top-2 text-[#74777f] dark:text-[#8e9199]"
                    />
                    <input
                      type="text"
                      placeholder="Search commits by message, author, or SHA..."
                      value={commitSearchQuery}
                      onChange={(e) => {
                        setCommitSearchQuery(e.target.value);
                        setVisibleCommitCount(40);
                      }}
                      className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e]/50 rounded-xl pl-8 pr-8 py-1.5 text-xs text-[#191c20] dark:text-white placeholder-[#74777f] dark:placeholder-[#8e9199] focus:outline-none focus:ring-2 focus:ring-[#0b57d0] dark:focus:ring-[#a8c7fa] transition-all"
                    />
                    {commitSearchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setCommitSearchQuery('');
                          setVisibleCommitCount(40);
                        }}
                        className="absolute right-2.5 top-2 text-[#74777f] hover:text-[#191c20] dark:hover:text-white cursor-pointer"
                        title="Clear search"
                      >
                        <M3Icon name="close" size={15} />
                      </button>
                    )}
                  </div>
                  <div className="px-2 py-1 rounded-lg bg-[#f0f2f8] dark:bg-[#2b2d30] border border-[#d8dae5] dark:border-[#43474e]/40 text-[11px] font-mono text-[#5d6168] dark:text-[#8e9199] shrink-0">
                    {filteredCommits.length} {filteredCommits.length === 1 ? 'commit' : 'commits'}
                  </div>
                </div>

                {filteredCommits.length === 0 ? (
                  <div className="text-center py-6 text-xs text-[#5d6168] dark:text-[#8e9199] bg-[#f8fafd] dark:bg-[#1e1f22]/50 rounded-xl border border-[#d8dae5] dark:border-[#43474e]/30 p-4">
                    <M3Icon name="search_off" size={28} className="mx-auto mb-1 text-[#5d6168] dark:text-[#8e9199]" />
                    <p className="font-medium text-[#191c20] dark:text-white mb-0.5">No matching commits found</p>
                    <p className="text-[11px]">No commits matched "{commitSearchQuery}".</p>
                    <button
                      type="button"
                      onClick={() => setCommitSearchQuery('')}
                      className="mt-2 px-3 py-1 text-xs text-[#0b57d0] dark:text-[#a8c7fa] font-semibold hover:underline cursor-pointer"
                    >
                      Clear search filter
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredCommits.slice(0, visibleCommitCount).map((c) => {
                      const originalIdx = commits.findIndex((item) => item.id === c.id);
                      const headDistance = originalIdx >= 0 ? originalIdx + 1 : 1;

                      return (
                        <div
                          key={c.id}
                          className="p-3 rounded-xl bg-[#f8fafd] dark:bg-[#2b2d30] border border-[#d8dae5] dark:border-[#43474e]/40 hover:border-[#0b57d0]/40 dark:hover:border-[#a8c7fa]/40 transition-all space-y-2 shadow-xs"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            {c.author.avatarUrl ? (
                              <img
                                src={c.author.avatarUrl}
                                alt={c.author.name}
                                className="w-6 h-6 rounded-full bg-[#f0f2f8] dark:bg-[#1e1f22] border border-[#d8dae5] dark:border-[#43474e]/40 shrink-0 mt-0.5 object-cover"
                              />
                            ) : (
                              <div className="w-6 h-6 rounded-full bg-[#d3e3fd] text-[#041e49] dark:bg-[#00468b]/40 dark:text-[#a8c7fa] flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold">
                                {c.author.name.charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-[#191c20] dark:text-white break-words leading-snug">
                                {c.message}
                              </p>
                              {c.description && (
                                <p className="text-[11px] text-[#5d6168] dark:text-[#b0b3bc] mt-1 whitespace-pre-wrap break-words leading-relaxed">
                                  {c.description}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[#5d6168] dark:text-[#8e9199] mt-1 font-mono">
                                <span className="text-[#191c20] dark:text-[#c4c6d0] font-semibold truncate max-w-[140px]">
                                  {c.author.name}
                                </span>
                                <span>•</span>
                                <span>{new Date(c.timestamp).toLocaleString()}</span>
                              </div>
                            </div>
                          </div>

                          <div className="pt-1.5 border-t border-[#d8dae5]/60 dark:border-[#43474e]/30 flex flex-wrap items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => setCommentsTarget({ type: 'commit', commit: c })}
                              title={t.readComments}
                              className="px-2 py-0.5 rounded bg-[var(--md-sys-color-secondary-container)] hover:opacity-90 text-[10px] font-medium text-[var(--md-sys-color-on-secondary-container)] flex items-center gap-1 transition-opacity cursor-pointer"
                            >
                              <M3Icon name="forum" size={11} />
                              <span>
                                {commitCommentsMap[c.id]?.length
                                  ? `${t.readComments} (${commitCommentsMap[c.id].length})`
                                  : t.readComments}
                              </span>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => {
                                  setResetCountInput(headDistance.toString());
                                  setShowResetUI(true);
                                }}
                                title={`Reset HEAD to HEAD~${headDistance}`}
                                className="px-2 py-0.5 rounded bg-[#f0f2f8] hover:bg-[#e4e7ef] dark:bg-[#1e1f22] dark:hover:bg-[#121316] text-[10px] font-mono text-[#0b57d0] dark:text-[#a8c7fa] border border-[#d8dae5] dark:border-[#43474e]/50 flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <M3Icon name="restore" size={11} />
                                <span>~{headDistance}</span>
                              </button>
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(c.id);
                                  setCopiedSha(c.id);
                                  setTimeout(() => setCopiedSha(null), 2000);
                                }}
                                title="Copy commit SHA"
                                className="px-2 py-0.5 rounded bg-[#f0f2f8] hover:bg-[#e4e7ef] dark:bg-[#1e1f22] dark:hover:bg-[#121316] text-[10px] font-mono text-[#0b57d0] dark:text-[#a8c7fa] border border-[#d8dae5] dark:border-[#43474e]/50 flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <M3Icon name={copiedSha === c.id ? 'check' : 'content_copy'} size={11} />
                                <span>{c.shortId}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Windowed pagination control to prevent DOM lag */}
                    {filteredCommits.length > visibleCommitCount && (
                      <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setVisibleCommitCount((prev) => prev + 50)}
                          className="px-4 py-2 rounded-xl bg-[#f0f2f8] hover:bg-[#e4e7ef] dark:bg-[#2b2d30] dark:hover:bg-[#383a3e] text-xs font-semibold text-[#0b57d0] dark:text-[#a8c7fa] border border-[#d8dae5] dark:border-[#43474e]/50 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs active:scale-95"
                        >
                          <M3Icon name="expand_more" size={16} />
                          <span>
                            Show 50 More (showing {Math.min(visibleCommitCount, filteredCommits.length)} of {filteredCommits.length})
                          </span>
                        </button>
                        {filteredCommits.length > visibleCommitCount + 50 && (
                          <button
                            type="button"
                            onClick={() => setVisibleCommitCount(filteredCommits.length)}
                            className="px-3 py-2 rounded-xl bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-xs text-[#5d6168] dark:text-[#8e9199] transition-colors cursor-pointer"
                          >
                            Show All ({filteredCommits.length})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Visual File Diff Modal with Exit Animation */}
      <AnimatedDiffModal
        diff={selectedDiff}
        onClose={() => setSelectedDiff(null)}
        t={t}
      />

      {/* Review Pull Request Dialog with Exit Animation */}
      <AnimatedReviewPRModal
        pr={activePRToReview}
        onClose={() => setActivePRToReview(null)}
        onReviewAction={handleReviewAction}
        t={t}
      />

      {/* Create New Repo Modal with Exit Animation */}
      <AnimatedNewRepoModal
        isOpen={showNewRepoModal}
        onClose={() => setShowNewRepoModal(false)}
        onCreateRepo={onCreateRepo}
        t={t}
      />

      {/* Create New Branch Modal with Exit Animation */}
      <AnimatedNewBranchModal
        isOpen={showNewBranchModal}
        onClose={() => setShowNewBranchModal(false)}
        onCreateBranch={onCreateBranch}
        activeBranch={activeBranch}
        t={t}
      />

      {/* Create New Pull Request Modal with Exit Animation */}
      <AnimatedNewPRModal
        isOpen={showNewPRModal}
        onClose={() => setShowNewPRModal(false)}
        onCreatePR={onCreatePullRequest}
        branches={branches}
        activeBranch={activeBranch}
        t={t}
      />

      {/* Create New GitHub Issue Modal */}
      {onCreateIssue && (
        <AnimatedNewIssueModal
          isOpen={showNewIssueModal}
          onClose={() => setShowNewIssueModal(false)}
          onCreateIssue={onCreateIssue}
          t={t}
        />
      )}

      {/* Read Comments Modal (Issues, Pull Requests & Commits) */}
      <AnimatedCommentsModal
        target={commentsTarget}
        issues={issues}
        pullRequests={pullRequests}
        commitCommentsMap={commitCommentsMap}
        onClose={() => setCommentsTarget(null)}
        onFetchIssueComments={onFetchIssueComments}
        onPostIssueComment={onPostIssueComment}
        onFetchPRComments={onFetchPRComments}
        onPostPRComment={onPostPRComment}
        onFetchCommitComments={onFetchCommitComments}
        onPostCommitComment={onPostCommitComment}
        t={t}
      />
    </aside>
  );
}

// -----------------------------------------------------------------
// ANIMATED MODAL COMPONENTS (Fluid Material 3 Enter & Exit Transitions)
// -----------------------------------------------------------------

function AnimatedDiffModal({
  diff,
  onClose,
  t,
}: {
  diff: FileDiff | null;
  onClose: () => void;
  t: Translations;
}) {
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(diff),
    onClose
  );
  if (!isRendered || !diff) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 h-[100dvh] max-h-[100dvh] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-hidden ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-2xl w-full max-h-full sm:max-h-[85dvh] flex flex-col shadow-2xl overflow-hidden ${dialogClass}`}
      >
        <div className="p-3 bg-[#f8fafd] dark:bg-[#2b2d30] border-b border-[#d8dae5] dark:border-[#43474e] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <M3Icon name="difference" size={18} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
            <span className="text-xs font-mono font-semibold text-[#191c20] dark:text-white truncate max-w-xs">{diff.path}</span>
            <span className="text-[11px] text-[#0a6640] dark:text-[#b4f3b7] font-semibold">+{diff.additions}</span>
            <span className="text-[11px] text-[#ba1a1a] dark:text-[#ff8585] font-semibold">-{diff.deletions}</span>
          </div>
          <M3IconButton
            size="sm"
            icon="close"
            label={t.closeDiff}
            onClick={triggerClose}
          />
        </div>

        <div className="flex-1 overflow-auto p-3 font-mono text-xs bg-[#f8fafd] dark:bg-[#121316]">
          {diff.lines.map((line, idx) => {
            const isAdd = line.type === 'add';
            const isDel = line.type === 'delete';
            return (
              <div
                key={idx}
                className={`flex items-start py-0.5 px-2 ${
                  isAdd
                    ? 'bg-[#c4eed0]/40 text-[#072711] dark:bg-[#0f5223]/30 dark:text-[#b4f3b7]'
                    : isDel
                    ? 'bg-[#ffdad6]/40 text-[#ba1a1a] dark:bg-[#690005]/30 dark:text-[#ff8585]'
                    : 'text-[#191c20] dark:text-[#c4c6d0]'
                }`}
              >
                <span className="w-8 text-right pr-2 text-[#74777f] dark:text-[#6e7179] select-none shrink-0">
                  {line.newLineNumber || line.oldLineNumber || ''}
                </span>
                <span className="w-4 select-none shrink-0 font-bold">
                  {isAdd ? '+' : isDel ? '-' : ' '}
                </span>
                <span className="whitespace-pre-wrap break-all">{line.content}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function AnimatedReviewPRModal({
  pr,
  onClose,
  onReviewAction,
  t,
}: {
  pr: PullRequest | null;
  onClose: () => void;
  onReviewAction: (state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED', comment: string) => Promise<void>;
  t: Translations;
}) {
  const [comment, setComment] = useState('');
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(pr),
    onClose
  );
  if (!isRendered || !pr) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-lg w-full p-6 shadow-2xl ${dialogClass}`}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-[#191c20] dark:text-white">{t.reviewPRTitle} #{pr.number}</h3>
          <M3IconButton
            size="sm"
            icon="close"
            label={t.close}
            onClick={triggerClose}
          />
        </div>
        <p className="text-xs text-[#0b57d0] dark:text-[#a8c7fa] font-medium mb-1">{pr.title}</p>
        <p className="text-xs text-[#5d6168] dark:text-[#c4c6d0] mb-3">{pr.description}</p>

        <textarea
          rows={3}
          placeholder={t.reviewNotesPlaceholder}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg p-2.5 text-xs text-[#191c20] dark:text-white mb-4 focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await onReviewAction('APPROVED', comment);
              triggerClose();
            }}
            className="flex-1 py-2 px-3 rounded-xl bg-[#0a6640] hover:bg-[#085032] text-white text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer shadow-xs"
          >
            <M3Icon name="check" size={16} />
            {t.approve}
          </button>
          <button
            type="button"
            onClick={async () => {
              await onReviewAction('CHANGES_REQUESTED', comment);
              triggerClose();
            }}
            className="flex-1 py-2 px-3 rounded-xl bg-[#ba1a1a] hover:bg-[#93000a] text-white text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer shadow-xs"
          >
            <M3Icon name="cancel" size={16} />
            {t.requestChanges}
          </button>
          <button
            type="button"
            onClick={async () => {
              await onReviewAction('COMMENTED', comment);
              triggerClose();
            }}
            className="flex-1 py-2 px-3 rounded-xl bg-[#f0f2f8] dark:bg-[#2b2d30] hover:bg-[#e4e7ef] dark:hover:bg-[#383a3e] text-[#191c20] dark:text-[#e2e2e6] text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer shadow-xs"
          >
            <M3Icon name="chat" size={16} />
            {t.comment}
          </button>
        </div>
      </div>
    </div>
  );
}

function AnimatedNewRepoModal({
  isOpen,
  onClose,
  onCreateRepo,
  t,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreateRepo: (name: string, description: string, isPrivate: boolean) => Promise<void>;
  t: Translations;
}) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [loading, setLoading] = useState(false);

  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    isOpen,
    onClose
  );
  if (!isRendered) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    try {
      await onCreateRepo(name.trim(), desc.trim(), isPrivate);
      triggerClose();
      setName('');
      setDesc('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-sm w-full p-6 shadow-2xl space-y-3 ${dialogClass}`}
      >
        <h3 className="text-sm font-semibold text-[#191c20] dark:text-white">{t.createRepoTitle}</h3>
        <input
          type="text"
          required
          placeholder={t.repoNamePlaceholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2.5 py-2 text-xs text-[#191c20] dark:text-white focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
        />
        <input
          type="text"
          placeholder={t.repoDescPlaceholder}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2.5 py-2 text-xs text-[#191c20] dark:text-white focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
        />
        <div className="bg-[#f0f4f9] dark:bg-[#121316] p-2.5 rounded-xl border border-[#d8dae5] dark:border-[#43474e]/40">
          <M3Switch
            selected={isPrivate}
            onChange={setIsPrivate}
            label={t.privateRepo}
            sublabel="Only visible to you and authorized collaborators"
          />
        </div>
        <div className="flex gap-2 pt-2">
          <M3Button variant="tonal" size="sm" type="button" onClick={triggerClose} className="flex-1">
            {t.cancel}
          </M3Button>
          <M3Button variant="filled" size="sm" type="submit" loading={loading} className="flex-1">
            {t.createOnGitHub}
          </M3Button>
        </div>
      </form>
    </div>
  );
}

function AnimatedNewBranchModal({
  isOpen,
  onClose,
  onCreateBranch,
  activeBranch,
  t,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreateBranch: (name: string) => Promise<void>;
  activeBranch: string;
  t: Translations;
}) {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    isOpen,
    onClose
  );
  if (!isRendered) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    try {
      await onCreateBranch(name.trim());
      triggerClose();
      setName('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-sm w-full p-6 shadow-2xl space-y-3 ${dialogClass}`}
      >
        <h3 className="text-sm font-semibold text-[#191c20] dark:text-white">{t.createBranchTitle}</h3>
        <p className="text-xs text-[#5d6168] dark:text-[#c4c6d0]">
          {t.branchFrom}: <span className="text-[#0b57d0] dark:text-[#a8c7fa] font-mono font-medium">{activeBranch}</span>
        </p>
        <input
          type="text"
          required
          placeholder={t.branchNamePlaceholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2.5 py-2 text-xs text-[#191c20] dark:text-white font-mono focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
        />
        <div className="flex gap-2 pt-2">
          <M3Button variant="tonal" size="sm" type="button" onClick={triggerClose} className="flex-1">
            {t.cancel}
          </M3Button>
          <M3Button variant="filled" size="sm" type="submit" loading={loading} className="flex-1">
            {t.newBranch}
          </M3Button>
        </div>
      </form>
    </div>
  );
}

function AnimatedNewPRModal({
  isOpen,
  onClose,
  onCreatePR,
  branches,
  activeBranch,
  t,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreatePR: (title: string, head: string, base: string, body: string) => Promise<void>;
  branches: GitBranch[];
  activeBranch: string;
  t: Translations;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [head, setHead] = useState(activeBranch);
  const [base, setBase] = useState('main');
  const [loading, setLoading] = useState(false);

  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    isOpen,
    onClose
  );
  if (!isRendered) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setLoading(true);
    try {
      await onCreatePR(title.trim(), head, base, body.trim());
      triggerClose();
      setTitle('');
      setBody('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-md w-full p-6 shadow-2xl space-y-3 ${dialogClass}`}
      >
        <h3 className="text-sm font-semibold text-[#191c20] dark:text-white">{t.newPR}</h3>
        <div className="flex items-center gap-2 text-xs">
          <div className="flex-1">
            <M3Dropdown<string>
              searchable
              size="sm"
              label="Head branch"
              options={branches.map((b) => ({
                value: b.name,
                label: b.name,
                icon: 'fork_right',
              }))}
              value={head}
              onChange={(val) => setHead(val)}
            />
          </div>
          <span className="text-[#5d6168] dark:text-[#8e9199] font-medium shrink-0 pt-3">into</span>
          <div className="flex-1">
            <M3Dropdown<string>
              searchable
              size="sm"
              label="Base branch"
              options={branches.map((b) => ({
                value: b.name,
                label: b.name,
                icon: 'fork_right',
              }))}
              value={base}
              onChange={(val) => setBase(val)}
            />
          </div>
        </div>
        <input
          type="text"
          required
          placeholder="PR Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2.5 py-2 text-xs text-[#191c20] dark:text-white focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
        />
        <textarea
          rows={3}
          placeholder="Description of changes..."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg p-2 text-xs text-[#191c20] dark:text-white focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa] resize-none"
        />
        <div className="flex gap-2 pt-2">
          <M3Button variant="tonal" size="sm" type="button" onClick={triggerClose} className="flex-1">
            {t.cancel}
          </M3Button>
          <M3Button variant="filled" size="sm" type="submit" loading={loading} className="flex-1">
            {t.openPR}
          </M3Button>
        </div>
      </form>
    </div>
  );
}

const PRESET_ISSUE_LABELS = ['bug', 'enhancement', 'documentation', 'ui', 'good first issue'];

function AnimatedNewIssueModal({
  isOpen,
  onClose,
  onCreateIssue,
  t,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreateIssue: (title: string, body: string, labels: string[]) => Promise<GitHubIssue>;
  t: Translations;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [labelsInput, setLabelsInput] = useState('');
  const [loading, setLoading] = useState(false);

  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    isOpen,
    onClose
  );

  useEffect(() => {
    if (!isRendered) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') triggerClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRendered, triggerClose]);

  if (!isRendered) return null;

  const parsedLabels = labelsInput
    .split(',')
    .map((l) => l.trim())
    .filter(Boolean);

  const togglePresetLabel = (label: string) => {
    const exists = parsedLabels.some((l) => l.toLowerCase() === label.toLowerCase());
    const next = exists
      ? parsedLabels.filter((l) => l.toLowerCase() !== label.toLowerCase())
      : [...parsedLabels, label];
    setLabelsInput(next.join(', '));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || loading) return;
    setLoading(true);
    try {
      await onCreateIssue(title.trim(), body.trim(), parsedLabels);
      setTitle('');
      setBody('');
      setLabelsInput('');
      triggerClose();
    } catch {
      // Error surfaced via parent alert / auth recovery modal
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-md w-full p-6 shadow-2xl space-y-3 ${dialogClass}`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <M3Icon name="adjust" size={18} className="text-[var(--md-sys-color-primary)]" />
            <h3 className="text-sm font-semibold text-[var(--md-sys-color-on-surface)]">{t.newIssue}</h3>
          </div>
          <M3IconButton size="sm" icon="close" label="Close new issue dialog" onClick={triggerClose} />
        </div>

        <input
          type="text"
          required
          placeholder={t.issueTitlePlaceholder}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] rounded-xl px-3 py-2 text-xs text-[var(--md-sys-color-on-surface)] focus:outline-none focus:border-[var(--md-sys-color-primary)]"
        />

        <textarea
          rows={4}
          placeholder={t.issueBodyPlaceholder}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="w-full bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] rounded-xl p-2.5 text-xs text-[var(--md-sys-color-on-surface)] focus:outline-none focus:border-[var(--md-sys-color-primary)] resize-none"
        />

        <div className="space-y-1.5">
          <input
            type="text"
            placeholder={t.issueLabelsPlaceholder}
            value={labelsInput}
            onChange={(e) => setLabelsInput(e.target.value)}
            className="w-full bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] rounded-xl px-3 py-1.5 text-xs text-[var(--md-sys-color-on-surface)] focus:outline-none focus:border-[var(--md-sys-color-primary)]"
          />
          <div className="flex flex-wrap gap-1">
            {PRESET_ISSUE_LABELS.map((label) => {
              const active = parsedLabels.some((l) => l.toLowerCase() === label.toLowerCase());
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => togglePresetLabel(label)}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] border-[var(--md-sys-color-primary)]/50'
                      : 'bg-[var(--md-sys-color-surface-container-low)] text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)]/60 hover:text-[var(--md-sys-color-on-surface)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <M3Button variant="tonal" size="sm" type="button" onClick={triggerClose} className="flex-1">
            {t.cancel}
          </M3Button>
          <M3Button
            variant="filled"
            size="sm"
            type="submit"
            loading={loading}
            disabled={!title.trim() || loading}
            className="flex-1"
          >
            {t.createIssue}
          </M3Button>
        </div>
      </form>
    </div>
  );
}

function AnimatedCommentsModal({
  target,
  issues,
  pullRequests,
  commitCommentsMap,
  onClose,
  onFetchIssueComments,
  onPostIssueComment,
  onFetchPRComments,
  onPostPRComment,
  onFetchCommitComments,
  onPostCommitComment,
  t,
}: {
  target: CommentsTarget | null;
  issues: GitHubIssue[];
  pullRequests: PullRequest[];
  commitCommentsMap: Record<string, GitHubComment[]>;
  onClose: () => void;
  onFetchIssueComments?: (issueNumber: number) => Promise<GitHubComment[]>;
  onPostIssueComment?: (issueNumber: number, body: string) => Promise<GitHubComment>;
  onFetchPRComments?: (prNumber: number) => Promise<GitHubComment[]>;
  onPostPRComment?: (prNumber: number, body: string) => Promise<GitHubComment>;
  onFetchCommitComments?: (commitSha: string) => Promise<GitHubComment[]>;
  onPostCommitComment?: (commitSha: string, body: string) => Promise<GitHubComment>;
  t: Translations;
}) {
  const [loadedComments, setLoadedComments] = useState<GitHubComment[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [replyText, setReplyText] = useState('');
  const [isPosting, setIsPosting] = useState(false);

  const targetKey = target
    ? target.type === 'issue'
      ? `issue-${target.issue.number}`
      : target.type === 'pr'
      ? `pr-${target.pr.number}`
      : `commit-${target.commit.id}`
    : '';

  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(target),
    onClose,
    220,
    targetKey
  );

  useEffect(() => {
    if (!isRendered) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') triggerClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRendered, triggerClose]);

  useEffect(() => {
    if (!target) {
      setLoadedComments([]);
      setLoadError('');
      setReplyText('');
      return;
    }

    let cancelled = false;
    setLoadError('');
    setIsLoading(true);

    const run = async () => {
      try {
        let fetched: GitHubComment[] = [];
        if (target.type === 'issue' && onFetchIssueComments) {
          fetched = await onFetchIssueComments(target.issue.number);
        } else if (target.type === 'pr' && onFetchPRComments) {
          fetched = await onFetchPRComments(target.pr.number);
        } else if (target.type === 'commit' && onFetchCommitComments) {
          fetched = await onFetchCommitComments(target.commit.id);
        }
        if (!cancelled) {
          setLoadedComments(fetched);
        }
      } catch (err: any) {
        if (!cancelled) {
          setLoadError(err?.message || 'Failed to load comments');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [targetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isRendered || !target) return null;

  const liveComments: GitHubComment[] =
    target.type === 'issue'
      ? issues.find((i) => i.number === target.issue.number)?.comments ?? loadedComments
      : target.type === 'pr'
      ? pullRequests.find((p) => p.number === target.pr.number)?.comments ?? loadedComments
      : commitCommentsMap[target.commit.id] ?? loadedComments;

  const headerTitle =
    target.type === 'issue'
      ? `Issue #${target.issue.number}: ${target.issue.title}`
      : target.type === 'pr'
      ? `PR #${target.pr.number}: ${target.pr.title}`
      : `Commit ${target.commit.shortId}: ${target.commit.message}`;

  const openingBody =
    target.type === 'issue'
      ? target.issue.body
      : target.type === 'pr'
      ? target.pr.description
      : '';

  const openingAuthor =
    target.type === 'issue'
      ? target.issue.author.login
      : target.type === 'pr'
      ? target.pr.author.login
      : target.commit.author.name;

  const canPost =
    (target.type === 'issue' && Boolean(onPostIssueComment)) ||
    (target.type === 'pr' && Boolean(onPostPRComment)) ||
    (target.type === 'commit' && Boolean(onPostCommitComment));

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || isPosting) return;
    setIsPosting(true);
    setLoadError('');
    try {
      let created: GitHubComment | undefined;
      if (target.type === 'issue' && onPostIssueComment) {
        created = await onPostIssueComment(target.issue.number, trimmed);
      } else if (target.type === 'pr' && onPostPRComment) {
        created = await onPostPRComment(target.pr.number, trimmed);
      } else if (target.type === 'commit' && onPostCommitComment) {
        created = await onPostCommitComment(target.commit.id, trimmed);
      }
      if (created) {
        setLoadedComments((prev) =>
          prev.some((c) => c.id === created!.id) ? prev : [...prev, created!]
        );
      }
      setReplyText('');
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to post comment');
    } finally {
      setIsPosting(false);
    }
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 h-[100dvh] max-h-[100dvh] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-hidden ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] max-w-2xl w-full max-h-full sm:max-h-[85dvh] flex flex-col shadow-2xl overflow-hidden ${dialogClass}`}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[var(--md-sys-color-surface-container)] border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
              <M3Icon name="forum" size={18} />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--md-sys-color-primary)]">
                {t.commentsTitle}
              </div>
              <h3 className="text-xs font-semibold text-[var(--md-sys-color-on-surface)] truncate">
                {headerTitle}
              </h3>
            </div>
          </div>
          <M3IconButton size="sm" icon="close" label="Close comments" onClick={triggerClose} />
        </div>

        {/* Comments Thread Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[var(--md-sys-color-surface-container-lowest)]">
          {openingBody && (
            <div className="p-3 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/60 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                <span className="font-mono font-semibold text-[var(--md-sys-color-on-surface)]">
                  @{openingAuthor}
                </span>
                <M3Badge variant="secondary">Description</M3Badge>
              </div>
              <p className="text-xs text-[var(--md-sys-color-on-surface)] whitespace-pre-wrap break-words leading-relaxed">
                {openingBody}
              </p>
            </div>
          )}

          {isLoading && (
            <div className="p-4 rounded-2xl bg-[var(--md-sys-color-primary-container)]/25 border border-[var(--md-sys-color-primary)]/25 space-y-2.5">
              <div className="flex items-center gap-2.5 text-xs font-medium text-[var(--md-sys-color-primary)]">
                <M3MorphLoader size={18} tone="primary" label={t.loadingComments} />
                <span>{t.loadingComments}</span>
              </div>
              <M3WavyLinearProgress height={8} label={t.loadingComments} />
            </div>
          )}

          {loadError && (
            <div className="p-3 rounded-xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-xs flex items-center gap-2">
              <M3Icon name="error_outline" size={16} className="shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          {!isLoading && liveComments.length === 0 ? (
            <div className="text-center py-8 text-xs text-[var(--md-sys-color-on-surface-variant)] space-y-2">
              <M3Icon name="chat_bubble_outline" size={30} className="mx-auto opacity-45" />
              <p>{t.noCommentsYet}</p>
            </div>
          ) : (
            liveComments.map((comment, idx) => {
              const reviewVariant =
                comment.reviewState === 'APPROVED'
                  ? 'success'
                  : comment.reviewState === 'CHANGES_REQUESTED'
                  ? 'error'
                  : 'secondary';
              return (
                <div
                  key={`${comment.kind || 'comment'}-${comment.id ?? idx}`}
                  className="p-3 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/60 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {comment.author.avatarUrl ? (
                        <img
                          src={comment.author.avatarUrl}
                          alt={comment.author.login}
                          className="w-5 h-5 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-5 h-5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center text-[10px] font-bold shrink-0">
                          {comment.author.login.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <span className="text-xs font-mono font-semibold text-[var(--md-sys-color-on-surface)] truncate">
                        @{comment.author.login}
                      </span>
                      {comment.authorAssociation && comment.authorAssociation !== 'NONE' && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]">
                          {comment.authorAssociation}
                        </span>
                      )}
                      {comment.kind === 'pr_review' && comment.reviewState && (
                        <M3Badge variant={reviewVariant}>
                          {comment.reviewState.replace(/_/g, ' ')}
                        </M3Badge>
                      )}
                    </div>
                    <span className="text-[10px] text-[var(--md-sys-color-on-surface-variant)] shrink-0">
                      {new Date(comment.createdAt).toLocaleString()}
                    </span>
                  </div>

                  {comment.path && (
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-[var(--md-sys-color-primary)]">
                      <M3Icon name="code" size={13} />
                      <span>
                        {comment.path}
                        {comment.line ? `:${comment.line}` : ''}
                      </span>
                    </div>
                  )}

                  {comment.diffHunk && (
                    <pre className="p-2 rounded-xl bg-[var(--md-sys-color-surface-container)] border border-[var(--md-sys-color-outline-variant)]/50 text-[10px] font-mono text-[var(--md-sys-color-on-surface-variant)] overflow-x-auto whitespace-pre">
                      {comment.diffHunk}
                    </pre>
                  )}

                  <p className="text-xs text-[var(--md-sys-color-on-surface)] whitespace-pre-wrap break-words leading-relaxed">
                    {comment.body}
                  </p>
                </div>
              );
            })
          )}
        </div>

        {/* Post Comment Composer */}
        {canPost && (
          <form
            onSubmit={handlePost}
            className="p-3.5 bg-[var(--md-sys-color-surface-container)] border-t border-[var(--md-sys-color-outline-variant)]/60 flex flex-col sm:flex-row items-stretch sm:items-end gap-2 shrink-0"
          >
            <textarea
              rows={2}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder={t.addCommentPlaceholder}
              className="flex-1 bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] rounded-xl p-2.5 text-xs text-[var(--md-sys-color-on-surface)] placeholder-[var(--md-sys-color-on-surface-variant)] focus:outline-none focus:border-[var(--md-sys-color-primary)] resize-none"
            />
            <M3Button
              variant="filled"
              size="sm"
              type="submit"
              icon="send"
              loading={isPosting}
              disabled={!replyText.trim() || isPosting}
            >
              {t.postComment}
            </M3Button>
          </form>
        )}
      </div>
    </div>
  );
}

// -------------------------------------------------------------
// COMMIT MESSAGE TEMPLATE COMPOSER
// -------------------------------------------------------------
function CommitMessageComposer({
  headerTitle,
  commitMessage,
  onChangeCommitMessage,
  commitDescription = '',
  onChangeCommitDescription,
  placeholder,
  descriptionPlaceholder = 'Add an optional description...',
  diffs,
  commits,
  submitLabel,
  isCommitting,
  disabled,
}: {
  headerTitle?: React.ReactNode;
  commitMessage: string;
  onChangeCommitMessage: (val: string) => void;
  commitDescription?: string;
  onChangeCommitDescription?: (val: string) => void;
  placeholder: string;
  descriptionPlaceholder?: string;
  diffs: FileDiff[];
  commits: GitCommit[];
  submitLabel: string;
  isCommitting: boolean;
  disabled: boolean;
}) {
  const titleInputRef = useRef<HTMLInputElement>(null);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [selectedType, setSelectedType] = useState<string>('fix');
  const [selectedScope, setSelectedScope] = useState<string>('playback');
  const [selectedAction, setSelectedAction] = useState<string>('update');
  const [customTemplates, setCustomTemplates] = useState<CommitTemplatePreset[]>(() =>
    loadCustomCommitTemplates()
  );

  const suggestedScopes = useMemo(
    () => extractSuggestedScopes(diffs, commits),
    [diffs, commits]
  );

  // Default scope follows the repo's most relevant suggested scope on initial mount if available
  const hasAutoSyncedScope = useRef(false);
  useEffect(() => {
    if (!hasAutoSyncedScope.current && suggestedScopes.length > 0 && diffs.length > 0) {
      setSelectedScope(suggestedScopes[0]);
      hasAutoSyncedScope.current = true;
    }
  }, [suggestedScopes, diffs.length]);

  const builtPrefix = useMemo(
    () =>
      formatCommitTemplate({
        type: selectedType,
        scope: selectedScope,
        action: selectedAction,
      }),
    [selectedType, selectedScope, selectedAction]
  );

  const applyTemplateAndFocus = (prefix: string) => {
    const nextValue = applyCommitTemplateToMessage(commitMessage, prefix);
    onChangeCommitMessage(nextValue);
    requestAnimationFrame(() => {
      const el = titleInputRef.current;
      if (el) {
        el.focus();
        const len = nextValue.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  const handleSelectPreset = (preset: CommitTemplatePreset) => {
    setSelectedType(preset.type);
    setSelectedScope(preset.scope ?? '');
    setSelectedAction(preset.action ?? '');

    // If a preset uses a generic empty scope (e.g. "refactor(scope): ...") and the builder currently has
    // a scope selected, or vice versa, prefer the preset's explicit scope if provided.
    const prefix = formatCommitTemplate({
      type: preset.type,
      scope: preset.scope || '',
      action: preset.action || '',
    });
    applyTemplateAndFocus(prefix);
  };

  const handleSaveCustomTemplate = () => {
    const cleanScope = selectedScope.trim();
    const cleanAction = selectedAction.trim();
    const label = `${selectedType}${cleanScope ? `(${cleanScope})` : ''}: ${cleanAction ? `${cleanAction} ` : ''}...`;
    const exists =
      DEFAULT_COMMIT_TEMPLATES.some((t) => t.label === label) ||
      customTemplates.some((t) => t.label === label);
    if (exists) {
      applyTemplateAndFocus(builtPrefix);
      return;
    }

    const newPreset: CommitTemplatePreset = {
      id: `custom-${Date.now()}`,
      label,
      type: selectedType,
      scope: cleanScope,
      action: cleanAction,
      isCustom: true,
    };
    const updated = [newPreset, ...customTemplates].slice(0, 15);
    setCustomTemplates(updated);
    saveCustomCommitTemplates(updated);
    applyTemplateAndFocus(builtPrefix);
  };

  const handleDeleteCustomTemplate = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = customTemplates.filter((t) => t.id !== id);
    setCustomTemplates(updated);
    saveCustomCommitTemplates(updated);
  };

  const allPresets = useMemo(
    () => [...customTemplates, ...DEFAULT_COMMIT_TEMPLATES],
    [customTemplates]
  );

  return (
    <div className="space-y-2">
      {/* Header row + Templates toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">{headerTitle}</div>
        <button
          type="button"
          onClick={() => setShowTemplatePicker((prev) => !prev)}
          className={`shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer border ${
            showTemplatePicker
              ? 'bg-[#0b57d0] text-white border-[#0b57d0] dark:bg-[#a8c7fa] dark:text-[#003062] dark:border-[#a8c7fa]'
              : 'bg-[#f0f4f9] hover:bg-[#e4e7ef] text-[#0b57d0] dark:bg-[#2b2d30] dark:hover:bg-[#383a3e] dark:text-[#a8c7fa] border-[#d8dae5] dark:border-[#43474e]/60'
          }`}
          title="Pick or build a commit name template"
        >
          <M3Icon name="style" size={13} />
          <span>Templates</span>
          <M3Icon name={showTemplatePicker ? 'expand_less' : 'expand_more'} size={14} />
        </button>
      </div>

      {/* Always-accessible 1-tap quick commit template chips */}
      <div className="flex flex-wrap items-center gap-1">
        {allPresets.slice(0, 4).map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => handleSelectPreset(preset)}
            className="px-2 py-0.5 rounded-md bg-[#f0f4f9] hover:bg-[#d3e3fd] text-[#191c20] hover:text-[#041e49] dark:bg-[#2b2d30] dark:hover:bg-[#00468b]/50 dark:text-[#c4c6d0] dark:hover:text-[#a8c7fa] border border-[#d8dae5] dark:border-[#43474e]/50 text-[10px] font-mono transition-colors cursor-pointer truncate max-w-full"
            title={preset.description || `Insert "${preset.label}"`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Expandable Commit Template Picker & Builder */}
      {showTemplatePicker && (
        <div className="p-2.5 rounded-xl bg-[#f8fafd] dark:bg-[#1e1f22] border border-[#d8dae5] dark:border-[#43474e]/60 space-y-2.5 shadow-xs">
          {/* Quick Presets List (including custom saved templates) */}
          <div className="space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#5d6168] dark:text-[#8e9199]">
              Quick Templates
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allPresets.map((preset) => (
                <div
                  key={preset.id}
                  onClick={() => handleSelectPreset(preset)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPreset(preset);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white hover:bg-[#d3e3fd] text-[#191c20] hover:text-[#041e49] dark:bg-[#121316] dark:hover:bg-[#00468b]/40 dark:text-[#e2e2e6] dark:hover:text-[#a8c7fa] border border-[#d8dae5] dark:border-[#43474e]/60 text-[11px] font-mono cursor-pointer transition-colors max-w-full"
                >
                  <span className="truncate">{preset.label}</span>
                  {preset.isCustom && (
                    <button
                      type="button"
                      onClick={(e) => handleDeleteCustomTemplate(preset.id, e)}
                      title="Remove saved template"
                      className="p-0.5 rounded hover:bg-[#ffb4ab]/30 text-[#74777f] hover:text-[#ba1a1a] dark:hover:text-[#ff8585] cursor-pointer"
                    >
                      <M3Icon name="close" size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="border-t border-[#d8dae5] dark:border-[#43474e]/30 pt-2 space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#5d6168] dark:text-[#8e9199]">
              Template Builder
            </div>

            {/* Type Selector */}
            <div className="space-y-1">
              <div className="text-[10px] text-[#5d6168] dark:text-[#8e9199] font-medium">Type</div>
              <div className="flex flex-wrap gap-1">
                {CONVENTIONAL_COMMIT_TYPES.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setSelectedType(item.type);
                      setSelectedAction(item.defaultAction);
                    }}
                    title={item.description}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold cursor-pointer border transition-colors ${
                      selectedType === item.type
                        ? 'bg-[#0b57d0] text-white border-[#0b57d0] dark:bg-[#a8c7fa] dark:text-[#003062] dark:border-[#a8c7fa]'
                        : 'bg-white dark:bg-[#121316] text-[#191c20] dark:text-[#c4c6d0] border-[#d8dae5] dark:border-[#43474e]/50 hover:border-[#0b57d0]/50'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Scope Input + Suggested Scopes */}
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] text-[#5d6168] dark:text-[#8e9199] font-medium">
                  Scope (optional)
                </label>
                {selectedScope && (
                  <button
                    type="button"
                    onClick={() => setSelectedScope('')}
                    className="text-[10px] text-[#0b57d0] dark:text-[#a8c7fa] hover:underline cursor-pointer"
                  >
                    Clear scope
                  </button>
                )}
              </div>
              <input
                type="text"
                value={selectedScope}
                onChange={(e) => setSelectedScope(e.target.value)}
                placeholder="e.g. playback, ui, audio"
                className="w-full bg-white dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2 py-1 text-[11px] font-mono text-[#191c20] dark:text-white placeholder-[#74777f] dark:placeholder-[#8e9199] focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa]"
              />
              {suggestedScopes.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {suggestedScopes.map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => setSelectedScope(scope)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer border transition-colors ${
                        selectedScope === scope
                          ? 'bg-[#d3e3fd] text-[#041e49] border-[#0b57d0]/50 dark:bg-[#00468b]/60 dark:text-[#a8c7fa] dark:border-[#a8c7fa]/50 font-semibold'
                          : 'bg-white/70 dark:bg-[#121316]/70 text-[#5d6168] dark:text-[#8e9199] border-[#d8dae5] dark:border-[#43474e]/40 hover:text-[#191c20] dark:hover:text-white'
                      }`}
                    >
                      {scope}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Action Verb Chips */}
            <div className="space-y-1">
              <div className="text-[10px] text-[#5d6168] dark:text-[#8e9199] font-medium">
                Starting Verb
              </div>
              <div className="flex flex-wrap gap-1">
                {COMMIT_ACTION_VERBS.map((verb) => (
                  <button
                    key={verb || 'none'}
                    type="button"
                    onClick={() => setSelectedAction(verb)}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono cursor-pointer border transition-colors ${
                      selectedAction === verb
                        ? 'bg-[#d3e3fd] text-[#041e49] border-[#0b57d0]/50 dark:bg-[#00468b]/60 dark:text-[#a8c7fa] dark:border-[#a8c7fa]/50 font-semibold'
                        : 'bg-white dark:bg-[#121316] text-[#5d6168] dark:text-[#c4c6d0] border-[#d8dae5] dark:border-[#43474e]/50'
                    }`}
                  >
                    {verb || '(none)'}
                  </button>
                ))}
              </div>
            </div>

            {/* Preview + Apply / Save Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#d8dae5]/60 dark:border-[#43474e]/30">
              <code className="text-[11px] font-mono text-[#0b57d0] dark:text-[#a8c7fa] truncate max-w-full">
                {builtPrefix}...
              </code>
              <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                <button
                  type="button"
                  onClick={handleSaveCustomTemplate}
                  className="px-2 py-1 rounded-lg bg-[#f0f4f9] hover:bg-[#e4e7ef] dark:bg-[#2b2d30] dark:hover:bg-[#383a3e] text-[#191c20] dark:text-[#e2e2e6] text-[10px] font-semibold flex items-center gap-0.5 cursor-pointer border border-[#d8dae5] dark:border-[#43474e]/50"
                  title="Save this template to Quick Templates"
                >
                  <M3Icon name="bookmark_add" size={12} />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplateAndFocus(builtPrefix)}
                  className="px-2.5 py-1 rounded-lg bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#003062] text-[10px] font-semibold cursor-pointer shadow-xs"
                >
                  Use Template
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Commit Name & Optional Description Inputs */}
      <div className="space-y-1.5">
        <div className="relative">
          <input
            ref={titleInputRef}
            type="text"
            aria-label="Commit name"
            placeholder={placeholder}
            value={commitMessage}
            onChange={(e) => onChangeCommitMessage(e.target.value)}
            className="w-full bg-white dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-2.5 py-1.5 pr-7 text-xs text-[#191c20] dark:text-white placeholder-[#74777f] dark:placeholder-[#8e9199] focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa] font-mono"
          />
          {commitMessage && (
            <button
              type="button"
              onClick={() => {
                onChangeCommitMessage('');
                titleInputRef.current?.focus();
              }}
              title="Clear commit name"
              className="absolute right-1.5 top-1.5 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#74777f] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white cursor-pointer"
            >
              <M3Icon name="close" size={13} />
            </button>
          )}
        </div>

        {onChangeCommitDescription && (
          <div className="relative">
            <textarea
              rows={2}
              aria-label="Commit description"
              placeholder={descriptionPlaceholder}
              value={commitDescription}
              onChange={(e) => onChangeCommitDescription(e.target.value)}
              className="w-full bg-white dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg p-2 pr-7 text-[11px] text-[#191c20] dark:text-[#e2e2e6] placeholder-[#74777f] dark:placeholder-[#8e9199] focus:outline-none focus:border-[#0b57d0] dark:focus:border-[#a8c7fa] resize-y font-mono leading-relaxed"
            />
            {commitDescription && (
              <button
                type="button"
                onClick={() => onChangeCommitDescription('')}
                title="Clear commit description"
                className="absolute right-1.5 top-1.5 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#74777f] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white cursor-pointer"
              >
                <M3Icon name="close" size={13} />
              </button>
            )}
          </div>
        )}
      </div>

      <M3Button
        variant="filled"
        size="sm"
        className="w-full"
        icon="cloud_upload"
        loading={isCommitting}
        disabled={disabled}
      >
        {submitLabel}
      </M3Button>
    </div>
  );
}

