/*
 * MD Editor — Application entry point.
 *
 * Wires together:
 *   - Tauri IPC commands (read/save/open dialog/save dialog/folder read/recent files/watcher)
 *   - CodeMirror 6 editor instance
 *   - State store and UI updates
 *   - Keyboard shortcuts (Cmd/Ctrl + N/O/S/Shift+S/F/backslash/E/comma)
 *   - Drag-and-drop open
 *   - Unsaved-changes confirmation
 *   - Find/replace overlay
 *   - Footer stats
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import {
  applySearch,
  createEditor,
  findNextMatch,
  findPrevMatch,
  focusEditor,
  getContent,
  insertSnippet,
  redoChange,
  replaceAllMatches,
  replaceNextMatch,
  setContent,
  setHeadingLevel,
  toggleLineNumbers,
  toggleLinePrefix,
  toggleSoftWrap,
  undoChange,
  wrapSelection,
} from './editor/editor';
import { store, type AppState, type ColorTheme, type Mode } from './store';

import './styles/glass.css';

/* ── DOM structure ── */
// #app (flex column)
//   header.menu-bar (File / Edit / View / Theme)
//   editor-shell (flex row, flex:1)
//     sidebar
//     main-area (flex:1, flex column)
//       toolbar
//       editor-panes (flex:1)
//         editor-host
//         preview-pane
//       find-bar (absolute)
//   footer

const app = document.getElementById('app')!;

/* ── Header Menu Bar ── */
interface MenuEntry {
  label: string;
  shortcut?: string;
  checked?: () => boolean;
  action?: () => void;
  separator?: boolean;
}

const headerBar = document.createElement('header');
headerBar.className = 'menu-bar';

const brandEl = document.createElement('div');
brandEl.className = 'menu-brand';
brandEl.textContent = 'MD Editor';
headerBar.appendChild(brandEl);

const menuGroup = document.createElement('nav');
menuGroup.className = 'menu-group';
headerBar.appendChild(menuGroup);

let openMenuWrap: HTMLElement | null = null;
const menuCheckRefs: Array<{ el: HTMLElement; checked: () => boolean }> = [];

function closeAllMenus(): void {
  if (openMenuWrap) {
    openMenuWrap.classList.remove('open');
    openMenuWrap = null;
  }
}

function updateMenuChecks(): void {
  for (const ref of menuCheckRefs) {
    ref.el.textContent = ref.checked() ? '✓' : '';
  }
}

function createMenu(title: string, entries: MenuEntry[]): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'menu-wrap';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'menu-trigger';
  trigger.textContent = title;

  const dropdown = document.createElement('div');
  dropdown.className = 'menu-dropdown';

  entries.forEach((entry) => {
    if (entry.separator) {
      const sep = document.createElement('div');
      sep.className = 'menu-separator';
      dropdown.appendChild(sep);
      return;
    }
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menu-item';

    const checkSpan = document.createElement('span');
    checkSpan.className = 'menu-check';
    if (entry.checked) {
      checkSpan.textContent = entry.checked() ? '✓' : '';
      menuCheckRefs.push({ el: checkSpan, checked: entry.checked });
    }

    const labelSpan = document.createElement('span');
    labelSpan.className = 'menu-label';
    labelSpan.textContent = entry.label;

    item.appendChild(checkSpan);
    item.appendChild(labelSpan);

    if (entry.shortcut) {
      const scSpan = document.createElement('span');
      scSpan.className = 'menu-shortcut';
      scSpan.textContent = entry.shortcut;
      item.appendChild(scSpan);
    }

    item.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      entry.action?.();
      updateMenuChecks();
    });
    dropdown.appendChild(item);
  });

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (openMenuWrap === wrap) {
      closeAllMenus();
    } else {
      closeAllMenus();
      wrap.classList.add('open');
      openMenuWrap = wrap;
      updateMenuChecks();
    }
  });

  trigger.addEventListener('mouseenter', () => {
    if (openMenuWrap && openMenuWrap !== wrap) {
      closeAllMenus();
      wrap.classList.add('open');
      openMenuWrap = wrap;
      updateMenuChecks();
    }
  });

  wrap.appendChild(trigger);
  wrap.appendChild(dropdown);
  return wrap;
}

