/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  FileTreeNode,
  getFileExtension,
  isBinaryExtension,
  getMimeType,
  VFile,
  formatBytes,
  packageSubtreeZip,
  filterFileTree,
} from '../utils/fileSystem';
import { M3Icon, M3IconButton, M3WavyLinearProgress, M3SkeletonList } from './M3Components';
import { M3Switch } from './M3Switch';
import { Translations, TRANSLATIONS } from '../utils/i18n';
import { useDialogAnimation } from '../utils/useDialogAnimation';
import { ImportFilesModal } from './ImportFilesModal';
import { APP_VERSION } from '../utils/version';

interface SidebarProps {
  tree: FileTreeNode[];
  activeFilePath: string;
  files?: Record<string, VFile>;
  isLoadingRepo?: boolean;
  t?: Translations;
  onSelectFile: (path: string) => void;
  onUploadZip: (file: File) => void;
  onImportFiles?: (importedFiles: VFile[], targetDir: string) => void;
  onExportZip: () => void;
  onCreateFile: (path: string) => void;
  onCreateFolder: (path: string) => void;
  onDeleteNode: (path: string) => void;
  onRenameNode: (oldPath: string, newPath: string) => void;
}

export function Sidebar({
  tree,
  activeFilePath,
  files = {},
  isLoadingRepo = false,
  t = TRANSLATIONS.en,
  onSelectFile,
  onUploadZip,
  onImportFiles,
  onExportZip,
  onCreateFile,
  onCreateFolder,
  onDeleteNode,
  onRenameNode,
}: SidebarProps) {
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    src: true,
    components: true,
    styles: true,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCollapseOverrides, setSearchCollapseOverrides] = useState<Record<string, boolean>>({});
  const filteredTree = useMemo(() => filterFileTree(tree, searchQuery), [tree, searchQuery]);

  useEffect(() => {
    setSearchCollapseOverrides({});
  }, [searchQuery]);
  const [isCreatingFile, setIsCreatingFile] = useState(false);
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [targetParentFolder, setTargetParentFolder] = useState('');
  const [newPathInput, setNewPathInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const [importModalFiles, setImportModalFiles] = useState<File[]>([]);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importTargetDir, setImportTargetDir] = useState('');

  // Context Menu State
  const [contextMenu, setContextMenu] = useState<{
    visible: boolean;
    x: number;
    y: number;
    node: FileTreeNode;
  } | null>(null);

  // Modals state
  const [propertiesNode, setPropertiesNode] = useState<FileTreeNode | null>(null);
  const [renameNode, setRenameNode] = useState<FileTreeNode | null>(null);
  const [renameInputValue, setRenameInputValue] = useState('');
  const [deleteConfirmNode, setDeleteConfirmNode] = useState<FileTreeNode | null>(null);
  const [permanentDelete, setPermanentDelete] = useState(true);
  const [sidebarError, setSidebarError] = useState<string | null>(null);

  // Touch long-press ref for mobile
  const touchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const touchStartPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Close context menu on outside click or escape
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      if (contextMenu) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setPropertiesNode(null);
        setRenameNode(null);
        setDeleteConfirmNode(null);
      }
    };
    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  const toggleFolder = (folderPath: string) => {
    if (searchQuery.trim()) {
      setSearchCollapseOverrides((prev) => ({
        ...prev,
        [folderPath]: !(prev[folderPath] ?? true),
      }));
      return;
    }
    setExpandedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      onUploadZip(e.target.files[0]);
      e.target.value = '';
    }
  };

  const handleFilesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setImportModalFiles(Array.from(e.target.files));
      setImportTargetDir(targetParentFolder || '');
      setIsImportModalOpen(true);
      e.target.value = '';
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPathInput.trim()) return;

    let fullPath = newPathInput.trim().replace(/^\/+/, '');
    if (targetParentFolder) {
      fullPath = `${targetParentFolder.replace(/\/+$/, '')}/${fullPath}`;
    }

    if (isCreatingFile) {
      onCreateFile(fullPath);
    } else {
      onCreateFolder(fullPath);
    }
    setNewPathInput('');
    setIsCreatingFile(false);
    setIsCreatingFolder(false);
    setTargetParentFolder('');
  };

  // Context Menu Trigger Handlers
  const openContextMenuAt = (x: number, y: number, node: FileTreeNode) => {
    // Screen bounds adjustment
    const menuWidth = 180;
    const menuHeight = 220;
    const boundedX = Math.min(x, window.innerWidth - menuWidth - 10);
    const boundedY = Math.min(y, window.innerHeight - menuHeight - 10);

    setContextMenu({
      visible: true,
      x: Math.max(10, boundedX),
      y: Math.max(10, boundedY),
      node,
    });
  };

  const handleContextMenu = (e: React.MouseEvent, node: FileTreeNode) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenuAt(e.clientX, e.clientY, node);
  };

  const handleTouchStart = (e: React.TouchEvent, node: FileTreeNode) => {
    const touch = e.touches[0];
    touchStartPos.current = { x: touch.clientX, y: touch.clientY };

    if (touchTimerRef.current) clearTimeout(touchTimerRef.current);
    touchTimerRef.current = setTimeout(() => {
      if (navigator.vibrate) {
        navigator.vibrate(40);
      }
      openContextMenuAt(touchStartPos.current.x, touchStartPos.current.y, node);
    }, 500);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - touchStartPos.current.x);
    const dy = Math.abs(touch.clientY - touchStartPos.current.y);
    if (dx > 10 || dy > 10) {
      if (touchTimerRef.current) {
        clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
    }
  };

  const handleTouchEnd = () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
  };

  // Context Menu Actions
  const handleAddFileInFolder = (node: FileTreeNode) => {
    setTargetParentFolder(node.path);
    setIsCreatingFile(true);
    setIsCreatingFolder(false);
    setContextMenu(null);
  };

  const handleOpenRename = (node: FileTreeNode) => {
    setRenameNode(node);
    setRenameInputValue(node.name);
    setContextMenu(null);
  };

  const handleConfirmRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameNode || !renameInputValue.trim() || renameInputValue.trim() === renameNode.name) {
      setRenameNode(null);
      return;
    }
    const cleanNewName = renameInputValue.trim();
    const parentPath = renameNode.path.includes('/')
      ? renameNode.path.substring(0, renameNode.path.lastIndexOf('/'))
      : '';
    const newPath = parentPath ? `${parentPath}/${cleanNewName}` : cleanNewName;

    onRenameNode(renameNode.path, newPath);
    setRenameNode(null);
  };

  const handleDelete = (node: FileTreeNode) => {
    setContextMenu(null);
    setDeleteConfirmNode(node);
  };

  const handleDownload = async (node: FileTreeNode) => {
    setContextMenu(null);
    if (node.isFolder) {
      // Download zipped folder subtree
      try {
        const blob = await packageSubtreeZip(files, node.path);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${node.name || 'folder'}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (err: any) {
        setSidebarError(`${t.exportFailed}: ${err.message}`);
      }
    } else {
      // Download single file
      const file = files[node.path];
      if (!file) return;

      let blob: Blob;
      const ext = getFileExtension(node.name);
      const isBin = file.isBinary || isBinaryExtension(ext) || file.content.startsWith('data:');

      if (file.content.startsWith('data:')) {
        const commaIndex = file.content.indexOf(',');
        const mime = file.content.substring(5, commaIndex).split(';')[0] || getMimeType(ext);
        const base64 = file.content.substring(commaIndex + 1);
        const byteCharacters = atob(base64);
        const byteArray = new Uint8Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteArray[i] = byteCharacters.charCodeAt(i);
        }
        blob = new Blob([byteArray], { type: mime });
      } else if (isBin && file.content && /^[A-Za-z0-9+/=\r\n]+$/.test(file.content.trim()) && file.content.trim().length % 4 === 0) {
        const byteCharacters = atob(file.content.trim());
        const byteArray = new Uint8Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteArray[i] = byteCharacters.charCodeAt(i);
        }
        blob = new Blob([byteArray], { type: getMimeType(ext) });
      } else {
        blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  const handleViewProperties = (node: FileTreeNode) => {
    setPropertiesNode(node);
    setContextMenu(null);
  };

  // Icon Helper
  const getIconForFile = (filename: string): { icon: string; color: string } => {
    const ext = getFileExtension(filename);
    switch (ext) {
      case 'html':
      case 'htm':
        return { icon: 'html', color: 'text-[#e44d26]' };
      case 'css':
        return { icon: 'css', color: 'text-[#264de4]' };
      case 'js':
      case 'jsx':
        return { icon: 'javascript', color: 'text-[#f7df1e]' };
      case 'ts':
      case 'tsx':
        return { icon: 'data_object', color: 'text-[#3178c6]' };
      case 'json':
        return { icon: 'code', color: 'text-[#cbcb41]' };
      case 'png':
      case 'jpg':
      case 'jpeg':
      case 'gif':
      case 'webp':
      case 'svg':
        return { icon: 'image', color: 'text-[#0b57d0] dark:text-[#a8c7fa]' };
      case 'md':
      case 'markdown':
        return { icon: 'article', color: 'text-[#0b57d0] dark:text-[#a8c7fa]' };
      case 'apk':
      case 'aab':
      case 'xapk':
      case 'apks':
        return { icon: 'android', color: 'text-[#146c2e] dark:text-[#3ddc84]' };
      case 'jar':
      case 'war':
      case 'ear':
        return { icon: 'inventory_2', color: 'text-[#c2410c] dark:text-[#e44d26]' };
      case 'so':
      case 'dylib':
      case 'dll':
      case 'dex':
        return { icon: 'memory', color: 'text-[#00639b] dark:text-[#c2e7ff]' };
      case 'zip':
      case 'gz':
      case 'tar':
      case '7z':
      case 'rar':
        return { icon: 'folder_zip', color: 'text-[#9a6700] dark:text-[#ffd54f]' };
      case 'ttf':
      case 'otf':
      case 'woff':
      case 'woff2':
      case 'eot':
        return { icon: 'font_download', color: 'text-[#0b57d0] dark:text-[#a8c7fa]' };
      case 'mp3':
      case 'wav':
      case 'ogg':
      case 'aac':
      case 'flac':
      case 'm4a':
        return { icon: 'audiotrack', color: 'text-[#00695c] dark:text-[#80cbc4]' };
      case 'mp4':
      case 'webm':
      case 'mkv':
      case 'mov':
        return { icon: 'videocam', color: 'text-[#ba1a1a] dark:text-[#ffb4ab]' };
      case 'pdf':
        return { icon: 'picture_as_pdf', color: 'text-[#ba1a1a] dark:text-[#ffb4ab]' };
      case 'db':
      case 'sqlite':
      case 'sqlite3':
        return { icon: 'database', color: 'text-[#9a6700] dark:text-[#ffd54f]' };
      default:
        return { icon: 'description', color: 'text-[#5d6168] dark:text-[#8e9199]' };
    }
  };

  const renderHighlightedLabel = (label: string, query: string) => {
    const q = query.trim();
    if (!q) return label;
    const idx = label.toLowerCase().indexOf(q.toLowerCase());
    if (idx === -1) return label;
    const before = label.slice(0, idx);
    const match = label.slice(idx, idx + q.length);
    const after = label.slice(idx + q.length);
    return (
      <>
        {before}
        <mark className="bg-[#d3e3fd] dark:bg-[#00468b] text-[#041e49] dark:text-[#d6e3ff] rounded px-0.5 font-semibold">
          {match}
        </mark>
        {after}
      </>
    );
  };

  // Render tree node
  const renderTreeNode = (node: FileTreeNode, depth = 0) => {
    const isSearching = searchQuery.trim().length > 0;
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const isExpanded = isSearching
      ? (searchCollapseOverrides[node.path] ?? hasChildren)
      : Boolean(expandedFolders[node.path]);
    const isSelected = activeFilePath === node.path;
    const paddingLeft = `${depth * 14 + 10}px`;

    if (node.isFolder) {
      return (
        <div key={node.path} className="select-none">
          <div
            onClick={() => toggleFolder(node.path)}
            onContextMenu={(e) => handleContextMenu(e, node)}
            onTouchStart={(e) => handleTouchStart(e, node)}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            style={{ paddingLeft }}
            className="flex items-center gap-1.5 py-1 px-2 text-xs text-[#44474e] dark:text-[#c4c6d0] hover:bg-[#e8ebf3] dark:hover:bg-[#2b2d30] hover:text-[#191c20] dark:hover:text-white cursor-pointer rounded transition-colors group relative"
          >
            <M3Icon
              name={isExpanded ? 'expand_more' : 'chevron_right'}
              size={16}
              className="text-[#74777f] dark:text-[#8e9199] group-hover:text-[#191c20] dark:group-hover:text-white transition-transform"
            />
            <M3Icon
              name={isExpanded ? 'folder_open' : 'folder'}
              size={16}
              className="text-[#0b57d0] dark:text-[#a8c7fa]"
            />
            <span className="truncate font-medium flex-1">
              {renderHighlightedLabel(node.name, searchQuery)}
            </span>

            {/* Quick Context Menu Trigger */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                openContextMenuAt(e.clientX, e.clientY, node);
              }}
              title={t.properties}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#74777f] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white"
            >
              <M3Icon name="more_vert" size={14} />
            </button>
          </div>

          <div
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
              isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden">
              {node.children && node.children.map((child) => renderTreeNode(child, depth + 1))}
            </div>
          </div>
        </div>
      );
    }

    const { icon, color } = getIconForFile(node.name);

    return (
      <div
        key={node.path}
        onClick={() => onSelectFile(node.path)}
        onContextMenu={(e) => handleContextMenu(e, node)}
        onTouchStart={(e) => handleTouchStart(e, node)}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={{ paddingLeft }}
        className={`flex items-center gap-2 py-1.5 px-2 text-xs cursor-pointer rounded-full transition-colors select-none group relative ${
          isSelected
            ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
            : 'text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]/70'
        }`}
      >
        <M3Icon name={icon} size={15} className={color} />
        <span className="truncate flex-1" title={node.path}>
          {renderHighlightedLabel(node.name, searchQuery)}
        </span>

        {/* Quick Context Menu Trigger */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            openContextMenuAt(e.clientX, e.clientY, node);
          }}
          title={t.properties}
          className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#74777f] dark:text-[#8e9199] hover:text-[#191c20] dark:hover:text-white"
        >
          <M3Icon name="more_vert" size={14} />
        </button>
      </div>
    );
  };

  return (
    <aside className="w-full h-full m3-surface-panel flex flex-col shrink-0 select-none overflow-hidden relative">
      {/* Hidden file input for zip upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip"
        onChange={handleFileInputChange}
        className="hidden"
      />
      {/* Hidden file input for multi-file import */}
      <input
        ref={filesInputRef}
        type="file"
        multiple
        onChange={handleFilesInputChange}
        className="hidden"
      />

      {/* Explorer Header */}
      <div className="p-3 border-b border-[var(--md-sys-color-outline-variant)]/60 bg-[var(--md-sys-color-surface-container-low)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <M3Icon name="folder_zip" size={18} className="text-[var(--md-sys-color-primary)]" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--md-sys-color-on-surface)]">
            {t.explorer}
          </h2>
        </div>

        <div className="flex items-center gap-1">
          <M3IconButton
            size="sm"
            icon="note_add"
            label={t.newFile}
            className="text-[#191c20] hover:text-[#0b57d0] hover:bg-black/5 dark:text-[#c4c6d0] dark:hover:text-white dark:hover:bg-white/10"
            onClick={() => {
              setTargetParentFolder('');
              setIsCreatingFile(true);
              setIsCreatingFolder(false);
            }}
          />
          <M3IconButton
            size="sm"
            icon="create_new_folder"
            label={t.newFolder}
            className="text-[#191c20] hover:text-[#0b57d0] hover:bg-black/5 dark:text-[#c4c6d0] dark:hover:text-white dark:hover:bg-white/10"
            onClick={() => {
              setTargetParentFolder('');
              setIsCreatingFolder(true);
              setIsCreatingFile(false);
            }}
          />
          <M3IconButton
            size="sm"
            icon="upload_file"
            label={t.importFiles}
            className="text-[#191c20] hover:text-[#00639b] hover:bg-black/5 dark:text-[#c4c6d0] dark:hover:text-white dark:hover:bg-white/10"
            onClick={() => {
              setTargetParentFolder('');
              filesInputRef.current?.click();
            }}
          />
          <M3IconButton
            size="sm"
            icon="download"
            label={t.exportZip}
            className="text-[#191c20] hover:text-[#0b57d0] hover:bg-black/5 dark:text-[#c4c6d0] dark:hover:text-white dark:hover:bg-white/10"
            onClick={onExportZip}
          />
        </div>
      </div>

      {/* Primary Actions: Import ZIP, Import Files, Export ZIP */}
      <div className="p-2.5 border-b border-[var(--md-sys-color-outline-variant)]/50 bg-[var(--md-sys-color-surface-container)]/50 shrink-0 space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-8 px-2.5 rounded-full bg-[var(--md-sys-color-primary)] hover:opacity-90 text-[var(--md-sys-color-on-primary)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95"
            title={t.importZip}
          >
            <M3Icon name="folder_zip" size={15} />
            <span className="truncate">{t.importZip}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTargetParentFolder('');
              filesInputRef.current?.click();
            }}
            className="h-8 px-2.5 rounded-full bg-[var(--md-sys-color-secondary-container)] hover:opacity-90 text-[var(--md-sys-color-on-secondary-container)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95"
            title="Import individual files (ttf, otf, ogg, aar, mp3, etc.)"
          >
            <M3Icon name="upload_file" size={15} />
            <span className="truncate">{t.importFiles}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onExportZip}
            className="w-full h-8 px-3 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface)] border border-[var(--md-sys-color-outline-variant)]/70 text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95"
            title={t.exportZip}
          >
            <M3Icon name="download" size={15} className="text-[var(--md-sys-color-primary)]" />
            <span>{t.exportZip}</span>
          </button>
        </div>

        {/* Search input */}
        <div className="relative">
          <M3Icon
            name="search"
            size={15}
            className="absolute left-3 top-2 text-[var(--md-sys-color-on-surface-variant)]"
          />
          <input
            type="text"
            placeholder={t.searchFiles}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearchQuery('');
            }}
            className="w-full bg-[var(--md-sys-color-surface-container-lowest)] border border-[var(--md-sys-color-outline-variant)] rounded-full pl-9 pr-8 py-1.5 text-xs text-[var(--md-sys-color-on-surface)] placeholder-[var(--md-sys-color-on-surface-variant)]/75 focus:outline-none focus:ring-2 focus:ring-[var(--md-sys-color-primary)] transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              title={t.clear}
              aria-label={t.clear}
              className="absolute right-2 top-1.5 p-0.5 rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] cursor-pointer"
            >
              <M3Icon name="close" size={14} />
            </button>
          )}
        </div>
      </div>

      {/* New File / Folder inline form with animateContentSize transition */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out border-b border-[#d8dae5] dark:border-[#43474e]/40 ${
          isCreatingFile || isCreatingFolder ? 'grid-rows-[1fr] opacity-100 bg-[#e8ebf3] dark:bg-[#2b2d30]' : 'grid-rows-[0fr] opacity-0 bg-transparent'
        }`}
      >
        <div className="overflow-hidden">
          {(isCreatingFile || isCreatingFolder) && (
            <form onSubmit={handleCreateSubmit} className="p-2">
              <div className="text-[11px] text-[#0b57d0] dark:text-[#a8c7fa] font-medium mb-1 flex items-center gap-1">
                <M3Icon name={isCreatingFile ? 'note_add' : 'create_new_folder'} size={14} />
                <span>
                  {isCreatingFile ? t.newFile : t.newFolder}
                  {targetParentFolder && ` in /${targetParentFolder}`}
                </span>
              </div>
              <div className="flex gap-1">
                <input
                  autoFocus
                  type="text"
                  placeholder={isCreatingFile ? 'src/index.js' : 'src/assets'}
                  value={newPathInput}
                  onChange={(e) => setNewPathInput(e.target.value)}
                  className="flex-1 bg-white dark:bg-[#18191c] border border-[#d8dae5] dark:border-[#43474e] rounded-md px-2 py-1 text-xs text-[#191c20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0b57d0] dark:focus:ring-[#a8c7fa] font-mono"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#003062] rounded-md text-xs font-semibold cursor-pointer"
                >
                  {t.create}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingFile(false);
                    setIsCreatingFolder(false);
                    setTargetParentFolder('');
                  }}
                  className="px-2 py-1 bg-transparent hover:bg-black/5 dark:hover:bg-white/10 text-[#5d6168] dark:text-[#8e9199] rounded-md text-xs cursor-pointer"
                >
                  {t.cancel}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* File Tree List */}
      <div className="flex-1 overflow-y-auto overscroll-contain py-2 px-1.5 divide-y-0">
        {isLoadingRepo && (
          <div className="px-2 pb-2 mb-1 border-b border-[var(--md-sys-color-outline-variant)]/40">
            <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--md-sys-color-primary)] mb-1">
              <span className="truncate">Syncing repository files…</span>
            </div>
            <M3WavyLinearProgress label="Syncing repository files" height={12} />
          </div>
        )}
        {isLoadingRepo && tree.length === 0 ? (
          <M3SkeletonList variant="tree" rows={8} />
        ) : tree.length === 0 ? (
          <div className="p-4 text-center text-[var(--md-sys-color-on-surface-variant)] text-xs leading-relaxed">
            <M3Icon name="inbox" size={32} className="mx-auto mb-2 text-[var(--md-sys-color-primary)] opacity-50" />
            <p className="font-semibold text-[var(--md-sys-color-on-surface)]">{t.noFilesLoaded}</p>
            <p className="text-[11px] mt-1">{t.noFilesLoadedDesc}</p>
          </div>
        ) : filteredTree.length === 0 ? (
          <div className="p-4 text-center text-[var(--md-sys-color-on-surface-variant)] text-xs leading-relaxed space-y-2">
            <M3Icon name="search_off" size={28} className="mx-auto opacity-70" />
            <p className="font-medium text-[var(--md-sys-color-on-surface)]">{t.noFilesMatch}</p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="px-3 py-1 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] text-[11px] font-semibold cursor-pointer hover:opacity-90 transition-opacity"
            >
              {t.clear}
            </button>
          </div>
        ) : (
          filteredTree.map((node) => renderTreeNode(node))
        )}
      </div>

      {/* Subtle Workspace Version Strip */}
      <div className="px-3 py-1.5 border-t border-[var(--md-sys-color-outline-variant)]/40 bg-[var(--md-sys-color-surface-container)]/40 flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--md-sys-color-on-surface-variant)] shrink-0">
        <span>{t.appName}</span>
        <span>{APP_VERSION}</span>
      </div>

      {/* Custom Context Menu */}
      {contextMenu && (
        <div
          style={{ top: `${contextMenu.y}px`, left: `${contextMenu.x}px` }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[20px] shadow-2xl py-1.5 text-xs text-[var(--md-sys-color-on-surface)] select-none backdrop-blur-md m3-menu-spring"
        >
          <div className="px-3.5 py-1.5 text-[11px] font-mono text-[var(--md-sys-color-primary)] border-b border-[var(--md-sys-color-outline-variant)]/60 truncate font-semibold">
            {contextMenu.node.name}
          </div>

          {contextMenu.node.isFolder && (
            <>
              <button
                onClick={() => handleAddFileInFolder(contextMenu.node)}
                className="w-full px-3 py-2 text-left hover:bg-[#f0f4f9] dark:hover:bg-[#2b2d30] flex items-center gap-2 cursor-pointer text-[#191c20] dark:text-[#e2e2e6]"
              >
                <M3Icon name="note_add" size={15} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
                <span>{t.addFile}</span>
              </button>
              <button
                onClick={() => {
                  setTargetParentFolder(contextMenu.node.path);
                  setContextMenu(null);
                  filesInputRef.current?.click();
                }}
                className="w-full px-3 py-2 text-left hover:bg-[#f0f4f9] dark:hover:bg-[#2b2d30] flex items-center gap-2 cursor-pointer text-[#191c20] dark:text-[#e2e2e6]"
              >
                <M3Icon name="upload_file" size={15} className="text-[#00639b] dark:text-[#a8c7fa]" />
                <span>Import Files Here...</span>
              </button>
            </>
          )}

          <button
            onClick={() => handleOpenRename(contextMenu.node)}
            className="w-full px-3 py-2 text-left hover:bg-[#f0f4f9] dark:hover:bg-[#2b2d30] flex items-center gap-2 cursor-pointer text-[#191c20] dark:text-[#e2e2e6]"
          >
            <M3Icon name="edit" size={15} className="text-[#5d6168] dark:text-[#c4c6d0]" />
            <span>{t.rename}</span>
          </button>

          <button
            onClick={() => handleDownload(contextMenu.node)}
            className="w-full px-3 py-2 text-left hover:bg-[#f0f4f9] dark:hover:bg-[#2b2d30] flex items-center gap-2 cursor-pointer text-[#191c20] dark:text-[#e2e2e6]"
          >
            <M3Icon name="download" size={15} className="text-[#5d6168] dark:text-[#c4c6d0]" />
            <span>{t.download}</span>
          </button>

          <button
            onClick={() => handleViewProperties(contextMenu.node)}
            className="w-full px-3 py-2 text-left hover:bg-[#f0f4f9] dark:hover:bg-[#2b2d30] flex items-center gap-2 cursor-pointer text-[#191c20] dark:text-[#e2e2e6]"
          >
            <M3Icon name="info" size={15} className="text-[#5d6168] dark:text-[#8e9199]" />
            <span>{t.properties}</span>
          </button>

          <div className="border-t border-[#d8dae5] dark:border-[#43474e]/30 my-1" />

          <button
            onClick={() => handleDelete(contextMenu.node)}
            className="w-full px-3 py-2 text-left hover:bg-[#ffb4ab]/20 text-[#ba1a1a] dark:text-[#ffb4ab] flex items-center gap-2 cursor-pointer"
          >
            <M3Icon name="delete" size={15} />
            <span>{t.delete}</span>
          </button>
        </div>
      )}

      {/* Animated Modals with Fluid Material 3 Enter & Exit Transitions */}
      <AnimatedRenameModal
        node={renameNode}
        initialValue={renameInputValue}
        onClose={() => setRenameNode(null)}
        onRename={onRenameNode}
        t={t}
      />

      <AnimatedPropertiesModal
        node={propertiesNode}
        files={files}
        onClose={() => setPropertiesNode(null)}
        t={t}
      />

      <AnimatedDeleteConfirmModal
        node={deleteConfirmNode}
        onClose={() => setDeleteConfirmNode(null)}
        onDeleteNode={onDeleteNode}
        t={t}
      />

      <AnimatedSidebarErrorModal
        error={sidebarError}
        onClose={() => setSidebarError(null)}
        t={t}
      />

      {/* Dedicated Import Files Modal with Destination Folder Selection & GitHub 100MB Limit */}
      <ImportFilesModal
        isOpen={isImportModalOpen}
        selectedFiles={importModalFiles}
        existingFiles={files}
        defaultDirectory={importTargetDir}
        onClose={() => setIsImportModalOpen(false)}
        onImport={(importedVFiles, targetDir) => {
          if (onImportFiles) {
            onImportFiles(importedVFiles, targetDir);
          }
        }}
        t={t}
      />
    </aside>
  );
}

// -----------------------------------------------------------------
// ANIMATED SIDEBAR MODALS (Fluid Material 3 Enter & Exit Transitions)
// -----------------------------------------------------------------

function AnimatedRenameModal({
  node,
  initialValue,
  onClose,
  onRename,
  t,
}: {
  node: FileTreeNode | null;
  initialValue: string;
  onClose: () => void;
  onRename: (oldPath: string, newPath: string) => void;
  t: Translations;
}) {
  const [val, setVal] = useState(initialValue);
  useEffect(() => {
    if (node) setVal(node.name);
  }, [node]);

  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(node),
    onClose
  );
  if (!isRendered || !node) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = val.trim();
    if (!trimmed || trimmed === node.name) {
      triggerClose();
      return;
    }
    const parentPath = node.path.includes('/')
      ? node.path.substring(0, node.path.lastIndexOf('/'))
      : '';
    const newPath = parentPath ? `${parentPath}/${trimmed}` : trimmed;
    onRename(node.path, newPath);
    triggerClose();
  };

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] w-full max-w-sm p-6 shadow-2xl ${dialogClass}`}
      >
        <h3 className="text-sm font-bold text-[#191c20] dark:text-white mb-2 flex items-center gap-2">
          <M3Icon name="edit" size={18} className="text-[#0b57d0] dark:text-[#a8c7fa]" />
          <span>{node.isFolder ? t.renameFolder : t.renameFile}</span>
        </h3>
        <p className="text-xs text-[#5d6168] dark:text-[#8e9199] mb-3">{t.enterNewName}</p>
        <form onSubmit={handleSubmit}>
          <input
            autoFocus
            type="text"
            value={val}
            onChange={(e) => setVal(e.target.value)}
            className="w-full bg-[#f8fafd] dark:bg-[#121316] border border-[#d8dae5] dark:border-[#43474e] rounded-lg px-3 py-2 text-xs text-[#191c20] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0b57d0] dark:focus:ring-[#a8c7fa] font-mono mb-4"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={triggerClose}
              className="px-3 py-1.5 rounded-lg bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-xs text-[#5d6168] dark:text-[#c4c6d0] cursor-pointer"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#003062] font-semibold text-xs cursor-pointer shadow-xs active:scale-95"
            >
              {t.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AnimatedPropertiesModal({
  node,
  files,
  onClose,
  t,
}: {
  node: FileTreeNode | null;
  files: Record<string, VFile>;
  onClose: () => void;
  t: Translations;
}) {
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(node),
    onClose
  );
  if (!isRendered || !node) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] rounded-[28px] w-full max-w-md p-6 shadow-2xl ${dialogClass}`}
      >
        <div className="flex items-center justify-between border-b border-[#d8dae5] dark:border-[#43474e]/30 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <M3Icon
              name={node.isFolder ? 'folder' : 'description'}
              size={20}
              className="text-[#0b57d0] dark:text-[#a8c7fa]"
            />
            <h3 className="text-sm font-bold text-[#191c20] dark:text-white truncate max-w-xs">
              {node.name}
            </h3>
          </div>
          <M3IconButton
            size="sm"
            icon="close"
            label={t.close}
            onClick={triggerClose}
          />
        </div>

        {/* Properties Grid */}
        <div className="space-y-3 text-xs">
          <div className="flex items-start justify-between py-1 border-b border-[#d8dae5] dark:border-[#43474e]/20">
            <span className="text-[#5d6168] dark:text-[#8e9199]">{t.filePath}:</span>
            <span className="font-mono text-[#191c20] dark:text-[#e2e2e6] text-right truncate max-w-[240px] select-all">
              /{node.path}
            </span>
          </div>

          <div className="flex items-center justify-between py-1 border-b border-[#d8dae5] dark:border-[#43474e]/20">
            <span className="text-[#5d6168] dark:text-[#8e9199]">{t.fileType}:</span>
            <span className="text-[#191c20] dark:text-[#e2e2e6] font-medium">
              {node.isFolder
                ? 'Folder'
                : getFileExtension(node.name).toUpperCase() || 'Plain Text'}
            </span>
          </div>

          {!node.isFolder && files[node.path] && (
            <>
              <div className="flex items-center justify-between py-1 border-b border-[#d8dae5] dark:border-[#43474e]/20">
                <span className="text-[#5d6168] dark:text-[#8e9199]">{t.fileSize}:</span>
                <span className="font-mono text-[#0b57d0] dark:text-[#a8c7fa] font-semibold">
                  {formatBytes(files[node.path].size)} ({files[node.path].size} bytes)
                </span>
              </div>

              {!files[node.path].isBinary && (
                <div className="flex items-center justify-between py-1 border-b border-[#d8dae5] dark:border-[#43474e]/20">
                  <span className="text-[#5d6168] dark:text-[#8e9199]">{t.fileLines}:</span>
                  <span className="font-mono text-[#191c20] dark:text-[#e2e2e6]">
                    {files[node.path].content.split('\n').length}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between py-1 border-b border-[#d8dae5] dark:border-[#43474e]/20">
                <span className="text-[#5d6168] dark:text-[#8e9199]">{t.lastModified}:</span>
                <span className="text-[#44474e] dark:text-[#c4c6d0]">
                  {new Date(files[node.path].lastModified).toLocaleString()}
                </span>
              </div>
            </>
          )}

          {node.isFolder && (
            <div className="flex items-center justify-between py-1 border-b border-[#d8dae5] dark:border-[#43474e]/20">
              <span className="text-[#5d6168] dark:text-[#8e9199]">Items:</span>
              <span className="font-mono text-[#191c20] dark:text-[#e2e2e6]">
                {node.children ? node.children.length : 0} items
              </span>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end">
          <button
            onClick={triggerClose}
            className="px-4 py-2 bg-[#f0f2f8] dark:bg-[#2b2d30] hover:bg-[#e4e7ef] dark:hover:bg-[#383a3e] text-[#0b57d0] dark:text-[#a8c7fa] rounded-xl text-xs font-semibold cursor-pointer transition-colors"
          >
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
}

function AnimatedDeleteConfirmModal({
  node,
  onClose,
  onDeleteNode,
  t,
}: {
  node: FileTreeNode | null;
  onClose: () => void;
  onDeleteNode: (path: string) => void;
  t: Translations;
}) {
  const [permanentDelete, setPermanentDelete] = useState(true);
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(node),
    onClose
  );
  if (!isRendered || !node) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-error)]/40 rounded-[28px] w-full max-w-sm p-6 shadow-2xl space-y-4 ${dialogClass}`}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#ffdad6] dark:bg-[#690005]/40 border border-[#ff8585]/30 flex items-center justify-center text-[#ba1a1a] dark:text-[#ff8585] shrink-0">
            <M3Icon name="delete_forever" size={24} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#191c20] dark:text-white">Delete Confirmation</h3>
            <p className="text-xs text-[#5d6168] dark:text-[#c4c6d0] truncate font-mono mt-0.5">
              /{node.path}
            </p>
          </div>
        </div>

        <p className="text-xs text-[#5d6168] dark:text-[#8e9199] leading-relaxed">
          Are you sure you want to delete <span className="text-[#191c20] dark:text-white font-semibold">{node.name}</span>? This action cannot be undone.
        </p>

        <div className="bg-[#f8fafd] dark:bg-[#121316] p-3 rounded-xl border border-[#d8dae5] dark:border-[#43474e]/40">
          <M3Switch
            selected={permanentDelete}
            onChange={setPermanentDelete}
            label="Permanent delete"
            sublabel="Remove immediately from the virtual file system"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={triggerClose}
            className="px-3 py-1.5 rounded-xl bg-transparent hover:bg-black/5 dark:hover:bg-white/5 text-xs text-[#5d6168] dark:text-[#c4c6d0] font-medium transition-colors cursor-pointer"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={() => {
              const path = node.path;
              triggerClose();
              onDeleteNode(path);
            }}
            className="px-4 py-1.5 rounded-xl bg-[#ba1a1a] hover:bg-[#de3730] text-white text-xs font-semibold flex items-center gap-1.5 shadow-md transition-colors cursor-pointer active:scale-95"
          >
            <M3Icon name="delete" size={16} />
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

