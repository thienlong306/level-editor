import { parts } from './dom';
import { MAX_PAUSE, MAX_START, speedLimits, USUAL } from './motion';
import { setValue, type Path } from './json';
import {
  addPoint, drawOrder, inheritOrder, inheritsOrder, is3d, movePoint, orderOf, orderProblem, removePoint, setOrder, sizeOf, type Scene, type Stop, type Thing,
} from './scene';

/** What the panel needs from the tool. */
export interface Desk {
  text: string; scene: Scene; things: Thing[]; clips: string[]; playing: boolean;
  nameOf(t: Thing): string;
  /** Takes over a new text of scene.json. */
  change(text: string): void;
  languages: { code: string; name: string }[];
  /** The text of a key in a language. */
  word(code: string, key: string): string;
  setWord(code: string, key: string, value: string): void;
  has(path: string): boolean;
  /** The size of a picture of the scene that is loaded. */
  sizeOf(path: string): { width: number; height: number } | undefined;
  /** Takes a file into the scene. {@code next} is the text of scene.json that goes with it, {@code id} the object it belongs to, or null. */
  put(path: string, file: Blob, next: string, id: string | null): void;
  /** Plays a sound file of the scene. */
  hear(path: string): void;
  /** Uses the view that is shown now for the opening of the scene. */
  startHere(): void;
  makeThumbnail(): void;
  /** Takes the open scene off the page; only where scenes are kept in the browser. */
  dropScene?(): void;
  /** Makes the icon of an object from its picture or its model. */
  makeIcon(t: Thing): void;
  /** Takes the plain background out of the picture of an object. */
  cutOut(t: Thing): void;
  /** Tells the user why something was not done. */
  complain(message: string): void;
  play(on: boolean): void;
}

const { el, number, select, check, button } = parts;

/** Tells whether the pictures of two things of a 2D scene cover a common place. */
function meet(a: Thing, b: Thing): boolean {
  const [p, q] = [sizeOf(a), sizeOf(b)];
  return Math.abs(a.entry.x - b.entry.x) < (p.width + q.width) / 2 && Math.abs(a.entry.y - b.entry.y) < (p.height + q.height) / 2;
}

/** The part "in front or behind" for the selected thing. */
export function orderPanel(d: Desk, t: Thing): HTMLElement[] {
  if (is3d(d.scene)) return [el('p', 'Màn 3D: vật nào gần camera hơn thì che vật kia. Kéo vật ra trước hoặc ra sau để đổi.', 'hint')];
  const order = orderOf(t);
  const layer = number('layer', 'Lớp', order.layer, { step: 1 }, (v) => d.change(setOrder(d.text, t, { ...order, layer: Math.round(v ?? 0) })));
  if (t.kind === 'piece') {
    const layers = d.things.filter((o) => o.kind === 'piece' && o !== t).map((o) => orderOf(o).layer);
    const to = (value: number) => () => d.change(setOrder(d.text, t, { ...order, layer: value }));
    const row = el('div', '', 'row');
    row.append(button('Trước mọi trang trí', to(Math.max(order.layer, ...layers.map((v) => v + 1)))), button('Sau mọi trang trí', to(Math.min(order.layer, ...layers.map((v) => v - 1)))));
    return [row, layer, el('p', 'Lớp lớn hơn thì nằm trên. Muốn đổi cho riêng một đồ vật, hãy chọn đồ vật đó.', 'hint')];
  }
  const drawn = drawOrder(d.things).map((o) => o.key);
  const pieces = d.things.filter((o) => o.kind === 'piece').sort((a, b) => Number(meet(t, b)) - Number(meet(t, a)));
  const rows = pieces.map((p) => {
    const now = order.front.includes(p.id) ? 'front' : order.behind.includes(p.id) ? 'behind' : 'auto';
    const row = el('div', '', 'order');
    const over = drawn.indexOf(t.key) > drawn.indexOf(p.key);
    row.append(el('span', `${d.nameOf(p)}${meet(t, p) ? ' (đang chồng)' : ''}`));
    const choice = el('div', '', 'choice');
    for (const [value, label, title] of [
      ['behind', 'Sau', 'Trang trí này che đồ vật'], ['auto', now === 'auto' ? `Tự động (${over ? 'trước' : 'sau'})` : 'Tự động', 'Theo số lớp'], ['front', 'Trước', 'Đồ vật nằm trên trang trí này'],
    ] as const) {
      const b = button(label, () => d.change(setOrder(d.text, t, {
        layer: order.layer,
        front: [...order.front.filter((id) => id !== p.id), ...(value === 'front' ? [p.id] : [])],
        behind: [...order.behind.filter((id) => id !== p.id), ...(value === 'behind' ? [p.id] : [])],
      })));
      b.title = title;
      b.dataset.f = `order-${p.id}-${value}`;
      b.setAttribute('aria-pressed', String(now === value));
      choice.append(b);
    }
    row.append(choice);
    return row;
  });
  const problem = orderProblem(d.things, t);
  return [
    ...rows, ...(problem ? [el('p', problem, 'warn')] : []), layer,
    ...(t.kind !== 'copy' ? [] : inheritsOrder(t) ? [el('p', 'Đang theo vật gốc. Chỉnh ở đây thì bản sao có thứ tự riêng.', 'hint')]
      : [button('Theo lại vật gốc', () => d.change(inheritOrder(d.text, t)))]),
  ];
}

