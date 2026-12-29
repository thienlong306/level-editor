import './style.css';
import { attach, attachToScene } from './attach';
import { cutPicture } from './cutout';
import { api, canOpenFolder, clearDemo, fillEmpty, firstBackend, lastFolder, openFolder, type Backend } from './backend';
import { DEMO } from './demo';
import { check, MOST_TRIANGLES, type Problem } from './checks';
import { parts } from './dom';
import { addThing, fileName, ID, idFrom, moveHandle, newScene } from './edit';
import { filesOf, pictureSize, THUMBNAIL, toBase64, toPng } from './files';
import { openGemini, refreshGemini } from './geminiPanel';
import { setValue } from './json';
import { movePanel, orderPanel, type Desk } from './panel';
import { runOps, toBox, type Bench, type Done } from './ops';
import { filesPanel, scenePanels, shapePanel } from './props';
import { allowedPlace, duplicate, is3d, moveThing, orderOf, parseScene, remove, thingsOf, type NewFiles, type Point, type Scene, type Thing } from './scene';
import { bring, dropScene, fromDrop, fromInput, hasIndex, inspect, pickUp, type Given } from './transfer';
import { type Device, type PictureOptions, type View } from './view';
import { View2d } from './view2d';
import { View3d } from './view3d';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const picker = $<HTMLSelectElement>('scene');
const save = $<HTMLButtonElement>('save');
const discard = $<HTMLButtonElement>('discard');
const stage = $('stage');
const status = $('status');
const search = $<HTMLInputElement>('search');
/** The place for the scene on an upright phone and beside the list of a desktop window (units of the game). */
const DEVICES: Record<string, Device> = { phone: { width: 450, height: 720 }, desktop: { width: 950, height: 720 } };
const KINDS = { target: 'Cần tìm', copy: 'Bản sao', piece: 'Trang trí' } as const;

/** The files with words, by language code. */
type Texts = Record<string, string>;
/** Everything of a scene that can be undone. */
interface Doc { text: string; texts: Texts }

/** The scene that is open. */
let id = '';
/** The scene as it is on the disk (null for one that is not saved yet), and as it is now in the tool. */
let saved: Doc | null = null;
let text = '';
let texts: Texts = {};
let languages: { code: string; name: string }[] = [];
let ids: string[] = [];
let scene: Scene;
let things: Thing[] = [];
let selected: string | null = null;
let view: View | null = null;
/** The files of the scene that are on the disk, and those that wait for the next save, by their path from its folder. */
let files = new Map<string, string>();
let backend: Backend;
let uploads = new Map<string, { blob: Blob; url: string }>();
let unreadable = new Set<string>();
/** The text and the thing at the start of a drag: every step of a drag starts from there. */
let drag: { text: string; thing: Thing } | null = null;
/** The texts before the last changes, and those that were undone. */
let past: Doc[] = [];
let future: Doc[] = [];
/** Where the files of the new pieces come from that were not saved yet. */
let created: Record<string, NewFiles> = {};
let playing = false;
/** Counts the scenes that were opened, so a slow one that is no longer wanted does not appear. */
let opening = 0;

const dirty = (): boolean => saved === null ? text !== '' : text !== saved.text || uploads.size > 0 || languages.some(({ code }) => texts[code] !== saved!.texts[code]);
const word = (code: string, key: string): string | undefined => (JSON.parse(texts[code] ?? '{}') as Record<string, string>)[key];
/** The name in the language of the tool, or in another one. */
const nameOf = (t: Thing): string => (t.owner.name_key && (word('vi', t.owner.name_key) || languages.map((l) => word(l.code, t.owner.name_key!)).find(Boolean))) || t.id;

/** Where a file can be read: a new one from the memory, the file of a duplicate from the first piece, any other from the disk. */
function source(path: string): { path: string; blob?: Blob; url: string } | null {
  const fresh = uploads.get(path);
  if (fresh) return { path, ...fresh };
  const [folder, object, name] = path.split('/');
  const from = folder === 'objects' ? created[object] : undefined;
  const first = from && Object.entries(from.files).find(([, now]) => now === name)?.[0];
  if (from && first) return source(`objects/${from.from}/${first}`);
  const url = files.get(path);
  return url === undefined ? null : { path, url };
}
const current = (): Thing | undefined => things.find((t) => t.key === selected);

function say(message: string, kind: 'info' | 'error' = 'info'): void {
  status.textContent = message;
  status.className = kind;
}

async function open(next: string): Promise<void> {
  say('Đang mở…');
  const turn = ++opening;
  try {
    const data = await backend.read(next);
    if (turn === opening) await start(next, { text: data.text, texts: data.texts }, data.files);
  } catch (e) {
    if (turn === opening) say((e as Error).message, 'error');
  }
}