const themeChoices: Array<{ id: ColorTheme; label: string; swatch: string }> = [
  { id: 'light', label: 'Light Glass', swatch: '#f5f5f7' },
  { id: 'dark', label: 'Dark Glass', swatch: '#1c1c1e' },
  { id: 'oceanic-depth', label: 'Oceanic Depth', swatch: 'linear-gradient(135deg, #3898EC 0%, #0B284B 100%)' },
  { id: 'neon-glitch', label: 'Neon Glitch', swatch: 'linear-gradient(135deg, #5BFF2B 0%, #9D00FF 55%, #1C2128 100%)' },
  { id: 'tech-noir', label: 'Tech-Noir', swatch: 'linear-gradient(135deg, #E5D400 0%, #9E1422 60%, #1F2229 100%)' },
];

const modLabel = () => (store.getState().platform === 'macos' ? '⌘' : 'Ctrl+');

menuGroup.appendChild(
  createMenu('File', [
    { label: 'New File', shortcut: '⌘N', action: () => newFile() },
    { label: 'Open…', shortcut: '⌘O', action: () => pickOpen() },
    { separator: true, label: '' },
    { label: 'Save', shortcut: '⌘S', action: () => saveFile() },
    { label: 'Save As…', shortcut: '⇧⌘S', action: () => saveFileAs() },
  ])
);

menuGroup.appendChild(
  createMenu('Edit', [
    { label: 'Undo', shortcut: '⌘Z', action: () => view && (undoChange(view), focusEditor(view)) },
    { label: 'Redo', shortcut: '⇧⌘Z', action: () => view && (redoChange(view), focusEditor(view)) },
    { separator: true, label: '' },
    { label: 'Find…', shortcut: '⌘F', action: () => openFindBar(false) },
    { label: 'Replace…', shortcut: '⇧⌘F', action: () => openFindBar(true) },
  ])
);

menuGroup.appendChild(
  createMenu('View', [
    { label: 'Source Mode', checked: () => store.getState().mode === 'source', action: () => store.setMode('source') },
    { label: 'Split View', checked: () => store.getState().mode === 'split', action: () => store.setMode('split') },
    { label: 'Preview Only', checked: () => store.getState().mode === 'preview', action: () => store.setMode('preview') },
    { separator: true, label: '' },
    {
      label: 'Soft Wrap',
      checked: () => store.getState().softWrap,
      action: () => {
        const next = !store.getState().softWrap;
        if (view) {
          toggleSoftWrap(view, next);
          focusEditor(view);
        }
        store.setSoftWrap(next);
      },
    },
    {
      label: 'Line Numbers',
      shortcut: '⌘,',
      checked: () => store.getState().lineNumbers,
      action: () => {
        const next = !store.getState().lineNumbers;
        if (view) {
          toggleLineNumbers(view, next);
          focusEditor(view);
        }
        store.setLineNumbers(next);
      },
    },
    { separator: true, label: '' },
    {
      label: 'Recent Files Sidebar',
      checked: () => store.getState().sidebarOpen,
      action: () => store.setSidebarOpen(!store.getState().sidebarOpen),
    },
    { separator: true, label: '' },
    ...themeChoices.map((t) => ({
      label: `Theme: ${t.label}`,
      checked: () => store.getState().colorTheme === t.id,
      action: () => store.setColorTheme(t.id),
    })),
    { separator: true, label: '' },
    { label: 'About MD Editor', action: () => openAboutModal() },
  ])
);

// Keep modLabel referenced so TS strict doesn't warn (also updates shortcuts cleanly)
void modLabel;

document.addEventListener('click', closeAllMenus);
app.appendChild(headerBar);

const editorShell = document.createElement('div');
editorShell.className = 'editor-shell';

const sidebar = document.createElement('aside');
sidebar.className = 'sidebar';

const mainArea = document.createElement('div');
mainArea.className = 'main-area';

// Toolbar
const toolbar = document.createElement('div');
toolbar.className = 'toolbar';

const modeSelect = document.createElement('select');
modeSelect.className = 'mode-select';
['source', 'split', 'preview'].forEach((m) => {
  const opt = document.createElement('option');
  opt.value = m;
  opt.textContent = m.charAt(0).toUpperCase() + m.slice(1);
  modeSelect.appendChild(opt);
});

const toolbarBtnStyle: Partial<CSSStyleDeclaration> = {
  borderRadius: '6px',
  padding: '4px 10px',
  fontSize: '12px',
  cursor: 'pointer',
  marginLeft: '8px',
};

const softWrapBtn = document.createElement('button');
softWrapBtn.type = 'button';
softWrapBtn.className = 'toolbar-toggle';
softWrapBtn.textContent = 'Soft Wrap ✓';
Object.assign(softWrapBtn.style, toolbarBtnStyle);

