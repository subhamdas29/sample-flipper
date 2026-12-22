// Undo and redo: a list of project snapshots. Changes close together (a slider drag) count as one.
const WAIT_MS = 350;
const MAX = 60;

// Which sound or pad is being looked at is not a change worth undoing.
const significant = (json) => {
  const { active, brush, ...rest } = json;
  return JSON.stringify(rest, (k, v) => (k === 'selected' ? undefined : v));
};

export class History extends EventTarget {
  /** @param {{toJSON:()=>object}} project @param {(json:object)=>void} apply */
  constructor(project, apply) {
    super();
    this.project = project;
    this.apply = apply;
    this.past = [];
    this.future = [];
    this.timer = null;
    this.holds = 0;
  }

  /** Put off noting changes until release(), so slow work counts as one step. */
  hold() {
    this.holds++;
  }

  release() {
    this.holds--;
    this.touch();
  }

  snap() {
    const json = this.project.toJSON();
    return { key: significant(json), json: structuredClone(json) };
  }

  /** Start over from the project as it is. */
  reset() {
    clearTimeout(this.timer);
    this.timer = null;
    this.past = [this.snap()];
    this.future = [];
    this.dispatchEvent(new Event('change'));
  }

  /** Something may have changed: note it once things settle. */
  touch() {
    if (!this.past.length || this.holds) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.commit(), WAIT_MS);
  }

  commit() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.past.length) return;
    const s = this.snap();
    if (s.key === this.past[this.past.length - 1].key) return;
    this.past.push(s);
    if (this.past.length > MAX) this.past.shift();
    this.future = [];
    this.dispatchEvent(new Event('change'));
  }

  get canUndo() {
    return this.past.length > 1;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  undo() {
    this.commit();
    if (!this.canUndo) return false;
    this.future.push(this.past.pop());
    this.show();
    return true;
  }

  redo() {
    this.commit();
    if (!this.canRedo) return false;
    this.past.push(this.future.pop());
    this.show();
    return true;
  }

  show() {
    this.apply(structuredClone(this.past[this.past.length - 1].json));
    clearTimeout(this.timer);
    this.timer = null;
    this.dispatchEvent(new Event('change'));
  }
}
