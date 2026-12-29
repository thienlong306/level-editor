import { parts } from './dom';
import { backgroundPicture, errorReply, makePrompt, objectPicture, readAnswer, reviewPrompt } from './gemini';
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
  $('pictureJobs').replaceChildren(...(missing.length === 0 ? [] : [
    el('h3', `4. Vẽ ảnh (còn ${missing.length})`),
    el('p', 'Chép câu lệnh, nhờ Gemini vẽ, rồi chép hoặc tải ảnh về và đưa vào đây. Nền hồng được tách tự động.', 'hint'),
  ]), ...missing.map((m) => job(m, m.id === null ? backgroundPicture(m.english) : objectPicture(words[m.id] ?? m.english))));
}

function job(m: MissingPicture, prompt: string): HTMLElement {
  const box = el('div', '', 'job');
  const input = el('input') as HTMLInputElement;
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp';
  input.hidden = true;
  const give = async (picture: Blob): Promise<void> => {
    try {
      await desk!.give(m.id, picture);
      desk!.say(`Đã nhận ảnh cho ${m.name}.`);
      refreshGemini();
    } catch {
      desk!.say('Không đọc được ảnh này.', 'error');
    }
  };
  input.onchange = () => input.files?.[0] && void give(input.files[0]);
  const paste = async (): Promise<void> => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return await give(await item.getType(type));
      }
      desk!.say('Chưa có ảnh nào được chép.', 'error');
    } catch {
      desk!.say('Trình duyệt không cho đọc ảnh đã chép. Hãy dùng Chọn file.', 'error');
    }
  };
  box.append(el('b', m.name), input, row(button('Chép câu lệnh vẽ', () => void copyText(prompt, `câu lệnh vẽ ${m.name}`)), button('Dán ảnh', () => void paste()), button('Chọn file', () => input.click())));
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
