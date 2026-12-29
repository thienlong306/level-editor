import scene3d from '../game-config/scene3d_config.json';
import sprites from '../game-config/sprite_config.json';
import { boundsOf, drawOrder, hitOf, is3d, orderProblem, sizeOf, type Scene, type Sheet, type Thing } from './scene';

/** Above this number of triangles in a 3D scene a test of the game fails. */
export const MOST_TRIANGLES = 400_000;
/** No side of a picture of a 2D scene may be longer: older phones cannot show it. */
const LONGEST_SIDE = sprites.max_sheet_side;
/** The least part of an object that must be seen, as a test of the game asks. */
const SEEN_PART = 0.5;

export interface Problem { text: string; key?: string }

/** What the checks need to know besides scene.json. */
export interface Facts {
  languages: { code: string; name: string }[];
  /** The name of a text key in a language, or undefined. */
  word(code: string, key: string): string | undefined;
  has(file: string): boolean;
  /** The size of a picture that is loaded. */
  size(file: string): { width: number; height: number } | undefined;
  triangles: number;
  /** The part of a picture that no piece covers, from 0 to 1, or null when it is not known. */
  seen(t: Thing): number | null;
}

/** Lists what the game would log or its tests would refuse. The game stays the judge: this list only says it earlier. */
export function check(scene: Scene, things: Thing[], f: Facts): Problem[] {
  const out: Problem[] = [];
  const say = (text: string, t?: Thing): void => void out.push({ text: t ? `${t.key}: ${text}` : text, key: t?.key });
  const solid = is3d(scene);
  if (scene.targets.length === 0) say('Chưa có vật cần tìm nào. Game cần ít nhất một vật, nên màn này chưa lưu được.');
  if (scene.targets.length === 1) say('Mới có một vật cần tìm. Test của game cần ít nhất hai.');
  for (const { code, name } of f.languages) if (!f.word(code, 'scene_name')?.trim()) say(`Màn chưa có tên ${name}`);

  if (solid) {
    if (f.triangles > MOST_TRIANGLES) say(`Màn có quá ${MOST_TRIANGLES.toLocaleString('vi')} tam giác`);
    for (const [name, what] of [[scene.background?.floor, 'sàn'], [scene.background?.walls, 'tường']]) if (!name || !f.has(`images/${name}`)) say(`Thiếu ảnh ${what}, game sẽ tô màu trơn`);
    const c = { ...scene3d.camera, ...scene.camera };
    if (c.min_tilt > c.max_tilt) say('Góc nghiêng thấp nhất đang lớn hơn góc cao nhất');
  } else {
    const file = `images/${scene.background.image}`;
    const size = f.size(file);
    if (!f.has(file)) say('Chưa có ảnh nền, game sẽ vẽ nền tạm');
    if (size && Math.max(size.width, size.height) > LONGEST_SIDE) say(`Ảnh nền ${size.width} × ${size.height} quá lớn, mỗi cạnh tối đa ${LONGEST_SIDE}`);
    if (size && Math.abs(size.width / size.height - scene.width / scene.height) > 0.01) say(`Ảnh nền ${size.width} × ${size.height} sẽ bị kéo méo vì màn là ${scene.width} × ${scene.height}`);
  }
  for (const name of [scene.audio?.music, scene.audio?.ambience]) if (name && !f.has(`audio/background/${name}`)) say(`Thiếu âm thanh ${name}`);

  const seenIds = new Set<string>();
  for (const t of things) {
    if (t.kind !== 'copy') {
      if (seenIds.has(t.id)) say('Trùng id với vật khác', t);
      seenIds.add(t.id);
      const e = t.entry;
      const folder = `objects/${t.id}`;
      const main = solid ? e.model : e.image;
      if (main && !f.has(`${folder}/${main}`)) say(solid ? 'Chưa có model, game sẽ vẽ hộp tạm' : 'Chưa có ảnh, game sẽ vẽ hình tạm', t);
      if (t.kind === 'target' && !e.icon) say(`Chưa có icon. Bấm "${solid ? 'Chụp icon từ model' : 'Làm icon từ ảnh'}" trong phần Tên và file.`, t);
      if (e.icon && !f.has(`${folder}/${e.icon}`)) say(`Thiếu icon ${e.icon}`, t);
      if (e.sound && !f.has(`${folder}/${e.sound}`)) say(`Thiếu âm thanh ${e.sound}`, t);
      if (!solid) {
        checkSheet(e.sheet, 'sprite sheet');
        checkSheet(e.found_sheet, 'sheet khi tìm thấy');
      }
      if (t.kind === 'target') for (const { code, name } of f.languages) if (!e.name_key || !f.word(code, e.name_key)?.trim()) say(`Chưa có tên ${name}`, t);

      function checkSheet(sheet: Sheet | undefined, what: string): void {
        if (!sheet) return;
        const file = `${folder}/${sheet.image}`;
        if (!f.has(file)) return say(`Thiếu ${what} ${sheet.image}`, t);
        const [s, still] = [f.size(file), f.size(`${folder}/${e.image}`)];
        if (!s || !still) return;
        const [w, h] = [still.width * sheet.columns, still.height * sheet.rows];
        if (s.width !== w || s.height !== h) say(`${what} là ${s.width} × ${s.height}, phải là ${w} × ${h} (${sheet.columns} cột × ${sheet.rows} hàng, mỗi khung bằng ảnh tĩnh)`, t);
        else if (Math.max(w, h) > LONGEST_SIDE) say(`${what} quá lớn, mỗi cạnh tối đa ${LONGEST_SIDE}`, t);
      }
    }
    if (solid) {
      const r = scene.room!;
      if (Math.abs(t.entry.x) > r.width / 2 || Math.abs(t.entry.z!) > r.depth / 2 || t.entry.y < 0 || t.entry.y > r.wall_height) say('Nằm ngoài phòng', t);
      continue;
    }
    if (t.kind === 'piece') continue;
    const order = orderProblem(things, t);
    if (order) say(order, t);
    const { width, height } = sizeOf(t);
    const hit = hitOf(t);
    const b = hit ? boundsOf(hit) : [t.entry.x, t.entry.y, t.entry.x, t.entry.y];
    if (Math.min(b[0], t.entry.x - width / 2) < 0 || Math.min(b[1], t.entry.y - height / 2) < 0 || Math.max(b[2], t.entry.x + width / 2) > scene.width || Math.max(b[3], t.entry.y + height / 2) > scene.height) {
      say('Ảnh hoặc vùng chạm lọt ra ngoài màn', t);
    }
    if (hit && (b[0] > t.entry.x - width / 2 || b[2] < t.entry.x + width / 2) && b[2] - b[0] < width * 0.7) say('Vùng chạm nhỏ hơn hình nhiều, khó bấm trúng', t);
    if (t.kind === 'copy') {
      const other = things.find((o) => o !== t && o.kind !== 'piece' && Math.abs(o.entry.x - t.entry.x) < (sizeOf(o).width + width) / 4 && Math.abs(o.entry.y - t.entry.y) < (sizeOf(o).height + height) / 4);
      if (other) say(`Nằm đè lên ${other.key}`, t);
    }
    const seen = t.entry.move ? null : f.seen(t); // what moves can come out from behind a piece
    if (seen !== null && seen < SEEN_PART) say(`Bị trang trí che ${Math.round((1 - seen) * 100)}%, phải thấy ít nhất một nửa`, t);
  }
  return out;
}

/** The pieces that are drawn over a thing. */
export function piecesOver(things: Thing[], t: Thing): Thing[] {
  const order = drawOrder(things);
  return order.slice(order.findIndex((o) => o.key === t.key) + 1).filter((o) => o.kind === 'piece');
}
