import Konva from 'konva';
import sprites from '../game-config/sprite_config.json';
import { piecesOver } from './checks';
import { handlesOf, type Handle } from './edit';
import { clamp, drawOrder, hitOf, sizeOf, type Scene, type Sheet, type Thing } from './scene';
import { drawGrid, drawMarks, MAP_SIDE } from './map';
import { pathOf, type PoseAt } from './motion';
import { CLICK_SLACK, imageFile, objectFile, PATH_COLOR, toBlob, type Device, type PictureOptions, type View, type ViewEvents } from './view';

const PICKED = '#ffb020';
const HIT = '#25d07d';
/** How near to a point of a path a press takes it (pixels). */
const POINT_REACH = 11;
/** Pixels that are fainter than this (0 to 255) do not take a click, so a click goes through the empty corners of a picture. */
const SEEN_ALPHA = 20;

/** The side of an icon in the list (pixels), as in the scenes of the game. */
const ICON_SIZE = 128;
/** The side of the small copy of a picture that tells how much of a thing is covered (pixels). */
const MASK = 64;

/** What is drawn for a thing: its first picture, whose pixels tell whether a click hits it, and the whole sprite sheet when there is one. */
interface Picture { pixels: CanvasRenderingContext2D; mask: Uint8ClampedArray; frames: HTMLImageElement | null }

/**
 * Shows a 2D scene. scene.json counts y from the bottom up and the canvas from the top down; every place is turned over in
 * exactly two functions, {@link toCanvasY} and {@link toScene}.
 */
export class View2d implements View {
  private readonly stage: Konva.Stage;
  private readonly world = new Konva.Layer({ listening: false });
  private readonly marks = new Konva.Layer({ listening: false });
  private readonly background = new Konva.Image({ image: undefined, fill: '#6b5a4c' });
  private readonly sizes = new Map<string, { width: number; height: number }>();
  private device: Device | null = null;
  private readonly nodes = new Map<string, Konva.Shape>();
  private readonly pictures = new Map<string, Picture>();
  private readonly resize: ResizeObserver;
  private readonly off = new AbortController();
  private selected: string | null = null;
  private hits = true;
  private touched = false;
  /** The movements while they play, and when that began. */
  private playing: { start: number; paths: Map<string, PoseAt> } | null = null;
  private frame = 0;

  private constructor(private readonly host: HTMLElement, private scene: Scene, private things: Thing[], private readonly events: ViewEvents) {
    this.stage = new Konva.Stage({ container: host as HTMLDivElement, width: host.clientWidth, height: host.clientHeight });
    this.stage.add(this.world, this.marks);
    this.resize = new ResizeObserver(() => {
      this.stage.size({ width: host.clientWidth, height: host.clientHeight });
      if (!this.touched) this.startView();
    });
  }

  /** Loads the pictures and shows the scene. */
  static async open(host: HTMLElement, scene: Scene, things: Thing[], events: ViewEvents): Promise<View2d> {
    const view = new View2d(host, scene, things, events);
    await view.build();
    return view;
  }

  private async build(): Promise<void> {
    this.world.add(this.background);
    await Promise.all([this.loadBackground(), ...this.things.filter((t) => t.kind !== 'copy').map((t) => this.loadPicture(t))]);
    this.update(this.scene, this.things);
    this.listen();
    this.resize.observe(this.host);
    this.startView();
  }

  /** Loads a picture of the scene, or gives null when it is not there. */
  private async load(path: string): Promise<HTMLImageElement | null> {
    const url = this.events.file(path);
    if (url === null) return null;
    try {
      const image = await loadImage(url);
      this.sizes.set(path, { width: image.naturalWidth, height: image.naturalHeight });
      return image;
    } catch {
      this.events.broken(path);
      return null;
    }
  }

  private async loadBackground(): Promise<void> {
    const image = await this.load(imageFile(this.scene.background.image!));
    this.background.image(image ?? undefined);
  }

