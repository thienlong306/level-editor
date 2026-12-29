import scene3d from '../game-config/scene3d_config.json';
import sprites from '../game-config/sprite_config.json';
import { parts } from './dom';
import { attach, attachToScene } from './attach';
import { changeCorners, hitOfKind, resize, setHit, type Slot } from './edit';
import { THUMBNAIL, toPng } from './files';
import { setValue, type Path } from './json';
import type { Desk } from './panel';
import { allowedPlace, is3d, moveThing, parseScene, sizeOf, thingsOf, type Hit, type Scene, type Thing } from './scene';

const { el, number, select, button, text: words, file } = parts;
const PICTURE = 'image/png,image/jpeg,image/webp';
const SOUND = '.mp3,audio/mpeg';
const setter = (d: Desk, start: Path) => (path: Path, value: unknown): void => d.change(setValue(d.text, [...start, ...path], value));

/** Size, turning and touch area of the selected thing. */
export function shapePanel(d: Desk, t: Thing): HTMLElement[] {
  const set = setter(d, t.path);
  if (is3d(d.scene)) {
    const usual = (key: 'turn' | 'scale', value: number): number => (t.kind === 'copy' ? t.owner[key] ?? value : value);
    return [
      number('turn', 'Xoay (độ)', t.entry.turn, { step: 5, usual: usual('turn', 0) }, (v) => set(['turn'], v)),
      number('scale', 'Tỉ lệ', t.entry.scale, { min: 0.01, max: 100, step: 0.05, usual: usual('scale', 1) }, (v) => set(['scale'], v)),
      select('wall', 'Treo trên tường', t.entry.wall ?? '', [['', 'Không'], ['north', 'Tường sau'], ['south', 'Tường trước'], ['east', 'Tường phải'], ['west', 'Tường trái']], (v) => set(['wall'], v || undefined)),
    ];
  }
  const { width, height } = sizeOf(t);
  const out = [
    number('width', 'Rộng', width, { min: 10, step: 1 }, (v) => v !== undefined && d.change(resize(d.text, t, v, (height * v) / width))),
    number('height', 'Cao', height, { min: 10, step: 1 }, (v) => v !== undefined && d.change(resize(d.text, t, width, v))),
    el('p', 'Gõ Rộng thì Cao đổi theo tỉ lệ. Kéo ô vuông cam để đổi cỡ, giữ Shift để kéo tự do.', 'hint'),
  ];
  if (t.kind === 'copy') {
    if (t.entry.width !== undefined || t.entry.height !== undefined) {
      out.push(button('Cỡ như vật gốc', () => d.change(setValue(setValue(d.text, [...t.path, 'width'], undefined), [...t.path, 'height'], undefined))));
    }
    out.push(el('p', 'Góc xoay và vùng chạm của bản sao theo vật gốc.', 'hint'));
    return out;
  }
  out.push(number('rotation', 'Xoay (độ)', t.entry.rotation, { step: 5, usual: 0 }, (v) => set(['rotation'], v)));
  if (t.kind === 'piece') return out;

  const hit = t.entry.hit!;
  const hitTo = (h: Hit): void => d.change(setHit(d.text, t, h));
  out.push(
    el('h3', 'Vùng chạm'),
    select('hit', 'Hình', hit.type, [['circle', 'Hình tròn'], ['rect', 'Chữ nhật'], ['polygon', 'Đa giác']], (v) => hitTo(hitOfKind(t, v as Hit['type']))),
  );
  if (hit.type === 'polygon') {
    const row = el('div', '', 'row');
    row.append(button('+ Thêm góc', () => d.change(changeCorners(d.text, t, true))), button('− Bớt góc', () => d.change(changeCorners(d.text, t, false))));
    out.push(row, el('p', 'Kéo các chấm xanh lá để vẽ theo hình.', 'hint'));
    return out;
  }
  out.push(
    number('hit-x', 'Tâm x', hit.x, { step: 1 }, (v) => v !== undefined && hitTo({ ...hit, x: v })),
    number('hit-y', 'Tâm y', hit.y, { step: 1 }, (v) => v !== undefined && hitTo({ ...hit, y: v })),
  );
  if (hit.type === 'circle') out.push(number('hit-r', 'Bán kính', hit.radius, { min: 5, step: 1 }, (v) => v !== undefined && hitTo({ ...hit, radius: v })));
  else {
    out.push(
      number('hit-w', 'Rộng', hit.width, { min: 10, step: 1 }, (v) => v !== undefined && hitTo({ ...hit, width: v })),
      number('hit-h', 'Cao', hit.height, { min: 10, step: 1 }, (v) => v !== undefined && hitTo({ ...hit, height: v })),
    );
  }
  out.push(button('Đặt lại quanh hình', () => hitTo(hitOfKind(t, hit.type))));
  return out;
}

