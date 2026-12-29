/*
 * MD Editor — CodeMirror 6 editor module.
 *
 * Creates and configures a CodeMirror 6 instance with:
 *   - minimalSetup (special chars, history, drawSelection, highlighting, default/history keymaps)
 *   - markdown language support
 *   - search keymap & search API helpers (find/replace)
 *   - soft wrap and line numbers (toggleable via compartments, no duplicate gutters)
 *   - Exposed API for the app to read/write content, focus, search, etc.
 */

import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { minimalSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { redo, undo } from '@codemirror/commands';
import {
  SearchQuery,
  findNext,
  findPrevious,
  highlightSelectionMatches,
  replaceAll,
  replaceNext,
  search,
  searchKeymap,
  setSearchQuery,
} from '@codemirror/search';

// Compartments allow reconfiguring the editor at runtime (soft wrap, line numbers).
const softWrapCompartment = new Compartment();
const lineNumbersCompartment = new Compartment();

// Annotation marking programmatic document replacements (e.g. file open / new)
// so the change listener does not falsely mark the document as dirty.
const programmaticChange = Annotation.define<boolean>();

export interface EditorCallbacks {
  onChange?: (content: string) => void;
  onCursorActivity?: (line: number, col: number) => void;
}

export function createEditor(
  container: HTMLElement,
  callbacks: EditorCallbacks = {}
): EditorView {
  const extensions = [
    minimalSetup,
    markdown(),
    search({ top: false }),
    keymap.of([...searchKeymap]),
    EditorView.updateListener.of((update) => {
      const isProgrammatic = update.transactions.some((tr) =>
        tr.annotation(programmaticChange)
      );
      if (update.docChanged && !isProgrammatic) {
        callbacks.onChange?.(update.state.doc.toString());
      }
      if (update.selectionSet || update.docChanged) {
        const { head } = update.state.selection.main;
        const pos = update.state.doc.lineAt(head);
        callbacks.onCursorActivity?.(pos.number, head - pos.from + 1);
      }
    }),
    highlightSelectionMatches(),
    softWrapCompartment.of(EditorView.lineWrapping),
    lineNumbersCompartment.of(lineNumbers()),
  ];

  const state = EditorState.create({
    doc: '',
    extensions,
  });

  return new EditorView({
    state,
    parent: container,
  });
}

/** Set the editor content without adding to undo history or triggering dirty state. */
export function setContent(view: EditorView, content: string): void {
  view.dispatch({
    changes: [{ from: 0, to: view.state.doc.length, insert: content }],
    selection: { anchor: 0, head: 0 },
    annotations: [
      Transaction.addToHistory.of(false),
      programmaticChange.of(true),
    ],
  });
}

/** Get the current editor content. */
export function getContent(view: EditorView): string {
  return view.state.doc.toString();
}

/** Focus the editor. */
export function focusEditor(view: EditorView): void {
  view.focus();
}

/** Enable or disable soft wrap. */
export function toggleSoftWrap(view: EditorView, enabled: boolean): void {
  view.dispatch({
    effects: softWrapCompartment.reconfigure(
      enabled ? [EditorView.lineWrapping] : []
    ),
  });
}

/** Enable or disable line numbers. */
export function toggleLineNumbers(view: EditorView, enabled: boolean): void {
  view.dispatch({
    effects: lineNumbersCompartment.reconfigure(
      enabled ? [lineNumbers()] : []
    ),
  });
}

/** Apply a search/replace query to CodeMirror and return the match count. */
export function applySearch(
  view: EditorView,
  searchTerm: string,
  replaceTerm: string
): number {
  const query = new SearchQuery({
    search: searchTerm,
    replace: replaceTerm,
    caseSensitive: false,
    regexp: false,
  });
  view.dispatch({ effects: setSearchQuery.of(query) });
  if (!searchTerm) return 0;

  let count = 0;
  const cursor = query.getCursor(view.state.doc);
  while (!cursor.next().done) {
    count += 1;
    if (count >= 10000) break;
  }
  return count;
}

export function findNextMatch(view: EditorView): boolean {
  return findNext(view);
}

export function findPrevMatch(view: EditorView): boolean {
  return findPrevious(view);
}

export function replaceNextMatch(view: EditorView): boolean {
  return replaceNext(view);
}

export function replaceAllMatches(view: EditorView): boolean {
  return replaceAll(view);
}

export function undoChange(view: EditorView): boolean {
  return undo(view);
}

export function redoChange(view: EditorView): boolean {
  return redo(view);
}

/** Wrap or unwrap the current selection (or word/caret) with inline Markdown markers. */
export function wrapSelection(
  view: EditorView,
  before: string,
  after: string = before,
  placeholder = 'text'
): void {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);

  if (selected.startsWith(before) && selected.endsWith(after) && selected.length >= before.length + after.length) {
    const unwrapped = selected.slice(before.length, selected.length - after.length);
    view.dispatch({
      changes: { from, to, insert: unwrapped },
      selection: { anchor: from, head: from + unwrapped.length },
    });
  } else {
    const inner = selected || placeholder;
    const insert = `${before}${inner}${after}`;
    view.dispatch({
      changes: { from, to, insert },
      selection: {
        anchor: from + before.length,
        head: from + before.length + inner.length,
      },
    });
  }
  view.focus();
}

/** Set or remove a Markdown heading level (0 = paragraph, 1–6 = H1–H6) on the current line(s). */
export function setHeadingLevel(view: EditorView, level: number): void {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from).number;
  const endLine = view.state.doc.lineAt(to).number;
  const prefix = level > 0 ? `${'#'.repeat(Math.min(level, 6))} ` : '';
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let n = startLine; n <= endLine; n += 1) {
    const line = view.state.doc.line(n);
    const match = line.text.match(/^#{1,6}\s+/);
    if (match) {
      changes.push({ from: line.from, to: line.from + match[0].length, insert: prefix });
    } else if (prefix) {
      changes.push({ from: line.from, to: line.from, insert: prefix });
    }
  }

  if (changes.length > 0) {
    view.dispatch({ changes });
  }
  view.focus();
}

/** Toggle a line prefix (e.g. `> `, `- `, `1. `) across the selected line(s). */
export function toggleLinePrefix(view: EditorView, prefix: string, ordered = false): void {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from).number;
  const endLine = view.state.doc.lineAt(to).number;
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  let idx = 1;
  for (let n = startLine; n <= endLine; n += 1) {
    const line = view.state.doc.line(n);
    const targetPrefix = ordered ? `${idx}. ` : prefix;
    const match = ordered
      ? line.text.match(/^\d+\.\s+/)
      : line.text.startsWith(prefix)
        ? [prefix]
        : null;
    if (match) {
      changes.push({ from: line.from, to: line.from + match[0].length, insert: '' });
    } else {
      changes.push({ from: line.from, to: line.from, insert: targetPrefix });
    }
    idx += 1;
  }

  if (changes.length > 0) {
    view.dispatch({ changes });
  }
  view.focus();
}

/** Insert a block snippet (e.g. horizontal rule) on a new line. */
export function insertSnippet(view: EditorView, snippet: string): void {
  const { to } = view.state.selection.main;
  view.dispatch({
    changes: { from: to, to, insert: snippet },
    selection: { anchor: to + snippet.length },
  });
  view.focus();
}