/** Shows a scene. {@code disk} lists its files; null means that the scene is new and nothing of it is on the disk. */
async function start(next: string, doc: Doc, disk: Map<string, string> | null): Promise<void> {
  const turn = ++opening;
  view?.destroy();
  view = null;
  stage.replaceChildren();
  for (const url of [...[...uploads.values()].map((u) => u.url), ...files.values()]) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  id = next;
  saved = disk === null ? null : doc;
  ({ text, texts } = doc);
  files = disk ?? new Map();
  uploads = new Map();
  unreadable = new Set();
  selected = null;
  drag = null;
  past = [];
  future = [];
  created = {};
  playing = false;
  $('playAll').textContent = '▶ Chạy thử';
  scene = parseScene(text);
  things = thingsOf(scene);
  document.body.classList.toggle('is3d', is3d(scene));
  showDevice();
  showList();
  showState();
  showPlace();
  const events = {
    pick: select,
    dragStart: () => {
      const thing = current();
      drag = thing ? { text, thing } : null;
      if (drag) remember();
    },
    dragTo: (to: Point) => drag && show(movedTo(drag.text, drag.thing, to)),
    handleTo: (name: string, to: Point, free: boolean) => drag && show(moveHandle(drag.text, drag.thing, name, to, free)),
    file: (path: string) => source(path)?.url ?? null,
    broken: (path: string) => void (turn === opening && unreadable.add(path)),
  };
  const made = await (is3d(scene) ? View3d : View2d).open(stage, scene, things, events);
  if (turn !== opening) return made.destroy();
  view = made;
  for (const box of document.querySelectorAll<HTMLInputElement>('[data-option]')) made.setOption(box.dataset.option as 'hits', box.checked);
  view.showDevice(DEVICES[$<HTMLSelectElement>('device').value] ?? null);
  view.update(scene, things); // a number may have been typed while the files were loading
  view.select(selected);
  showState();
  showPlace();
  showNote();
  say(`Đã mở ${id}: ${things.length} vật`);
}

/** The text with a thing at another place, starting from a text in which it was not moved yet. */
const movedTo = (from: string, t: Thing, to: Point): string => moveThing(from, t, allowedPlace(parseScene(from), t, to));

/** Keeps the text of this moment for an undo. */
function remember(): void {
  const last = past.at(-1);
  if (last?.text !== text || last.texts !== texts) past.push({ text, texts });
  future = [];
}

/** Changes the scene in one step that can be undone. */
function change(next: string, words: Texts = texts): void {
  if (next === text && words === texts) return showPlace(); // a field may show a number that was not taken over
  remember();
  show(next, words);
}

/** Shows another text of the scene. */
function show(next: string, words: Texts = texts): void {
  if (next === text && words === texts) return;
  const before = things.map((t) => t.key).join();
  const renamed = words !== texts;
  text = next;
  texts = words;
  scene = parseScene(text);
  things = thingsOf(scene);
  view?.update(scene, things);
  if (renamed || things.map((t) => t.key).join() !== before) {
    showList();
    if (selected !== null && !current()) select(null);
  }
  showState();
  showPlace();
}

function step(from: Doc[], to: Doc[]): void {
  let next = from.pop();
  if (next?.text === text && next.texts === texts) next = from.pop(); // a drag that ended where it began
  if (next === undefined) return showState();
  to.push({ text, texts });
  show(next.text, next.texts);
  showState();
}

function play(on: boolean): void {
  playing = on;
  view?.play(on);
  $('playAll').textContent = on ? '■ Dừng' : '▶ Chạy thử';
  showPlace();
}

/** Remembers where the files of a duplicated piece come from. Those of a piece that is not saved yet are still the ones of the first. */
function adopt(key: string, from: Thing, made: NewFiles): void {
  const first = created[made.from];
  created[key] = first ? { from: first.from, files: Object.fromEntries(Object.entries(first.files).map(([old, name]) => [old, made.files[name] ?? name])) } : made;
  view?.alias(key, from.id);
}

function twice(): void {
  const t = current();
  if (!t || !view) return;
  const made = duplicate(text, scene, things, t);
  if (made.made) {
    adopt(made.id, t, made.made);
  }
  change(made.text);
  select(made.key);
}

function erase(): void {
  const t = current();
  if (!t) return;
  if (t.kind === 'target' && scene.targets.length === 1) return say('Màn phải còn ít nhất một vật cần tìm.', 'error');
  const next = remove(text, things, t);
  const key = t.kind === 'target' ? t.entry.name_key : undefined;
  const used = key !== undefined && parseScene(next).targets.some((o) => o.name_key === key);
  const words = key === undefined || used ? texts : Object.fromEntries(Object.entries(texts).map(([code, all]) => [code, setValue(all, [key], undefined)]));
  select(null);
  change(next, words);
  say(`Đã xoá ${nameOf(t)}. Ctrl+Z để lấy lại.`);
}

function select(key: string | null): void {
  selected = key;
  view?.select(key);
  for (const row of document.querySelectorAll<HTMLElement>('#list button')) row.classList.toggle('picked', row.dataset.key === key);
  document.querySelector('#list .picked')?.scrollIntoView({ block: 'nearest' });
  showPlace();
}

/** Takes a file into the scene. It is written to the disk when the scene is saved. */
async function put(path: string, blob: Blob, next: string, object: string | null, words: Texts = texts): Promise<void> {
  const old = uploads.get(path);
  if (old) URL.revokeObjectURL(old.url);
  uploads.set(path, { blob, url: URL.createObjectURL(blob) });
  unreadable.delete(path);
  change(next, words);
  await view?.reload(object);
  showState();
  showPlace();
}