/** Names and files of the selected thing. */
export function filesPanel(d: Desk, t: Thing): HTMLElement[] {
  if (t.kind === 'copy') return [el('p', 'Bản sao dùng tên và file của vật gốc.', 'hint')];
  const target = t.kind === 'target';
  const solid = is3d(d.scene);
  const e = t.entry;
  const out: HTMLElement[] = [];
  if (target) for (const { code, name } of d.languages) out.push(words(`name-${code}`, `Tên (${name})`, d.word(code, e.name_key!), (v) => d.setWord(code, e.name_key!, v)));

  const pathOf = (name: string): string => `objects/${t.id}/${name}`;
  const plain = (slot: Slot, label: string, accept: string, needed: boolean): void => {
    const now = e[slot] as string | undefined;
    out.push(file(label, now, now !== undefined && d.has(pathOf(now)), accept, (f) => void take(d, async () => {
      const a = await attach(d.text, t, slot, f);
      d.put(a.path, a.blob, a.text, t.id);
    }), needed ? undefined : () => d.change(setValue(d.text, [...t.path, slot], undefined))));
    if (slot === 'sound' && now && d.has(pathOf(now))) out.push(button('▶ Nghe', () => d.hear(pathOf(now))));
  };
  if (solid) plain('model', 'Model (.glb)', '.glb', true);
  else {
    plain('image', 'Ảnh', PICTURE, true);
    if (e.image && d.has(pathOf(e.image))) out.push(button('Tách nền trơn', () => d.cutOut(t)));
  }
  if (target) {
    plain('icon', 'Icon trong danh sách', PICTURE, true); // a test of the game wants an icon for every object
    const from = solid ? e.model : e.image;
    if (from && d.has(pathOf(from))) out.push(button(solid ? 'Chụp icon từ model' : 'Làm icon từ ảnh', () => d.makeIcon(t)));
    plain('sound', 'Âm thanh khi tìm thấy (.mp3)', SOUND, false);
  }
  if (!solid) {
    out.push(...sheetPart(d, t, 'sheet', 'Sprite sheet'));
    if (target) out.push(...sheetPart(d, t, 'found_sheet', 'Sheet khi tìm thấy'));
  }
  const color = el('input') as HTMLInputElement;
  color.type = 'color';
  color.value = e.placeholder?.color ?? '#888888';
  color.onchange = () => d.change(e.placeholder ? setValue(d.text, [...t.path, 'placeholder', 'color'], color.value) : setValue(d.text, [...t.path, 'placeholder'], { color: color.value }));
  const label = el('label', '', 'field');
  label.append(el('span', 'Màu hình tạm'), color);
  out.push(label);
  return out;
}

