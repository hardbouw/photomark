import type { Snapshot } from './model';

/**
 * Undo/redo stack. Each committed change records the document state before it,
 * so undo restores exactly what was there (transforms and annotations together).
 */
export class History {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  constructor(private limit = 300) {}

  record(before: Snapshot) {
    this.past.push(before);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(current: Snapshot): Snapshot | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }

  redo(current: Snapshot): Snapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }

  clear() {
    this.past = [];
    this.future = [];
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
}