function showList(): void {
  const wanted = search.value.trim().toLowerCase();
  const rows: HTMLElement[] = [];
  for (const [kind, title] of [['target', 'Cần tìm'], ['piece', 'Trang trí']] as const) {
    const found = things.filter((t) => (t.kind === 'piece') === (kind === 'piece') && `${nameOf(t)} ${t.key}`.toLowerCase().includes(wanted));
    const head = document.createElement('h2');
    head.textContent = `${title} (${found.length})`;
    rows.push(head, ...found.map((t) => {
      const row = document.createElement('button');
      row.dataset.key = t.key;
      row.className = `${t.kind}${t.key === selected ? ' picked' : ''}`;
      row.textContent = t.kind === 'copy' ? `↳ bản sao ${t.key.split('#')[1]}` : nameOf(t);
      row.title = t.key;
      row.onclick = () => select(t.key);
      return row;
    }));
  }
  $('list').replaceChildren(...rows);
}

function showState(): void {
  save.disabled = discard.disabled = !dirty();
  $<HTMLButtonElement>('undo').disabled = past.length === 0;
  $<HTMLButtonElement>('redo').disabled = future.length === 0;
  document.title = `${dirty() ? '● ' : ''}${id} – Level Editor`;
  clearTimeout(checking);
  checking = window.setTimeout(showProblems, 150);
}

let checking = 0;
/** Lists what is wrong with the scene. It waits a moment, so a drag is not slowed down. */
function showProblems(): void {
  if (!view) return;
  const found = findProblems();
  $('problemCount').textContent = found.length > 0 ? `${found.length} điều cần xem` : 'Không thấy lỗi';
  $('problems').replaceChildren(...found.map((p) => problemRow(p)));
  refreshGemini();
}

function findProblems(): Problem[] {
  if (!view) return [];
  const triangles = view.triangles?.() ?? 0;
  $('triangles').textContent = triangles > 0 ? `${Math.round(triangles).toLocaleString('vi')} / ${MOST_TRIANGLES.toLocaleString('vi')} tam giác` : '';
  return [
    ...[...unreadable].map((path) => ({ text: `Không đọc được file ${path}` })),
    ...check(scene, things, { languages, word, triangles, has: (path) => source(path) !== null, size: (path) => view!.size(source(path)?.path ?? path) ?? view!.size(path), seen: (t) => view!.seen(t) }),
  ];
}

function problemRow({ text: content, key }: Problem): HTMLElement {
  if (key === undefined) return parts.el('p', content);
  const row = parts.button(content, () => select(key));
  row.title = 'Chọn vật này';
  return row;
}

function showPlace(): void {
  const t = current();
  $('nothing').hidden = t !== undefined;
  $('details').hidden = t === undefined;
  waiting ||= requestAnimationFrame(showPanel);
  if (!t) return;
  $('name').textContent = nameOf(t);
  $('kind').textContent = `${KINDS[t.kind]} · ${t.key}`;
  for (const axis of ['x', 'y', 'z'] as const) {
    const box = $<HTMLInputElement>(axis);
    box.step = is3d(scene) ? '0.01' : '1';
    box.value = String(t.entry[axis] ?? '');
  }
  $('twice').textContent = t.kind === 'piece' ? 'Nhân đôi' : 'Nhân đôi (thêm một chỗ cần tìm)';
}

let waiting = 0;
/** Builds the parts for the order and the movement anew. It waits for the next frame, when the focus is where the user moved it. */
function showPanel(): void {
  waiting = 0;
  const t = current();
  const desk: Desk = {
    text, scene, things, clips: t ? view?.clips(t.id) ?? [] : [], playing, nameOf, change, play, languages,
    word: (code, key) => word(code, key) ?? '',
    setWord: (code, key, value) => change(text, { ...texts, [code]: setValue(texts[code], [key], value) }),
    has: (path) => source(path) !== null,
    sizeOf: (path) => view?.size(path),
    put: (path, blob, next, object) => void put(path, blob, next, object),
    makeIcon: (thing) => void makeIcon(thing),
    cutOut: (thing) => void cutThing(thing),
    hear, startHere, makeThumbnail: () => void makeThumbnail(), dropScene: backend.workspace && saved ? () => void takeOff() : undefined, complain: (message) => say(message, 'error'),
  };
  const focus = (document.activeElement as HTMLElement | null)?.dataset.f;
  if (t) {
    $('panel').replaceChildren(
      parts.fold(is3d(scene) ? 'Xoay và tỉ lệ' : 'Kích thước và vùng chạm', shapePanel(desk, t)), parts.fold('Tên và file', filesPanel(desk, t)),
      parts.fold('Trước và sau', orderPanel(desk, t)), parts.fold('Di chuyển', movePanel(desk, t)));
  } else $('settings').replaceChildren(...scenePanels(desk));
  if (focus) {
    const field = document.querySelector<HTMLInputElement>(`aside [data-f="${CSS.escape(focus)}"]`);
    field?.focus({ preventScroll: true });
    if (field?.type === 'number') field.select();
  }
}

let sound: HTMLAudioElement | null = null;
function hear(path: string): void {
  const playingNow = sound && !sound.paused && sound.dataset.path === path;
  sound?.pause();
  if (playingNow) return;
  sound = new Audio(source(path)?.url);
  sound.dataset.path = path;
  sound.play().catch(() => say('Không phát được file âm thanh này.', 'error'));
}