function sheetPart(d: Desk, t: Thing, slot: 'sheet' | 'found_sheet', label: string): HTMLElement[] {
  const sheet = t.entry[slot];
  const set = setter(d, [...t.path, slot]);
  const row = file(label, sheet?.image, sheet !== undefined && d.has(`objects/${t.id}/${sheet.image}`), PICTURE, (f) => void take(d, async () => {
    const a = await attach(d.text, t, slot, f, d.sizeOf(`objects/${t.id}/${t.entry.image}`));
    d.put(a.path, a.blob, a.text, t.id);
  }), () => d.change(setValue(d.text, [...t.path, slot], undefined)));
  if (!sheet) return [row];
  const usual = slot === 'sheet' ? sprites : sprites.found_sheet;
  const most = slot === 'sheet' ? 8 : sprites.found_sheet.max_frames_per_second;
  const whole = (key: 'columns' | 'rows', name: string): HTMLElement =>
    number(`${slot}-${key}`, name, sheet[key], { min: 1, max: 16, step: 1 }, (v) => v !== undefined && set([key], Math.round(v)));
  const box = el('div', '', 'point');
  box.append(
    whole('columns', 'Số cột'), whole('rows', 'Số hàng'),
    number(`${slot}-frames`, 'Số khung', sheet.frames, { min: 1, max: sheet.columns * sheet.rows, step: 1, usual: sheet.columns * sheet.rows }, (v) => set(['frames'], v === undefined ? v : Math.round(v))),
    number(`${slot}-fps`, 'Khung mỗi giây', sheet.frames_per_second, { min: 0.5, max: most, step: 0.5, usual: usual.frames_per_second }, (v) => set(['frames_per_second'], v)),
    select(`${slot}-mode`, 'Kiểu chạy', sheet.mode ?? usual.mode, [['ping_pong', 'Tới rồi lui'], ['loop', 'Lặp từ đầu']], (v) => set(['mode'], v)),
  );
  return [row, box];
}

/** Does something with a file the user chose, and says so when the file cannot be read. */
async function take(d: Desk, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (e) {
    d.complain(/\.mp3/.test((e as Error).message) ? (e as Error).message : 'Không đọc được file này.');
  }
}

