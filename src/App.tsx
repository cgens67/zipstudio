/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  VFile,
  buildFileTree,
  extractZipInBrowser,
  packageZipFromFiles,
  normalizePath,
  getFileName,
  getFileExtension,
  isBinaryExtension,
  ZipProgress,
} from './utils/fileSystem';
import {
  GitBranch,
  GitCommit,
  PullRequest,
  GitHubUser,
  GitHubRepo,
  GitHubIssue,
  GitHubComment,
  computeWorkingTreeChanges,
  createCommit,
  GitHubApiClient,
  RepoLoadProgress,
  CommitPushProgress,
  sanitizeGitHubToken,
  isGitHubAuthError,
} from './utils/gitService';
import { parseCommitMessage } from './utils/commitTemplates';
import { STARTER_TEMPLATES } from './utils/starterTemplates';
import { SupportedLanguage, TRANSLATIONS } from './utils/i18n';
import {
  M3Icon,
  M3Button,
  M3LinearProgress,
  M3LoadingOverlay,
  M3MorphLoader,
  M3WavyLinearProgress,
} from './components/M3Components';
import { M3Switch } from './components/M3Switch';
import { Sidebar } from './components/Sidebar';
import { SearchPanel } from './components/SearchPanel';
import { Editor } from './components/Editor';
import { Preview } from './components/Preview';
import { Terminal, ConsoleLogEntry } from './components/Terminal';
import { GitHubPanel } from './components/GitHubPanel';
import { CollabModal } from './components/CollabModal';
import { collabService, CollabPeer } from './utils/collabService';
import { SettingsModal, EditorSettings, DEFAULT_SETTINGS } from './components/SettingsModal';
import { processDroppedDataTransfer } from './utils/dragDropHandler';
import { useDialogAnimation } from './utils/useDialogAnimation';

interface SavedSession {
  savedAt: number;
  files: Record<string, VFile>;
  openTabs: string[];
  activeFilePath: string;
  repoName?: string;
  isCleanZipImport?: boolean;
}