/** The scene opens with the view that is shown now. */
function startHere(): void {
  const now = view?.startNow();
  if (!now) return;
  let next = text;
  if (now.start_zoom !== undefined) next = setValue(next, ['start_zoom'], now.start_zoom);
  next = setValue(next, ['start_at'], now.start_at);
  if (now.camera) {
    if (scene.camera) for (const key of ['turn', 'tilt'] as const) next = setValue(next, ['camera', key], now.camera[key]);
    else next = setValue(next, ['camera'], now.camera);
  }
  change(next);
  say('Đã đặt góc nhìn lúc mở màn.');
}

async function cutThing(t: Thing): Promise<void> {
  try {
    const cut = await cutPicture(await (await fetch(source(`objects/${t.id}/${t.entry.image}`)!.url)).blob(), true);
    if (!cut) return say('Ảnh này không có nền trơn một màu để tách.', 'error');
    const a = await attach(text, t, 'image', cut);
    await put(a.path, a.blob, a.text, t.id);
    if (t.kind === 'target') await makeIcon(things.find((o) => o.key === t.key)!);
    say('Đã tách nền. Bấm Bỏ thay đổi nếu muốn lấy lại ảnh cũ.');
  } catch {
    say('Không đọc được ảnh này.', 'error');
  }
}

async function makeIcon(t: Thing): Promise<void> {
  try {
    const from = await (await fetch(source(`objects/${t.id}/${t.entry.model ?? t.entry.image}`)!.url)).blob();
    const icon = await view?.icon(from);
    const name = t.entry.icon ?? fileName(t.id, true, 'icon');
    if (icon) await put(`objects/${t.id}/${name}`, icon, t.entry.icon ? text : setValue(text, [...t.path, 'icon'], name), t.id);
  } catch {
    say('Không làm được icon từ file này.', 'error');
  }
}

async function makeThumbnail(): Promise<void> {
  if (!view) return;
  try {
    if (playing) play(false);
    await put(THUMBNAIL, await view.thumbnail(800, 900), text, null);
    say('Đã chụp ảnh thu nhỏ. Bấm Lưu để ghi vào màn.');
  } catch (e) {
    say((e as Error).message, 'error');
  }
}

/** Saves the scene. Returns false when that failed. */
async function store(): Promise<boolean> {
  if (!dirty()) return true;
  const [name, base, sent, words] = [id, saved, text, texts];
  save.disabled = true;
  say('Đang lưu…');
  try {
    const old = new Set(base ? thingsOf(parseScene(base.text)).map((t) => t.id) : []);
    const news = Object.fromEntries(Object.entries(created).filter(([key]) => !old.has(key)));
    // Only the files that the scene still names; what an undo has taken out stays behind.
    const wanted = new Set([...filesOf(parseScene(sent)), THUMBNAIL]);
    const write: Record<string, Blob> = {};
    for (const path of wanted) {
      const from = source(path);
      if (from?.blob) write[path] = from.blob;
    }
    const changed = Object.fromEntries(Object.entries(words).filter(([code, all]) => all !== base?.texts[code]));
    await backend.save(name, { base: base?.text ?? null, text: sent, baseTexts: base?.texts ?? {}, texts: changed, created: news, files: write });
    if (id === name) {
      saved = { text: sent, texts: words };
      // Everything has files of its own now; from here on a deleted object comes back from the trash.
      for (const path of wanted) {
        const from = source(path);
        if (from) files.set(path, from.url);
      }
      for (const path of Object.keys(write)) uploads.delete(path); // its address goes on in the list of the files
      for (const t of thingsOf(parseScene(sent))) delete created[t.id];
      if (!ids.includes(name)) {
        ids.push(name);
        const option = picker.querySelector<HTMLOptionElement>('[data-new]');
        if (option) {
          option.textContent = name;
          delete option.dataset.new;
        }
      }
    }
    say(backend.kind !== 'browser' ? `Đã lưu ${name}` : `Đã lưu ${name} trong trình duyệt. Bấm Xuất ZIP để lấy file về máy.`);
    showState();
    return true;
  } catch (e) {
    say(`Chưa lưu được: ${(e as Error).message}`, 'error');
    showState();
    return false;
  }
}

const mayLeave = (): boolean => !dirty() || confirm('Màn này có thay đổi chưa lưu. Bỏ các thay đổi đó?');