/** The settings of the scene, shown while nothing is selected. */
export function scenePanels(d: Desk): HTMLElement[] {
  const s: Scene = d.scene;
  const solid = is3d(s);
  const set = setter(d, []);
  const names = d.languages.map(({ code, name }) => words(`scene-${code}`, `Tên màn (${name})`, d.word(code, 'scene_name'), (v) => d.setWord(code, 'scene_name', v)));
  const rules = [
    number('hints', 'Số gợi ý', s.hints_per_scene, { min: 0, max: 99, step: 1, usual: 3 }, (v) => set(['hints_per_scene'], v === undefined ? v : Math.round(v))),
    number('max-zoom', 'Phóng to tối đa (lần)', s.max_zoom_factor, { min: 1, max: 50, step: 0.5, usual: 3 }, (v) => set(['max_zoom_factor'], v)),
    number('start-zoom', 'Phóng to lúc mở màn', s.start_zoom, { min: 1, max: s.max_zoom_factor ?? 3, step: 0.1, usual: 1 }, (v) => set(['start_zoom'], v)),
    button(solid ? 'Mở màn với góc nhìn hiện tại' : 'Mở màn nhìn vào giữa khung hiện tại', () => d.startHere()),
  ];
  const size: HTMLElement[] = [];
  if (solid) {
    const room = s.room!;
    for (const [key, name] of [['width', 'Phòng rộng (mét)'], ['depth', 'Phòng sâu (mét)'], ['wall_height', 'Tường cao (mét)']] as const) {
      size.push(number(`room-${key}`, name, room[key], { min: 0.1, max: 100, step: 0.1 }, (v) => v !== undefined && d.change(insideAgain(setValue(d.text, ['room', key], v)))));
    }
    const c = scene3d.camera;
    for (const [key, name, min, max] of [
      ['turn', 'Camera: hướng (độ)', 0, 360], ['tilt', 'Camera: nghiêng (độ)', c.lowest_tilt, c.highest_tilt], ['min_tilt', 'Nghiêng thấp nhất', c.lowest_tilt, c.highest_tilt], ['max_tilt', 'Nghiêng cao nhất', c.lowest_tilt, c.highest_tilt],
      ['distance', 'Camera: khoảng cách (mét)', c.shortest_distance, c.longest_distance], ['look_height', 'Camera: nhìn ở độ cao (mét)', 0, 50], ['field_of_view', 'Camera: góc nhìn (độ)', c.narrowest_view, c.widest_view],
    ] as const) {
      size.push(number(`camera-${key}`, name, s.camera?.[key], { min, max, step: key === 'distance' || key === 'look_height' ? 0.1 : 1, usual: c[key] }, (v) =>
        s.camera ? set(['camera', key], v) : v !== undefined && set(['camera'], { [key]: v })));
    }
  } else {
    for (const [key, name] of [['width', 'Rộng'], ['height', 'Cao']] as const) {
      size.push(number(`scene-${key}`, name, s[key], { min: 100, max: 8192, step: 1 }, (v) => v !== undefined && d.change(insideAgain(setValue(d.text, [key], Math.round(v))))));
    }
  }

  const files: HTMLElement[] = [];
  const sounds: HTMLElement[] = [];
  const picture = (key: 'image' | 'floor' | 'walls', label: string): void => {
    const now = s.background?.[key];
    files.push(file(label, now, now !== undefined && d.has(`images/${now}`), PICTURE, (f) => void take(d, async () => {
      const a = await attachToScene(d.text, key === 'image' ? 'background' : key, f);
      d.put(a.path, a.blob, a.text, null);
    })));
  };
  if (solid) {
    picture('floor', 'Ảnh sàn (lặp mỗi 2 mét)');
    picture('walls', 'Ảnh tường (lặp mỗi 2 mét)');
  } else picture('image', 'Ảnh nền');
  const sound = (key: 'music' | 'ambience', label: string): void => {
    const now = s.audio?.[key];
    const path = `audio/background/${now ?? `${key}_loop.mp3`}`;
    sounds.push(file(label, now, now !== undefined && d.has(path), SOUND, (f) => void take(d, async () => {
      const a = await attachToScene(d.text, key, f);
      d.put(a.path, a.blob, a.text, null);
    }), () => set(['audio', key], undefined)));
    if (now && d.has(path)) sounds.push(button('▶ Nghe', () => d.hear(path)));
  };
  sound('music', 'Nhạc nền (.mp3, lặp lại)');
  sound('ambience', 'Tiếng môi trường (.mp3, lặp lại)');
  files.push(
    file('Ảnh thu nhỏ (800 × 900)', 'thumbnail.png', d.has(THUMBNAIL), PICTURE, (f) => void take(d, async () => d.put(THUMBNAIL, await toPng(f), d.text, null))),
    button('Chụp ảnh thu nhỏ từ màn này', () => d.makeThumbnail()),
  );
  sounds.push(el('p', 'Tiếng khi tìm thấy một vật: chọn vật đó, rồi vào "Tên và file".', 'hint'));
  return [parts.fold('🎵 Nhạc của màn', sounds), parts.fold('Tên màn', names), parts.fold('Luật và lúc mở màn', rules), parts.fold(solid ? 'Phòng và camera' : 'Kích thước màn', size), parts.fold('Ảnh của màn', files), ...(d.dropScene ? [button('Xoá màn này khỏi trang', d.dropScene)] : [])];
}

/** Brings everything back into a scene that has become smaller. */
function insideAgain(text: string): string {
  const scene = parseScene(text);
  for (const t of thingsOf(scene)) {
    const to = allowedPlace(scene, t, t.entry);
    if (to.x !== t.entry.x || to.y !== t.entry.y || to.z !== t.entry.z) text = moveThing(text, t, to);
  }
  return text;
}
