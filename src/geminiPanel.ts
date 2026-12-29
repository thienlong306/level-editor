import { cutSheet, gridFor } from './cutout';
import { parts } from './dom';
import { backgroundPicture, errorReply, makePrompt, objectPicture, readAnswer, reviewPrompt, sheetPicture } from './gemini';
import type { Done } from './ops';

/** Something that has no picture yet: an object, or the background (id null). */
export interface MissingPicture { id: string | null; name: string; english: string }

/** What the panel needs from the tool. */
export interface GeminiDesk {
  scene(): string;
  solid(): boolean;
  describe(): object;
  problems(): string[];
  picture(): Promise<Blob>;
  run(ops: unknown): Promise<Done[]>;
  missing(): MissingPicture[];
  give(id: string | null, picture: Blob): Promise<void>;
  say(message: string, kind?: 'info' | 'error'): void;
}

const { el, button } = parts;
/** So many objects at most in one picture; with more each one gets too few pixels. */
const IN_ONE = 9;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
let desk: GeminiDesk | null = null;
/** What the list of pictures shows now; it is built anew only when that changes. */
let shown = '';
let scene = '';

/** Problems with files: Gemini cannot do anything about them. */
const FILES = /Thiếu |Chưa có (ảnh|icon|model)|Không đọc được/;

/** The words that Gemini gave for the pictures of a scene. They wait in the browser until the pictures are painted. */
const key = (): string => `level-editor-pictures-${desk!.scene()}`;
const pictureWords = (): Record<string, string> => JSON.parse(localStorage.getItem(key()) ?? '{}') as Record<string, string>;

async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    desk!.say(`Đã chép ${what}. Dán vào Gemini bằng Ctrl+V.`);
  } catch {
    desk!.say('Trình duyệt không cho chép. Hãy bấm vào trang rồi thử lại.', 'error');
  }
}

async function copyPicture(): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': desk!.picture() })]);
    desk!.say('Đã chép ảnh màn. Dán vào cùng tin nhắn với câu lệnh.');
  } catch {
    desk!.say('Trình duyệt không cho chép ảnh. Hãy dùng nút Tải ảnh.', 'error');
  }
}