export default function App() {
  // Screen size detection for dedicated mobile UI
  const [isMobile, setIsMobile] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Language state (en, zh-CN, ms)
  const [currentLang, setCurrentLang] = useState<SupportedLanguage>(() => {
    return (localStorage.getItem('zipstudio_lang') as SupportedLanguage) || 'en';
  });

  const t = useMemo(() => TRANSLATIONS[currentLang] || TRANSLATIONS.en, [currentLang]);

  const handleLanguageChange = (lang: SupportedLanguage) => {
    setCurrentLang(lang);
    localStorage.setItem('zipstudio_lang', lang);
  };

  // Desktop active sidebar panel: 'explorer' | 'search' | 'git' | null
  const [activePanel, setActivePanel] = useState<'explorer' | 'search' | 'git' | null>('explorer');

  // Desktop split view mode: 'split' | 'code' | 'preview'
  const [viewMode, setViewMode] = useState<'split' | 'code' | 'preview'>('split');

  // Mobile dedicated tab view: 'files' | 'editor' | 'preview' | 'search' | 'git' | 'terminal'
  const [mobileTab, setMobileTab] = useState<'files' | 'editor' | 'preview' | 'search' | 'git' | 'terminal'>('editor');

  // Bottom terminal toggle (desktop)
  const [showTerminal, setShowTerminal] = useState(true);

  // Mouse Resizable Layout State (Sidebar, Splitter Code/Preview, Bottom Terminal)
  const [sidebarWidth, setSidebarWidth] = useState<number>(270);
  const [terminalHeight, setTerminalHeight] = useState<number>(230);
  const [splitRatio, setSplitRatio] = useState<number>(50); // % width of code editor in split view
  const [terminalMaximized, setTerminalMaximized] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<'sidebar' | 'terminal' | 'splitter' | null>(null);
  const centralWorkspaceRef = useRef<HTMLDivElement>(null);

  // Global mouse move and mouse up listeners for smooth resizing with mouse
  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (isDragging === 'sidebar') {
        const newWidth = Math.max(180, Math.min(600, e.clientX - 48));
        setSidebarWidth(newWidth);
      } else if (isDragging === 'terminal') {
        const newHeight = Math.max(100, Math.min(window.innerHeight - 120, window.innerHeight - e.clientY));
        setTerminalHeight(newHeight);
      } else if (isDragging === 'splitter') {
        if (centralWorkspaceRef.current) {
          const rect = centralWorkspaceRef.current.getBoundingClientRect();
          const offsetX = e.clientX - rect.left;
          const newRatio = Math.max(15, Math.min(85, (offsetX / rect.width) * 100));
          setSplitRatio(newRatio);
        }
      }
    };

    const handleMouseUp = () => {
      setIsDragging(null);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging]);

  // File System State
  const defaultTemplate = STARTER_TEMPLATES[0];
  const [files, setFiles] = useState<Record<string, VFile>>(defaultTemplate.files);
  const [baseFiles, setBaseFiles] = useState<Record<string, VFile>>(defaultTemplate.files);
  const [openTabs, setOpenTabs] = useState<string[]>(['index.html', 'style.css', 'app.js']);
  const [activeFilePath, setActiveFilePath] = useState<string>('index.html');
  const [editorDiffMode, setEditorDiffMode] = useState<boolean>(false);
  const [targetSearchLine, setTargetSearchLine] = useState<number | undefined>(undefined);

  // Clean zip import overwrite flag
  const [isCleanZipImport, setIsCleanZipImport] = useState(false);

  // Loading GitHub repo files state & ETA progress (with cancellation tracking)
  const [isLoadingRepo, setIsLoadingRepo] = useState(false);
  const [repoLoadProgress, setRepoLoadProgress] = useState<RepoLoadProgress | null>(null);
  const repoLoadAbortRef = useRef<AbortController | null>(null);
  const repoLoadRequestIdRef = useRef(0);

  // ZIP import/export progress overlay state
  const [zipTask, setZipTask] = useState<{
    mode: 'import' | 'export';
    title: string;
    subtitle: string;
    progress: ZipProgress;
  } | null>(null);

  // GitHub commit & push progress / rate-limit pause tracking
  const [commitPushTask, setCommitPushTask] = useState<CommitPushProgress | null>(null);
  const commitPushAbortRef = useRef<AbortController | null>(null);

  // Brief non-blocking expressive startup reveal
  const [isBooting, setIsBooting] = useState(true);
  const [bootFading, setBootFading] = useState(false);
  useEffect(() => {
    const fadeTimer = setTimeout(() => setBootFading(true), 260);
    const doneTimer = setTimeout(() => setIsBooting(false), 520);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  // Unsaved session persistence & prompt state
  const [pendingSession, setPendingSession] = useState<SavedSession | null>(null);
  const [backupBeforeRestore, setBackupBeforeRestore] = useState(true);

  // In-UI Alert & Modal Dialog state (eliminates external browser alert/dialogs)
  const [inUiAlert, setInUiAlert] = useState<{
    title: string;
    message: string;
    type?: 'info' | 'error' | 'success' | 'warning';
  } | null>(null);

  const triggerAlert = (
    title: string,
    message: string,
    type: 'info' | 'error' | 'success' | 'warning' = 'info'
  ) => {
    setInUiAlert({ title, message, type });
  };

  // Terminal & Preview Logs
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);
  const [gitLogs, setGitLogs] = useState<string[]>([
    'Git subsystem initialized.',
    'Tracking working tree on branch main.',
  ]);

  // GitHub & Version Control State (100% Real API)
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [githubToken, setGithubToken] = useState<string | null>(null);
  const [githubUser, setGithubUser] = useState<GitHubUser | null>(null);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepo | null>(null);
  const [activeBranch, setActiveBranch] = useState('main');
  const [branches, setBranches] = useState<GitBranch[]>([
    { name: 'main', isCurrent: true, isDefault: true, commitSha: 'HEAD' },
  ]);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [pullRequests, setPullRequests] = useState<PullRequest[]>([]);
  const [issues, setIssues] = useState<GitHubIssue[]>([]);
  const [commitCommentsMap, setCommitCommentsMap] = useState<Record<string, GitHubComment[]>>({});
  const [softResetTarget, setSoftResetTarget] = useState<GitCommit | null>(null);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [authSessionExpired, setAuthSessionExpired] = useState(false);
  const [authRecoveryModalOpen, setAuthRecoveryModalOpen] = useState(false);
  const [pendingCommitMessageAfterReauth, setPendingCommitMessageAfterReauth] = useState<string | null>(null);

  // Live Collaboration & Presence State
  const [isCollabModalOpen, setIsCollabModalOpen] = useState(false);
  const [collabPeers, setCollabPeers] = useState<CollabPeer[]>([]);
  const [collabConnected, setCollabConnected] = useState(false);

  // App & Editor Settings state (persisted to localStorage)
  const [settings, setSettings] = useState<EditorSettings>(() => {
    try {
      const saved = localStorage.getItem('zipstudio_settings');
      return saved ? { ...DEFAULT_SETTINGS, ...JSON.parse(saved) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Drag & Drop Folders and ZIP Archives
  const [isDragOver, setIsDragOver] = useState(false);
  const dragCounterRef = useRef(0);

  // Theme synchronization effect (Dark, Light, System)
  useEffect(() => {
    try {
      localStorage.setItem('zipstudio_settings', JSON.stringify(settings));
    } catch (e) {
      console.warn('Failed saving settings:', e);
    }

    const applyTheme = () => {
      const isLight =
        settings.theme === 'light' ||
        (settings.theme === 'system' && !window.matchMedia('(prefers-color-scheme: dark)').matches);

      if (isLight) {
        document.documentElement.classList.add('light');
        document.documentElement.classList.remove('dark');
      } else {
        document.documentElement.classList.add('dark');
        document.documentElement.classList.remove('light');
      }
    };

    applyTheme();

    if (settings.theme === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = () => applyTheme();
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
  }, [settings]);

  // Drag and drop event listeners
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current++;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragOver(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current--;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragOver(false);

    try {
      const result = await processDroppedDataTransfer(e.dataTransfer);
      if (result.fileCount === 0) {
        triggerAlert('No Files Found', 'No files could be extracted from the dropped item.', 'warning');
        return;
      }

      // Merge dropped files into workspace
      setFiles((prev) => ({
        ...prev,
        ...result.files,
      }));

      const keys = Object.keys(result.files);
      const defaultFile = result.files['index.html'] ? 'index.html' : keys[0];
      if (defaultFile) {
        setActiveFilePath(defaultFile);
        setOpenTabs((prev) => Array.from(new Set([...prev, defaultFile])));
      }

      const msg = `Imported ${result.fileCount} file(s)${
        result.folderCount > 0 ? ` across ${result.folderCount} folder(s)` : ''
      }${result.zipCount > 0 ? ` (including ${result.zipCount} ZIP archive${result.zipCount > 1 ? 's' : ''})` : ''} into workspace.`;

      addGitLog(msg);
      triggerAlert('Files Imported', msg, 'info');
    } catch (err: any) {
      console.error('Drag and drop import failed:', err);
      triggerAlert('Import Error', `Failed to import dropped files: ${err.message}`, 'error');
    }
  };

  const handleResetWorkspace = () => {
    repoLoadRequestIdRef.current += 1;
    if (repoLoadAbortRef.current) {
      repoLoadAbortRef.current.abort();
      repoLoadAbortRef.current = null;
      setIsLoadingRepo(false);
      setRepoLoadProgress(null);
    }
    setFiles({});
    setBaseFiles({});
    setOpenTabs([]);
    setActiveFilePath('');
    localStorage.removeItem('zipstudio_workspace_session');
    addGitLog('Cleared workspace and local storage cache.');
    triggerAlert('Workspace Reset', 'All workspace files have been cleared.', 'info');
  };

  // Initialize live collaboration WebSocket on mount
  useEffect(() => {
    collabService.connect();
    const unsubPeers = collabService.onPeers(setCollabPeers);
    const unsubConn = collabService.onConnection(setCollabConnected);
    return () => {
      unsubPeers();
      unsubConn();
    };
  }, []);

  // Check saved session on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem('zipstudio_workspace_session');
      if (raw) {
        const parsed: SavedSession = JSON.parse(raw);
        if (parsed.files && Object.keys(parsed.files).length > 0) {
          setPendingSession(parsed);
        }
      }
    } catch (e) {
      console.warn('Failed restoring saved session:', e);
    }
  }, []);

  // Debounced auto-save session (safely omits heavy binary data to stay well under browser 5MB quota)
  useEffect(() => {
    if (pendingSession) return;
    const timer = setTimeout(() => {
      try {
        const sanitizedFiles: Record<string, VFile> = {};
        for (const [path, f] of Object.entries(files)) {
          if (f.isBinary || f.size > 30000 || f.content.length > 30000) {
            sanitizedFiles[path] = {
              ...f,
              content: '', // omit multi-megabyte base64 data from localStorage
            };
          } else {
            sanitizedFiles[path] = f;
          }
        }

        const session: SavedSession = {
          savedAt: Date.now(),
          files: sanitizedFiles,
          openTabs,
          activeFilePath,
          repoName: selectedRepo?.fullName,
          isCleanZipImport,
        };
        localStorage.setItem('zipstudio_workspace_session', JSON.stringify(session));
      } catch (e) {
        console.warn('Failed auto-saving session (storage quota):', e);
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [files, openTabs, activeFilePath, selectedRepo, isCleanZipImport, pendingSession]);

  const handleRestoreSession = () => {
    if (!pendingSession) return;
    if (backupBeforeRestore && Object.keys(files).length > 0) {
      try {
        const sanitizedFiles: Record<string, VFile> = {};
        for (const [path, f] of Object.entries(files)) {
          if (f.isBinary || f.size > 30000 || f.content.length > 30000) {
            sanitizedFiles[path] = { ...f, content: '' };
          } else {
            sanitizedFiles[path] = f;
          }
        }
        localStorage.setItem(
          `zipstudio_backup_${Date.now()}`,
          JSON.stringify({ files: sanitizedFiles, timestamp: Date.now() })
        );
      } catch (e) {
        console.warn('Backup error:', e);
      }
    }
    setFiles(pendingSession.files);
    setBaseFiles(pendingSession.files);
    if (pendingSession.openTabs && pendingSession.openTabs.length > 0) {
      setOpenTabs(pendingSession.openTabs);
    }
    if (pendingSession.activeFilePath) {
      setActiveFilePath(pendingSession.activeFilePath);
    }
    if (typeof pendingSession.isCleanZipImport === 'boolean') {
      setIsCleanZipImport(pendingSession.isCleanZipImport);
    }
    addGitLog(`Restored previous unsaved session (${Object.keys(pendingSession.files).length} files).`);
    setPendingSession(null);
  };

  const handleDiscardSession = () => {
    localStorage.removeItem('zipstudio_workspace_session');
    setPendingSession(null);
    addGitLog('Discarded previous unsaved session.');
  };

  // Global hotkeys (Find in files: Ctrl+Shift+F)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
        e.preventDefault();
        if (isMobile) {
          setMobileTab('search');
        } else {
          setActivePanel('search');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMobile]);

  // Helper to add git log with auto-timestamp
  const addGitLog = useCallback((message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setGitLogs((prev) => [...prev, `[${timestamp}] ${message}`]);
  }, []);

  // Check OAuth configuration status on mount
  useEffect(() => {
    fetch('/api/auth/github/url')
      .then((res) => res.json())
      .then((data) => {
        setOauthConfigured(Boolean(data.configured));
        if (data.callbackUrl) {
          setCallbackUrl(data.callbackUrl);
        }
      })
      .catch(() => setOauthConfigured(false));
  }, []);

  // Restore authenticated session from localStorage if present
  useEffect(() => {
    const savedToken = localStorage.getItem('zipstudio_github_token');
    if (savedToken) {
      handleConnectToken(savedToken).catch(() => {
        localStorage.removeItem('zipstudio_github_token');
      });
    }
  }, []);

  // Listen to OAuth postMessage from popup
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        const token = event.data.token;
        if (token) {
          await handleConnectToken(token);
          addGitLog('GitHub OAuth authentication successful.');
        }
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        addGitLog(`GitHub OAuth Error: ${event.data.error || 'Access denied'}`);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [addGitLog]);

  // Handle OAuth Connect
  const handleConnectOAuth = async () => {
    try {
      addGitLog('Requesting OAuth authorization URL...');
      const res = await fetch('/api/auth/github/url');
      const data = await res.json();

      if (!data.configured) {
        triggerAlert(
          'OAuth Not Configured',
          'GitHub OAuth CLIENT_ID is not configured in server environment variables.\n\nPlease enter a GitHub Personal Access Token (PAT) with "repo" scope to connect immediately.',
          'warning'
        );
        return;
      }

      const authWindow = window.open(
        data.url,
        'github_oauth_popup',
        'width=600,height=720,menubar=no,toolbar=no'
      );

      if (!authWindow) {
        triggerAlert('Popup Blocked', 'Popup was blocked by your browser. Please allow popups to connect your GitHub account.', 'warning');
      }
    } catch (err: any) {
      addGitLog(`OAuth initiation error: ${err.message}`);
    }
  };

  const handleGitHubAuthExpired = useCallback(
    (reasonMessage?: string, pendingCommitMessage?: string) => {
      localStorage.removeItem('zipstudio_github_token');
      setAuthSessionExpired(true);
      if (pendingCommitMessage) {
        setPendingCommitMessageAfterReauth(pendingCommitMessage);
      }
      setAuthRecoveryModalOpen(true);
      addGitLog(
        `GitHub credentials expired or rejected (${reasonMessage || 'Bad credentials'}). Local workspace edits were saved; reconnect with a new token.`
      );
    },
    [addGitLog]
  );

  // Real Token Connect (uses real GitHub API, preserves unsaved local edits when reconnecting)
  const handleConnectToken = async (
    rawToken: string,
    options?: { preserveWorkspace?: boolean }
  ) => {
    const cleanToken = sanitizeGitHubToken(rawToken);
    if (!cleanToken) {
      throw new Error('GitHub token cannot be empty. Paste your Personal Access Token (PAT) without extra spaces.');
    }

    addGitLog('Validating GitHub credentials with https://api.github.com/user...');
    const client = new GitHubApiClient(cleanToken);
    const user = await client.getAuthenticatedUser();

    setGithubToken(cleanToken);
    setGithubUser(user);
    setIsAuthenticated(true);
    setAuthSessionExpired(false);
    localStorage.setItem('zipstudio_github_token', cleanToken);
    addGitLog(
      `Successfully connected to real GitHub account: @${user.login} (${user.name})${
        user.scopes?.length ? ` [scopes: ${user.scopes.join(', ')}]` : ''
      }`
    );

    const hasUnsavedLocalWork =
      options?.preserveWorkspace ||
      diffs.length > 0 ||
      Boolean(softResetTarget) ||
      isCleanZipImport;

    // Fetch real repositories from user's GitHub
    try {
      const userRepos = await client.getUserRepos();
      setRepos(userRepos);
      if (userRepos.length > 0) {
        const matchedExistingRepo = selectedRepo
          ? userRepos.find((r) => r.fullName === selectedRepo.fullName)
          : undefined;
        const targetRepo = matchedExistingRepo || userRepos[0];
        const targetBranch = matchedExistingRepo ? activeBranch : targetRepo.defaultBranch;

        setSelectedRepo(targetRepo);
        setActiveBranch(targetBranch);
        addGitLog(`Loaded ${userRepos.length} repositories. Selected: ${targetRepo.fullName}`);

        if (hasUnsavedLocalWork && matchedExistingRepo) {
          addGitLog(
            `Preserved ${diffs.length || Object.keys(files).length} workspace file(s) during reconnection to ${targetRepo.fullName}@${targetBranch}.`
          );
          const [owner, repoName] = targetRepo.fullName.split('/');
          await Promise.all([
            client
              .getBranches(owner, repoName)
              .then((branchList) => {
                if (branchList.length > 0) {
                  setBranches(
                    branchList.map((b) => ({
                      name: b,
                      isCurrent: b === targetBranch,
                      isDefault: b === targetRepo.defaultBranch,
                      commitSha: 'HEAD',
                    }))
                  );
                }
              })
              .catch(() => {}),
            client
              .getPullRequests(owner, repoName)
              .then((prs) => {
                setPullRequests(
                  prs.map((p) => ({
                    id: p.id,
                    number: p.number,
                    title: p.title,
                    description: p.body || '',
                    headBranch: p.head?.ref || '',
                    baseBranch: p.base?.ref || '',
                    state: p.state as any,
                    author: {
                      login: p.user?.login || '',
                      avatarUrl: p.user?.avatar_url || '',
                    },
                    createdAt: new Date(p.created_at).getTime(),
                    updatedAt: p.updated_at ? new Date(p.updated_at).getTime() : undefined,
                    htmlUrl: p.html_url,
                    commentsCount: typeof p.comments === 'number' ? p.comments : 0,
                    reviews: [],
                    diffs: [],
                  }))
                );
              })
              .catch(() => {}),
            client
              .getIssues(owner, repoName, 'all')
              .then((repoIssues) => setIssues(repoIssues))
              .catch(() => {}),
            client
              .getRepoCommits(owner, repoName, targetBranch, 100)
              .then((repoCommits) => setCommits(repoCommits))
              .catch(() => {}),
          ]);
        } else {
          // Automatically load remote repo tree files
          await loadRemoteRepoTree(client, targetRepo, targetBranch);
        }
      }
    } catch (e: any) {
      if (isGitHubAuthError(e)) {
        handleGitHubAuthExpired(e.message);
      } else {
        addGitLog(`Notice fetching user repos: ${e.message}`);
      }
    }
  };

  // Cancel any active in-flight repository asset fetch immediately
  const cancelActiveRepoLoad = useCallback(
    (reason?: string) => {
      repoLoadRequestIdRef.current += 1;
      if (repoLoadAbortRef.current) {
        repoLoadAbortRef.current.abort();
        repoLoadAbortRef.current = null;
        setIsLoadingRepo(false);
        setRepoLoadProgress(null);
        if (reason) {
          addGitLog(reason);
        }
      }
    },
    [addGitLog]
  );

  // Helper: Load remote repository files directly into editor and preview with ETA progress
  const loadRemoteRepoTree = async (
    client: GitHubApiClient,
    repo: GitHubRepo,
    branch: string
  ) => {
    // Abort any older in-flight repository or branch asset load before starting the new one
    if (repoLoadAbortRef.current) {
      repoLoadAbortRef.current.abort();
      addGitLog(`Stopped previous repository asset loading; switching to ${repo.fullName}@${branch}.`);
    }

    const requestId = ++repoLoadRequestIdRef.current;
    const controller = new AbortController();
    repoLoadAbortRef.current = controller;

    const isStale = () =>
      controller.signal.aborted || repoLoadRequestIdRef.current !== requestId;

    setIsLoadingRepo(true);
    setRepoLoadProgress(null);
    addGitLog(`Downloading full file tree for ${repo.fullName}@${branch}...`);

    try {
      const [owner, repoName] = repo.fullName.split('/');
      setCommitCommentsMap({});

      // Fetch repository metadata, commits, and file tree/blobs IN PARALLEL for fast loading
      const metadataPromise = Promise.all([
        client
          .getBranches(owner, repoName, controller.signal)
          .then((branchList) => {
            if (isStale()) return;
            if (branchList.length > 0) {
              setBranches(
                branchList.map((b) => ({
                  name: b,
                  isCurrent: b === branch,
                  isDefault: b === repo.defaultBranch,
                  commitSha: 'HEAD',
                }))
              );
            }
          })
          .catch((e) => {
            if (isGitHubAuthError(e)) throw e;
          }),
        client
          .getPullRequests(owner, repoName, controller.signal)
          .then((prs) => {
            if (isStale()) return;
            setPullRequests(
              prs.map((p) => ({
                id: p.id,
                number: p.number,
                title: p.title,
                description: p.body || '',
                headBranch: p.head?.ref || '',
                baseBranch: p.base?.ref || '',
                state: p.state as any,
                author: {
                  login: p.user?.login || '',
                  avatarUrl: p.user?.avatar_url || '',
                },
                createdAt: new Date(p.created_at).getTime(),
                updatedAt: p.updated_at ? new Date(p.updated_at).getTime() : undefined,
                htmlUrl: p.html_url,
                commentsCount: typeof p.comments === 'number' ? p.comments : 0,
                reviews: [],
                diffs: [],
              }))
            );
          })
          .catch((e) => {
            if (isGitHubAuthError(e)) throw e;
          }),
        client
          .getIssues(owner, repoName, 'all', controller.signal)
          .then((repoIssues) => {
            if (!isStale()) setIssues(repoIssues);
          })
          .catch(() => {}),
        client
          .getRepoCommits(owner, repoName, branch, 100, controller.signal)
          .then((repoCommits) => {
            if (isStale()) return;
            setCommits(repoCommits);
            addGitLog(`Loaded ${repoCommits.length} commits from ${repo.fullName}@${branch}`);
          })
          .catch((commitErr: any) => {
            if (commitErr?.name === 'AbortError' || isStale()) return;
            if (isGitHubAuthError(commitErr)) throw commitErr;
            console.warn('Failed loading commits:', commitErr);
          }),
      ]);

      const repoFiles = await client.fetchRepoTree(
        owner,
        repoName,
        branch,
        (progress) => {
          if (!isStale()) {
            setRepoLoadProgress(progress);
          }
        },
        controller.signal
      );

      if (isStale()) return;

      const fileCount = Object.keys(repoFiles).length;

      if (fileCount > 0) {
        setFiles(repoFiles);
        setBaseFiles(repoFiles);
        setIsCleanZipImport(false);

        // Open index.html or first file
        const defaultFile = repoFiles['index.html'] ? 'index.html' : Object.keys(repoFiles)[0];
        setOpenTabs([defaultFile]);
        setActiveFilePath(defaultFile);

        addGitLog(`Successfully loaded ${fileCount} files from GitHub repo ${repo.fullName}@${branch}`);
      } else {
        addGitLog(`Repository ${repo.fullName} has an empty tree or default branch.`);
      }

      await metadataPromise;
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      addGitLog(`Failed loading repository tree: ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message);
      }
    } finally {
      if (repoLoadRequestIdRef.current === requestId) {
        repoLoadAbortRef.current = null;
        setIsLoadingRepo(false);
        setRepoLoadProgress(null);
      }
    }
  };

  // Explicit user trigger: Reload repo files
  const handleLoadRepoFilesExplicit = async () => {
    if (!githubToken || !selectedRepo) return;
    const client = new GitHubApiClient(githubToken);
    await loadRemoteRepoTree(client, selectedRepo, activeBranch);
  };

  // Handle Disconnect
  const handleDisconnect = () => {
    cancelActiveRepoLoad('Cancelled repository loading on GitHub disconnect.');
    setIsAuthenticated(false);
    setAuthSessionExpired(false);
    setGithubToken(null);
    setGithubUser(null);
    setRepos([]);
    setSelectedRepo(null);
    setIssues([]);
    setCommitCommentsMap({});
    localStorage.removeItem('zipstudio_github_token');
    addGitLog('Disconnected from GitHub account.');
  };

  // Select target repository
  const handleSelectRepo = async (repo: GitHubRepo) => {
    cancelActiveRepoLoad(`Stopped loading previous repository assets before opening ${repo.fullName}.`);
    setSelectedRepo(repo);
    setActiveBranch(repo.defaultBranch);
    addGitLog(`Switched active repository to ${repo.fullName}`);

    if (githubToken) {
      const client = new GitHubApiClient(githubToken);
      await loadRemoteRepoTree(client, repo, repo.defaultBranch);
    }
  };

  // Create repository on GitHub or locally
  const handleCreateRepo = async (name: string, description: string, isPrivate: boolean) => {
    if (!githubToken) {
      const newRepo: GitHubRepo = {
        id: Date.now(),
        name,
        fullName: `workspace/${name}`,
        description: description || 'Local workspace repository',
        private: isPrivate,
        defaultBranch: 'main',
        htmlUrl: '#',
        updatedAt: new Date().toISOString(),
      };
      setRepos((prev) => [newRepo, ...prev.filter((r) => r.fullName !== newRepo.fullName)]);
      setSelectedRepo(newRepo);
      setActiveBranch('main');
      setBranches([{ name: 'main', isCurrent: true, isDefault: true, commitSha: 'HEAD' }]);
      addGitLog(`Initialized new local workspace repository "${newRepo.fullName}".`);
      triggerAlert(
        t?.repoCreatedSuccess || 'Repository Created',
        `Repository "${name}" initialized successfully as your active workspace repository.`,
        'success'
      );
      return;
    }
    try {
      addGitLog(`Creating repository "${name}" on GitHub...`);
      const client = new GitHubApiClient(githubToken);
      const newRepo = await client.createRepo(name, description, isPrivate);
      setRepos((prev) => [newRepo, ...prev]);
      await handleSelectRepo(newRepo);
      addGitLog(`Repository "${newRepo.fullName}" created successfully on GitHub.`);
      triggerAlert(
        t?.repoCreatedSuccess || 'Repository Created',
        `Repository "${newRepo.fullName}" created successfully on GitHub!`,
        'success'
      );
    } catch (err: any) {
      addGitLog(`Error creating repo: ${err.message}`);
      triggerAlert('Create Repository Failed', `Failed to create repository on GitHub: ${err.message}`, 'error');
      throw err;
    }
  };

  // Toggle repository visibility (Private <-> Public)
  const handleToggleRepoVisibility = async (makePrivate: boolean) => {
    if (!selectedRepo) return;

    if (!githubToken || selectedRepo.htmlUrl === '#' || selectedRepo.fullName.startsWith('workspace/')) {
      const updatedLocalRepo: GitHubRepo = { ...selectedRepo, private: makePrivate };
      setSelectedRepo(updatedLocalRepo);
      setRepos((prev) =>
        prev.map((r) => (r.fullName === updatedLocalRepo.fullName ? updatedLocalRepo : r))
      );
      addGitLog(
        `Updated local repository "${updatedLocalRepo.fullName}" visibility to ${makePrivate ? 'private' : 'public'}.`
      );
      return;
    }

    try {
      const [owner, repoName] = selectedRepo.fullName.split('/');
      if (!owner || !repoName) {
        throw new Error(`Invalid repository name "${selectedRepo.fullName}".`);
      }
      addGitLog(
        `Changing ${selectedRepo.fullName} visibility to ${makePrivate ? 'private' : 'public'}...`
      );
      const client = new GitHubApiClient(githubToken);
      const updatedRepo = await client.updateRepoVisibility(owner, repoName, makePrivate);
      setSelectedRepo(updatedRepo);
      setRepos((prev) =>
        prev.map((r) => (r.fullName === updatedRepo.fullName ? updatedRepo : r))
      );
      addGitLog(
        `Updated ${updatedRepo.fullName} visibility to ${updatedRepo.private ? 'private' : 'public'}.`
      );
      triggerAlert(
        'Repository Visibility Updated',
        `${updatedRepo.fullName} is now ${updatedRepo.private ? 'private' : 'public'}.`,
        'success'
      );
    } catch (err: any) {
      addGitLog(`Visibility update error: ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message);
      } else {
        triggerAlert(
          'Visibility Update Failed',
          `Could not change repository visibility: ${err.message}`,
          'error'
        );
      }
      throw err;
    }
  };

  // Switch branch
  const handleSwitchBranch = async (branchName: string) => {
    cancelActiveRepoLoad(`Stopped previous asset load before switching to branch "${branchName}".`);
    setActiveBranch(branchName);
    setBranches((prev) =>
      prev.map((b) => ({
        ...b,
        isCurrent: b.name === branchName,
      }))
    );
    addGitLog(`Switched local HEAD branch to "${branchName}"`);

    if (githubToken && selectedRepo) {
      const client = new GitHubApiClient(githubToken);
      await loadRemoteRepoTree(client, selectedRepo, branchName);
    }
  };

  // Create branch
  const handleCreateBranch = async (branchName: string) => {
    if (!githubToken || !selectedRepo) {
      // Local fallback
      setBranches((prev) => [
        ...prev.map((b) => ({ ...b, isCurrent: false })),
        { name: branchName, isCurrent: true, isDefault: false, commitSha: 'HEAD' },
      ]);
      setActiveBranch(branchName);
      addGitLog(`Created and switched to local branch "${branchName}"`);
      return;
    }

    try {
      addGitLog(`Creating branch "${branchName}" on GitHub...`);
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(githubToken);
      await client.createBranch(owner, repoName, branchName, activeBranch);
      setBranches((prev) => [
        ...prev.map((b) => ({ ...b, isCurrent: false })),
        { name: branchName, isCurrent: true, isDefault: false, commitSha: 'HEAD' },
      ]);
      setActiveBranch(branchName);
      addGitLog(`Branch "${branchName}" created on GitHub and set as active.`);
    } catch (err: any) {
      addGitLog(`Error creating branch: ${err.message}`);
      triggerAlert('Create Branch Failed', `Failed to create branch: ${err.message}`, 'error');
    }
  };

  // Delete local branch
  const handleDeleteBranch = async (branchName: string) => {
    setBranches((prev) => prev.filter((b) => b.name !== branchName));
    addGitLog(`Deleted branch "${branchName}".`);
  };

  // Compute live git diffs against baseFiles
  const diffs = useMemo(() => {
    return computeWorkingTreeChanges(baseFiles, files);
  }, [baseFiles, files]);

  // Automatically leave Diff Mode if the active file no longer differs from baseline
  useEffect(() => {
    if (editorDiffMode && (!activeFilePath || !diffs.some((d) => d.path === activeFilePath))) {
      setEditorDiffMode(false);
    }
  }, [editorDiffMode, activeFilePath, diffs]);

  // Refresh commit history on demand
  const handleRefreshCommits = async () => {
    if (!githubToken || !selectedRepo) return;
    try {
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(githubToken);
      addGitLog(`Refreshing commit history for ${selectedRepo.fullName}@${activeBranch}...`);
      const repoCommits = await client.getRepoCommits(owner, repoName, activeBranch);
      setCommits(repoCommits);
      addGitLog(`Refreshed ${repoCommits.length} commits for ${activeBranch}.`);
    } catch (err: any) {
      addGitLog(`Commit refresh notice: ${err.message}`);
    }
  };

  // Commit and Push changes
  const handleCommitAndPush = async (message: string, tokenOverride?: string) => {
    const effectiveToken = tokenOverride ?? githubToken;
    if (!effectiveToken || !selectedRepo) {
      // Offline local commit
      const commit = createCommit(
        message,
        activeBranch,
        githubUser?.name || 'Local User',
        githubUser?.login ? `${githubUser.login}@users.noreply.github.com` : 'user@local',
        diffs.length || Object.keys(files).length
      );
      setCommits((prev) => [commit, ...prev]);
      setBaseFiles({ ...files });
      setIsCleanZipImport(false);
      setSoftResetTarget(null);
      addGitLog(`Committed locally [${commit.shortId}] on ${activeBranch}: "${message}"`);
      return;
    }

    try {
      addGitLog(`Creating commit on GitHub (${selectedRepo.fullName}@${activeBranch})...`);
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(effectiveToken);

      // Only upload and include files that actually changed (or all files if clean import or soft reset squash)
      let filesToCommit: Record<string, VFile> = {};
      const deletedPaths: string[] = [];

      // Collect all deleted paths from diffs and baseFiles
      for (const diff of diffs) {
        if (diff.status === 'deleted' && !deletedPaths.includes(diff.path)) {
          deletedPaths.push(diff.path);
        }
      }
      for (const basePath of Object.keys(baseFiles)) {
        if (!files[basePath] && !deletedPaths.includes(basePath)) {
          deletedPaths.push(basePath);
        }
      }

      if (isCleanZipImport || softResetTarget) {
        filesToCommit = files;
      } else {
        for (const diff of diffs) {
          if (diff.status !== 'deleted' && files[diff.path]) {
            filesToCommit[diff.path] = files[diff.path];
          }
        }

        if (Object.keys(filesToCommit).length === 0 && deletedPaths.length === 0) {
          addGitLog('Working tree clean. There are no changes to commit.');
          triggerAlert('Working Tree Clean', 'There are no changes to commit.', 'info');
          return;
        }
      }

      const parentOverride = softResetTarget ? softResetTarget.id : undefined;
      const isForce = Boolean(softResetTarget);
      const shouldCleanOverwrite = Boolean(isCleanZipImport);

      commitPushAbortRef.current?.abort();
      const pushController = new AbortController();
      commitPushAbortRef.current = pushController;
      setCommitPushTask({
        phase: 'preparing',
        uploaded: 0,
        total: Object.keys(filesToCommit).length,
        reusedCount: 0,
        currentFile: '',
        estimatedSecondsRemaining: 0,
        detail: 'Preparing commit payload...',
      });

      const commitSha = await client.commitAndPushFiles(
        owner,
        repoName,
        activeBranch,
        message,
        filesToCommit,
        shouldCleanOverwrite,
        deletedPaths,
        parentOverride,
        isForce,
        {
          existingBaseFiles: baseFiles,
          signal: pushController.signal,
          onProgress: (progress) => {
            setCommitPushTask(progress);
          },
        }
      );

      const parsedCommit = parseCommitMessage(message);
      const commit: GitCommit = {
        id: commitSha,
        shortId: commitSha.substring(0, 7),
        message: parsedCommit.title || message,
        ...(parsedCommit.description ? { description: parsedCommit.description } : {}),
        author: {
          name: githubUser?.name || githubUser?.login || 'Developer',
          email: `${githubUser?.login || 'user'}@users.noreply.github.com`,
          avatarUrl: githubUser?.avatarUrl,
        },
        timestamp: Date.now(),
        branch: activeBranch,
        filesChanged: diffs.length || Object.keys(filesToCommit).length,
      };

      setCommits((prev) => [commit, ...prev]);
      setBaseFiles({ ...files });
      setIsCleanZipImport(false);
      setSoftResetTarget(null);
      setAuthSessionExpired(false);
      setPendingCommitMessageAfterReauth(null);
      addGitLog(
        `Pushed commit [${commit.shortId}] to https://github.com/${selectedRepo.fullName}/commit/${commitSha}${
          isForce ? ' (squashed rewound commits)' : ''
        }`
      );
      triggerAlert(
        'Commit Published',
        `Published commit [${commit.shortId}] on ${activeBranch}.`,
        'success'
      );
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        addGitLog('Push to GitHub cancelled. Local workspace changes remain saved.');
        throw err;
      }
      addGitLog(`Commit error: ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message, message);
      } else {
        triggerAlert('Commit Failed', `Failed to commit & push to GitHub: ${err.message}`, 'error');
      }
      throw err;
    } finally {
      commitPushAbortRef.current = null;
      setCommitPushTask(null);
    }
  };

  // Create Pull Request
  const handleCreatePullRequest = async (
    title: string,
    head: string,
    base: string,
    body: string
  ) => {
    if (githubToken && selectedRepo) {
      try {
        addGitLog(`Creating pull request "${title}" on GitHub...`);
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        const newPr = await client.createPullRequest(owner, repoName, title, head, base, body);
        setPullRequests((prev) => [
          {
            id: newPr.id,
            number: newPr.number,
            title: newPr.title,
            description: newPr.body || '',
            headBranch: newPr.head?.ref || head,
            baseBranch: newPr.base?.ref || base,
            state: newPr.state as any,
            author: {
              login: newPr.user?.login || githubUser?.login || 'author',
              avatarUrl: newPr.user?.avatar_url || githubUser?.avatarUrl,
            },
            createdAt: Date.now(),
            updatedAt: Date.now(),
            htmlUrl: newPr.html_url,
            commentsCount: 0,
            reviews: [],
            diffs: [],
          },
          ...prev,
        ]);
        addGitLog(`Created real GitHub PR #${newPr.number}: "${title}"`);
        return;
      } catch (err: any) {
        addGitLog(`PR creation notice: ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
          throw err;
        }
      }
    }

    const pr: PullRequest = {
      id: Math.floor(Math.random() * 10000),
      number: pullRequests.length + 1,
      title,
      description: body,
      headBranch: head,
      baseBranch: base,
      state: 'open',
      author: {
        login: githubUser?.login || 'developer',
        avatarUrl: githubUser?.avatarUrl || '',
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
      commentsCount: 0,
      reviews: [],
      diffs,
    };
    setPullRequests((prev) => [pr, ...prev]);
    addGitLog(`Created pull request #${pr.number}: "${title}" from ${head} into ${base}`);
  };

  // Submit Pull Request Review
  const handleSubmitPRReview = async (
    prId: number,
    state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED',
    body: string
  ) => {
    if (githubToken && selectedRepo) {
      try {
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const targetPR = pullRequests.find((p) => p.id === prId);
        if (targetPR) {
          const client = new GitHubApiClient(githubToken);
          const eventType: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT' =
            state === 'APPROVED' ? 'APPROVE' : state === 'CHANGES_REQUESTED' ? 'REQUEST_CHANGES' : 'COMMENT';
          await client.submitPullRequestReview(owner, repoName, targetPR.number, eventType, body);
        }
      } catch (err: any) {
        addGitLog(`PR review notice: ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
          throw err;
        }
      }
    }

    setPullRequests((prev) =>
      prev.map((pr) => {
        if (pr.id === prId) {
          const newReview = {
            id: Math.random().toString(),
            author: githubUser?.login || 'reviewer',
            avatarUrl: githubUser?.avatarUrl,
            state,
            body,
            submittedAt: Date.now(),
          };
          const newComment: GitHubComment = {
            id: `review-${Date.now()}`,
            body,
            author: {
              login: githubUser?.login || 'reviewer',
              avatarUrl: githubUser?.avatarUrl,
            },
            createdAt: Date.now(),
            kind: 'pr_review',
            reviewState: state,
          };
          return {
            ...pr,
            reviews: [...pr.reviews, newReview],
            comments: pr.comments ? [...pr.comments, newComment] : [newComment],
          };
        }
        return pr;
      })
    );
    addGitLog(`Submitted ${state} review on PR #${prId}: "${body}"`);
  };

  // Refresh GitHub Issues
  const handleRefreshIssues = async () => {
    if (!githubToken || !selectedRepo || selectedRepo.htmlUrl === '#') return;
    try {
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(githubToken);
      addGitLog(`Refreshing issues for ${selectedRepo.fullName}...`);
      const repoIssues = await client.getIssues(owner, repoName, 'all');
      setIssues(repoIssues);
      addGitLog(`Refreshed ${repoIssues.length} issues for ${selectedRepo.fullName}.`);
    } catch (err: any) {
      addGitLog(`Issues refresh notice: ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message);
      }
    }
  };

  // Create GitHub Issue (with offline local fallback)
  const handleCreateIssue = async (title: string, body: string, labels: string[] = []): Promise<GitHubIssue> => {
    if (githubToken && selectedRepo && selectedRepo.htmlUrl !== '#') {
      try {
        addGitLog(`Creating issue "${title}" on GitHub (${selectedRepo.fullName})...`);
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        const created = await client.createIssue(owner, repoName, title, body, labels);
        setIssues((prev) => [created, ...prev.filter((item) => item.id !== created.id && item.number !== created.number)]);
        addGitLog(`Created GitHub issue #${created.number}: "${created.title}"`);
        return created;
      } catch (err: any) {
        addGitLog(`Create issue error: ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
        } else {
          triggerAlert('Create Issue Failed', `Failed to create GitHub issue: ${err.message}`, 'error');
        }
        throw err;
      }
    }

    const nextNum = issues.reduce((max, item) => Math.max(max, item.number), 0) + 1;
    const localIssue: GitHubIssue = {
      id: Date.now(),
      number: nextNum,
      title,
      body,
      state: 'open',
      author: {
        login: githubUser?.login || 'developer',
        avatarUrl: githubUser?.avatarUrl,
      },
      labels: labels.map((name, idx) => ({
        id: `${Date.now()}-${idx}`,
        name,
        color: name.toLowerCase().includes('bug') ? 'ba1a1a' : name.toLowerCase().includes('doc') ? '0b57d0' : '0a6640',
      })),
      commentsCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      comments: [],
    };
    setIssues((prev) => [localIssue, ...prev]);
    addGitLog(`Created local workspace issue #${localIssue.number}: "${localIssue.title}"`);
    return localIssue;
  };

  // Close / Reopen GitHub Issue
  const handleToggleIssueState = async (issueNumber: number, nextState: 'open' | 'closed') => {
    if (githubToken && selectedRepo && selectedRepo.htmlUrl !== '#') {
      try {
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        const updated = await client.updateIssueState(owner, repoName, issueNumber, nextState);
        setIssues((prev) =>
          prev.map((item) =>
            item.number === issueNumber
              ? { ...updated, comments: item.comments }
              : item
          )
        );
        addGitLog(`Updated GitHub issue #${issueNumber} state to "${nextState}".`);
        return;
      } catch (err: any) {
        addGitLog(`Issue state update error: ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
        } else {
          triggerAlert('Update Issue Failed', `Failed to update issue #${issueNumber}: ${err.message}`, 'error');
        }
        throw err;
      }
    }

    setIssues((prev) =>
      prev.map((item) =>
        item.number === issueNumber
          ? { ...item, state: nextState, updatedAt: Date.now() }
          : item
      )
    );
    addGitLog(`Updated local issue #${issueNumber} state to "${nextState}".`);
  };

  // Read Comments: Issues
  const handleFetchIssueComments = async (issueNumber: number): Promise<GitHubComment[]> => {
    const existing = issues.find((i) => i.number === issueNumber);
    if (!githubToken || !selectedRepo || selectedRepo.htmlUrl === '#') {
      return existing?.comments || [];
    }
    try {
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(githubToken);
      const list = await client.getIssueComments(owner, repoName, issueNumber);
      setIssues((prev) =>
        prev.map((item) =>
          item.number === issueNumber
            ? { ...item, comments: list, commentsCount: list.length }
            : item
        )
      );
      return list;
    } catch (err: any) {
      addGitLog(`Read issue comments error (#${issueNumber}): ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message);
      }
      throw err;
    }
  };

  const handlePostIssueComment = async (issueNumber: number, body: string): Promise<GitHubComment> => {
    if (githubToken && selectedRepo && selectedRepo.htmlUrl !== '#') {
      try {
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        const created = await client.createIssueComment(owner, repoName, issueNumber, body);
        setIssues((prev) =>
          prev.map((item) =>
            item.number === issueNumber
              ? {
                  ...item,
                  comments: [...(item.comments || []), created],
                  commentsCount: (item.comments?.length ?? item.commentsCount) + 1,
                }
              : item
          )
        );
        addGitLog(`Posted comment on issue #${issueNumber}.`);
        return created;
      } catch (err: any) {
        addGitLog(`Post issue comment error (#${issueNumber}): ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
        }
        throw err;
      }
    }

    const localComment: GitHubComment = {
      id: Date.now(),
      body,
      author: {
        login: githubUser?.login || 'developer',
        avatarUrl: githubUser?.avatarUrl,
      },
      createdAt: Date.now(),
      kind: 'issue_comment',
    };
    setIssues((prev) =>
      prev.map((item) =>
        item.number === issueNumber
          ? {
              ...item,
              comments: [...(item.comments || []), localComment],
              commentsCount: (item.comments?.length ?? item.commentsCount) + 1,
            }
          : item
      )
    );
    return localComment;
  };

  // Read Comments: Pull Requests (conversation comments + inline review comments + formal reviews)
  const handleFetchPRComments = async (prNumber: number): Promise<GitHubComment[]> => {
    const existing = pullRequests.find((p) => p.number === prNumber);
    if (!githubToken || !selectedRepo || selectedRepo.htmlUrl === '#') {
      return existing?.comments || [];
    }
    try {
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(githubToken);
      const [issueComments, reviewComments, reviews] = await Promise.all([
        client.getIssueComments(owner, repoName, prNumber),
        client.getPullRequestReviewComments(owner, repoName, prNumber).catch(() => []),
        client.getPullRequestReviews(owner, repoName, prNumber).catch(() => []),
      ]);

      const merged = [...issueComments, ...reviewComments, ...reviews].sort(
        (a, b) => a.createdAt - b.createdAt
      );

      setPullRequests((prev) =>
        prev.map((pr) =>
          pr.number === prNumber
            ? {
                ...pr,
                comments: merged,
                commentsCount: issueComments.length + reviewComments.length,
              }
            : pr
        )
      );
      return merged;
    } catch (err: any) {
      addGitLog(`Read PR comments error (#${prNumber}): ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message);
      }
      throw err;
    }
  };

  const handlePostPRComment = async (prNumber: number, body: string): Promise<GitHubComment> => {
    if (githubToken && selectedRepo && selectedRepo.htmlUrl !== '#') {
      try {
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        const created = await client.createIssueComment(owner, repoName, prNumber, body);
        setPullRequests((prev) =>
          prev.map((pr) =>
            pr.number === prNumber
              ? {
                  ...pr,
                  comments: [...(pr.comments || []), created],
                  commentsCount: (pr.commentsCount ?? 0) + 1,
                }
              : pr
          )
        );
        addGitLog(`Posted comment on PR #${prNumber}.`);
        return created;
      } catch (err: any) {
        addGitLog(`Post PR comment error (#${prNumber}): ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
        }
        throw err;
      }
    }

    const localComment: GitHubComment = {
      id: Date.now(),
      body,
      author: {
        login: githubUser?.login || 'developer',
        avatarUrl: githubUser?.avatarUrl,
      },
      createdAt: Date.now(),
      kind: 'issue_comment',
    };
    setPullRequests((prev) =>
      prev.map((pr) =>
        pr.number === prNumber
          ? {
              ...pr,
              comments: [...(pr.comments || []), localComment],
              commentsCount: (pr.commentsCount ?? 0) + 1,
            }
          : pr
      )
    );
    return localComment;
  };

  // Read Comments: Commits
  const handleFetchCommitComments = async (commitSha: string): Promise<GitHubComment[]> => {
    if (!githubToken || !selectedRepo || selectedRepo.htmlUrl === '#') {
      return commitCommentsMap[commitSha] || [];
    }
    try {
      const [owner, repoName] = selectedRepo.fullName.split('/');
      const client = new GitHubApiClient(githubToken);
      const list = await client.getCommitComments(owner, repoName, commitSha);
      setCommitCommentsMap((prev) => ({ ...prev, [commitSha]: list }));
      return list;
    } catch (err: any) {
      addGitLog(`Read commit comments error (${commitSha.substring(0, 7)}): ${err.message}`);
      if (isGitHubAuthError(err)) {
        handleGitHubAuthExpired(err.message);
      }
      throw err;
    }
  };

  const handlePostCommitComment = async (commitSha: string, body: string): Promise<GitHubComment> => {
    if (githubToken && selectedRepo && selectedRepo.htmlUrl !== '#') {
      try {
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        const created = await client.createCommitComment(owner, repoName, commitSha, body);
        setCommitCommentsMap((prev) => ({
          ...prev,
          [commitSha]: [...(prev[commitSha] || []), created],
        }));
        addGitLog(`Posted comment on commit ${commitSha.substring(0, 7)}.`);
        return created;
      } catch (err: any) {
        addGitLog(`Post commit comment error (${commitSha.substring(0, 7)}): ${err.message}`);
        if (isGitHubAuthError(err)) {
          handleGitHubAuthExpired(err.message);
        }
        throw err;
      }
    }

    const localComment: GitHubComment = {
      id: Date.now(),
      body,
      author: {
        login: githubUser?.login || 'developer',
        avatarUrl: githubUser?.avatarUrl,
      },
      createdAt: Date.now(),
      kind: 'commit_comment',
    };
    setCommitCommentsMap((prev) => ({
      ...prev,
      [commitSha]: [...(prev[commitSha] || []), localComment],
    }));
    return localComment;
  };

  // Execute Git Reset (--soft, --mixed, --hard) with optional remote force-push
  const handleGitReset = async (
    mode: 'soft' | 'mixed' | 'hard',
    count: number,
    forcePushRemote: boolean
  ) => {
    if (count <= 0) return;
    const targetCommitIndex = Math.min(count, Math.max(0, commits.length - 1));
    const targetCommit = commits[targetCommitIndex]; // The commit we are resetting TO
    const targetSha = targetCommit ? targetCommit.id : 'HEAD';

    addGitLog(`Executing: git reset --${mode} HEAD~${count}${forcePushRemote ? ' && git push origin HEAD --force' : ''}`);

    if (mode === 'soft' || mode === 'mixed') {
      if (githubToken && selectedRepo && targetCommit) {
        try {
          addGitLog(`Fetching commit tree summary for [${targetCommit.shortId}] to populate staged diffs...`);
          const [owner, repoName] = selectedRepo.fullName.split('/');
          const client = new GitHubApiClient(githubToken);

          const targetBlobs = await client.fetchCommitTreeSummary(owner, repoName, targetCommit.id);
          const targetBaseFiles: Record<string, VFile> = {};
          const pathsToFetchBlobs: string[] = [];

          for (const item of targetBlobs) {
            const currentFile = files[item.path];
            if (currentFile && currentFile.sha === item.sha) {
              // Same SHA: identical file between target commit and current workspace
              targetBaseFiles[item.path] = currentFile;
            } else {
              const ext = (item.path.split('.').pop() || '').toLowerCase();
              const isBinary = Boolean(currentFile?.isBinary || isBinaryExtension(ext));
              targetBaseFiles[item.path] = {
                path: item.path,
                name: item.path.split('/').pop() || item.path,
                content: currentFile?.content || '',
                isBinary,
                size: item.size || 0,
                lastModified: Date.now(),
                sha: item.sha,
                mode: item.mode,
              };
              if (!isBinary) {
                pathsToFetchBlobs.push(item.path);
              }
            }
          }

          // Fetch blobs for modified text files (limit to 30 for swift performance)
          const fetchSubset = pathsToFetchBlobs.slice(0, 30);
          await Promise.all(
            fetchSubset.map(async (p) => {
              try {
                const sha = targetBaseFiles[p]?.sha;
                if (sha) {
                  const text = await client.fetchBlobContent(owner, repoName, sha);
                  if (targetBaseFiles[p]) {
                    targetBaseFiles[p].content = text;
                  }
                }
              } catch {
                // Ignore blob read error
              }
            })
          );

          setBaseFiles(targetBaseFiles);
          setSoftResetTarget(targetCommit);
          addGitLog(`Target commit baseline [${targetCommit.shortId}] set. All workspace files preserved.`);
        } catch (err: any) {
          console.warn('Could not fetch commit tree summary:', err);
          setBaseFiles({});
          setSoftResetTarget(targetCommit);
          setIsCleanZipImport(true);
        }
      } else {
        setBaseFiles({});
        setSoftResetTarget(targetCommit || {
          id: `local-${Date.now()}`,
          shortId: `HEAD~${count}`,
          message: `Reset HEAD~${count}`,
          author: { name: githubUser?.name || 'Local User' },
          timestamp: Date.now(),
          branch: activeBranch,
          filesChanged: Object.keys(files).length,
        });
        setIsCleanZipImport(true);
      }
    }

    // Remote branch reset if requested and authenticated
    if (forcePushRemote && selectedRepo && githubToken && targetCommit) {
      try {
        addGitLog(`Force-pushing reset ref to GitHub (${selectedRepo.fullName}@${activeBranch})...`);
        const [owner, repoName] = selectedRepo.fullName.split('/');
        const client = new GitHubApiClient(githubToken);
        await client.resetBranch(owner, repoName, activeBranch, targetCommit.id, true);
        addGitLog(`Successfully updated remote ${activeBranch} ref to ${targetCommit.shortId} (force-push).`);
      } catch (err: any) {
        addGitLog(`Remote force-push failed: ${err.message}`);
        triggerAlert('Remote Reset Failed', `Failed to update remote branch on GitHub: ${err.message}`, 'error');
        throw err;
      }
    }

    // Adjust local commit history
    setCommits((prev) => prev.slice(count));

    if (mode === 'hard') {
      if (githubToken && selectedRepo && targetCommit) {
        try {
          addGitLog(`Restoring workspace tree from commit ${targetCommit.shortId}...`);
          const client = new GitHubApiClient(githubToken);
          await loadRemoteRepoTree(client, selectedRepo, targetCommit.id);
        } catch (e: any) {
          console.warn('Failed restoring tree from target commit:', e);
        }
      }
      setSoftResetTarget(null);
      addGitLog(`HEAD is now at [${targetCommit?.shortId || 'HEAD'}] ${targetCommit?.message || ''}`);
    } else if (mode === 'soft') {
      addGitLog(`Soft reset complete. Commits peeled back by ${count}. Your working directory and staged changes remain preserved.`);
    } else {
      addGitLog(`Mixed reset complete. HEAD moved back by ${count}. Changes remain in working tree.`);
    }

    triggerAlert(
      'Git Reset Executed',
      `Successfully performed git reset --${mode} HEAD~${count}${forcePushRemote ? ' (force-pushed to remote)' : ''}.`,
      'success'
    );
  };

  // Handle .ZIP Import directly in browser (CLEAN OVERWRITE)
  const handleUploadZip = async (file: File) => {
    try {
      cancelActiveRepoLoad(`Stopped repository load before importing archive "${file.name}".`);
      addGitLog(`Extracting archive "${file.name}" in browser...`);
      setZipTask({
        mode: 'import',
        title: `Extracting ${file.name}`,
        subtitle: 'Unpacking archive into your workspace...',
        progress: { loaded: 0, total: 1, percent: 4, currentFile: file.name },
      });
      const extracted = await extractZipInBrowser(file, (progress) => {
        setZipTask({
          mode: 'import',
          title: `Extracting ${file.name}`,
          subtitle: 'Unpacking archive into your workspace...',
          progress,
        });
      });
      const count = Object.keys(extracted).length;

      if (count === 0) {
        triggerAlert('Empty Archive', t.emptyArchiveAlert, 'warning');
        return;
      }

      // Completely remove all original files and replace with the imported zip
      setFiles(extracted);
      setBaseFiles({}); // Set base to empty so all zip files are staged
      setIsCleanZipImport(true); // Flag for clean commit overwrite on GitHub

      const defaultFile = extracted['index.html'] ? 'index.html' : Object.keys(extracted)[0];
      setOpenTabs([defaultFile]);
      setActiveFilePath(defaultFile);

      if (isMobile) {
        setMobileTab('editor');
      } else {
        setActivePanel('git');
      }

      setLogs((prev) => [
        ...prev,
        {
          id: Math.random().toString(),
          type: 'info',
          message: `Extracted ${count} files directly from "${file.name}". All previous files replaced. Ready to commit clean overwrite.`,
          timestamp: Date.now(),
        },
      ]);
      addGitLog(
        `Extracted ${count} files from "${file.name}". Replaced previous project files. Ready for clean overwrite commit.`
      );
    } catch (err: any) {
      console.error('Extraction error:', err);
      triggerAlert('Extraction Failed', `${t.extractFailed}: ${err.message}`, 'error');
    } finally {
      setZipTask(null);
    }
  };

  // Handle Individual / Multiple Files Import (NON-DESTRUCTIVE: DOES NOT REPLACE CODE)
  const handleImportFiles = (importedFiles: VFile[], targetDir: string) => {
    if (importedFiles.length === 0) return;

    setFiles((prev) => {
      const updated = { ...prev };
      for (const file of importedFiles) {
        updated[file.path] = file;
      }
      return updated;
    });

    // Auto-open first imported file in editor/inspector
    const firstFile = importedFiles[0];
    if (firstFile) {
      handleSelectFile(firstFile.path);
    }

    const dirLabel = targetDir ? `/${targetDir}` : '/ (root)';
    const fileNames = importedFiles.map((f) => f.name).join(', ');
    addGitLog(`Imported ${importedFiles.length} file(s) into ${dirLabel}: ${fileNames}`);
    setLogs((prev) => [
      ...prev,
      {
        id: Math.random().toString(),
        type: 'info',
        message: `Imported ${importedFiles.length} file(s) into ${dirLabel}: ${fileNames}. Existing code preserved.`,
        timestamp: Date.now(),
      },
    ]);
    triggerAlert(
      'Files Imported',
      `Successfully added ${importedFiles.length} file(s) into ${dirLabel}. Existing workspace code remains untouched.`,
      'success'
    );
  };

  // Handle .ZIP Export
  const handleExportZip = async () => {
    const fileCount = Object.keys(files).length;
    try {
      addGitLog('Packaging current workspace into .zip archive...');
      setZipTask({
        mode: 'export',
        title: 'Packaging ZIP Archive',
        subtitle: `Compressing ${fileCount} workspace files...`,
        progress: { loaded: 0, total: fileCount || 1, percent: 4 },
      });
      const blob = await packageZipFromFiles(files, (progress) => {
        setZipTask({
          mode: 'export',
          title: 'Packaging ZIP Archive',
          subtitle: `Compressing ${fileCount} workspace files...`,
          progress,
        });
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${selectedRepo?.name || 'zipstudio-project'}-${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addGitLog(`Exported .zip archive: ${a.download}`);
    } catch (err: any) {
      triggerAlert('Export Failed', `${t.exportFailed}: ${err.message}`, 'error');
    } finally {
      setZipTask(null);
    }
  };

  // File Operations
  const handleSelectFile = (path: string) => {
    if (!openTabs.includes(path)) {
      setOpenTabs((prev) => [...prev, path]);
    }
    setActiveFilePath(path);
    setEditorDiffMode(false);
    if (isMobile) {
      setMobileTab('editor');
    }
  };

  const handleOpenDiffFile = (path: string) => {
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setActiveFilePath(path);
    setEditorDiffMode(true);
    if (isMobile) {
      setMobileTab('editor');
    } else if (viewMode === 'preview') {
      setViewMode('split');
    }
  };

  const handleRevertFile = (path: string) => {
    const baseline = baseFiles[path];
    if (baseline) {
      setFiles((prev) => ({
        ...prev,
        [path]: {
          ...baseline,
          lastModified: Date.now(),
        },
      }));
    } else {
      setFiles((prev) => {
        const updated = { ...prev };
        delete updated[path];
        return updated;
      });
      setOpenTabs((prev) => {
        const nextTabs = prev.filter((tPath) => tPath !== path);
        if (activeFilePath === path) {
          setActiveFilePath(nextTabs[nextTabs.length - 1] || '');
        }
        return nextTabs;
      });
    }
    if (activeFilePath === path) {
      setEditorDiffMode(false);
    }
    addGitLog(`Reverted changes in "${path}" to baseline.`);
  };

  const handleApplyFilesFromTerminal = useCallback(
    (nextFiles: Record<string, VFile>, meta?: { deletedPaths?: string[]; openedFile?: string }) => {
      setFiles(nextFiles);
      const deletedSet = new Set(meta?.deletedPaths || []);

      setOpenTabs((prev) => {
        const filtered = prev.filter((p) => nextFiles[p] && !deletedSet.has(p));
        if (meta?.openedFile && nextFiles[meta.openedFile] && !filtered.includes(meta.openedFile)) {
          filtered.push(meta.openedFile);
        }
        return filtered;
      });

      if (meta?.openedFile && nextFiles[meta.openedFile]) {
        setActiveFilePath(meta.openedFile);
        if (isMobile) {
          setMobileTab('editor');
        }
      } else {
        setActiveFilePath((curr) => {
          if (curr && nextFiles[curr] && !deletedSet.has(curr)) return curr;
          return Object.keys(nextFiles)[0] || '';
        });
      }
    },
    [isMobile]
  );

  const handleCloseTab = (path: string) => {
    const nextTabs = openTabs.filter((tab) => tab !== path);
    setOpenTabs(nextTabs);
    if (activeFilePath === path) {
      setActiveFilePath(nextTabs[nextTabs.length - 1] || '');
    }
  };

  const handleUpdateContent = (path: string, newContent: string) => {
    setFiles((prev) => {
      const file = prev[path];
      if (!file) return prev;
      return {
        ...prev,
        [path]: {
          ...file,
          content: newContent,
          lastModified: Date.now(),
        },
      };
    });
  };

  const handleCreateFile = (path: string) => {
    const normalized = normalizePath(path);
    if (files[normalized]) {
      triggerAlert('File Already Exists', t.fileAlreadyExists, 'warning');
      return;
    }
    const newFile: VFile = {
      path: normalized,
      name: getFileName(normalized),
      content: '',
      isBinary: false,
      size: 0,
      lastModified: Date.now(),
    };
    setFiles((prev) => ({ ...prev, [normalized]: newFile }));
    handleSelectFile(normalized);
    addGitLog(`Created new file: ${normalized}`);
  };

  const handleCreateFolder = (path: string) => {
    const normalized = normalizePath(path);
    const placeholder = `${normalized}/.gitkeep`;
    handleCreateFile(placeholder);
  };

  const handleDeleteNode = (path: string) => {
    setFiles((prev) => {
      const updated = { ...prev };
      for (const k of Object.keys(updated)) {
        if (k === path || k.startsWith(`${path}/`)) {
          delete updated[k];
        }
      }
      return updated;
    });
    setOpenTabs((prev) => prev.filter((p) => p !== path && !p.startsWith(`${path}/`)));
    if (activeFilePath === path || activeFilePath.startsWith(`${path}/`)) {
      setActiveFilePath(openTabs[0] || '');
    }
    addGitLog(`Deleted: ${path}`);
  };

  const handleCleanBuild = () => {
    let purgedCount = 0;
    setFiles((prev) => {
      const updated = { ...prev };
      for (const k of Object.keys(updated)) {
        if (
          k.startsWith('build/') ||
          k.includes('/build/') ||
          k.startsWith('.gradle/') ||
          k.includes('/.gradle/') ||
          k.startsWith('.kotlin/') ||
          k.includes('/.kotlin/') ||
          k.endsWith('.class')
        ) {
          delete updated[k];
          purgedCount++;
        }
      }
      return updated;
    });
    addGitLog(`Gradle clean completed: purged build directory and caches (${purgedCount} generated artifacts removed).`);
  };

  const handleRenameNode = (oldPath: string, newPath: string) => {
    const normOld = normalizePath(oldPath);
    const normNew = normalizePath(newPath);
    if (!normNew || normOld === normNew) return;

    if (files[normNew]) {
      triggerAlert('File Already Exists', t.fileAlreadyExists, 'warning');
      return;
    }

    setFiles((prev) => {
      const updated = { ...prev };
      if (updated[normOld]) {
        const file = updated[normOld];
        delete updated[normOld];
        updated[normNew] = {
          ...file,
          path: normNew,
          name: getFileName(normNew),
          lastModified: Date.now(),
        };
      } else {
        const prefix = `${normOld}/`;
        for (const [key, file] of Object.entries(updated)) {
          if (key.startsWith(prefix)) {
            const suffix = key.slice(prefix.length);
            const renamedKey = `${normNew}/${suffix}`;
            delete updated[key];
            updated[renamedKey] = {
              ...file,
              path: renamedKey,
              name: getFileName(renamedKey),
              lastModified: Date.now(),
            };
          }
        }
      }
      return updated;
    });

    setOpenTabs((prev) =>
      prev.map((tab) => {
        if (tab === normOld) return normNew;
        if (tab.startsWith(`${normOld}/`)) {
          return `${normNew}/${tab.slice(normOld.length + 1)}`;
        }
        return tab;
      })
    );

    setActiveFilePath((curr) => {
      if (curr === normOld) return normNew;
      if (curr.startsWith(`${normOld}/`)) {
        return `${normNew}/${curr.slice(normOld.length + 1)}`;
      }
      return curr;
    });

    addGitLog(`Renamed "${normOld}" to "${normNew}".`);
  };

  // Search in Code Handlers
  const handleSelectSearchResult = (filePath: string, lineNumber: number) => {
    handleSelectFile(filePath);
    setTargetSearchLine(lineNumber);
    if (isMobile) {
      setMobileTab('editor');
    }
  };

  const handleReplaceAllInCode = (
    searchQuery: string,
    replaceQuery: string,
    caseSensitive: boolean,
    isRegex: boolean
  ) => {
    let regex: RegExp;
    try {
      const pattern = isRegex ? searchQuery : searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      regex = new RegExp(pattern, caseSensitive ? 'g' : 'gi');
    } catch {
      triggerAlert('Invalid Search Pattern', t.invalidRegex, 'error');
      return;
    }

    let totalReplaced = 0;
    const updatedFiles = { ...files };

    for (const [path, file] of Object.entries(updatedFiles)) {
      if (!file || typeof file.content !== 'string' || file.isBinary) continue;
      if (file.content.startsWith('data:')) continue;
      const ext = getFileExtension(path);
      if (isBinaryExtension(ext)) continue;
      if (file.content.length > 5 * 1024 * 1024) continue;

      try {
        const matches = file.content.match(regex);
        if (matches && matches.length > 0) {
          totalReplaced += matches.length;
          updatedFiles[path] = {
            ...file,
            content: file.content.replace(regex, replaceQuery),
            lastModified: Date.now(),
          };
        }
      } catch (err) {
        console.warn(`[ReplaceAll] Failed to replace in ${path}:`, err);
      }
    }

    setFiles(updatedFiles);
    addGitLog(`Search & Replace: replaced ${totalReplaced} occurrences in code.`);
    setLogs((prev) => [
      ...prev,
      {
        id: Math.random().toString(),
        type: 'info',
        message: `Search & Replace: replaced ${totalReplaced} occurrences of "${searchQuery}" with "${replaceQuery}".`,
        timestamp: Date.now(),
      },
    ]);
  };

  // Preview console messages
  const handlePreviewConsole = (type: 'log' | 'warn' | 'error' | 'info', message: string) => {
    setLogs((prev) => [
      ...prev,
      {
        id: Math.random().toString(),
        type,
        message,
        timestamp: Date.now(),
      },
    ]);
  };

  const tree = useMemo(() => buildFileTree(files), [files]);

  // Session Recovery Modal component (shared desktop/mobile)
  const sessionRecoveryModal = (
    <AnimatedSessionRecoveryModal
      pendingSession={pendingSession}
      backupBeforeRestore={backupBeforeRestore}
      onBackupChange={setBackupBeforeRestore}
      onRestore={handleRestoreSession}
      onDiscard={handleDiscardSession}
      t={t}
    />
  );

  // In-UI Alert & Notification Dialog (Material 3 Expressive, replacing external browser alert)
  const inUiAlertModal = (
    <AnimatedInUiAlertModal
      alert={inUiAlert}
      onClose={() => setInUiAlert(null)}
      t={t}
    />
  );

  // Full-Screen Drag and Drop Overlay
  const dragOverlay = isDragOver ? (
    <div className="fixed inset-0 z-50 pointer-events-none bg-[var(--md-sys-color-scrim)]/75 backdrop-blur-md flex flex-col items-center justify-center p-6 m3-dialog-smooth select-none">
      <div className="rounded-[28px] bg-[var(--md-sys-color-surface-container-high)]/95 border-2 border-dashed border-[var(--md-sys-color-primary)] px-8 py-7 flex flex-col items-center shadow-2xl max-w-sm text-center">
        <M3MorphLoader size={76} contained tone="primary" label="Drop files to import" className="mb-4" />
        <h2 className="text-lg font-bold mb-1.5 text-[var(--md-sys-color-on-surface)]">{t.dragFolderNotice}</h2>
        <p className="text-xs text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
          {t.clearWorkspaceDesc}
        </p>
      </div>
    </div>
  ) : null;

  // Shared top-bar background progress computation
  const headerProgressActive = isLoadingRepo || Boolean(zipTask) || Boolean(commitPushTask);
  const headerProgressValue = zipTask
    ? zipTask.progress.percent
    : commitPushTask && commitPushTask.total > 0 && commitPushTask.phase !== 'preparing'
    ? Math.round((commitPushTask.uploaded / commitPushTask.total) * 100)
    : repoLoadProgress && repoLoadProgress.total > 0
    ? Math.round((repoLoadProgress.loaded / repoLoadProgress.total) * 100)
    : undefined;

  // Shared ZIP Import/Export Determinate Overlay
  const zipOverlay = zipTask ? (
    <M3LoadingOverlay
      visible
      title={zipTask.title}
      subtitle={zipTask.subtitle}
      progress={zipTask.progress.percent}
      currentItem={zipTask.progress.currentFile}
      countLabel={
        zipTask.progress.total > 0
          ? `${zipTask.progress.loaded} / ${zipTask.progress.total}`
          : undefined
      }
    />
  ) : null;

  // Multi-file Commit & Push Progress Overlay (appears for larger pushes or rate-limit pauses)
  const showCommitOverlay = Boolean(
    commitPushTask &&
      (commitPushTask.phase === 'rate_limit' ||
        (commitPushTask.phase === 'uploading' && commitPushTask.total > 3) ||
        (isCleanZipImport && commitPushTask.total > 3))
  );
  const commitOverlay = showCommitOverlay && commitPushTask ? (
    <M3LoadingOverlay
      visible
      fullScreen
      title={
        commitPushTask.phase === 'rate_limit'
          ? 'Pausing for GitHub Rate Limit'
          : commitPushTask.phase === 'finalizing'
          ? 'Finalizing Commit on GitHub'
          : 'Pushing Files to GitHub'
      }
      subtitle={
        commitPushTask.detail ||
        (commitPushTask.reusedCount > 0
          ? `Uploading new files slowly to prevent rate limits (${commitPushTask.reusedCount} unchanged skipped)`
          : 'Uploading files cleanly to prevent GitHub secondary rate limits')
      }
      progress={
        commitPushTask.phase === 'finalizing'
          ? 99
          : commitPushTask.total > 0 && commitPushTask.phase !== 'preparing'
          ? Math.round((commitPushTask.uploaded / commitPushTask.total) * 100)
          : undefined
      }
      currentItem={commitPushTask.currentFile}
      countLabel={
        commitPushTask.total > 0
          ? `${commitPushTask.uploaded} / ${commitPushTask.total}`
          : undefined
      }
      cancelLabel={t.cancel}
      onCancel={() => commitPushAbortRef.current?.abort()}
    />
  ) : null;

  // Brief non-blocking expressive startup reveal
  const bootSplash = isBooting ? (
    <div
      className={`fixed inset-0 z-[70] flex flex-col items-center justify-center bg-[var(--md-sys-color-surface-dim)] transition-opacity duration-300 pointer-events-none ${
        bootFading ? 'opacity-0' : 'opacity-100'
      }`}
      aria-hidden={bootFading}
    >
      <div className="flex flex-col items-center gap-4 px-6">
        <M3MorphLoader size={80} contained tone="primary" label="Loading ZipStudio" />
        <div className="text-center">
          <p className="text-base font-bold tracking-tight text-[var(--md-sys-color-on-surface)]">
            {t.appName}
          </p>
          <p className="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
            Preparing your workspace…
          </p>
        </div>
        <div className="w-52">
          <M3WavyLinearProgress label="Initializing workspace" height={14} />
        </div>
      </div>
    </div>
  ) : null;

  // -----------------------------------------------------------------
  // DEDICATED MOBILE USER INTERFACE
  // -----------------------------------------------------------------
  if (isMobile) {
    return (
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="fixed inset-0 w-full h-[100dvh] max-h-[100dvh] flex flex-col bg-[var(--md-sys-color-surface-dim)] text-[var(--md-sys-color-on-surface)] overflow-hidden select-none"
      >
        {/* Mobile Top App Bar */}
        <header className="relative h-13 px-3 m3-surface-bar flex items-center justify-between shrink-0 gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="w-7 h-7 rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
              <M3Icon name="folder_zip" size={17} />
            </div>
            <span className="font-bold text-xs tracking-tight text-[var(--md-sys-color-on-surface)] shrink-0">
              {t.appName}
            </span>
            <span className="text-[var(--md-sys-color-outline-variant)] shrink-0">/</span>
            {selectedRepo &&
            !selectedRepo.fullName.startsWith('workspace/') &&
            ((selectedRepo.htmlUrl && selectedRepo.htmlUrl !== '#') || selectedRepo.fullName.includes('/')) ? (
              <a
                href={
                  selectedRepo.htmlUrl && selectedRepo.htmlUrl !== '#'
                    ? selectedRepo.htmlUrl
                    : `https://github.com/${selectedRepo.fullName}`
                }
                target="_blank"
                rel="noopener noreferrer"
                title={`Open ${selectedRepo.fullName} on GitHub`}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-primary)] hover:underline truncate min-w-0 transition-colors"
              >
                <span className="truncate">{selectedRepo.name}</span>
                <M3Icon name="open_in_new" size={11} className="shrink-0 opacity-75" />
              </a>
            ) : (
              <span className="text-[11px] font-mono text-[var(--md-sys-color-on-surface-variant)] truncate min-w-0">
                {selectedRepo?.name || 'repo'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Settings Screen Trigger Button */}
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="m3-icon-morph-btn w-8 h-8 bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface)] flex items-center justify-center cursor-pointer"
              title={t.settingsLabel}
              aria-label={t.settingsLabel}
            >
              <M3Icon name="settings" size={17} className="text-[var(--md-sys-color-primary)]" />
            </button>

            {/* Live Collab Trigger Button */}
            <button
              type="button"
              onClick={() => setIsCollabModalOpen(true)}
              className="m3-morph-btn h-8 px-2.5 bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[11px] text-[var(--md-sys-color-on-surface)] flex items-center gap-1 cursor-pointer"
              title={t.liveCollaboration}
              aria-label={t.liveCollaboration}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${collabConnected ? 'bg-[#3ddc84] animate-pulse' : 'bg-[var(--md-sys-color-error)]'}`} />
              <M3Icon name="group" size={14} className="text-[var(--md-sys-color-primary)]" />
              {collabPeers.length > 0 && (
                <span className="font-mono text-[10px] font-bold text-[var(--md-sys-color-primary)]">
                  +{collabPeers.length}
                </span>
              )}
            </button>

            {/* Quick Commit Button */}
            <button
              type="button"
              onClick={() => setMobileTab('git')}
              className="m3-morph-btn h-8 px-3 bg-[var(--md-sys-color-primary)] hover:opacity-90 text-[var(--md-sys-color-on-primary)] text-[11px] font-semibold flex items-center gap-1 cursor-pointer shadow-xs"
            >
              <M3Icon name="cloud_upload" size={14} />
              <span>{t.commit}</span>
            </button>
          </div>

          {headerProgressActive && (
            <div className="absolute bottom-0 inset-x-0 pointer-events-none">
              <M3LinearProgress
                value={headerProgressValue}
                label={zipTask ? zipTask.title : 'Loading repository files'}
              />
            </div>
          )}
        </header>

        {/* Mobile Main Body View (Instant Tab Switching via Preserved Mounting) */}
        <main className="flex-1 min-h-0 overflow-hidden relative flex flex-col">
          <div className={`flex-1 w-full h-full overflow-y-auto flex flex-col ${mobileTab === 'files' ? '' : 'hidden'}`}>
            <Sidebar
              tree={tree}
              activeFilePath={activeFilePath}
              files={files}
              isLoadingRepo={isLoadingRepo}
              t={t}
              onSelectFile={handleSelectFile}
              onUploadZip={handleUploadZip}
              onImportFiles={handleImportFiles}
              onExportZip={handleExportZip}
              onCreateFile={handleCreateFile}
              onCreateFolder={handleCreateFolder}
              onDeleteNode={handleDeleteNode}
              onRenameNode={handleRenameNode}
            />
          </div>

          <div className={`flex-1 w-full h-full overflow-hidden flex flex-col ${mobileTab === 'editor' ? '' : 'hidden'}`}>
            <Editor
              openTabs={openTabs}
              activeFilePath={activeFilePath}
              files={files}
              baseFiles={baseFiles}
              diffMode={editorDiffMode}
              onToggleDiffMode={setEditorDiffMode}
              onRevertFile={handleRevertFile}
              t={t}
              currentLang={currentLang}
              settings={settings}
              onSelectTab={setActiveFilePath}
              onCloseTab={handleCloseTab}
              onUpdateContent={handleUpdateContent}
              onSaveFile={() => addGitLog(`Saved file: ${activeFilePath}`)}
              onFindInFiles={() => setMobileTab('search')}
              targetLine={targetSearchLine}
            />
          </div>

          <div className={`flex-1 w-full h-full overflow-hidden flex flex-col ${mobileTab === 'preview' ? '' : 'hidden'}`}>
            <Preview
              files={files}
              activeFile={files[activeFilePath] || null}
              activeFilePath={activeFilePath}
              t={t}
              onConsoleMessage={handlePreviewConsole}
            />
          </div>

          <div className={`flex-1 w-full h-full overflow-hidden flex flex-col ${mobileTab === 'search' ? '' : 'hidden'}`}>
            <SearchPanel
              files={files}
              t={t}
              onSelectResult={handleSelectSearchResult}
              onReplaceAll={handleReplaceAllInCode}
              onClose={() => setMobileTab('editor')}
            />
          </div>

          <div className={`flex-1 w-full h-full overflow-hidden flex flex-col ${mobileTab === 'git' ? '' : 'hidden'}`}>
              <GitHubPanel
                isAuthenticated={isAuthenticated}
                authSessionExpired={authSessionExpired}
                user={githubUser}
                repos={repos}
                selectedRepo={selectedRepo}
                branches={branches}
                activeBranch={activeBranch}
                diffs={diffs}
                commits={commits}
                pullRequests={pullRequests}
                issues={issues}
                commitCommentsMap={commitCommentsMap}
                oauthConfigured={oauthConfigured}
                callbackUrl={callbackUrl}
                t={t}
                isCleanZipImport={isCleanZipImport}
                isLoadingRepo={isLoadingRepo}
                repoLoadProgress={repoLoadProgress}
                onConnectOAuth={handleConnectOAuth}
                onConnectToken={(token) => handleConnectToken(token)}
                onOpenAuthRecovery={() => setAuthRecoveryModalOpen(true)}
                onDisconnect={handleDisconnect}
                onSelectRepo={handleSelectRepo}
                onLoadRepoFiles={handleLoadRepoFilesExplicit}
                onCancelRepoLoad={() => cancelActiveRepoLoad('Cancelled repository asset download.')}
                onCreateRepo={handleCreateRepo}
                onToggleRepoVisibility={handleToggleRepoVisibility}
                onSwitchBranch={handleSwitchBranch}
                onCreateBranch={handleCreateBranch}
                onCommitAndPush={handleCommitAndPush}
                onRefreshCommits={handleRefreshCommits}
                onCreatePullRequest={handleCreatePullRequest}
                onSubmitPRReview={handleSubmitPRReview}
                onRefreshIssues={handleRefreshIssues}
                onCreateIssue={handleCreateIssue}
                onToggleIssueState={handleToggleIssueState}
                onFetchIssueComments={handleFetchIssueComments}
                onPostIssueComment={handlePostIssueComment}
                onFetchPRComments={handleFetchPRComments}
                onPostPRComment={handlePostPRComment}
                onFetchCommitComments={handleFetchCommitComments}
                onPostCommitComment={handlePostCommitComment}
                onGitReset={handleGitReset}
                softResetTarget={softResetTarget}
                onClearSoftReset={() => setSoftResetTarget(null)}
                onOpenFileDiff={handleOpenDiffFile}
                onRevertFile={handleRevertFile}
              />
          </div>

          <div className={`flex-1 w-full h-full overflow-hidden flex flex-col ${mobileTab === 'terminal' ? '' : 'hidden'}`}>
            <Terminal
              files={files}
              baseFiles={baseFiles}
              diffs={diffs}
              selectedRepo={selectedRepo}
              gitUser={githubUser}
              logs={logs}
              gitLogs={gitLogs}
              activeBranch={activeBranch}
              branches={branches}
              commits={commits}
              onClearLogs={() => setLogs([])}
              onClearGitLogs={() => setGitLogs([])}
              onClose={() => setMobileTab('editor')}
              onGitReset={handleGitReset}
              onCommit={handleCommitAndPush}
              onDeleteFile={handleDeleteNode}
              onCleanBuild={handleCleanBuild}
              onApplyFilesFromTerminal={handleApplyFilesFromTerminal}
              onOpenFile={handleSelectFile}
              onSwitchBranch={handleSwitchBranch}
              onCreateBranch={handleCreateBranch}
              onDeleteBranch={handleDeleteBranch}
              diffsCount={diffs.length}
              softResetTarget={softResetTarget}
              t={t}
              isMobile={true}
            />
          </div>
        </main>

        {/* Mobile M3 Expressive Navigation Bar */}
        <nav
          aria-label="Primary navigation"
          className="m3-surface-bar border-b-0 border-t border-[var(--md-sys-color-outline-variant)]/70 flex items-center justify-around shrink-0 px-1 z-30 shadow-lg"
          style={{
            height: 'calc(4rem + env(safe-area-inset-bottom, 0px))',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          {(
            [
              { id: 'files', icon: 'folder_zip', label: t.explorer, ariaLabel: t.explorer },
              { id: 'editor', icon: 'code', label: t.editor, ariaLabel: t.editor },
              { id: 'preview', icon: 'visibility', label: t.preview, ariaLabel: t.preview },
              { id: 'search', icon: 'search', label: 'Search', ariaLabel: t.search },
              { id: 'git', icon: 'sync', label: 'Git', ariaLabel: t.sourceControl, badge: diffs.length },
              { id: 'terminal', icon: 'terminal', label: t.terminal, ariaLabel: t.terminal },
            ] as const
          ).map((item) => {
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.ariaLabel}
                aria-current={active ? 'page' : undefined}
                onClick={() => setMobileTab(item.id)}
                className="flex flex-col items-center justify-center flex-1 min-w-0 h-full py-1 cursor-pointer group"
              >
                <span
                  className={`relative px-3 py-0.5 rounded-full flex items-center justify-center transition-all duration-200 ${
                    active
                      ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] m3-nav-pill'
                      : 'text-[var(--md-sys-color-on-surface-variant)] group-hover:bg-[var(--md-sys-color-surface-container-highest)]/60'
                  }`}
                >
                  <M3Icon name={item.icon} size={19} />
                  {'badge' in item && item.badge > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold text-[9px] flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span
                  className={`text-[10px] mt-0.5 truncate max-w-full px-0.5 leading-tight ${
                    active
                      ? 'text-[var(--md-sys-color-on-surface)] font-semibold'
                      : 'text-[var(--md-sys-color-on-surface-variant)] font-medium'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {sessionRecoveryModal}
        {inUiAlertModal}

        <AnimatedTokenRecoveryModal
          isOpen={authRecoveryModalOpen}
          pendingCommitMessage={pendingCommitMessageAfterReauth}
          onClose={() => {
            setAuthRecoveryModalOpen(false);
            setPendingCommitMessageAfterReauth(null);
          }}
          onReconnect={async (newToken, retryPendingCommit) => {
            const clean = sanitizeGitHubToken(newToken);
            await handleConnectToken(clean, { preserveWorkspace: true });
            setAuthRecoveryModalOpen(false);
            if (retryPendingCommit && pendingCommitMessageAfterReauth) {
              const msgToPush = pendingCommitMessageAfterReauth;
              setPendingCommitMessageAfterReauth(null);
              await handleCommitAndPush(msgToPush, clean);
            } else {
              setPendingCommitMessageAfterReauth(null);
            }
          }}
          t={t}
        />

        {/* Live Real-Time Collaboration Modal */}
        <CollabModal
          isOpen={isCollabModalOpen}
          onClose={() => setIsCollabModalOpen(false)}
          t={t}
        />

        {/* Settings Modal */}
        <SettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          settings={settings}
          onUpdateSettings={(newSettings) => setSettings((prev) => ({ ...prev, ...newSettings }))}
          onResetWorkspace={handleResetWorkspace}
          currentLang={currentLang}
          onLanguageChange={handleLanguageChange}
          fileCount={Object.keys(files).length}
          t={t}
          selectedRepo={selectedRepo}
          activeBranch={activeBranch}
          isAuthenticated={isAuthenticated}
          onCreateRepo={handleCreateRepo}
        />

        {dragOverlay}
        {zipOverlay}
        {commitOverlay}
        {bootSplash}
      </div>
    );
  }

  // -----------------------------------------------------------------
  // DESKTOP FULL-FEATURED IDE
  // -----------------------------------------------------------------
  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="h-screen w-screen flex flex-col bg-[var(--md-sys-color-surface-dim)] text-[var(--md-sys-color-on-surface)] overflow-hidden select-none"
    >
      {/* Top M3 Expressive App Bar */}
      <header className="relative h-11 px-3 m3-surface-bar flex items-center justify-between shrink-0 text-xs gap-3">
        {/* Left: Branding & Breadcrumb */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 font-bold tracking-tight text-[var(--md-sys-color-on-surface)] shrink-0">
            <div className="w-7 h-7 rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center">
              <M3Icon name="folder_zip" size={17} />
            </div>
            <span className="text-[13px]">{t.appName}</span>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 text-[var(--md-sys-color-on-surface-variant)] min-w-0">
            <span className="text-[var(--md-sys-color-outline-variant)]">/</span>
            {selectedRepo &&
            !selectedRepo.fullName.startsWith('workspace/') &&
            ((selectedRepo.htmlUrl && selectedRepo.htmlUrl !== '#') || selectedRepo.fullName.includes('/')) ? (
              <a
                href={
                  selectedRepo.htmlUrl && selectedRepo.htmlUrl !== '#'
                    ? selectedRepo.htmlUrl
                    : `https://github.com/${selectedRepo.fullName}`
                }
                target="_blank"
                rel="noopener noreferrer"
                title={`Open ${selectedRepo.fullName} on GitHub`}
                className="inline-flex items-center gap-1 text-[var(--md-sys-color-on-surface)] hover:text-[var(--md-sys-color-primary)] hover:underline font-mono font-medium truncate max-w-[200px] transition-colors"
              >
                <span className="truncate">{selectedRepo.name}</span>
                <M3Icon name="open_in_new" size={12} className="shrink-0 opacity-75" />
              </a>
            ) : (
              <span className="text-[var(--md-sys-color-on-surface)] font-mono font-medium truncate max-w-[180px]">
                {selectedRepo?.name || 'local-workspace'}
              </span>
            )}
            <span className="text-[var(--md-sys-color-outline-variant)]">/</span>
            <span className="text-[var(--md-sys-color-on-secondary-container)] font-mono text-[11px] bg-[var(--md-sys-color-secondary-container)] px-2 py-0.5 rounded-full font-semibold shrink-0">
              {activeBranch}
            </span>
          </div>
        </div>

        {/* Center: Expressive Pill Segmented View Mode Toggles */}
        <div
          role="group"
          aria-label="Editor layout mode"
          className="flex items-center bg-[var(--md-sys-color-surface-container-low)] rounded-full p-0.5 border border-[var(--md-sys-color-outline-variant)]/70 shrink-0"
        >
          {(
            [
              { id: 'code', icon: 'code', label: t.code, title: t.codeOnly },
              { id: 'split', icon: 'vertical_split', label: t.splitView, title: t.splitEditorPreview },
              { id: 'preview', icon: 'visibility', label: t.preview, title: t.previewOnly },
            ] as const
          ).map((mode) => {
            const active = viewMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                title={mode.title}
                aria-pressed={active}
                onClick={() => setViewMode(mode.id)}
                className={`px-3 py-1 rounded-full text-[11px] font-medium flex items-center gap-1.5 transition-all duration-200 cursor-pointer ${
                  active
                    ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold shadow-xs'
                    : 'text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]'
                }`}
              >
                <M3Icon name={mode.icon} size={14} />
                <span>{mode.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right: Actions & Account Status */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Live Real-Time Collaboration Button */}
          <button
            type="button"
            onClick={() => setIsCollabModalOpen(true)}
            className="h-8 px-3 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] border border-[var(--md-sys-color-outline-variant)]/70 text-xs text-[var(--md-sys-color-on-surface)] flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            title={t.liveCollaboration}
          >
            <span className={`w-2 h-2 rounded-full ${collabConnected ? 'bg-[#3ddc84] animate-pulse' : 'bg-[var(--md-sys-color-error)]'}`} />
            <M3Icon name="group" size={15} className="text-[var(--md-sys-color-primary)]" />
            <span className="font-medium hidden md:inline">{t.collabTab}</span>
            {collabPeers.length > 0 && (
              <span className="px-1.5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-mono text-[10px] font-bold">
                +{collabPeers.length}
              </span>
            )}
          </button>

          {/* Settings Button */}
          <button
            type="button"
            title={t.settingsLabel}
            onClick={() => setIsSettingsOpen(true)}
            className="h-8 px-2.5 rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] transition-colors cursor-pointer flex items-center gap-1.5 text-[11px] font-medium text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
          >
            <M3Icon name="settings" size={16} />
            <span className="hidden lg:inline">{t.settingsLabel}</span>
          </button>

          {/* Terminal Toggle Button */}
          <button
            type="button"
            title={showTerminal ? t.hideTerminal : t.showTerminal}
            aria-pressed={showTerminal}
            onClick={() => setShowTerminal(!showTerminal)}
            className={`h-8 px-2.5 rounded-full transition-colors cursor-pointer flex items-center gap-1.5 text-[11px] font-medium ${
              showTerminal
                ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container-highest)] hover:text-[var(--md-sys-color-on-surface)]'
            }`}
          >
            <M3Icon name="terminal" size={16} />
            <span className="hidden lg:inline">{t.terminal}</span>
          </button>

          {/* GitHub Connection Badge */}
          {isAuthenticated ? (
            <div className="h-8 flex items-center gap-1.5 px-3 rounded-full bg-[var(--md-sys-color-primary-container)]/60 border border-[var(--md-sys-color-primary)]/30 text-[11px] font-medium text-[var(--md-sys-color-on-primary-container)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#3ddc84]" />
              <span className="font-mono">@{githubUser?.login}</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setActivePanel('git')}
              className="h-8 flex items-center gap-1.5 px-3 rounded-full bg-[var(--md-sys-color-primary)] hover:opacity-90 text-[11px] font-semibold text-[var(--md-sys-color-on-primary)] cursor-pointer transition-all active:scale-95 shadow-xs"
            >
              <M3Icon name="account_circle" size={15} />
              <span>{t.connectGitHub}</span>
            </button>
          )}
        </div>

        {/* Continuous bottom-edge progress strip during active repo/ZIP loads */}
        {headerProgressActive && (
          <div className="absolute bottom-0 inset-x-0 pointer-events-none">
            <M3LinearProgress
              value={headerProgressValue}
              label={zipTask ? zipTask.title : 'Loading repository files'}
            />
          </div>
        )}
      </header>

      {/* Main IDE Body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left M3 Expressive Navigation Rail */}
        <nav
          aria-label="Workspace tools"
          className="w-14 m3-surface-rail flex flex-col items-center py-3 gap-1.5 shrink-0 select-none"
        >
          {(
            [
              { id: 'explorer', icon: 'folder_zip', label: t.explorer },
              { id: 'search', icon: 'search', label: t.search },
              { id: 'git', icon: 'sync', label: t.sourceControl, badge: diffs.length },
            ] as const
          ).map((item) => {
            const active = activePanel === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-pressed={active}
                title={item.label}
                onClick={() => setActivePanel(active ? null : item.id)}
                className="relative w-12 h-10 flex items-center justify-center cursor-pointer group"
              >
                <span
                  className={`w-11 h-8 rounded-full flex items-center justify-center transition-all duration-200 ${
                    active
                      ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] m3-nav-pill'
                      : 'text-[var(--md-sys-color-on-surface-variant)] group-hover:bg-[var(--md-sys-color-surface-container-highest)]/70 group-hover:text-[var(--md-sys-color-on-surface)]'
                  }`}
                >
                  <M3Icon name={item.icon} size={21} />
                </span>
                {'badge' in item && item.badge > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold text-[9px] flex items-center justify-center shadow-xs">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          {/* Settings Button at bottom of Navigation Rail */}
          <div className="mt-auto flex flex-col items-center gap-1 mb-1">
            <button
              type="button"
              aria-label={t.settingsLabel}
              title={t.settingsLabel}
              onClick={() => setIsSettingsOpen(true)}
              className="w-11 h-9 rounded-full flex items-center justify-center text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-primary)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70 transition-colors cursor-pointer"
            >
              <M3Icon name="settings" size={21} />
            </button>
          </div>
        </nav>

        {/* Collapsible & Mouse Resizable Sidebar Content Area */}
        {activePanel && (
          <div
            style={{ width: `${sidebarWidth}px` }}
            className="h-full relative shrink-0 flex flex-col overflow-hidden select-none bg-[var(--md-sys-color-surface-container-low)]"
          >
            {activePanel === 'explorer' && (
              <Sidebar
                tree={tree}
                activeFilePath={activeFilePath}
                files={files}
                isLoadingRepo={isLoadingRepo}
                t={t}
                onSelectFile={handleSelectFile}
                onUploadZip={handleUploadZip}
                onImportFiles={handleImportFiles}
                onExportZip={handleExportZip}
                onCreateFile={handleCreateFile}
                onCreateFolder={handleCreateFolder}
                onDeleteNode={handleDeleteNode}
                onRenameNode={handleRenameNode}
              />
            )}

            {activePanel === 'search' && (
              <SearchPanel
                files={files}
                t={t}
                onSelectResult={handleSelectSearchResult}
                onReplaceAll={handleReplaceAllInCode}
                onClose={() => setActivePanel(null)}
              />
            )}

            {activePanel === 'git' && (
              <GitHubPanel
                isAuthenticated={isAuthenticated}
                authSessionExpired={authSessionExpired}
                user={githubUser}
                repos={repos}
                selectedRepo={selectedRepo}
                branches={branches}
                activeBranch={activeBranch}
                diffs={diffs}
                commits={commits}
                pullRequests={pullRequests}
                issues={issues}
                commitCommentsMap={commitCommentsMap}
                oauthConfigured={oauthConfigured}
                callbackUrl={callbackUrl}
                t={t}
                isCleanZipImport={isCleanZipImport}
                isLoadingRepo={isLoadingRepo}
                repoLoadProgress={repoLoadProgress}
                onConnectOAuth={handleConnectOAuth}
                onConnectToken={(token) => handleConnectToken(token)}
                onOpenAuthRecovery={() => setAuthRecoveryModalOpen(true)}
                onDisconnect={handleDisconnect}
                onSelectRepo={handleSelectRepo}
                onLoadRepoFiles={handleLoadRepoFilesExplicit}
                onCancelRepoLoad={() => cancelActiveRepoLoad('Cancelled repository asset download.')}
                onCreateRepo={handleCreateRepo}
                onToggleRepoVisibility={handleToggleRepoVisibility}
                onSwitchBranch={handleSwitchBranch}
                onCreateBranch={handleCreateBranch}
                onCommitAndPush={handleCommitAndPush}
                onRefreshCommits={handleRefreshCommits}
                onCreatePullRequest={handleCreatePullRequest}
                onSubmitPRReview={handleSubmitPRReview}
                onRefreshIssues={handleRefreshIssues}
                onCreateIssue={handleCreateIssue}
                onToggleIssueState={handleToggleIssueState}
                onFetchIssueComments={handleFetchIssueComments}
                onPostIssueComment={handlePostIssueComment}
                onFetchPRComments={handleFetchPRComments}
                onPostPRComment={handlePostPRComment}
                onFetchCommitComments={handleFetchCommitComments}
                onPostCommitComment={handlePostCommitComment}
                onGitReset={handleGitReset}
                softResetTarget={softResetTarget}
                onClearSoftReset={() => setSoftResetTarget(null)}
                onOpenFileDiff={handleOpenDiffFile}
                onRevertFile={handleRevertFile}
              />
            )}

            {/* Mouse Drag Resize Handle for Sidebar */}
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                setIsDragging('sidebar');
              }}
              onDoubleClick={() => setSidebarWidth(270)}
              title={t.resizeSidebar}
              className="absolute top-0 -right-1 bottom-0 w-2.5 hover:bg-[var(--md-sys-color-primary)]/30 cursor-col-resize z-20 group transition-colors flex items-center justify-center"
            >
              <div className="w-0.5 h-8 rounded-full bg-[var(--md-sys-color-outline-variant)] group-hover:bg-[var(--md-sys-color-primary)] group-active:bg-[var(--md-sys-color-primary)] transition-colors" />
            </div>
          </div>
        )}

        {/* Central Workspace (Editor, Resizer, Preview, and Terminal) */}
        <div className="flex-1 flex flex-col overflow-hidden">
          <div ref={centralWorkspaceRef} className="flex-1 flex overflow-hidden relative">
            {/* Editor Pane (Code Viewer) */}
            {(viewMode === 'code' || viewMode === 'split') && (
              <div
                style={{
                  width: viewMode === 'split' ? `${splitRatio}%` : '100%',
                }}
                className="h-full overflow-hidden flex flex-col"
              >
                <Editor
                  openTabs={openTabs}
                  activeFilePath={activeFilePath}
                  files={files}
                  baseFiles={baseFiles}
                  diffMode={editorDiffMode}
                  onToggleDiffMode={setEditorDiffMode}
                  onRevertFile={handleRevertFile}
                  t={t}
                  currentLang={currentLang}
                  settings={settings}
                  onSelectTab={setActiveFilePath}
                  onCloseTab={handleCloseTab}
                  onUpdateContent={handleUpdateContent}
                  onSaveFile={() => addGitLog(`Saved file: ${activeFilePath}`)}
                  onFindInFiles={() => setActivePanel('search')}
                  targetLine={targetSearchLine}
                  isMaximized={viewMode === 'code'}
                  onMaximize={() => setViewMode(viewMode === 'code' ? 'split' : 'code')}
                />
              </div>
            )}

            {/* Vertical Splitter Resizer Handle between Editor and Preview */}
            {viewMode === 'split' && (
              <div
                onMouseDown={(e) => {
                  e.preventDefault();
                  setIsDragging('splitter');
                }}
                onDoubleClick={() => setSplitRatio(50)}
                title={`${t.resizeSplitter} (${t.resetSplit})`}
                className="w-2.5 hover:w-3 -mx-1 bg-[var(--md-sys-color-surface-container-low)] border-x border-[var(--md-sys-color-outline-variant)]/50 hover:bg-[var(--md-sys-color-primary)]/30 active:bg-[var(--md-sys-color-primary)] cursor-col-resize z-20 flex items-center justify-center group transition-colors"
              >
                <div className="w-0.5 h-10 rounded-full bg-[var(--md-sys-color-outline-variant)] group-hover:bg-[var(--md-sys-color-primary)] group-active:bg-[var(--md-sys-color-primary)] transition-colors" />
              </div>
            )}

            {/* Live Preview Pane (Markdown, SVG, Vector XML, and HTML Viewer) */}
            {(viewMode === 'preview' || viewMode === 'split') && (
              <div
                style={{
                  width: viewMode === 'split' ? `${100 - splitRatio}%` : '100%',
                }}
                className="h-full overflow-hidden flex flex-col"
              >
                <Preview
                  files={files}
                  activeFile={files[activeFilePath] || null}
                  activeFilePath={activeFilePath}
                  t={t}
                  onConsoleMessage={handlePreviewConsole}
                  isMaximized={viewMode === 'preview'}
                  onMaximize={() => setViewMode(viewMode === 'preview' ? 'split' : 'preview')}
                />
              </div>
            )}
          </div>

          {/* Bottom VS Code Terminal Dock with Mouse Drag Resize & Controls */}
          {showTerminal && (
            <Terminal
              files={files}
              baseFiles={baseFiles}
              diffs={diffs}
              selectedRepo={selectedRepo}
              gitUser={githubUser}
              logs={logs}
              gitLogs={gitLogs}
              activeBranch={activeBranch}
              branches={branches}
              commits={commits}
              onClearLogs={() => setLogs([])}
              onClearGitLogs={() => setGitLogs([])}
              onClose={() => setShowTerminal(false)}
              onGitReset={handleGitReset}
              onCommit={handleCommitAndPush}
              onDeleteFile={handleDeleteNode}
              onCleanBuild={handleCleanBuild}
              onApplyFilesFromTerminal={handleApplyFilesFromTerminal}
              onOpenFile={handleSelectFile}
              onSwitchBranch={handleSwitchBranch}
              onCreateBranch={handleCreateBranch}
              onDeleteBranch={handleDeleteBranch}
              diffsCount={diffs.length}
              softResetTarget={softResetTarget}
              t={t}
              height={terminalHeight}
              onResizeStart={(e) => {
                e.preventDefault();
                setIsDragging('terminal');
              }}
              isMaximized={terminalMaximized}
              onToggleMaximize={() => setTerminalMaximized(!terminalMaximized)}
              onMinimize={() => setShowTerminal(false)}
            />
          )}
        </div>
      </div>

      {sessionRecoveryModal}
      {inUiAlertModal}

      <AnimatedTokenRecoveryModal
        isOpen={authRecoveryModalOpen}
        pendingCommitMessage={pendingCommitMessageAfterReauth}
        onClose={() => {
          setAuthRecoveryModalOpen(false);
          setPendingCommitMessageAfterReauth(null);
        }}
        onReconnect={async (newToken, retryPendingCommit) => {
          const clean = sanitizeGitHubToken(newToken);
          await handleConnectToken(clean, { preserveWorkspace: true });
          setAuthRecoveryModalOpen(false);
          if (retryPendingCommit && pendingCommitMessageAfterReauth) {
            const msgToPush = pendingCommitMessageAfterReauth;
            setPendingCommitMessageAfterReauth(null);
            await handleCommitAndPush(msgToPush, clean);
          } else {
            setPendingCommitMessageAfterReauth(null);
          }
        }}
        t={t}
      />

      {/* Live Real-Time Collaboration Modal */}
      <CollabModal
        isOpen={isCollabModalOpen}
        onClose={() => setIsCollabModalOpen(false)}
        t={t}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={(newSettings) => setSettings((prev) => ({ ...prev, ...newSettings }))}
        onResetWorkspace={handleResetWorkspace}
        currentLang={currentLang}
        onLanguageChange={handleLanguageChange}
        fileCount={Object.keys(files).length}
        t={t}
        selectedRepo={selectedRepo}
        activeBranch={activeBranch}
        isAuthenticated={isAuthenticated}
        onCreateRepo={handleCreateRepo}
      />

      {dragOverlay}
      {zipOverlay}
      {commitOverlay}
      {bootSplash}
    </div>
  );
}

// -----------------------------------------------------------------
// ANIMATED DIALOG COMPONENTS (Fluid Material 3 Enter & Exit Transitions)
// -----------------------------------------------------------------

function AnimatedSessionRecoveryModal({
  pendingSession,
  backupBeforeRestore,
  onBackupChange,
  onRestore,
  onDiscard,
  t,
}: {
  pendingSession: SavedSession | null;
  backupBeforeRestore: boolean;
  onBackupChange: (val: boolean) => void;
  onRestore: () => void;
  onDiscard: () => void;
  t: any;
}) {
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(pendingSession),
    onDiscard
  );
  if (!isRendered || !pendingSession) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] p-6 max-w-md w-full shadow-2xl ${dialogClass}`}
      >
        <div className="flex items-center gap-3 mb-3">
          <div className="w-11 h-11 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
            <M3Icon name="history" size={24} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#191c20] dark:text-white">{t.restoreSessionTitle}</h3>
            <p className="text-xs text-[#5d6168] dark:text-[#8e9199]">
              {t.restoreSessionDesc}
            </p>
          </div>
        </div>

        <div className="bg-[#f8fafd] dark:bg-[#121316] rounded-xl p-3 border border-[#d8dae5] dark:border-[#43474e]/40 my-3 text-xs space-y-1.5 text-[#191c20] dark:text-[#c4c6d0]">
          <div className="flex justify-between">
            <span className="text-[#5d6168] dark:text-[#8e9199]">Workspace:</span>
            <span className="font-mono text-[#191c20] dark:text-white truncate max-w-[200px]">
              {pendingSession.repoName || 'Local Project'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#5d6168] dark:text-[#8e9199]">{t.fileCountLabel}:</span>
            <span className="font-mono text-[#0b57d0] dark:text-[#a8c7fa] font-semibold">
              {Object.keys(pendingSession.files).length} files
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#5d6168] dark:text-[#8e9199]">{t.lastModified}:</span>
            <span className="font-mono text-[#74777f] dark:text-[#8e9199]">
              {new Date(pendingSession.savedAt).toLocaleTimeString()} ({new Date(pendingSession.savedAt).toLocaleDateString()})
            </span>
          </div>
        </div>

        <div className="bg-[#f8fafd] dark:bg-[#121316] p-3 rounded-xl border border-[#d8dae5] dark:border-[#43474e]/40 my-3">
          <M3Switch
            selected={backupBeforeRestore}
            onChange={onBackupChange}
            label="Backup current workspace"
            sublabel="Preserve existing files before applying restored session"
          />
        </div>

        <div className="flex gap-2 justify-end mt-4">
          <M3Button variant="text" size="sm" onClick={triggerClose}>
            {t.startFresh}
          </M3Button>
          <M3Button
            variant="filled"
            size="sm"
            icon="restore"
            onClick={() => {
              triggerClose();
              onRestore();
            }}
          >
            {t.restoreSession}
          </M3Button>
        </div>
      </div>
    </div>
  );
}

function AnimatedInUiAlertModal({
  alert,
  onClose,
  t,
}: {
  alert: { title: string; message: string; type?: 'info' | 'warning' | 'error' | 'success' } | null;
  onClose: () => void;
  t: any;
}) {
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(alert),
    onClose
  );
  if (!isRendered || !alert) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] p-6 max-w-sm w-full shadow-2xl space-y-3 ${dialogClass}`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              alert.type === 'error'
                ? 'bg-[#ffdad6] text-[#ba1a1a] dark:bg-[#690005]/40 dark:border dark:border-[#ff8585]/40 dark:text-[#ff8585]'
                : alert.type === 'warning'
                ? 'bg-[#ffdf99] text-[#7e5700] dark:bg-[#e09b00]/30 dark:border dark:border-[#ffd54f]/40 dark:text-[#ffd54f]'
                : alert.type === 'success'
                ? 'bg-[#c4eed0] text-[#0a6640] dark:bg-[#1b5e20]/40 dark:border dark:border-[#b4f3b7]/40 dark:text-[#b4f3b7]'
                : 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#00468b]/40 dark:border dark:border-[#a8c7fa]/40 dark:text-[#a8c7fa]'
            }`}
          >
            <M3Icon
              name={
                alert.type === 'error'
                  ? 'error'
                  : alert.type === 'warning'
                  ? 'warning'
                  : alert.type === 'success'
                  ? 'check_circle'
                  : 'info'
              }
              size={24}
            />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#191c20] dark:text-white">{alert.title}</h3>
            <p className="text-xs text-[#5d6168] dark:text-[#8e9199] mt-0.5">ZipStudio Notice</p>
          </div>
        </div>

        <p className="text-xs text-[#44474e] dark:text-[#c4c6d0] leading-relaxed whitespace-pre-wrap">
          {alert.message}
        </p>

        <div className="flex justify-end pt-2">
          <M3Button
            variant="filled"
            size="sm"
            onClick={triggerClose}
          >
            {t.close || 'OK'}
          </M3Button>
        </div>
      </div>
    </div>
  );
}

function AnimatedTokenRecoveryModal({
  isOpen,
  pendingCommitMessage,
  onClose,
  onReconnect,
  t,
}: {
  isOpen: boolean;
  pendingCommitMessage: string | null;
  onClose: () => void;
  onReconnect: (newToken: string, retryPendingCommit: boolean) => Promise<void>;
  t: any;
}) {
  const [tokenInput, setTokenInput] = useState('');
  const [retryCommit, setRetryCommit] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      setErrorMsg('');
      setRetryCommit(Boolean(pendingCommitMessage));
    }
  }, [isOpen, pendingCommitMessage]);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeGitHubToken(tokenInput);
    if (!cleaned) {
      setErrorMsg('Please paste a valid GitHub Personal Access Token.');
      return;
    }
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      await onReconnect(cleaned, retryCommit);
      setTokenInput('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'GitHub rejected this token.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 ${backdropClass}`}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] p-6 max-w-md w-full shadow-2xl space-y-3 ${dialogClass}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] flex items-center justify-center shrink-0">
              <M3Icon name="key_off" size={22} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[var(--md-sys-color-on-surface)]">
                {t.reconnectGitHubTitle}
              </h3>
              <p className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
                HTTP 401 • Bad credentials
              </p>
            </div>
          </div>
          <M3Button variant="text" size="sm" type="button" onClick={triggerClose}>
            {t.close}
          </M3Button>
        </div>

        <p className="text-xs text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
          {t.reconnectGitHubDesc}
        </p>

        {pendingCommitMessage && (
          <div className="p-2.5 rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/70 space-y-1.5">
            <div className="text-[11px] font-semibold text-[var(--md-sys-color-primary)] flex items-center gap-1.5">
              <M3Icon name="commit" size={14} />
              <span>Pending commit ready to retry:</span>
            </div>
            {(() => {
              const parsed = parseCommitMessage(pendingCommitMessage);
              return (
                <div className="space-y-1">
                  <div className="text-xs font-mono text-[var(--md-sys-color-on-surface)] truncate">
                    {parsed.title}
                  </div>
                  {parsed.description && (
                    <div className="text-[11px] font-mono text-[var(--md-sys-color-on-surface-variant)] whitespace-pre-wrap line-clamp-3">
                      {parsed.description}
                    </div>
                  )}
                </div>
              );
            })()}
            <label className="flex items-center gap-2 text-[11px] text-[var(--md-sys-color-on-surface)] cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={retryCommit}
                onChange={(e) => setRetryCommit(e.target.checked)}
                className="accent-[var(--md-sys-color-primary)] cursor-pointer"
              />
              <span>Automatically retry commit & push after reconnecting</span>
            </label>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
              {t.patLabel}
            </label>
            <a
              href="https://github.com/settings/tokens"
              target="_blank"
              rel="noreferrer"
              className="text-[11px] text-[var(--md-sys-color-primary)] hover:underline"
            >
              {t.generateTokenLink}
            </a>
          </div>
          <input
            type="password"
            autoFocus
            placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            className="w-full bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] rounded-xl px-3 py-2 text-xs font-mono text-[var(--md-sys-color-on-surface)] focus:outline-none focus:border-[var(--md-sys-color-primary)]"
          />
          {errorMsg && (
            <div className="p-2 rounded-xl bg-[var(--md-sys-color-error-container)]/60 border border-[var(--md-sys-color-error)]/40 text-[11px] text-[var(--md-sys-color-on-error-container)]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex gap-2 justify-end pt-1">
          <M3Button variant="tonal" size="sm" type="button" onClick={triggerClose}>
            {t.cancel}
          </M3Button>
          <M3Button
            variant="filled"
            size="sm"
            type="submit"
            icon="sync_lock"
            loading={isSubmitting}
            disabled={!tokenInput.trim()}
          >
            {pendingCommitMessage && retryCommit ? 'Reconnect & Push' : t.connectWithToken}
          </M3Button>
        </div>
      </form>
    </div>
  );
}
