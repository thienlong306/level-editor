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

export interface Box { x: number; y: number; width: number; height: number }
/** What was found in one cell of a picture: the box around it, and which pixels belong to it. */
export interface Found { box: Box; mine: (pixel: number) => boolean }

/** Pixels fainter than this (0 to 255) belong to nothing. */
const FAINT = 20;
/** A part this small beside the largest one, and apart from it, is a mark in the corner or a speck and not a part of the object. */
const [SPECK, APART] = [0.03, 0.04];

/**
 * Finds the objects in a picture whose background is see-through already. The picture is thought of as a grid; every connected part
 * belongs to the cell in which its middle lies, so an object may reach a little into the next cell. The list goes row by row.
 */
export function findObjects({ data, width, height }: Pixels, columns: number, rows: number): (Found | null)[] {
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
  const cells: number[][] = Array.from({ length: columns * rows }, () => []);
  parts.forEach((p, i) => {
    const column = Math.min(columns - 1, Math.floor((((p.left + p.right) / 2) * columns) / width));
    const row = Math.min(rows - 1, Math.floor((((p.top + p.bottom) / 2) * rows) / height));
    cells[row * columns + column].push(i);
  });
  const apart = APART * Math.min(width / columns, height / rows);
  const smallest = (width * height) / (columns * rows) / 500;
  return cells.map((own) => {
    if (own.length === 0) return null;
    const main = parts[own.reduce((a, b) => (parts[b].area > parts[a].area ? b : a))];
    if (main.area < smallest) return null;
    const kept = own.filter((i) => {
      const p = parts[i];
      const gap = Math.max(p.left - main.right, main.left - p.right, p.top - main.bottom, main.top - p.bottom);
      return p.area >= main.area * SPECK || gap <= apart;
    });
    const [left, top] = [Math.min(...kept.map((i) => parts[i].left)), Math.min(...kept.map((i) => parts[i].top))];
    const [right, bottom] = [Math.max(...kept.map((i) => parts[i].right)), Math.max(...kept.map((i) => parts[i].bottom))];
    const ids = new Set(kept.map((i) => i + 1));
    return { box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, mine: (i) => ids.has(part[i]) };
  });
}

/** The grid for a number of objects, as it is asked for and as it is cut. */
export function gridFor(count: number): { columns: number; rows: number } {
  const columns = Math.ceil(Math.sqrt(count));
  return { columns, rows: Math.ceil(count / columns) };
}

/** Cuts the objects out of a picture with a plain background, row by row. Gives null when there is no plain background. */
async function cut(file: Blob, any: boolean, columns: number, rows: number): Promise<(Blob | null)[] | null> {
  const bitmap = await createImageBitmap(await toPng(file));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = c.getImageData(0, 0, canvas.width, canvas.height);
  const key = edgeColor(image);
  if (!key || (!any && !isKey(key))) return null;
  cutOut(image, key);
  return Promise.all(findObjects(image, columns, rows).map(async (found) => {
    if (!found) return null;
    const { box, mine } = found;
    const own = new ImageData(box.width, box.height);
    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) {
        const from = (box.y + y) * image.width + box.x + x;
        if (mine(from)) own.data.set(image.data.subarray(from * 4, from * 4 + 4), (y * box.width + x) * 4);
      }
    }
    const single = new OffscreenCanvas(box.width, box.height);
    single.getContext('2d')!.putImageData(own, 0, 0);
    const k = Math.min(1, LARGEST / Math.max(box.width, box.height));
    const [w, h] = [Math.max(1, Math.round(box.width * k)), Math.max(1, Math.round(box.height * k))];
    const out = new OffscreenCanvas(w + 2 * MARGIN, h + 2 * MARGIN);
    const o = out.getContext('2d')!;
    o.imageSmoothingQuality = 'high';
    o.drawImage(single, MARGIN, MARGIN, w, h);
    return out.convertToBlob({ type: 'image/png' });
  }));
}

/**
 * Cuts an object out of its plain background and trims it. By itself it does so only for the key color; {@code any} takes every plain
 * color. Gives null when there is no plain background.
 */
export const cutPicture = async (file: Blob, any: boolean): Promise<Blob | null> => (await cut(file, any, 1, 1))?.[0] ?? null;

/** Cuts a picture with several objects, painted in the grid of gridFor. An empty cell gives null; so does a picture without a plain background. */
export async function cutSheet(file: Blob, count: number): Promise<(Blob | null)[] | null> {
  const { columns, rows } = gridFor(count);
  return (await cut(file, true, columns, rows))?.slice(0, count) ?? null;
}
