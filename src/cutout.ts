import { toPng } from './files';

/** A picture that was cut out is made no larger than this (pixels); objects are small in a scene. */
const LARGEST = 512;
const MARGIN = 4;

interface Pixels { data: Uint8ClampedArray; width: number; height: number }
type Color = [number, number, number];

/** The color along the edge of a picture, when the edge has one color and is not see-through; otherwise null. */
export function edgeColor({ data, width, height }: Pixels): Color | null {
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);
  if (edge.some((i) => data[i * 4 + 3] < 250)) return null;
  const middle = (c: number): number => edge.map((i) => data[i * 4 + c]).sort((a, b) => a - b)[edge.length >> 1];
  const key: Color = [middle(0), middle(1), middle(2)];
  const alike = edge.filter((i) => far(data, i, key) < 60).length;
  return alike / edge.length > 0.9 ? key : null;
}

const far = (data: Uint8ClampedArray, i: number, [r, g, b]: Color): number => Math.hypot(data[i * 4] - r, data[i * 4 + 1] - g, data[i * 4 + 2] - b);
export const isKey = ([r, g, b]: Color): boolean => r > 170 && g < 100 && b > 170;

/**
 * Makes the background of a picture see-through, from the edge inward, so the same color inside the object stays. Along the outline
 * the color of the background is taken out of the pixels that are a mixture. For the key color closed holes are opened too.
 */
export function cutOut({ data, width, height }: Pixels, key: Color): void {
  const strong = isKey(key);
  const [gone, stays] = strong ? [80, 230] : [28, 70];
  const seen = new Uint8Array(width * height);
  const todo: number[] = [];
  const visit = (i: number): void => {
    if (seen[i] || far(data, i, key) >= stays) return;
    seen[i] = 1;
    todo.push(i);
  };
  for (let x = 0; x < width; x++) [x, (height - 1) * width + x].forEach(visit);
  for (let y = 0; y < height; y++) [y * width, y * width + width - 1].forEach(visit);
  if (strong) for (let i = 0; i < seen.length; i++) if (far(data, i, key) < gone / 2) visit(i);
  while (todo.length > 0) {
    const i = todo.pop()!;
    if (far(data, i, key) >= gone) continue; // the soft outline: it ends here
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < seen.length - width) visit(i + width);
  }
  for (let i = 0; i < seen.length; i++) {
    if (!seen[i]) continue;
    // How much of the object is in this pixel. Magenta shows by itself: it is what red and blue have more than green.
    const part = strong && far(data, i, key) >= gone
      ? 1 - Math.max(0, Math.min(data[i * 4], data[i * 4 + 2]) - data[i * 4 + 1]) / 255
      : Math.max(0, (far(data, i, key) - gone) / (stays - gone));
    if (part > 0) for (let c = 0; c < 3; c++) data[i * 4 + c] = (data[i * 4 + c] - key[c] * (1 - part)) / part;
    data[i * 4 + 3] = Math.round(part * 255);
  }
}

/** The box around everything that can be seen, or null when nothing is left. */
export function contentBox({ data, width, height }: Pixels): { x: number; y: number; width: number; height: number } | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3] < 20) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Cuts an object out of its plain background and trims it. By itself it does so only for the key color; {@code any} takes every plain
 * color. Gives null when there is no plain background.
 */
export async function cutPicture(file: Blob, any: boolean): Promise<Blob | null> {
  const bitmap = await createImageBitmap(await toPng(file));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = c.getImageData(0, 0, canvas.width, canvas.height);
  const key = edgeColor(image);
  if (!key || (!any && !isKey(key))) return null;
  cutOut(image, key);
  const box = contentBox(image);
  if (!box) return null;
  c.putImageData(image, 0, 0);
  const k = Math.min(1, LARGEST / Math.max(box.width, box.height));
  const [w, h] = [Math.max(1, Math.round(box.width * k)), Math.max(1, Math.round(box.height * k))];
  const out = new OffscreenCanvas(w + 2 * MARGIN, h + 2 * MARGIN);
  const o = out.getContext('2d')!;
  o.imageSmoothingQuality = 'high';
  o.drawImage(canvas, box.x, box.y, box.width, box.height, MARGIN, MARGIN, w, h);
  return out.convertToBlob({ type: 'image/png' });
}
