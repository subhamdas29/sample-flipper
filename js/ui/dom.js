// Small helpers the views share.
export const $ = (id) => document.getElementById(id);

/** Escape text for markup. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** A button that asks for a second tap, since there are no confirm dialogs in an artifact. */
export function twoTap(button, ask, action, ms = 3000) {
  const label = button.textContent;
  let timer = null;
  const reset = () => {
    clearTimeout(timer);
    timer = null;
    button.textContent = label;
    button.removeAttribute('data-armed');
  };
  button.addEventListener('click', () => {
    if (timer) {
      reset();
      action();
      return;
    }
    button.textContent = ask;
    button.setAttribute('data-armed', '');
    timer = setTimeout(reset, ms);
  });
}

/**
 * Build labelled sliders into `root` from a list of fields.
 * @param {{key:string,label:string,min:number,max:number,step:number,text:(v:number)=>string,ends?:[string,string],
 *   toUi?:(v:number)=>number, fromUi?:(v:number)=>number, reset?:number}[]} fields
 * @param {(key:string, value:number)=>void} onInput
 */
export function sliders(root, prefix, fields, onInput) {
  root.innerHTML = fields.map((f) => `<div class="field">
    <div class="field-row"><label for="${prefix}-${f.key}">${esc(f.label)}</label><output id="${prefix}-${f.key}-out" for="${prefix}-${f.key}"></output></div>
    <input type="range" id="${prefix}-${f.key}" min="${f.min}" max="${f.max}" step="${f.step}">
    ${f.ends ? `<div class="ends" aria-hidden="true"><span>${esc(f.ends[0])}</span><span>${esc(f.ends[1])}</span></div>` : ''}</div>`).join('');
  const els = new Map();
  for (const f of fields) {
    const input = $(`${prefix}-${f.key}`);
    const out = $(`${prefix}-${f.key}-out`);
    const from = f.fromUi || ((v) => v);
    input.addEventListener('input', () => onInput(f.key, from(Number(input.value))));
    // Double-click a slider to put it back.
    if (f.reset !== undefined) input.addEventListener('dblclick', () => onInput(f.key, f.reset));
    els.set(f.key, { f, input, out });
  }
  return {
    els,
    set(values, disabled = false) {
      for (const [key, { f, input, out }] of els) {
        const v = values[key];
        const ui = String((f.toUi || ((x) => x))(v));
        if (input.value !== ui) input.value = ui;
        const text = f.text(v);
        out.textContent = text;
        input.setAttribute('aria-valuetext', text);
        input.disabled = disabled;
      }
    },
  };
}