const lineNumBtn = document.createElement('button');
lineNumBtn.type = 'button';
lineNumBtn.className = 'toolbar-toggle';
lineNumBtn.textContent = 'Line Numbers ✓';
Object.assign(lineNumBtn.style, toolbarBtnStyle);

const statusChip = document.createElement('span');
statusChip.className = 'status-chip';
statusChip.textContent = 'Untitled';
statusChip.style.marginLeft = 'auto';

toolbar.appendChild(modeSelect);
toolbar.appendChild(softWrapBtn);
toolbar.appendChild(lineNumBtn);

// Formatting controls (lossless Markdown syntax + editor/preview font size)
const fmtDivider1 = document.createElement('span');
fmtDivider1.className = 'toolbar-divider';
toolbar.appendChild(fmtDivider1);

const headingSelect = document.createElement('select');
headingSelect.className = 'mode-select';
headingSelect.title = 'Text style / Heading level';
[
  { value: '0', label: 'Normal' },
  { value: '1', label: 'Heading 1' },
  { value: '2', label: 'Heading 2' },
  { value: '3', label: 'Heading 3' },
  { value: '4', label: 'Heading 4' },
  { value: '5', label: 'Heading 5' },
  { value: '6', label: 'Heading 6' },
].forEach((h) => {
  const opt = document.createElement('option');
  opt.value = h.value;
  opt.textContent = h.label;
  headingSelect.appendChild(opt);
});
headingSelect.addEventListener('change', () => {
  if (!view) return;
  setHeadingLevel(view, Number(headingSelect.value));
  headingSelect.value = '0';
});
toolbar.appendChild(headingSelect);

function makeFmtBtn(label: string, title: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `fmt-btn ${cls}`.trim();
  btn.textContent = label;
  btn.title = title;
  btn.addEventListener('click', () => {
    if (!view) return;
    onClick();
  });
  return btn;
}

toolbar.appendChild(makeFmtBtn('B', 'Bold (**text**)', () => wrapSelection(view!, '**', '**', 'bold'), 'fmt-bold'));
toolbar.appendChild(makeFmtBtn('I', 'Italic (*text*)', () => wrapSelection(view!, '*', '*', 'italic'), 'fmt-italic'));
toolbar.appendChild(makeFmtBtn('S', 'Strikethrough (~~text~~)', () => wrapSelection(view!, '~~', '~~', 'text'), 'fmt-strike'));
toolbar.appendChild(makeFmtBtn('<>', 'Inline code (`code`)', () => wrapSelection(view!, '`', '`', 'code'), 'fmt-code'));
toolbar.appendChild(makeFmtBtn('❝', 'Blockquote (> )', () => toggleLinePrefix(view!, '> ')));
toolbar.appendChild(makeFmtBtn('•', 'Bullet list (- )', () => toggleLinePrefix(view!, '- ')));
toolbar.appendChild(makeFmtBtn('1.', 'Numbered list (1. )', () => toggleLinePrefix(view!, '1. ', true)));
toolbar.appendChild(makeFmtBtn('🔗', 'Link ([text](url))', () => wrapSelection(view!, '[', '](https://)', 'link text')));
toolbar.appendChild(makeFmtBtn('—', 'Horizontal rule (---)', () => insertSnippet(view!, '\n---\n')));

const fmtDivider2 = document.createElement('span');
fmtDivider2.className = 'toolbar-divider';
toolbar.appendChild(fmtDivider2);

// Font size controls
let fontSize = 14;
try {
  const savedSize = Number(localStorage.getItem('md-editor-font-size'));
  if (savedSize >= 10 && savedSize <= 32) fontSize = savedSize;
} catch {
  // ignore storage errors
}

const fontSizeValue = document.createElement('span');
fontSizeValue.className = 'font-size-label';

function applyFontSize(next: number): void {
  fontSize = Math.max(10, Math.min(32, next));
  document.documentElement.style.setProperty('--md-editor-font-size', `${fontSize}px`);
  fontSizeValue.textContent = `${fontSize}px`;
  try {
    localStorage.setItem('md-editor-font-size', String(fontSize));
  } catch {
    // ignore storage errors
  }
}

const fontDecBtn = makeFmtBtn('A−', 'Decrease font size', () => applyFontSize(fontSize - 1));
const fontIncBtn = makeFmtBtn('A+', 'Increase font size', () => applyFontSize(fontSize + 1));
applyFontSize(fontSize);

toolbar.appendChild(fontDecBtn);
toolbar.appendChild(fontSizeValue);
toolbar.appendChild(fontIncBtn);

