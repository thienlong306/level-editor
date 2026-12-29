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
/** Magenta is painted behind an object only to be taken away. */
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

export interface Box { x: number; y: number; width: number; height: number }
/** What was found in a picture: the box around it, and which pixels belong to it. */
export interface Found { box: Box; mine: (pixel: number) => boolean }

/** Pixels fainter than this (0 to 255) belong to nothing. */
const FAINT = 20;
/** A part this small beside the largest one, and apart from it, is a mark in the corner or a speck and not a part of the object. */
const [SPECK, APART] = [0.03, 0.04];

/** Finds the object in a picture whose background is see-through already, without marks in the corners. Null when nothing is there. */
export function findObject({ data, width, height }: Pixels): Found | null {
  const part = new Int32Array(width * height);
  const parts: { left: number; top: number; right: number; bottom: number; area: number }[] = [];
  const todo: number[] = [];
  for (let start = 0; start < part.length; start++) {
    if (part[start] !== 0 || data[start * 4 + 3] < FAINT) continue;
    const p = { left: width, top: height, right: 0, bottom: 0, area: 0 };
    parts.push(p);
    part[start] = parts.length;
    todo.push(start);
    while (todo.length > 0) {
      const i = todo.pop()!;
      const [x, y] = [i % width, Math.floor(i / width)];
      p.area++;
      p.left = Math.min(p.left, x);
      p.right = Math.max(p.right, x);
      p.top = Math.min(p.top, y);
      p.bottom = Math.max(p.bottom, y);
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (n < 0 || n >= part.length || part[n] !== 0 || data[n * 4 + 3] < FAINT) continue;
        part[n] = parts.length;
        todo.push(n);
      }
    }
  }
  if (parts.length === 0) return null;
  const main = parts.reduce((a, b) => (b.area > a.area ? b : a));
  const apart = APART * Math.min(width, height);
  const ids = new Set<number>();
  let [left, top, right, bottom] = [width, height, 0, 0];
  parts.forEach((p, i) => {
    const gap = Math.max(p.left - main.right, main.left - p.right, p.top - main.bottom, main.top - p.bottom);
    if (p.area < main.area * SPECK && gap > apart) return;
    ids.add(i + 1);
    [left, top, right, bottom] = [Math.min(left, p.left), Math.min(top, p.top), Math.max(right, p.right), Math.max(bottom, p.bottom)];
  });
  return { box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, mine: (i) => ids.has(part[i]) };
}

/**
 * Cuts an object out of its plain background and trims it. By itself it does so only for magenta; {@code any} takes every plain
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
  const found = findObject(image);
  if (!found) return null;
  const { box, mine } = found;
  for (let i = 0; i < image.width * image.height; i++) if (!mine(i)) image.data[i * 4 + 3] = 0;
  c.putImageData(image, 0, 0);
  const k = Math.min(1, LARGEST / Math.max(box.width, box.height));
  const [w, h] = [Math.max(1, Math.round(box.width * k)), Math.max(1, Math.round(box.height * k))];
  const out = new OffscreenCanvas(w + 2 * MARGIN, h + 2 * MARGIN);
  const o = out.getContext('2d')!;
  o.imageSmoothingQuality = 'high';
  o.drawImage(canvas, box.x, box.y, box.width, box.height, MARGIN, MARGIN, w, h);
  return out.convertToBlob({ type: 'image/png' });
}