picker.onchange = () => {
  if (picker.value === id) return;
  if (!mayLeave()) return void (picker.value = id);
  for (const old of picker.querySelectorAll<HTMLOptionElement>('[data-new]')) if (!old.selected) old.remove();
  void open(picker.value);
};
save.onclick = () => void store();
discard.onclick = () => {
  if (!mayLeave()) return;
  if (saved) return void open(id);
  picker.querySelector('[data-new]')?.remove();
  void open((picker.value = ids[0]));
};
search.oninput = showList;
$('home').onclick = () => view?.startView();
$('undo').onclick = () => step(past, future);
$('redo').onclick = () => step(future, past);
$('playAll').onclick = () => play(!playing);
$('twice').onclick = twice;
$('erase').onclick = erase;
$('drop').onclick = () => {
  const t = current();
  const y = t && view?.heightBelow(t);
  if (t && typeof y === 'number') change(movedTo(text, t, { ...pointOf(t), y }));
};
const pointOf = (t: Thing): Point => ({ x: t.entry.x, y: t.entry.y, ...(is3d(scene) && { z: t.entry.z }) });
for (const axis of ['x', 'y', 'z'] as const) {
  $<HTMLInputElement>(axis).onchange = (e) => {
    const t = current();
    const box = e.target as HTMLInputElement;
    if (t && box.value !== '' && Number.isFinite(box.valueAsNumber)) change(movedTo(text, t, { ...pointOf(t), [axis]: box.valueAsNumber }));
    box.value = String(current()?.entry[axis] ?? ''); // the place may have been brought back to the edge
  };
}
for (const box of document.querySelectorAll<HTMLInputElement>('[data-option]')) {
  box.onchange = () => view?.setOption(box.dataset.option as 'hits', box.checked);
}
function showDevice(): void {
  const device = DEVICES[$<HTMLSelectElement>('device').value];
  // A 3D view takes the shape of the device; a 2D view shows the whole scene with a frame in it.
  stage.style.aspectRatio = device && is3d(scene) ? `${device.width} / ${device.height}` : '';
  stage.classList.toggle('framed', device !== undefined && is3d(scene));
  stage.classList.toggle('tall', device !== undefined && device.height > device.width);
  view?.showDevice(device ?? null);
}
$('device').onchange = showDevice;

// --- The windows for a new object and a new scene ---

const field = (form: HTMLFormElement, name: string): HTMLInputElement => form.elements.namedItem(name) as HTMLInputElement;
/** Fills the id from the English or the Vietnamese name until the user writes one. */
function suggestId(form: HTMLFormElement, start = ''): void {
  const own = field(form, 'id');
  own.oninput = () => (own.dataset.own = own.value ? '1' : '');
  for (const name of ['name-en', 'name-vi']) {
    field(form, name).oninput = () => {
      if (!own.dataset.own) own.value = start + idFrom(field(form, 'name-en').value || field(form, 'name-vi').value);
    };
  }
}
/** The words of a form in every language. A language without a field of its own gets the first name. */
const namesOf = (form: HTMLFormElement): Record<string, string> => Object.fromEntries(languages.map(({ code }) =>
  [code, (field(form, `name-${code}`)?.value || field(form, 'name-vi').value || field(form, 'name-en').value).trim()]));
const fail = (form: HTMLFormElement, message: string): void => void (form.querySelector('.warn')!.textContent = message);

function openForm(name: string, start = ''): HTMLFormElement {
  const window = $<HTMLDialogElement>(name);
  const form = window.querySelector('form')!;
  form.reset();
  field(form, 'id').dataset.own = '';
  fail(form, '');
  suggestId(form, start);
  window.showModal();
  return form;
}
for (const b of document.querySelectorAll<HTMLButtonElement>('dialog [data-close]')) b.onclick = () => b.closest('dialog')!.close();

$('addThing').onclick = () => {
  const form = openForm('newThing');
  field(form, 'file').accept = is3d(scene) ? '.glb' : 'image/png,image/jpeg,image/webp';
};
$<HTMLDialogElement>('newThing').querySelector('form')!.onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const name = field(form, 'id').value.trim();
  const target = field(form, 'kind').value === 'target';
  if (!ID.test(name)) return fail(form, 'Id chỉ được có chữ không dấu, số, _ và -');
  if (things.some((t) => t.id === name)) return fail(form, `Đã có vật tên ${name}`);
  const words = namesOf(form);
  if (target && Object.values(words).some((w) => !w)) return fail(form, 'Vật cần tìm phải có tên');
  try {
    const chosen = field(form, 'file').files?.[0];
    const solid = is3d(scene);
    const blob = chosen && (solid ? chosen : await toPng(chosen));
    const size = blob && !solid ? await pictureSize(blob) : { width: 1, height: 1 };
    let next = addThing(text, name, target, size.width / size.height);
    const made = thingsOf(parseScene(next)).find((t) => t.id === name)!;
    const at = view?.startNow().start_at;
    if (at) next = movedTo(next, made, solid ? { ...at, y: 0 } : at);
    const all = target ? Object.fromEntries(Object.entries(texts).map(([code, t]) => [code, setValue(t, [`obj_${name}`], words[code])])) : texts;
    $<HTMLDialogElement>('newThing').close();
    if (blob) await put(`objects/${name}/${solid ? made.entry.model : made.entry.image}`, blob, next, name, all);
    else change(next, all);
    select(name);
    if (target && blob) await makeIcon(current()!);
  } catch {
    fail(form, 'Không đọc được file này.');
  }
};

$('addScene').onclick = () => {
  if (!mayLeave()) return;
  openForm('newScene', `scene_${String(ids.length + 1).padStart(2, '0')}_`);
};
$<HTMLDialogElement>('newScene').querySelector('form')!.onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const name = field(form, 'id').value.trim();
  if (!ID.test(name)) return fail(form, 'Id chỉ được có chữ không dấu, số, _ và -');
  if (ids.includes(name)) return fail(form, `Đã có màn tên ${name}`);
  const words = namesOf(form);
  if (Object.values(words).some((w) => !w)) return fail(form, 'Màn phải có tên');
  const solid = field(form, 'kind').value === '3d';
  $<HTMLDialogElement>('newScene').close();
  const all = Object.fromEntries(languages.map(({ code }) => [code, setValue('{\n}\n', ['scene_name'], words[code])]));
  for (const old of picker.querySelectorAll('[data-new]')) old.remove();
  const option = new Option(`${name} (chưa lưu)`, name);
  option.dataset.new = '1';
  picker.append(option);
  picker.value = name;
  await start(name, { text: solid ? newScene(name, true, 5, 5) : newScene(name, false, 2048, 2048), texts: all }, null);
  say('Màn mới chưa nằm trên đĩa. Chọn ảnh nền ở bảng bên phải, thêm ít nhất một vật cần tìm, rồi bấm Lưu.');
};