toolbar.appendChild(statusChip);
mainArea.appendChild(toolbar);

// Document title banner at the top of the editing space
const docTitleBar = document.createElement('div');
docTitleBar.className = 'doc-title-bar';
const docTitleLeft = document.createElement('div');
docTitleLeft.className = 'doc-title-left';
const docTitleText = document.createElement('span');
docTitleText.className = 'doc-title-text';
docTitleText.textContent = 'Untitled';
const docTitleMeta = document.createElement('span');
docTitleMeta.className = 'doc-title-meta';
docTitleMeta.textContent = 'Draft';
docTitleLeft.appendChild(docTitleText);
docTitleLeft.appendChild(docTitleMeta);

const saveActionBtn = document.createElement('button');
saveActionBtn.type = 'button';
saveActionBtn.className = 'save-action-btn';
saveActionBtn.textContent = 'Save';
saveActionBtn.title = 'Save file (⌘S / Ctrl+S)';
saveActionBtn.addEventListener('click', () => {
  saveFile();
});

docTitleBar.appendChild(docTitleLeft);
docTitleBar.appendChild(saveActionBtn);
mainArea.appendChild(docTitleBar);

// Editor & preview panes container
const editorPanes = document.createElement('div');
editorPanes.className = 'editor-panes mode-source';

// Editor host (CodeMirror mounts here)
const editorHost = document.createElement('div');
editorHost.id = 'editor-host';
editorHost.style.position = 'relative';

// Markdown preview pane
const previewPane = document.createElement('div');
previewPane.id = 'preview-pane';
previewPane.className = 'preview-pane';

editorPanes.appendChild(editorHost);
editorPanes.appendChild(previewPane);
mainArea.appendChild(editorPanes);

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

let lastRenderedContent: string | null = null;
let lastRenderedMode: Mode | null = null;

function syncLayoutAndToggles(state: AppState): void {
  modeSelect.value = state.mode;
  editorPanes.className = `editor-panes mode-${state.mode}`;
  sidebar.classList.toggle('hidden', !state.sidebarOpen);

  softWrapBtn.classList.toggle('active', state.softWrap);
  softWrapBtn.textContent = state.softWrap ? 'Soft Wrap ✓' : 'Soft Wrap';
  softWrapBtn.setAttribute('aria-pressed', String(state.softWrap));

  lineNumBtn.classList.toggle('active', state.lineNumbers);
  lineNumBtn.textContent = state.lineNumbers ? 'Line Numbers ✓' : 'Line Numbers';
  lineNumBtn.setAttribute('aria-pressed', String(state.lineNumbers));

  updateMenuChecks();

  const showPreview = state.mode === 'split' || state.mode === 'preview';
  if (showPreview && (state.file.content !== lastRenderedContent || state.mode !== lastRenderedMode)) {
    const raw = md.render(state.file.content || '');
    previewPane.innerHTML = DOMPurify.sanitize(raw);
    lastRenderedContent = state.file.content;
  }
  lastRenderedMode = state.mode;
}

// Find/replace bar (absolute, hidden by default)
const findBar = document.createElement('div');
findBar.className = 'find-bar hidden';
const findInput = document.createElement('input');
findInput.type = 'text';
findInput.placeholder = 'Find';
const replaceInput = document.createElement('input');
replaceInput.type = 'text';
replaceInput.placeholder = 'Replace';
const findPrev = document.createElement('button');
findPrev.textContent = '↑';
const findNext = document.createElement('button');
findNext.textContent = '↓';
const replaceBtn = document.createElement('button');
replaceBtn.textContent = 'Replace';
const replaceAllBtn = document.createElement('button');
replaceAllBtn.textContent = 'Replace All';
const closeFind = document.createElement('button');
closeFind.textContent = '✕';
const findCount = document.createElement('span');
findCount.className = 'count';

findBar.appendChild(findInput);
findBar.appendChild(replaceInput);
findBar.appendChild(findPrev);
findBar.appendChild(findNext);
findBar.appendChild(replaceBtn);
findBar.appendChild(replaceAllBtn);
findBar.appendChild(findCount);
findBar.appendChild(closeFind);
mainArea.appendChild(findBar);

editorShell.appendChild(sidebar);
editorShell.appendChild(mainArea);
app.appendChild(editorShell);

// Footer
const footer = document.createElement('div');
footer.className = 'footer';

function makeStat(label: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'stat';
  el.innerHTML = `<span class="label">${label}</span> <span class="value">-</span>`;
  return el;
}