function AnimatedSidebarErrorModal({
  error,
  onClose,
  t,
}: {
  error: string | null;
  onClose: () => void;
  t: Translations;
}) {
  const { isRendered, backdropClass, dialogClass, triggerClose } = useDialogAnimation(
    Boolean(error),
    onClose
  );
  if (!isRendered || !error) return null;

  return (
    <div
      onClick={triggerClose}
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 ${backdropClass}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-error)]/40 rounded-[28px] w-full max-w-sm p-6 shadow-2xl space-y-3 ${dialogClass}`}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#ffdad6] dark:bg-[#690005]/40 border border-[#ff8585]/30 flex items-center justify-center text-[#ba1a1a] dark:text-[#ff8585] shrink-0">
            <M3Icon name="error" size={24} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#191c20] dark:text-white">Notice</h3>
            <p className="text-xs text-[#5d6168] dark:text-[#8e9199] mt-0.5">ZipStudio File System</p>
          </div>
        </div>
        <p className="text-xs text-[#44474e] dark:text-[#c4c6d0] leading-relaxed whitespace-pre-wrap">
          {error}
        </p>
        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={triggerClose}
            className="px-4 py-2 bg-[#f0f2f8] dark:bg-[#2b2d30] hover:bg-[#e4e7ef] dark:hover:bg-[#383a3e] text-[#0b57d0] dark:text-[#a8c7fa] rounded-xl text-xs font-semibold cursor-pointer transition-colors"
          >
            {t.close || 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