// --- The game ---

const post = <T>(path: string): Promise<T> => api<T>(path, { method: 'POST', headers: { 'X-Level-Editor': '1' } });

/** Saves first, because the game and its tests read the disk. */
const readyForGame = async (): Promise<boolean> => !dirty() || (confirm('Cần lưu màn trước. Lưu bây giờ?') && (await store()));

$('test').onclick = async () => {
  if (!(await readyForGame())) return;
  const b = $<HTMLButtonElement>('test');
  b.disabled = true;
  b.textContent = 'Đang test…';
  say('Đang chạy test của game, thường mất khoảng một phút. Bạn cứ làm tiếp.');
  try {
    const r = await post<{ ok: boolean; count: number; failures: { test: string; message: string }[]; log: string }>('/test');
    const summary = r.ok ? `${r.count} test đều qua.` : r.failures.length > 0 ? `${r.failures.length} trong ${r.count} test báo lỗi.` : 'Test không chạy được.';
    say(summary, r.ok ? 'info' : 'error');
    const longest = [...things].sort((a, b) => b.id.length - a.id.length);
    $('results').replaceChildren(parts.el('p', summary), ...r.failures.map((f) => {
      const t = f.message.includes(id) || !ids.some((other) => f.message.includes(other)) ? longest.find((o) => f.message.includes(o.id)) : undefined;
      const row = t ? parts.button(f.message, () => {
        $<HTMLDialogElement>('testResult').close();
        select(t.key);
      }) : parts.el('p', f.message);
      row.title = f.test;
      return row;
    }), ...(r.ok || r.failures.length > 0 ? [] : [parts.el('pre', r.log)]));
    $<HTMLDialogElement>('testResult').showModal();
  } catch (e) {
    say((e as Error).message, 'error');
  }
  b.disabled = false;
  b.textContent = 'Chạy test';
};
$('game').onclick = async () => {
  if (!(await readyForGame())) return;
  const b = $<HTMLButtonElement>('game');
  b.disabled = true;
  say('Đang mở game…');
  try {
    say((await post<{ message: string }>('/game')).message);
  } catch (e) {
    say((e as Error).message, 'error');
  }
  b.disabled = false;
};

addEventListener('pointerup', () => {
  drag = null;
  showState();
});
addEventListener('pointercancel', () => (drag = null));
addEventListener('beforeunload', (e) => dirty() && e.preventDefault());
addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  const typing = (e.target as HTMLElement).matches?.('input, select, textarea');
  if (document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y') && e.target !== search && !(e.target instanceof HTMLTextAreaElement)) {
    e.preventDefault();
    if (drag) return;
    if (key === 'y' || e.shiftKey) step(future, past);
    else step(past, future);
  } else if ((e.ctrlKey || e.metaKey) && key === 'd') {
    e.preventDefault();
    twice();
  } else if (e.key === 'Delete' && !typing) erase();
  else if ((e.ctrlKey || e.metaKey) && key === 's') {
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur(); // takes over a number that is still being typed
    void store();
  } else if (e.key === 'Escape') select(null);
});

// --- The door for an agent (cli/level.ts) ---

/** Everything of the open scene that an agent needs to know, in short words. */
function describe(all: boolean): object {
  const solid = is3d(scene);
  const short = (t: Thing): object => {
    const { x, y, z, width, height, turn, scale, wall, move } = t.entry;
    const { layer, front, behind } = orderOf(t);
    const seen = solid ? null : view?.seen(t);
    const clips = view?.clips(t.id) ?? [];
    return {
      id: t.key, kind: t.kind, name: t.owner.name_key && Object.fromEntries(languages.map((l) => [l.code, word(l.code, t.owner.name_key!)])),
      ...(solid ? { x, y, z, turn, scale, wall, model_size: view?.modelSize?.(t.id) ?? undefined, clips: clips.length > 0 ? clips : undefined, clip: (t.entry.animation ?? t.owner.animation)?.clip }
        : { x, y, width: width ?? t.owner.width, height: height ?? t.owner.height, box_2d: toBox(scene, t), layer, in_front_of: front.length > 0 ? front : undefined, behind: behind.length > 0 ? behind : undefined,
          visible_percent: t.kind !== 'piece' && typeof seen === 'number' ? Math.round(seen * 100) : undefined }),
      move,
    };
  };
  const pieces = things.filter((t) => t.kind === 'piece');
  return {
    scene: id, type: solid ? '3d' : '2d', name: Object.fromEntries(languages.map((l) => [l.code, word(l.code, 'scene_name')])),
    ...(solid ? { room: scene.room, camera: scene.camera } : { width: scene.width, height: scene.height }),
    hints: scene.hints_per_scene ?? 3, max_zoom: scene.max_zoom_factor ?? 3, start_zoom: scene.start_zoom ?? 1, start_at: scene.start_at,
    objects: things.filter((t) => t.kind !== 'piece').map(short),
    ...(all || pieces.length <= 20 ? { pieces: pieces.map(short) } : { pieces_ids: pieces.map((t) => t.id), pieces_note: 'show --all gives their places' }),
  };
}