const lineColStat = makeStat('Ln/Col');
const wordsStat = makeStat('Words');
const charsStat = makeStat('Chars');
const sizeStat = makeStat('Size');
const encodingStat = makeStat('Encoding');
const eolStat = makeStat('EOL');
const modeBadge = document.createElement('span');
modeBadge.className = 'mode-badge';
modeBadge.textContent = 'Source';
modeBadge.style.marginLeft = 'auto';

footer.appendChild(lineColStat);
footer.appendChild(wordsStat);
footer.appendChild(charsStat);
footer.appendChild(sizeStat);
footer.appendChild(encodingStat);
footer.appendChild(eolStat);
footer.appendChild(modeBadge);

app.appendChild(footer);

/* ── Sidebar content ── */
const sidebarHeader = document.createElement('div');
sidebarHeader.className = 'sidebar-header';
sidebarHeader.innerHTML = '<h2>Recent</h2>';

const recentList = document.createElement('ul');
recentList.className = 'recent-list';

const emptyState = document.createElement('div');
emptyState.className = 'empty-state';
emptyState.textContent = 'No recent files';

sidebar.appendChild(sidebarHeader);
sidebar.appendChild(recentList);
sidebar.appendChild(emptyState);

/* ── Editor instance ── */
let view: ReturnType<typeof createEditor> | null = null;

/* ── State → UI sync ── */
function updateFooter(state: AppState): void {
  if (!view) return;
  const f = state.file;
  const doc = view.state.doc;
  const { head } = view.state.selection.main;
  const pos = doc.lineAt(head);
  const line = pos.number;
  const col = head - pos.from + 1;

  lineColStat.querySelector('.value')!.textContent = `${line}:${col}`;
  wordsStat.querySelector('.value')!.textContent = String(
    f.content.trim() ? f.content.split(/\s+/).length : 0
  );
  charsStat.querySelector('.value')!.textContent = String(f.content.length);
  sizeStat.querySelector('.value')!.textContent = formatBytes(f.size);
  encodingStat.querySelector('.value')!.textContent = f.encoding.toUpperCase();
  eolStat.querySelector('.value')!.textContent = f.eol === 'crlf' ? 'CRLF' : 'LF';
  modeBadge.textContent = state.mode.charAt(0).toUpperCase() + state.mode.slice(1);
  const name = f.path ? f.path.split(/[/\\]/).pop()! : 'Untitled';
  statusChip.textContent = name + (f.modified ? ' ●' : '');
  docTitleText.textContent = name + (f.modified ? ' ●' : '');
  docTitleText.title = f.path || 'Untitled document';
  docTitleMeta.textContent = f.path
    ? f.modified
      ? 'Unsaved changes'
      : 'Saved'
    : f.modified
      ? 'Unsaved draft'
      : 'Draft';
  saveActionBtn.classList.toggle('dirty', f.modified);
  saveActionBtn.textContent = f.modified ? 'Save ●' : 'Save';
  document.title = `${name}${f.modified ? ' •' : ''} — MD Editor`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]!));
}

function renderRecent(recent: AppState['recent']): void {
  recentList.innerHTML = '';
  if (recent.length === 0) {
    emptyState.hidden = false;
    recentList.hidden = true;
    return;
  }
  emptyState.hidden = true;
  recentList.hidden = false;
  const currentPath = store.getState().file.path;
  recent.forEach((file) => {
    const li = document.createElement('li');
    li.className = 'recent-item' + (currentPath === file.path ? ' active' : '');
    li.innerHTML = `
      <div class="doc-icon">📄</div>
      <div>
        <div class="name">${escapeHtml(file.name)}</div>
        <div class="path">${escapeHtml(file.path)}</div>
      </div>
    `;
    li.addEventListener('click', () => openFilePath(file.path));
    recentList.appendChild(li);
  });
}

/* ── Tauri commands ── */

interface ReadFileResponse {
  info: {
    path: string;
    content: string;
    eol: string;
    bom: boolean;
    encoding: string;
    size: number;
    modified_at: number;
  };
}

let lastSelfSavePath = '';
let lastSelfSaveAt = 0;

function showError(action: string, err: unknown): void {
  const msg =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message: unknown }).message)
      : String(err);
  console.error(`[MD Editor] ${action}:`, err);
  window.alert(`${action}: ${msg}`);
}

function basename(path: string): string {
  return path.split(/[/\\]/).pop() || path;
}