  /** Loads what the game shows for a thing: the first picture of its sprite sheet, or its still image when there is no sheet. */
  private async loadPicture(t: Thing): Promise<void> {
    const { image, sheet, found_sheet: found } = t.owner;
    const get = (name: string | undefined): Promise<HTMLImageElement | null> => (name ? this.load(objectFile(t.id, name)) : Promise.resolve(null));
    const [still, frames] = await Promise.all([get(image), get(sheet?.image), get(found?.image)]);
    const file = frames ?? still;
    if (!file) return void this.pictures.delete(t.id);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, file.naturalWidth / (frames ? sheet!.columns : 1));
    canvas.height = Math.max(1, file.naturalHeight / (frames ? sheet!.rows : 1));
    const pixels = canvas.getContext('2d', { willReadFrequently: true })!;
    pixels.drawImage(file, 0, 0);
    const small = new OffscreenCanvas(MASK, MASK).getContext('2d')!;
    small.drawImage(canvas, 0, 0, MASK, MASK);
    const mask = small.getImageData(0, 0, MASK, MASK).data.filter((_, i) => i % 4 === 3);
    this.pictures.set(t.id, { pixels, mask, frames });
  }

  async reload(id: string | null): Promise<void> {
    if (id === null) await this.loadBackground();
    else {
      const thing = this.things.find((t) => t.id === id && t.kind !== 'copy');
      if (thing) await this.loadPicture(thing);
      for (const [key, node] of this.nodes) {
        if (key !== id && !key.startsWith(`${id}#`)) continue;
        node.destroy();
        this.nodes.delete(key);
      }
    }
    this.update(this.scene, this.things);
  }

  size(path: string): { width: number; height: number } | undefined {
    return this.sizes.get(path);
  }

  seen(t: Thing): number | null {
    const picture = this.pictures.get(t.id);
    if (!picture) return null;
    const { width, height } = sizeOf(t);
    const over = piecesOver(this.things, t);
    const angle = ((t.owner.rotation ?? 0) * Math.PI) / 180;
    let [all, free] = [0, 0];
    for (let i = 0; i < picture.mask.length; i += 5) {
      if (picture.mask[i] < SEEN_ALPHA) continue;
      const dx = ((i % MASK) / MASK - 0.5) * width;
      const dy = (0.5 - Math.floor(i / MASK) / MASK) * height;
      const at = { x: t.entry.x + dx * Math.cos(angle) - dy * Math.sin(angle), y: t.entry.y + dx * Math.sin(angle) + dy * Math.cos(angle) };
      all++;
      if (!over.some((p) => this.covers(p, at))) free++;
    }
    return all === 0 ? null : free / all;
  }

  private covers(piece: Thing, at: { x: number; y: number }): boolean {
    const p = this.inPicture(piece, at);
    const mask = this.pictures.get(piece.id)?.mask;
    return p !== null && (!mask || mask[Math.floor(p.v * MASK) * MASK + Math.floor(p.u * MASK)] >= SEEN_ALPHA);
  }

  startNow(): Pick<Scene, 'start_at'> {
    const box = this.host.getBoundingClientRect();
    const at = this.toScene({ clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 });
    return { start_at: { x: Math.round(clamp(at.x, 0, this.scene.width)), y: Math.round(clamp(at.y, 0, this.scene.height)) } };
  }

  showDevice(device: Device | null): void {
    this.device = device;
    this.drawMarks();
  }

  /** The rectangle that a device shows when the scene opens (left, bottom, width, height), by the rules of SceneCameraModel.java. */
  private opening({ width, height }: Device): [number, number, number, number] {
    const s = this.scene;
    const zoom = Math.max(width / s.width, height / s.height) * clamp(s.start_zoom ?? 1, 1, s.max_zoom_factor ?? 3);
    const [w, h] = [width / zoom, height / zoom];
    return [clamp((s.start_at?.x ?? s.width / 2) - w / 2, 0, s.width - w), clamp((s.start_at?.y ?? s.height / 2) - h / 2, 0, s.height - h), w, h];
  }

  async thumbnail(width: number, height: number): Promise<Blob> {
    const [left, bottom, w, h] = this.opening({ width, height });
    const before = { scale: this.stage.scale(), position: this.stage.position() };
    this.stage.scale({ x: 1, y: 1 });
    this.stage.position({ x: 0, y: 0 });
    const picture = this.world.toCanvas({ x: left, y: this.toCanvasY(bottom + h), width: w, height: h, pixelRatio: width / w });
    this.stage.scale(before.scale);
    this.stage.position(before.position);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    canvas.getContext('2d')!.drawImage(picture, 0, 0, width, height);
    return toBlob(canvas);
  }

  private toCanvasY(y: number): number {
    return this.scene.height - y;
  }

  /** A point of the page as a place in the scene. */
  private toScene(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const box = this.host.getBoundingClientRect();
    const scale = this.stage.scaleX();
    return {
      x: (e.clientX - box.left - this.stage.x()) / scale,
      y: this.scene.height - (e.clientY - box.top - this.stage.y()) / scale,
    };
  }

  update(scene: Scene, things: Thing[]): void {
    this.scene = scene;
    this.things = things;
    const { width, height } = scene;
    this.background.size({ width, height });
    const keys = new Set(things.map((t) => t.key));
    for (const [key, node] of this.nodes) {
      if (keys.has(key)) continue;
      node.destroy();
      this.nodes.delete(key);
    }
    for (const t of drawOrder(things)) {
      let node = this.nodes.get(t.key);
      if (!node) {
        const picture = this.pictures.get(t.id);
        node = picture
          ? new Konva.Image({ image: picture.pixels.canvas })
          : new Konva.Rect({ fill: t.owner.placeholder?.color ?? '#888888', opacity: 0.85, cornerRadius: 12 });
        this.nodes.set(t.key, node);
        this.world.add(node);
      }
      node.moveToTop(); // one after the other, so the last one lies over all
    }
    if (this.playing) this.playing.paths = this.paths();
    this.place(0);
    this.drawMarks();
  }

  /** Shows the frame of each sprite sheet at a moment, or with null the first one, as SpriteClock.java does. */
  private turnFrames(seconds: number | null): void {
    for (const t of this.things) {
      const node = this.nodes.get(t.key);
      const picture = this.pictures.get(t.id);
      if (!(node instanceof Konva.Image) || !picture?.frames) continue;
      const sheet = t.owner.sheet;
      if (seconds === null || !sheet) {
        node.setAttrs({ image: picture.pixels.canvas, crop: undefined, cropX: 0, cropY: 0, cropWidth: 0, cropHeight: 0 });
        continue;
      }
      const { width, height } = picture.pixels.canvas;
      const f = frameAt(sheet, seconds);
      node.setAttrs({ image: picture.frames, cropX: (f % sheet.columns) * width, cropY: Math.floor(f / sheet.columns) * height, cropWidth: width, cropHeight: height });
    }
  }

  /** Puts every picture where it is at a moment of the movements. */
  private place(seconds: number): void {
    for (const t of this.things) {
      const { width, height } = sizeOf(t);
      const pose = this.playing?.paths.get(t.key)?.(seconds);
      const rotation = t.owner.rotation ?? 0;
      // The game turns pictures counter-clockwise, the canvas turns them clockwise.
      this.nodes.get(t.key)?.setAttrs({
        x: t.entry.x + (pose?.x ?? 0), y: this.toCanvasY(t.entry.y + (pose?.y ?? 0)), width, height, offsetX: width / 2, offsetY: height / 2,
        rotation: pose?.mirrored ? rotation : -rotation, scaleX: pose?.mirrored ? -1 : 1,
      });
    }
  }

  private paths(): Map<string, PoseAt> {
    return new Map(this.things.flatMap((t) => {
      const path = pathOf(this.scene, t);
      return path ? [[t.key, path] as const] : [];
    }));
  }

  play(on: boolean): void {
    cancelAnimationFrame(this.frame);
    this.playing = on ? { start: performance.now(), paths: this.paths() } : null;
    this.place(0);
    this.turnFrames(null);
    this.drawMarks();
    const step = (): void => {
      if (!this.playing) return;
      const seconds = (performance.now() - this.playing.start) / 1000;
      this.place(seconds);
      this.turnFrames(seconds);
      this.frame = requestAnimationFrame(step);
    };
    if (on) this.frame = requestAnimationFrame(step);
  }

  alias(id: string, from: string): void {
    const picture = this.pictures.get(from);
    if (picture) this.pictures.set(id, picture);
  }

  async picture({ marks, ids }: PictureOptions): Promise<Blob> {
    const { width, height } = this.scene;
    const k = Math.min(1, MAP_SIDE / Math.max(width, height));
    const before = { scale: this.stage.scale(), position: this.stage.position() };
    this.stage.scale({ x: 1, y: 1 });
    this.stage.position({ x: 0, y: 0 });
    const world = this.world.toCanvas({ x: 0, y: 0, width, height, pixelRatio: k });
    this.stage.scale(before.scale);
    this.stage.position(before.position);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: Math.round(width * k), height: Math.round(height * k) });
    const c = canvas.getContext('2d')!;
    c.drawImage(world, 0, 0, canvas.width, canvas.height);
    if (marks) {
      drawGrid(c, 0, width, height, 0, ['x', 'y']);
      const shown = this.things.filter((t) => (ids ? ids.includes(t.key) : true));
      drawMarks(c, shown.map((t) => {
        const s = sizeOf(t);
        const box = { left: (t.entry.x - s.width / 2) * k, top: this.toCanvasY(t.entry.y + s.height / 2) * k, width: s.width * k, height: s.height * k };
        return { x: 0, y: 0, text: t.key, color: t.kind === 'piece' ? '#7fc4ff' : PICKED, box };
      }));
    }
    return toBlob(canvas);
  }

  /** The whole picture in a small square with a see-through edge. */
  async icon(picture: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(picture);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = ICON_SIZE;
    const scale = ICON_SIZE / Math.max(bitmap.width, bitmap.height);
    const [w, h] = [bitmap.width * scale, bitmap.height * scale];
    const c = canvas.getContext('2d')!;
    c.imageSmoothingQuality = 'high';
    c.drawImage(bitmap, (ICON_SIZE - w) / 2, (ICON_SIZE - h) / 2, w, h);
    bitmap.close();
    return toBlob(canvas);
  }

  clips(): string[] {
    return [];
  }

  select(key: string | null): void {
    this.selected = key;
    this.drawMarks();
  }

  setOption(name: string, on: boolean): void {
    if (name === 'hits') this.hits = on;
    this.drawMarks();
  }

  heightBelow(): null {
    return null;
  }

  startView(): void {
    const { width, height } = this.scene;
    const scale = Math.min(this.stage.width() / width, this.stage.height() / height) * 0.96;
    this.stage.scale({ x: scale, y: scale });
    this.stage.position({ x: (this.stage.width() - width * scale) / 2, y: (this.stage.height() - height * scale) / 2 });
    this.touched = false;
    this.drawMarks();
  }

  /** Draws the touch areas, the paths and the frame of the selected thing. The lines are as thick at every zoom. */
  private drawMarks(): void {
    this.marks.destroyChildren();
    if (this.playing) return; // they show the places at the start
    const line = 1 / this.stage.scaleX();
    for (const t of this.things) {
      const picked = t.key === this.selected;
      const hit = hitOf(t);
      if (hit && (this.hits || picked)) {
        const style = { stroke: HIT, strokeWidth: (picked ? 3 : 1.5) * line, fill: picked ? '#25d07d33' : undefined };
        if (hit.type === 'circle') this.marks.add(new Konva.Circle({ x: hit.x, y: this.toCanvasY(hit.y), radius: hit.radius, ...style }));
        else if (hit.type === 'rect') {
          this.marks.add(new Konva.Rect({ x: hit.x - hit.width / 2, y: this.toCanvasY(hit.y + hit.height / 2), width: hit.width, height: hit.height, ...style }));
        } else {
          this.marks.add(new Konva.Line({ points: hit.points.map((v, i) => (i % 2 === 0 ? v : this.toCanvasY(v))), closed: true, ...style }));
        }
      }
      const path = t.entry.move?.points;
      if (path && (this.hits || picked)) {
        const loop = t.entry.move?.mode === 'loop';
        const points = [t.entry, ...path].flatMap((p) => [p.x, this.toCanvasY(p.y)]);
        this.marks.add(new Konva.Line({ points, stroke: PATH_COLOR, strokeWidth: 2 * line, dash: [8 * line, 6 * line], closed: loop }));
        if (!picked) for (const p of path) this.marks.add(new Konva.Circle({ x: p.x, y: this.toCanvasY(p.y), radius: 4 * line, fill: PATH_COLOR }));
      }
      if (picked) {
        const { width, height } = sizeOf(t);
        this.marks.add(new Konva.Rect({
          x: t.entry.x, y: this.toCanvasY(t.entry.y), width, height, offsetX: width / 2, offsetY: height / 2,
          rotation: -(t.owner.rotation ?? 0), stroke: PICKED, strokeWidth: 2.5 * line,
        }));
        for (const h of handlesOf(this.scene, t)) this.drawHandle(h, line);
      }
    }
    if (this.device) {
      const [x, y, w, h] = this.opening(this.device);
      const { width, height } = this.scene;
      const top = this.toCanvasY(y + h);
      const dark = { fill: '#000000a0' };
      this.marks.add(
        new Konva.Rect({ x: 0, y: 0, width, height: top, ...dark }), new Konva.Rect({ x: 0, y: top + h, width, height: height - top - h, ...dark }),
        new Konva.Rect({ x: 0, y: top, width: x, height: h, ...dark }), new Konva.Rect({ x: x + w, y: top, width: width - x - w, height: h, ...dark }),
        new Konva.Rect({ x, y: top, width: w, height: h, stroke: '#ffffff', strokeWidth: 2 * line }),
      );
    }
  }

  private drawHandle(h: Handle, line: number): void {
    const [x, y] = [h.x, this.toCanvasY(h.y)];
    const edge = { stroke: '#101216', strokeWidth: 1.5 * line };
    if (h.kind === 'path') {
      this.marks.add(new Konva.Circle({ x, y, radius: 10 * line, fill: PATH_COLOR }));
      this.marks.add(new Konva.Text({ x: x - 10 * line, y: y - 6 * line, width: 20 * line, align: 'center', text: h.label, fontSize: 13 * line, fontStyle: 'bold', fill: '#06223a' }));
    } else if (h.kind === 'size') this.marks.add(new Konva.Rect({ x: x - 6 * line, y: y - 6 * line, width: 12 * line, height: 12 * line, fill: PICKED, ...edge }));
    else this.marks.add(new Konva.Circle({ x, y, radius: 6 * line, fill: HIT, ...edge }));
  }

  /** Where a place of the scene lies in the picture of a thing, from 0 to 1 from its upper-left corner, or null outside. */
  private inPicture(t: Thing, at: { x: number; y: number }): { u: number; v: number } | null {
    const { width, height } = sizeOf(t);
    const angle = (-(t.owner.rotation ?? 0) * Math.PI) / 180;
    const dx = at.x - t.entry.x;
    const dy = at.y - t.entry.y;
    const u = (dx * Math.cos(angle) - dy * Math.sin(angle)) / width + 0.5;
    const v = 0.5 - (dx * Math.sin(angle) + dy * Math.cos(angle)) / height;
    return u >= 0 && u < 1 && v >= 0 && v < 1 ? { u, v } : null;
  }

  /** The thing that is seen on top at a place. */
  private topAt(at: { x: number; y: number }): string | null {
    for (const t of drawOrder(this.things).reverse()) {
      const p = this.inPicture(t, at);
      if (!p) continue;
      const picture = this.pictures.get(t.id);
      if (!picture) return t.key;
      const { width, height } = picture.pixels.canvas;
      if (picture.pixels.getImageData(Math.floor(p.u * width), Math.floor(p.v * height), 1, 1).data[3] >= SEEN_ALPHA) return t.key;
    }
    return null;
  }

  /** The dot of the selected thing that is under the pointer, or null. */
  private handleAt(at: { x: number; y: number }): string | null {
    const t = this.things.find((o) => o.key === this.selected);
    const reach = POINT_REACH / this.stage.scaleX();
    return (t && handlesOf(this.scene, t).findLast((h) => Math.hypot(h.x - at.x, h.y - at.y) <= reach)?.name) ?? null;
  }

  private listen(): void {
    const { host, off } = this;
    let down: { e: PointerEvent; at: { x: number; y: number }; thing: Thing | null; handle: string | null; stage: { x: number; y: number }; moved: boolean } | null = null;
    host.addEventListener('pointerdown', (e) => {
      if (e.button > 1) return;
      const at = this.toScene(e);
      const handle = e.button === 0 && !this.playing ? this.handleAt(at) : null;
      const thing = e.button === 0 && !this.playing ? this.things.find((t) => t.key === this.selected && (handle !== null || this.inPicture(t, at))) : undefined;
      down = { e, at, thing: thing ?? null, handle, stage: this.stage.position(), moved: false };
      host.setPointerCapture(e.pointerId);
    }, off);
    host.addEventListener('pointermove', (e) => {
      if (!down) return;
      if (!down.moved) {
        if (Math.hypot(e.clientX - down.e.clientX, e.clientY - down.e.clientY) < CLICK_SLACK) return;
        down.moved = true;
        if (down.thing) this.events.dragStart();
      }
      if (down.thing) {
        const now = this.toScene(e);
        if (down.handle !== null) this.events.handleTo(down.handle, now, e.shiftKey);
        else this.events.dragTo({ x: down.thing.entry.x + now.x - down.at.x, y: down.thing.entry.y + now.y - down.at.y });
      } else {
        this.touched = true;
        this.stage.position({ x: down.stage.x + e.clientX - down.e.clientX, y: down.stage.y + e.clientY - down.e.clientY });
      }
    }, off);
    host.addEventListener('pointerup', (e) => {
      if (down && !down.moved && e.button === 0) this.events.pick(this.topAt(down.at));
      down = null;
    }, off);
    host.addEventListener('pointercancel', () => (down = null), off);
    host.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.touched = true;
      const at = this.toScene(e);
      const scale = Math.min(12, Math.max(0.05, this.stage.scaleX() * Math.exp(-e.deltaY * 0.0015)));
      const box = this.host.getBoundingClientRect();
      this.stage.scale({ x: scale, y: scale });
      this.stage.position({ x: e.clientX - box.left - at.x * scale, y: e.clientY - box.top - this.toCanvasY(at.y) * scale });
      this.drawMarks();
    }, { signal: off.signal, passive: false });
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.playing = null;
    this.off.abort();
    this.resize.disconnect();
    this.stage.destroy();
  }
}

/** The frame of a sprite sheet at a moment. */
function frameAt(sheet: Sheet, seconds: number): number {
  const count = sheet.frames ?? sheet.columns * sheet.rows;
  if (count <= 1) return 0;
  const speed = sheet.frames_per_second ?? sprites.frames_per_second;
  const round = (sheet.mode ?? sprites.mode) === 'ping_pong' ? 2 * count - 2 : count;
  const k = Math.floor((seconds + (sheet.start_seconds ?? 0)) * speed) % round;
  return k < count ? k : round - k;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}
