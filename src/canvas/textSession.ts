import type { Style } from '../doc/model';
import type { CaseMode } from './richText';

/** The text edit in progress. Styling, undo and export go through it while it is open. */
export type TextSession = {
  /** Styles the highlighted letters, or what is typed next when nothing is highlighted. */
  apply: (patch: Partial<Style>) => void;
  /** Proper / Sentence case with bold first letters, on the highlighted text (all of it when nothing is). */
  changeCase: (mode: CaseMode) => void;
  undo: () => void;
  redo: () => void;
  finish: () => void;
};

export const textSession: { current: TextSession | null } = { current: null };