async function refreshRecent(): Promise<void> {
  try {
    const recent: { path: string; name: string }[] = await invoke('get_recent_files_cmd');
    store.setRecent(recent.map((r) => ({ path: r.path, name: r.name || basename(r.path) })));
  } catch (err) {
    console.error('[MD Editor] Failed to load recent files:', err);
  }
}

async function unwatchCurrentPath(): Promise<void> {
  const currentPath = store.getState().file.path;
  if (!currentPath) return;
  try {
    await invoke('unwatch_file_cmd', { req: { path: currentPath } });
  } catch (err) {
    console.error('[MD Editor] Failed to unwatch file:', err);
  }
  store.setWatching(false);
}

async function watchPath(path: string): Promise<void> {
  try {
    await invoke('watch_file_cmd', { req: { path } });
    store.setWatching(true);
  } catch (err) {
    console.error('[MD Editor] Failed to watch file:', err);
  }
}

async function openFilePath(path: string): Promise<void> {
  if (store.getState().file.modified && !(await confirmUnsaved())) return;
  try {
    const prevPath = store.getState().file.path;
    const res = await invoke<ReadFileResponse>('read_file_cmd', { path });
    const data = res.info;
    if (prevPath && prevPath !== path) {
      await unwatchCurrentPath();
    }
    setContent(view!, data.content);
    store.setFileLoaded({
      path: data.path || path,
      content: data.content,
      eol: data.eol === 'crlf' ? 'crlf' : 'lf',
      bom: data.bom,
      encoding: data.encoding,
      size: data.size,
    });
    await watchPath(data.path || path);
    await invoke('add_recent_file_cmd', { path: data.path || path });
    await refreshRecent();
  } catch (err) {
    showError('Failed to open file', err);
  }
}

async function confirmUnsaved(): Promise<boolean> {
  if (!store.getState().file.modified) return true;
  return window.confirm('You have unsaved changes. Discard them and continue?');
}

async function writeAndTrack(path: string, content: string, eol: 'lf' | 'crlf', bom: boolean): Promise<void> {
  lastSelfSavePath = path;
  lastSelfSaveAt = Date.now();
  await invoke('save_file_cmd', {
    req: { path, content, eol, bom },
  });
  const eolBytes = eol === 'crlf' ? content.replace(/\n/g, '\r\n') : content;
  const size = new TextEncoder().encode(eolBytes).byteLength + (bom ? 3 : 0);
  store.setFileLoaded({
    path,
    content,
    eol,
    bom,
    encoding: 'utf-8',
    size,
  });
}

async function saveFile(): Promise<void> {
  const state = store.getState();
  const content = getContent(view!);

  try {
    if (state.file.path) {
      await writeAndTrack(state.file.path, content, state.file.eol, state.file.bom);
      return;
    }

    const path: string | null = await invoke('save_dialog_cmd', {
      defaultName: 'Untitled.md',
    });
    if (!path) return;
    await writeAndTrack(path, content, state.file.eol, state.file.bom);
    await watchPath(path);
    await invoke('add_recent_file_cmd', { path });
    await refreshRecent();
  } catch (err) {
    showError('Failed to save file', err);
  }
}

async function saveFileAs(): Promise<void> {
  const state = store.getState();
  const content = getContent(view!);
  try {
    const defaultName = state.file.path ? basename(state.file.path) : 'Untitled.md';
    const path: string | null = await invoke('save_dialog_cmd', { defaultName });
    if (!path) return;
    const prevPath = state.file.path;
    await writeAndTrack(path, content, state.file.eol, state.file.bom);
    if (prevPath && prevPath !== path) {
      await invoke('unwatch_file_cmd', { req: { path: prevPath } });
    }
    await watchPath(path);
    await invoke('add_recent_file_cmd', { path });
    await refreshRecent();
  } catch (err) {
    showError('Failed to save file', err);
  }
}

async function pickOpen(): Promise<void> {
  if (store.getState().file.modified && !(await confirmUnsaved())) return;
  try {
    const paths: string[] = await invoke('open_dialog_cmd');
    if (paths.length === 0) return;
    await openFilePath(paths[0]);
  } catch (err) {
    showError('Failed to open dialog', err);
  }
}

async function newFile(): Promise<void> {
  if (store.getState().file.modified && !(await confirmUnsaved())) return;
  await unwatchCurrentPath();
  setContent(view!, '');
  store.setFileLoaded({
    path: '', content: '', eol: 'lf', bom: false, encoding: 'utf-8', size: 0,
  });
}

/* ── Event listeners ── */