/** The part "movement" for the selected thing. */
export function movePanel(d: Desk, t: Thing): HTMLElement[] {
  const solid = is3d(d.scene);
  const move = t.entry.move;
  const set = (path: Path, value: unknown): void => d.change(setValue(d.text, [...t.path, ...path], value));
  const out: HTMLElement[] = [];
  if (solid && d.clips.length > 0) {
    const animation = t.entry.animation ?? t.owner.animation;
    out.push(select('animation', 'Động tác', animation ? animation.clip ?? d.clips[0] : '', [['', 'Đứng yên'], ...d.clips.map((c): [string, string] => [c, c])], (v) =>
      v === '' ? set(['animation'], undefined) : t.entry.animation ? set(['animation', 'clip'], v) : set(['animation'], { clip: v })));
  }
  if (!move) {
    out.push(button('Cho di chuyển', () => d.change(addPoint(d.text, d.scene, t))));
    return out;
  }
  const limit = speedLimits(!solid);
  const range = { min: 0, max: MAX_PAUSE, step: 0.5 };
  out.push(
    button(d.playing ? '■ Dừng' : '▶ Chạy thử', () => d.play(!d.playing), 'main'),
    select('mode', 'Kiểu', move.mode ?? USUAL.mode, [['ping_pong', 'Đi rồi quay lại'], ['loop', 'Đi vòng tròn']], (v) => set(['move', 'mode'], v)),
    number('speed', solid ? 'Tốc độ (mét/giây)' : 'Tốc độ (điểm ảnh/giây)', move.speed, { ...limit, step: solid ? 0.05 : 5 }, (v) => set(['move', 'speed'], v)),
    number('pause', 'Nghỉ ở mỗi điểm (giây)', move.pause_seconds, { ...range, usual: USUAL.pause }, (v) => set(['move', 'pause_seconds'], v)),
    number('start', 'Bắt đầu sớm (giây)', move.start_seconds, { ...range, max: MAX_START, usual: USUAL.start }, (v) => set(['move', 'start_seconds'], v)),
  );
  if (solid) {
    const face = move.face_ahead ? 'ahead' : move.flip ? 'flip' : '';
    out.push(select('face', 'Hướng mặt', face, [['', 'Giữ nguyên'], ['ahead', 'Nhìn theo hướng đi'], ['flip', 'Xoay từ hướng ban đầu']], (v) => {
      const text = setValue(d.text, [...t.path, 'move', 'face_ahead'], v === 'ahead' ? true : undefined);
      d.change(setValue(text, [...t.path, 'move', 'flip'], v === 'flip' ? true : undefined));
    }));
    if (d.clips.length > 0) out.push(select('walk', 'Động tác khi đi', move.clip ?? '', clipChoices(d.clips), (v) => set(['move', 'clip'], v || undefined)));
  } else out.push(check('flip', 'Lật ảnh khi đi sang trái', move.flip ?? USUAL.flip, (v) => set(['move', 'flip'], v)));

  out.push(el('h3', 'Các điểm đi tới'), el('p', 'Kéo các chấm xanh trên màn, hoặc gõ số. Vật luôn xuất phát từ vị trí của nó.', 'hint'));
  move.points.forEach((p, i) => out.push(pointRow(d, t, p, i, set)));
  out.push(button('+ Thêm điểm', () => d.change(addPoint(d.text, d.scene, t))), button('Bỏ di chuyển', () => set(['move'], undefined)));
  return out;
}

const clipChoices = (clips: string[]): [string, string][] => [['', 'Như lúc đứng'], ...clips.map((c): [string, string] => [c, c])];

function pointRow(d: Desk, t: Thing, p: Stop, i: number, set: (path: Path, value: unknown) => void): HTMLElement {
  const solid = is3d(d.scene);
  const row = el('div', '', 'point');
  const places = el('div', '', 'places');
  places.append(el('b', String(i + 1)));
  for (const axis of solid ? (['x', 'y', 'z'] as const) : (['x', 'y'] as const)) {
    const box = number(`point-${i}-${axis}`, '', p[axis], { step: solid ? 0.01 : 1 }, (v) => {
      if (v !== undefined) d.change(movePoint(d.text, d.scene, t, i, { ...p, [axis]: v }));
    });
    box.querySelector('input')!.setAttribute('aria-label', `Điểm ${i + 1}, ${axis}`);
    places.append(box);
  }
  const away = button('✕', () => d.change(removePoint(d.text, t, i)));
  away.title = 'Xoá điểm này';
  away.setAttribute('aria-label', `Xoá điểm ${i + 1}`);
  places.append(away);
  row.append(places);
  if (solid) {
    const at: Path = ['move', 'points', i];
    row.append(
      number(`stop-${i}-pause`, 'Nghỉ (giây)', p.pause_seconds, { min: 0, max: MAX_PAUSE, step: 0.5, usual: 'chung' }, (v) => set([...at, 'pause_seconds'], v)),
      number(`stop-${i}-turn`, 'Quay về hướng (độ)', p.turn, { step: 5, usual: 'theo đường' }, (v) => set([...at, 'turn'], v)),
    );
    if (d.clips.length > 0) row.append(select(`stop-${i}-clip`, 'Động tác khi nghỉ', p.clip ?? '', clipChoices(d.clips), (v) => set([...at, 'clip'], v || undefined)));
  }
  return row;
}
