interface ObjectFile { id?: string; image?: string; icon?: string; model?: string; sound?: string; sheet?: { image?: string }; found_sheet?: { image?: string }; water?: { shore?: string } }

/** The fields of scene.json that name files. The server reads scenes through this too. */
export interface SceneFile {
  id?: unknown; pieces?: ObjectFile[]; targets?: ObjectFile[];
  background?: { image?: string; floor?: string; walls?: string }; audio?: { music?: string; ambience?: string }; smoke?: { picture?: string };
}

export const THUMBNAIL = 'images/thumbnail.png';

/** Every file that a scene names, as a path from its folder. */
export function filesOf(s: SceneFile): Set<string> {
  const out = new Set<string>();
  const add = (folder: string, ...names: (string | undefined)[]): void => names.forEach((n) => n && out.add(`${folder}/${n}`));
  add('images', s.background?.image, s.background?.floor, s.background?.walls, s.smoke?.picture);
  add('audio/background', s.audio?.music, s.audio?.ambience);
  for (const o of [...(s.pieces ?? []), ...(s.targets ?? [])]) {
    add(`objects/${o.id}`, o.image, o.icon, o.model, o.sound, o.sheet?.image, o.found_sheet?.image, o.water?.shore);
  }
  return out;
}

/** Gives a picture for a floor or a wall: PNG and JPEG stay as they are, because the game reads both there. */
export async function toRoomPicture(file: Blob): Promise<{ blob: Blob; end: 'png' | 'jpg' }> {
  return file.type === 'image/jpeg' ? { blob: file, end: 'jpg' } : { blob: await toPng(file), end: 'png' };
}

/** Gives a picture as PNG; one of another kind is drawn anew. */
export async function toPng(file: Blob): Promise<Blob> {
  if (file.type === 'image/png') return file;
  const bitmap = await createImageBitmap(file);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}

export async function pictureSize(file: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

export function toBase64(file: Blob): Promise<string> {
  return new Promise((yes, no) => {
    const reader = new FileReader();
    reader.onload = () => yes((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => no(reader.error);
    reader.readAsDataURL(file);
  });
}