async function savePicture(): Promise<void> {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await desk!.picture());
  link.download = `${desk!.scene()}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const wish = (): string => $<HTMLTextAreaElement>('wish').value;

async function useAnswer(): Promise<void> {
  const box = $<HTMLTextAreaElement>('answer');
  const result = $('answerResult');
  const apply = $<HTMLButtonElement>('useAnswer');
  if (!box.value.trim()) return desk!.say('Hãy dán câu trả lời của Gemini trước.', 'error');
  apply.disabled = true;
  try {
    const { ops, pictures } = readAnswer(box.value);
    const done = await desk!.run(ops);
    localStorage.setItem(key(), JSON.stringify({ ...pictureWords(), ...pictures }));
    box.value = '';
    const count = (op: string): number => done.filter((d) => d.op === op).length;
    const words = ([['add', 'thêm'], ['copy', 'nhân đôi'], ['update', 'sửa'], ['remove', 'xoá'], ['scene', 'đổi cài đặt màn']] as const).filter(([op]) => count(op) > 0).map(([op, word]) => `${word} ${count(op)}`);
    result.replaceChildren(
      el('p', `Đã làm xong: ${words.join(', ')}. Chưa lưu; Ctrl+Z để bỏ cả lượt này.`),
      el('p', 'Muốn Gemini tự xem lại: dán hai thứ này vào cùng cuộc trò chuyện.', 'hint'),
      row(button('Chép lời nhờ xem lại', () => void copyText(reviewPrompt(desk!.describe(), desk!.problems().filter((p) => !FILES.test(p)), wish()), 'lời nhờ xem lại')), button('Chép ảnh mới', () => void copyPicture())),
    );
    refreshGemini();
  } catch (e) {
    const { message } = e as Error;
    result.replaceChildren(el('p', 'Chưa dùng được câu trả lời này. Màn vẫn như cũ.', 'warn'), el('p', message, 'hint'), row(button('Chép lỗi để gửi lại Gemini', () => void copyText(errorReply(message), 'lỗi'))));
  }
  apply.disabled = false;
}

function row(...all: HTMLElement[]): HTMLElement {
  const r = el('div', '', 'row');
  r.append(...all);
  return r;
}

/** Shows which pictures are still missing. The tool calls it after every change. */
export function refreshGemini(): void {
  if (!desk || $('geminiPanel').hidden) return;
  if (desk.scene() !== scene) {
    scene = desk.scene();
    $('answerResult').replaceChildren();
  }
  const missing = desk.missing();
  const now = JSON.stringify([scene, missing]);
  if (now === shown) return;
  shown = now;
  const words = pictureWords();
  const what = (m: MissingPicture): string => words[m.id!] ?? m.english;
  const objects = missing.filter((m) => m.id !== null);
  const parted: MissingPicture[][] = [];
  for (let i = 0; i < objects.length; i += IN_ONE) parted.push(objects.slice(i, i + IN_ONE));
  const single = missing.map((m) => job(m.name, m.id === null ? backgroundPicture(m.english) : objectPicture(what(m)), (p) => give([[m, p]])));
  const background = missing.length - objects.length;
  $('pictureJobs').replaceChildren(...(missing.length === 0 ? [] : [
    el('h3', `4. Vẽ ảnh (còn ${missing.length})`),
    el('p', 'Chép câu lệnh, nhờ Gemini vẽ, rồi chép hoặc tải ảnh về và đưa vào đây. Nền hồng được tách tự động.', 'hint'),
    ...single.slice(0, background), // the background comes first in the list, and it is painted alone
    ...(objects.length > 1 ? parted.map((group) => sheetJob(group, what)) : []),
    ...(objects.length > 1 ? [parts.fold('Vẽ riêng từng vật (nét hơn)', single.slice(background))] : single.slice(background)),
  ]));
}

/** Gives pictures to their objects. */
async function give(all: [MissingPicture, Blob][]): Promise<void> {
  for (const [m, picture] of all) await desk!.give(m.id, picture);
  desk!.say(all.length === 1 ? `Đã nhận ảnh cho ${all[0][0].name}.` : `Đã nhận ảnh cho ${all.length} vật. Chưa lưu.`);
  refreshGemini();
}

/** A row with the words for a picture and the two ways to bring the picture back. */
function job(name: string, prompt: string, take: (picture: Blob) => Promise<void>): HTMLElement {
  const box = el('div', '', 'job');
  const input = el('input') as HTMLInputElement;
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp';
  input.hidden = true;
  const use = async (picture: Blob): Promise<void> => {
    try {
      await take(picture);
    } catch {
      desk!.say('Không đọc được ảnh này.', 'error');
    }
  };
  input.onchange = () => {
    if (input.files?.[0]) void use(input.files[0]);
    input.value = ''; // so the same file can be chosen again
  };
  const paste = async (): Promise<void> => {
    let picture: Blob | undefined;
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) picture ??= await item.getType(type);
      }
    } catch {
      return desk!.say('Trình duyệt không cho đọc ảnh đã chép. Hãy dùng Chọn file.', 'error');
    }
    if (picture) await use(picture);
    else desk!.say('Chưa có ảnh nào được chép.', 'error');
  };
  box.append(el('b', name), input, row(button('Chép câu lệnh vẽ', () => void copyText(prompt, `câu lệnh vẽ ${name}`)), button('Dán ảnh', () => void paste()), button('Chọn file', () => input.click())));
  return box;
}

/** Several objects in one picture. What was cut out is shown first, because a painter can mix up the order. */
function sheetJob(group: MissingPicture[], what: (m: MissingPicture) => string): HTMLElement {
  const { columns, rows } = gridFor(group.length);
  const result = el('div');
  const box = job(`${group.length} vật trong một ảnh`, sheetPicture(group.map(what), columns, rows), async (picture) => {
    const found = await cutSheet(picture, group.length);
    if (!found) return desk!.say('Ảnh này không có nền trơn một màu nên không tách được. Hãy nhờ Gemini vẽ lại với nền hồng phẳng.', 'error');
    const cut = found.flatMap((blob, i) => (blob ? [{ blob, index: i }] : []));
    if (cut.length === 0) return desk!.say('Không thấy vật nào trong ảnh.', 'error');
    const choices = cut.map(({ index }) => {
      const s = el('select') as HTMLSelectElement;
      s.append(new Option('Bỏ qua', ''), ...group.map((m, i) => new Option(m.name, String(i), false, i === index)));
      return s;
    });
    // A name that is chosen for one picture leaves the other picture that had it.
    choices.forEach((s) => (s.onchange = () => choices.forEach((o) => o !== s && o.value === s.value && (o.value = ''))));
    const cards = cut.map(({ blob }, i) => {
      const card = el('div', '', 'cut');
      const image = el('img') as HTMLImageElement;
      image.alt = '';
      image.src = URL.createObjectURL(blob);
      image.onload = () => URL.revokeObjectURL(image.src);
      choices[i].setAttribute('aria-label', `Ảnh ${i + 1} là vật nào`);
      card.append(image, choices[i]);
      return card;
    });
    const grid = el('div', '', 'cuts');
    grid.append(...cards);
    const use = button('Dùng các ảnh này', () => {
      use.disabled = true;
      give(cut.flatMap(({ blob }, i): [MissingPicture, Blob][] => (choices[i].value === '' ? [] : [[group[Number(choices[i].value)], blob]])))
        .catch(() => desk!.say('Không đọc được ảnh này.', 'error')).finally(() => (use.disabled = false));
    }, 'main');
    result.replaceChildren(
      el('p', `Tách được ${cut.length} trên ${group.length} vật. Xem tên có đúng hình không, sai thì chọn lại.`, cut.length < group.length ? 'warn' : 'hint'), grid, use);
    desk!.say(`Đã tách ${cut.length} vật.`);
  });
  box.append(el('p', group.map((m) => m.name).join(', '), 'hint'), result);
  return box;
}

export function openGemini(d: GeminiDesk): void {
  desk = d;
  shown = '';
  $('geminiPanel').hidden = !$('geminiPanel').hidden;
  $('copyPrompt').onclick = () => void copyText(makePrompt(d.describe(), d.solid(), wish()), 'câu lệnh');
  $('copyPicture').onclick = () => void copyPicture();
  $('savePicture').onclick = () => void savePicture();
  $('useAnswer').onclick = () => void useAnswer();
  $('geminiClose').onclick = () => void ($('geminiPanel').hidden = true);
  refreshGemini();
}