modeSelect.addEventListener('change', (e) => {
  const mode = (e.target as HTMLSelectElement).value as Mode;
  store.setMode(mode);
});

softWrapBtn.addEventListener('click', () => {
  const next = !store.getState().softWrap;
  if (view) {
    toggleSoftWrap(view, next);
    focusEditor(view);
  }
  store.setSoftWrap(next);
});

lineNumBtn.addEventListener('click', () => {
  const next = !store.getState().lineNumbers;
  if (view) {
    toggleLineNumbers(view, next);
    focusEditor(view);
  }
  store.setLineNumbers(next);
});

editorHost.addEventListener('mousedown', (e) => {
  if (view && e.target === editorHost) {
    e.preventDefault();
    focusEditor(view);
  }
});

/* ── About Modal ── */
const aboutBackdrop = document.createElement('div');
aboutBackdrop.className = 'backdrop hidden';
const aboutModal = document.createElement('div');
aboutModal.className = 'modal about-modal';
aboutModal.innerHTML = `
  <div class="about-head">
    <div>
      <h3>MD Editor</h3>
      <div class="about-version">Version 1.0.0 · MIT License · Tauri v2 + CodeMirror 6</div>
    </div>
  </div>
  <p class="about-desc">
    Lossless, cross-platform Markdown desktop editor with atomic saves,
    frosted glassware UI, custom themes, and live Split/Preview rendering.
  </p>
  <div class="about-credit">
    <div class="about-credit-label">Built by</div>
    <div class="about-credit-name">Dipanjan Baidya</div>
    <div class="about-socials">
      <a href="https://xom669.in" target="_blank" rel="noopener noreferrer">Portfolio</a>
      <a href="https://github.com/xom669" target="_blank" rel="noopener noreferrer">GitHub</a>
      <a href="https://www.linkedin.com/in/dipanjanbaidya" target="_blank" rel="noopener noreferrer">LinkedIn</a>
      <a href="https://instagram.com/xom669" target="_blank" rel="noopener noreferrer">Instagram</a>
      <a href="https://x.com/xom669" target="_blank" rel="noopener noreferrer">X</a>
      <a href="mailto:dipanjan@xom669.in">Email</a>
    </div>
  </div>
  <div class="modal-actions">
    <a class="about-repo-link" href="https://github.com/xom669/md-editor" target="_blank" rel="noopener noreferrer">View Source</a>
    <button type="button" class="primary" id="about-close-btn">Close</button>
  </div>
`;
aboutBackdrop.appendChild(aboutModal);
document.body.appendChild(aboutBackdrop);

function openAboutModal(): void {
  aboutBackdrop.classList.remove('hidden');
}

function closeAboutModal(): void {
  aboutBackdrop.classList.add('hidden');
}

aboutBackdrop.addEventListener('click', (e) => {
  if (e.target === aboutBackdrop) closeAboutModal();
});
aboutModal.querySelector('#about-close-btn')?.addEventListener('click', closeAboutModal);

let findVisible = false;

function openFindBar(withReplace: boolean): void {
  findVisible = true;
  findBar.classList.remove('hidden');
  replaceInput.hidden = !withReplace;
  replaceBtn.hidden = !withReplace;
  replaceAllBtn.hidden = !withReplace;
  findInput.focus();
  refreshSearch();
}

function refreshSearch(): void {
  if (!view) return;
  const count = applySearch(view, findInput.value, replaceInput.value);
  findCount.textContent = findInput.value ? `${count} match${count === 1 ? '' : 'es'}` : '';
  findCount.classList.toggle('no-match', Boolean(findInput.value) && count === 0);
}

findInput.addEventListener('input', refreshSearch);
replaceInput.addEventListener('input', refreshSearch);
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && view) {
    e.preventDefault();
    if (e.shiftKey) findPrevMatch(view);
    else findNextMatch(view);
  }
});
findNext.addEventListener('click', () => {
  if (!view) return;
  refreshSearch();
  findNextMatch(view);
});
findPrev.addEventListener('click', () => {
  if (!view) return;
  refreshSearch();
  findPrevMatch(view);
});
replaceBtn.addEventListener('click', () => {
  if (!view) return;
  refreshSearch();
  replaceNextMatch(view);
  refreshSearch();
});
replaceAllBtn.addEventListener('click', () => {
  if (!view) return;
  refreshSearch();
  replaceAllMatches(view);
  refreshSearch();
});
closeFind.addEventListener('click', () => {
  findVisible = false;
  findBar.classList.add('hidden');
  if (view) focusEditor(view);
});

