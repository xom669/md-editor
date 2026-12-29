/*
 * MD Editor — Application state store.
 *
 * Simple observable state container. Components subscribe to changes
 * and re-render the parts they care about.
 */

export type Mode = 'source' | 'split' | 'preview';
export type Eol = 'lf' | 'crlf';
export type ColorTheme = 'light' | 'dark' | 'oceanic-depth' | 'neon-glitch' | 'tech-noir';

export interface FileState {
  path: string | null;
  content: string;
  eol: Eol;
  bom: boolean;
  encoding: string;
  size: number;
  modified: boolean; // unsaved changes
}

export interface RecentFile {
  path: string;
  name: string;
}

export interface AppState {
  file: FileState;
  mode: Mode;
  theme: 'light' | 'dark';
  colorTheme: ColorTheme;
  sidebarOpen: boolean;
  softWrap: boolean;
  lineNumbers: boolean;
  recent: RecentFile[];
  watching: boolean;
  platform: 'macos' | 'windows' | 'linux';
}

const initialState: AppState = {
  file: {
    path: null,
    content: '',
    eol: 'lf',
    bom: false,
    encoding: 'utf-8',
    size: 0,
    modified: false,
  },
  mode: 'source',
  theme: 'light',
  colorTheme: 'dark',
  sidebarOpen: true,
  softWrap: true,
  lineNumbers: true,
  recent: [],
  watching: false,
  platform: 'macos',
};

type Listener = (state: AppState) => void;

export class Store {
  private state: AppState;
  private listeners: Set<Listener> = new Set();

  constructor(initial: Partial<AppState> = {}) {
    this.state = { ...initialState, ...initial };
    this.detectTheme();
    this.detectPlatform();
  }

  getState(): AppState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const next = this.state;
    this.listeners.forEach((l) => l(next));
  }

  private detectTheme(): void {
    if (typeof window !== 'undefined' && window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      this.state.theme = media.matches ? 'dark' : 'light';
      this.state.colorTheme = this.state.theme;
      media.addEventListener('change', (e) => {
        const next = e.matches ? 'dark' : 'light';
        const saved = this.readSavedTheme();
        if (!saved) {
          this.set({ theme: next, colorTheme: next });
        } else {
          this.set({ theme: next });
        }
      });
    }
    const saved = this.readSavedTheme();
    if (saved) {
      this.state.colorTheme = saved;
    }
    document.documentElement.setAttribute('color-scheme', this.state.theme);
    document.documentElement.setAttribute('data-theme', this.state.colorTheme);
  }

  private readSavedTheme(): ColorTheme | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      const v = localStorage.getItem('md-editor-theme');
      if (
        v === 'light' ||
        v === 'dark' ||
        v === 'oceanic-depth' ||
        v === 'neon-glitch' ||
        v === 'tech-noir'
      ) {
        return v;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  private detectPlatform(): void {
    if (typeof window === 'undefined') return;
    const ua = navigator.userAgent;
    if (ua.includes('Mac')) this.state.platform = 'macos';
    else if (ua.includes('Win')) this.state.platform = 'windows';
    else this.state.platform = 'linux';
  }

  set(partial: Partial<AppState>): void {
    this.state = { ...this.state, ...partial };
    if (partial.theme) {
      document.documentElement.setAttribute('color-scheme', this.state.theme);
    }
    if (partial.colorTheme) {
      document.documentElement.setAttribute('data-theme', this.state.colorTheme);
    }
    this.emit();
  }

  setColorTheme(colorTheme: ColorTheme): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('md-editor-theme', colorTheme);
      }
    } catch {
      // ignore storage errors
    }
    this.set({ colorTheme });
  }

  setSidebarOpen(open: boolean): void {
    this.set({ sidebarOpen: open });
  }

  // Convenience setters
  setFileContent(content: string): void {
    this.state = {
      ...this.state,
      file: { ...this.state.file, content, modified: true },
    };
    this.emit();
  }

  setFileLoaded(payload: {
    path: string;
    content: string;
    eol: Eol;
    bom: boolean;
    encoding: string;
    size: number;
  }): void {
    this.state = {
      ...this.state,
      file: {
        path: payload.path,
        content: payload.content,
        eol: payload.eol,
        bom: payload.bom,
        encoding: payload.encoding,
        size: payload.size,
        modified: false,
      },
    };
    this.emit();
  }

  setUnsaved(modified: boolean): void {
    this.state = { ...this.state, file: { ...this.state.file, modified } };
    this.emit();
  }

  setMode(mode: Mode): void {
    this.set({ mode });
  }

  setSoftWrap(v: boolean): void {
    this.set({ softWrap: v });
  }

  setLineNumbers(v: boolean): void {
    this.set({ lineNumbers: v });
  }

  setRecent(recent: RecentFile[]): void {
    this.set({ recent });
  }

  setWatching(v: boolean): void {
    this.set({ watching: v });
  }

  setPlatform(p: AppState['platform']): void {
    this.set({ platform: p });
  }
}

export const store = new Store();