/** The open scene as the commands change it. */
const bench = (name: string, file: (path: string) => Blob): Bench => ({
  id: name, file,
  get empty() { return id !== name; },
  text: () => text, texts: () => texts, languages: languages.map((l) => l.code),
  change: async (next, words) => change(next, words),
  put: (path, blob, next, object) => put(path, blob, next, object),
  sizeOf: (path) => view?.size(path),
  makeIcon: (key) => makeIcon(things.find((t) => t.key === key)!),
  heightBelow: (t) => view?.heightBelow(t) ?? 0,
  start: (first, words) => start(name, { text: first, texts: words }, null),
  made: (key, from, made) => adopt(key, from, made),
  thumbnail: makeThumbnail,
});

/** Does the commands of an answer in the open scene, as one step that can be undone. If one fails, the scene is as before. */
async function runAnswer(ops: unknown): Promise<Done[]> {
  if (playing) play(false);
  const before = { text, texts, past: [...past] };
  try {
    const done = await runOps(bench(id, () => {
      throw new Error('"files" cannot be used here; the pictures are chosen in the level editor');
    }), ops);
    past = text === before.text && texts === before.texts ? before.past : [...before.past, { text: before.text, texts: before.texts }];
    showState();
    return done;
  } catch (e) {
    show(before.text, before.texts);
    past = before.past;
    showState();
    throw e;
  }
}

$('gemini').onclick = () => {
  if (!view) return;
  openGemini({
    scene: () => id, solid: () => is3d(scene), describe: () => describe(false), run: runAnswer, say,
    problems: () => findProblems().map((p) => p.text),
    picture: () => view!.picture({ marks: true }),
    missing: () => is3d(scene) ? [] : [
      ...(source(`images/${scene.background.image}`) ? [] : [{ id: null, name: 'Ảnh nền', english: word('en', 'scene_name') ?? '' }]),
      ...things.filter((t) => t.kind !== 'copy' && !source(`objects/${t.id}/${t.entry.image}`))
        .map((t) => ({ id: t.id, name: nameOf(t), english: (t.entry.name_key && word('en', t.entry.name_key)) || t.id.replace(/^fg_/, '').replaceAll('_', ' ') })),
    ],
    give: async (key, blob) => {
      if (key === null) {
        const a = await attachToScene(text, 'background', blob);
        return put(a.path, a.blob, a.text, null);
      }
      const t = things.find((o) => o.key === key)!;
      const a = await attach(text, t, 'image', blob);
      await put(a.path, a.blob, a.text, key);
      if (t.kind === 'target') await makeIcon(things.find((o) => o.key === key)!);
    },
  });
};

const agent = {
  /** Opens a scene; false means that there is none with this id, so new_scene can make it. */
  async open(name: string): Promise<boolean> {
    if (!ids.includes(name)) return false;
    await open(name);
    if (id !== name || !view) throw new Error(status.textContent ?? 'cannot open the scene');
    return true;
  },
  async run(name: string, ops: unknown, given: Record<string, { type: string; base64: string }>): Promise<Done[]> {
    return runOps(bench(name, (path) => {
      const { type, base64 } = given[path];
      return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type });
    }), ops);
  },
  describe,
  problems: () => findProblems().map((p) => p.text),
  async picture(o: PictureOptions): Promise<string> {
    return toBase64(await view!.picture(o));
  },
  /** Saves; gives null, or why it did not work. */
  save: async (): Promise<string | null> => ((await store()) ? null : status.textContent),
};
export type Agent = typeof agent;
Object.assign(window, { levelEditor: agent });

/** Shows the scenes of a backend, beginning with the wanted one. */
async function use(next: Backend, first?: string): Promise<void> {
  const all = await next.overview();
  backend = next;
  ({ languages } = all);
  ids = all.scenes.map((s) => s.id);
  $('test').hidden = $('game').hidden = !all.game;
  $('upload').hidden = next.kind === 'server';
  $('download').hidden = next.workspace === undefined;
  picker.replaceChildren(...all.scenes.map((s) => {
    const option = new Option(s.available ? s.id : `${s.id} (chưa làm)`, s.id);
    option.disabled = !s.available;
    return option;
  }));
  const wanted = all.scenes.find((s) => s.available && s.id === first) ?? all.scenes.find((s) => s.available);
  if (new URLSearchParams(location.search).has('agent')) say('Chờ lệnh');
  else if (wanted) {
    picker.value = wanted.id;
    await open(wanted.id);
  } else say('Chưa có màn nào trong scenes.json', 'error');
}

/** Says where the work is kept. */
function showNote(): void {
  $('note').textContent = backend.kind === 'folder' ? 'Đang sửa thẳng thư mục trên máy.'
    : backend.kind === 'server' ? '' : id === DEMO ? 'Màn mẫu để thử. Bấm “Tải màn lên” để sửa màn của bạn.'
      : backend.keeps ? '' : 'Trình duyệt này không giữ được bài khi đóng trang. Nhớ Xuất ZIP.';
}

