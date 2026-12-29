/*
 * MD Editor — vitest unit tests for the application store.
 *
 * Covers: state initialization, theme detection, file loading,
 * unsaved-changes tracking, mode switching, recent files, platform.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { store, type AppState } from './store';

function resetStore(): AppState {
  return {
    file: { path: null, content: '', eol: 'lf', bom: false, encoding: 'utf-8', size: 0, modified: false },
    mode: 'source',
    theme: 'light',
    colorTheme: 'light',
    sidebarOpen: true,
    softWrap: true,
    lineNumbers: true,
    recent: [],
    watching: false,
    platform: 'macos',
  };
}

describe('Store', () => {
  beforeEach(() => {
    // Create a fresh store instance for each test
    (store as any).state = resetStore();
    (store as any).listeners = new Set();
  });

  it('initializes with default state', () => {
    const s = store.getState();
    expect(s.file.path).toBeNull();
    expect(s.file.content).toBe('');
    expect(s.file.eol).toBe('lf');
    expect(s.file.bom).toBe(false);
    expect(s.file.modified).toBe(false);
    expect(s.mode).toBe('source');
    expect(s.softWrap).toBe(true);
    expect(s.lineNumbers).toBe(true);
  });

  it('setFileLoaded updates file state and clears modified flag', () => {
    store.setFileLoaded({
      path: '/tmp/test.md',
      content: '# Hello',
      eol: 'lf',
      bom: false,
      encoding: 'utf-8',
      size: 6,
    });
    const s = store.getState();
    expect(s.file.path).toBe('/tmp/test.md');
    expect(s.file.content).toBe('# Hello');
    expect(s.file.modified).toBe(false);
  });

  it('setFileContent marks file as modified', () => {
    store.setFileLoaded({
      path: '/tmp/test.md',
      content: '# Hello',
      eol: 'lf',
      bom: false,
      encoding: 'utf-8',
      size: 6,
    });
    store.setFileContent('# Hello\n');
    const s = store.getState();
    expect(s.file.content).toBe('# Hello\n');
    expect(s.file.modified).toBe(true);
  });

  it('setUnsaved toggles modified flag', () => {
    store.setUnsaved(true);
    expect(store.getState().file.modified).toBe(true);
    store.setUnsaved(false);
    expect(store.getState().file.modified).toBe(false);
  });

  it('setMode changes editor mode', () => {
    store.setMode('split');
    expect(store.getState().mode).toBe('split');
    store.setMode('preview');
    expect(store.getState().mode).toBe('preview');
    store.setMode('source');
    expect(store.getState().mode).toBe('source');
  });

  it('setSoftWrap and setLineNumbers toggle display options', () => {
    store.setSoftWrap(false);
    expect(store.getState().softWrap).toBe(false);
    store.setLineNumbers(false);
    expect(store.getState().lineNumbers).toBe(false);
  });

  it('setRecent replaces the recent files list', () => {
    const recent = [
      { path: '/tmp/a.md', name: 'a.md' },
      { path: '/tmp/b.md', name: 'b.md' },
    ];
    store.setRecent(recent);
    expect(store.getState().recent).toEqual(recent);
  });

  it('setWatching toggles the watching flag', () => {
    store.setWatching(true);
    expect(store.getState().watching).toBe(true);
    store.setWatching(false);
    expect(store.getState().watching).toBe(false);
  });

  it('setPlatform accepts valid platforms', () => {
    store.setPlatform('windows');
    expect(store.getState().platform).toBe('windows');
    store.setPlatform('linux');
    expect(store.getState().platform).toBe('linux');
    store.setPlatform('macos');
    expect(store.getState().platform).toBe('macos');
  });

  it('notifies subscribers on state change', () => {
    const spy = vi.fn();
    store.subscribe(spy);
    expect(spy).toHaveBeenCalledTimes(1);
    store.setMode('split');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('setTheme updates document color-scheme attribute', () => {
    store.set({ theme: 'dark' });
    expect(document.documentElement.getAttribute('color-scheme')).toBe('dark');
    store.set({ theme: 'light' });
    expect(document.documentElement.getAttribute('color-scheme')).toBe('light');
  });
});