window.addEventListener('keydown', (e) => {
  const isMac = store.getState().platform === 'macos';
  const cmd = isMac ? e.metaKey : e.ctrlKey;
  const key = e.key.toLowerCase();

  if (cmd && key === 'f' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    findVisible = !findVisible;
    findBar.classList.toggle('hidden', !findVisible);
    replaceInput.hidden = true;
    replaceBtn.hidden = true;
    replaceAllBtn.hidden = true;
    if (findVisible) {
      findInput.focus();
      refreshSearch();
    }
    return;
  }

  if (cmd && key === 'f' && e.shiftKey && !e.altKey) {
    e.preventDefault();
    findVisible = !findVisible;
    findBar.classList.toggle('hidden', !findVisible);
    replaceInput.hidden = false;
    replaceBtn.hidden = false;
    replaceAllBtn.hidden = false;
    if (findVisible) {
      findInput.focus();
      refreshSearch();
    }
    return;
  }

  if (cmd && key === 'o' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    pickOpen();
    return;
  }

  if (cmd && key === 's' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    saveFile();
    return;
  }

  if (cmd && key === 's' && e.shiftKey && !e.altKey) {
    e.preventDefault();
    saveFileAs();
    return;
  }

  if (cmd && key === 'n' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    newFile();
    return;
  }

  if (cmd && key === 'e' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    const state = store.getState();
    const next: Mode = state.mode === 'source' ? 'split' : 'source';
    store.setMode(next);
    modeSelect.value = next;
    return;
  }

  if (cmd && key === ',' && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    lineNumBtn.click();
    return;
  }

  if (e.key === 'Escape' && !aboutBackdrop.classList.contains('hidden')) {
    closeAboutModal();
    return;
  }

  if (e.key === 'Escape' && openMenuWrap) {
    closeAllMenus();
    return;
  }

  if (e.key === 'Escape' && findVisible) {
    findVisible = false;
    findBar.classList.add('hidden');
    if (view) focusEditor(view);
  }
});

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const dt = e.dataTransfer;
  if (!dt) return;
  const files = Array.from(dt.files);
  if (files.length === 0) return;
  if (store.getState().file.modified && !(await confirmUnsaved())) return;
  const file = files[0];
  const bytes = new Uint8Array(await file.arrayBuffer());
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const rawText = new TextDecoder('utf-8').decode(bom ? bytes.slice(3) : bytes);
  const hasCRLF = rawText.includes('\r\n');
  const content = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  await unwatchCurrentPath();
  setContent(view!, content);
  store.setFileLoaded({
    path: '',
    content,
    eol: hasCRLF ? 'crlf' : 'lf',
    bom,
    encoding: 'utf-8',
    size: bytes.length,
  });
  statusChip.textContent = file.name;
});

/* ── External file change listener ── */
let reloadPending = false;
listen<{ path: string }>('md-editor::file-changed', async (event) => {
  const state = store.getState();
  if (!state.file.path || event.payload.path !== state.file.path) return;
  if (
    event.payload.path === lastSelfSavePath &&
    Date.now() - lastSelfSaveAt < 1500
  ) {
    return;
  }
  if (state.file.modified) return;
  if (reloadPending) return;
  reloadPending = true;
  if (window.confirm('The file has been changed externally. Reload from disk?')) {
    await openFilePath(state.file.path);
  }
  reloadPending = false;
});

/* ── Native menu actions ── */
listen<string>('md-editor::menu-action', (event) => {
  switch (event.payload) {
    case 'new':
      newFile();
      break;
    case 'open':
      pickOpen();
      break;
    case 'save':
      saveFile();
      break;
    case 'save_as':
      saveFileAs();
      break;
  }
});

/* ── Initialize ── */
async function init(): Promise<void> {
  view = createEditor(editorHost, {
    onChange: (content) => {
      store.setFileContent(content);
    },
    onCursorActivity: () => {
      updateFooter(store.getState());
    },
  });

  focusEditor(view);

  store.subscribe((state) => {
    syncLayoutAndToggles(state);
    updateFooter(state);
    renderRecent(state.recent);
  });

  async function loadPlatform(): Promise<void> {
    try {
      const platform: string = await invoke('get_platform_cmd');
      store.setPlatform(
        platform === 'windows' ? 'windows' : platform === 'linux' ? 'linux' : 'macos'
      );
    } catch (err) {
      console.error('[MD Editor] Failed to detect platform:', err);
    }
  }

  await refreshRecent();
  await loadPlatform();
}

init();
