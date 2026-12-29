/** What a number may be; {@code usual} is what the game takes when the field is empty. */
interface Range { min?: number; max?: number; step?: number; usual?: number | string }

function el(tag: string, content = '', kind = ''): HTMLElement {
  const e = document.createElement(tag);
  e.textContent = content;
  if (kind) e.className = kind;
  return e;
}

function button(label: string, onclick: () => void, kind = ''): HTMLButtonElement {
  const b = el('button', label, kind) as HTMLButtonElement;
  b.type = 'button';
  b.onclick = onclick;
  return b;
}

function field(label: string, input: HTMLElement): HTMLElement {
  const l = el('label', '', 'field');
  if (label) l.append(el('span', label));
  l.append(input);
  return l;
}

/** A field for a number. An empty one gives undefined; a number outside the range becomes the nearest end. {@code f} names it for the focus. */
function number(f: string, label: string, value: number | undefined, range: Range, onchange: (v: number | undefined) => void): HTMLElement {
  const input = el('input') as HTMLInputElement;
  input.type = 'number';
  input.dataset.f = f;
  input.value = value === undefined ? '' : String(value);
  input.placeholder = range.usual === undefined ? '' : String(range.usual);
  for (const key of ['min', 'max', 'step'] as const) if (range[key] !== undefined) input[key] = String(range[key]);
  input.onchange = () => {
    const v = input.valueAsNumber;
    if (input.validity.badInput) input.value = value === undefined ? '' : String(value);
    else if (Number.isNaN(v)) onchange(undefined);
    else {
      const inside = Math.min(range.max ?? Infinity, Math.max(range.min ?? -Infinity, v));
      input.value = String(inside);
      onchange(inside);
    }
  };
  return field(label, input);
}

function select(f: string, label: string, value: string, choices: [string, string][], onchange: (v: string) => void): HTMLElement {
  const s = el('select') as HTMLSelectElement;
  s.dataset.f = f;
  // A name in the file that is not one of the choices stays visible.
  const all = choices.some(([v]) => v === value) ? choices : [...choices, [value, `${value} (không có)`] as [string, string]];
  s.append(...all.map(([v, name]) => new Option(name, v, false, v === value)));
  s.onchange = () => onchange(s.value);
  return field(label, s);
}

function check(f: string, label: string, value: boolean, onchange: (v: boolean) => void): HTMLElement {
  const input = el('input') as HTMLInputElement;
  input.type = 'checkbox';
  input.dataset.f = f;
  input.checked = value;
  input.onchange = () => onchange(input.checked);
  const l = el('label', '', 'check');
  l.append(input, ` ${label}`);
  return l;
}

function text(f: string, label: string, value: string, onchange: (v: string) => void): HTMLElement {
  const input = el('input') as HTMLInputElement;
  input.dataset.f = f;
  input.value = value;
  input.onchange = () => onchange(input.value.trim());
  return field(label, input);
}

/** A row for a file: its name, a button to choose another one and, for a file that may be missing, one to take it out. */
function file(label: string, name: string | undefined, there: boolean, accept: string, onfile: (f: File) => void, onremove?: () => void): HTMLElement {
  const row = el('div', '', 'file');
  const input = el('input') as HTMLInputElement;
  input.type = 'file';
  input.accept = accept;
  input.hidden = true;
  input.onchange = () => input.files?.[0] && onfile(input.files[0]);
  const about = el('div');
  about.append(el('span', label), el('small', name ? (there ? name : `${name} (chưa có file)`) : 'chưa có', there ? '' : 'missing'));
  const choose = button(there ? 'Đổi' : 'Chọn', () => input.click());
  choose.setAttribute('aria-label', `${there ? 'Đổi' : 'Chọn'} ${label}`);
  row.append(about, input, choose);
  if (name && onremove) {
    const away = button('✕', onremove);
    away.setAttribute('aria-label', `Bỏ ${label}`);
    row.append(away);
  }
  return row;
}

/** The parts of the panel that are open; a part keeps its state when the panel is built anew. */
const closed = new Set<string>();
function fold(title: string, parts: HTMLElement[]): HTMLElement {
  const d = el('details') as HTMLDetailsElement;
  d.open = !closed.has(title);
  d.ontoggle = () => (d.open ? closed.delete(title) : closed.add(title));
  d.append(el('summary', title), ...parts);
  return d;
}

/** The small parts the panel is made of. */
export const parts = { el, button, number, select, check, text, file, fold };