// --- Scenes in and out of the browser ---

/** The scenes in the browser. They stay there while a folder of the computer is open. */
let home: Backend | null = null;

async function takeIn(read: () => Promise<Given[]>): Promise<void> {
  const problem = $('uploadProblem');
  problem.textContent = '';
  if (!home?.workspace || !mayLeave()) return;
  const { workspace } = home;
  say('Đang đọc màn…');
  try {
    const up = await inspect(await read());
    await clearDemo(workspace);
    const there = (await workspace.scenes.text('scenes.json')) ? (await home.overview()).scenes.map((s) => s.id) : [];
    const lost = up.whole ? there : there.filter((s) => up.scenes.some((n) => n.id === s));
    if (lost.length > 0 && !confirm(`Bản đang có trên trang sẽ được thay: ${lost.join(', ')}. Tiếp tục?`)) {
      await fillEmpty(workspace);
      return say('Chưa tải gì lên.');
    }
    await bring(workspace, up);
    void navigator.storage?.persist?.(); // asks the browser not to clear it away when space is short
    $<HTMLDialogElement>('uploadWindow').close();
    await use(home, up.whole ? undefined : up.scenes[0].id);
    showNote();
    say(`Đã tải lên ${up.scenes.length} màn: ${up.scenes.map((s) => s.id).join(', ')}`);
  } catch (e) {
    problem.textContent = (e as Error).message;
    say((e as Error).message, 'error');
    await fillEmpty(workspace);
  }
}

$('upload').onclick = () => {
  $('uploadProblem').textContent = '';
  $<HTMLDialogElement>('uploadWindow').showModal();
};
for (const [choose, input] of [['chooseFolder', 'folderInput'], ['chooseZip', 'zipInput']]) {
  const box = $<HTMLInputElement>(input);
  $(choose).onclick = () => box.click();
  box.onchange = async () => {
    const { files: chosen } = box;
    if (chosen && chosen.length > 0) await takeIn(() => fromInput(chosen));
    box.value = '';
  };
}
/** Only files from outside count, not text or pictures that are dragged inside the page. */
const brings = (e: DragEvent): boolean => home !== null && (e.dataTransfer?.types.includes('Files') ?? false);
addEventListener('dragover', (e) => {
  if (!brings(e)) return;
  e.preventDefault();
  document.body.classList.add('dragging');
});
addEventListener('dragleave', (e) => e.relatedTarget === null && document.body.classList.remove('dragging'));
addEventListener('drop', (e) => {
  document.body.classList.remove('dragging');
  if (!brings(e)) return;
  e.preventDefault();
  const given = fromDrop(e.dataTransfer!); // at once: the list is gone after the event
  void takeIn(() => given);
});

$('download').onclick = async () => {
  if (!backend.workspace || !(await store())) return; // the ZIP is made of what is saved
  $('downloadOne').textContent = `Màn này (${id})`;
  $('downloadAll').textContent = `Cả thư mục scenes (${ids.length} màn)`;
  $('downloadAll').hidden = !(await hasIndex(backend.workspace));
  $<HTMLDialogElement>('downloadWindow').showModal();
};
async function giveBack(one: boolean): Promise<void> {
  try {
    say('Đang nén…');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await pickUp(backend.workspace!, one ? id : null));
    link.download = one ? `${id}.zip` : 'scenes.zip';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    $<HTMLDialogElement>('downloadWindow').close();
    say(`Đã xuất ${link.download}`);
  } catch (e) {
    say((e as Error).message, 'error');
  }
}
$('downloadOne').onclick = () => void giveBack(true);
$('downloadAll').onclick = () => void giveBack(false);

/** Takes the open scene off the page. */
async function takeOff(): Promise<void> {
  if (!backend.workspace || !confirm(`Xoá màn ${id} khỏi trang này? Nếu cần giữ, hãy Xuất ZIP trước.`)) return;
  await dropScene(backend.workspace, id);
  await fillEmpty(backend.workspace);
  await use(backend);
  showNote();
}

$('music').onclick = () => {
  select(null);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const part = [...document.querySelectorAll<HTMLDetailsElement>('#settings details')].find((d) => d.querySelector('summary')!.textContent!.startsWith('🎵'));
    if (!part) return;
    part.open = true;
    part.scrollIntoView({ block: 'start' });
  }));
};

// --- A folder of the computer, changed directly ---

async function chooseFolder(handle: FileSystemDirectoryHandle | null): Promise<void> {
  if (!mayLeave()) return;
  try {
    await use(await openFolder(handle));
    showNote();
    $<HTMLDialogElement>('uploadWindow').close();
  } catch (e) {
    if ((e as Error).name !== 'AbortError') $('uploadProblem').textContent = (e as Error).message; // it is one when the user closes the window
  }
}
$('folder').onclick = () => void chooseFolder(null);

try {
  const first = await firstBackend();
  if (first.workspace) home = first;
  await use(first);
  showNote();
  $('direct').hidden = !canOpenFolder();
  const last = first.workspace && canOpenFolder() ? await lastFolder() : null;
  if (last) {
    const again = $<HTMLButtonElement>('lastFolder');
    again.textContent = `Mở lại ${last.name}`;
    again.hidden = false;
    again.onclick = () => void chooseFolder(last);
  }
} catch (e) {
  say((e as Error).message, 'error');
}
