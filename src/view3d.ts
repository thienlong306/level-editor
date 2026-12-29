import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import scene3d from '../game-config/scene3d_config.json';
import { drawGrid, drawMarks, MAP_SIDE } from './map';
import { pathOf, type PoseAt } from './motion';
import type { Scene, Thing } from './scene';
import { CLICK_SLACK, imageFile, objectFile, PATH_COLOR, toBlob, type PictureOptions, type View, type ViewEvents } from './view';

// The numbers of the game, so the first view is the one the player sees.
const CAMERA = scene3d.camera;
const LOWEST_SHAPE = scene3d.lowest_shape;
const PICTURE_METRES = scene3d.picture_metres;
const MISSING_SIZE = scene3d.missing_model_size;
/** The shape for which the angle of view is meant, from RoomCamera.java. */
const MEANT_SHAPE = 1.6;
/** The angle of view for an icon and its distance in sizes of the model, from RoomAssets.java. */
const ICON_VIEW = 30;
const ICON_DISTANCE = 1.75;
/** Seconds in which one clip gives way to the next while the movements play. */
const BLEND = 0.25;
/** The size of a point of a path, as a part of its distance from the camera, and how much larger the area is that takes a press. */
const POINT_SIZE = 0.0045;
const POINT_REACH = 1.8;
/** A thing that stands on something may be this much inside it (metres) and still finds that surface below. */
const SINK = 0.05;

const rad = THREE.MathUtils.degToRad;
const clamp = THREE.MathUtils.clamp;

/** A model that was loaded: null when its file is missing. */
interface Model { root: THREE.Object3D; clips: THREE.AnimationClip[]; triangles: number }
/** What moves while the movements play. */
interface Actor { thing: Thing; path: PoseAt | null; mixer: THREE.AnimationMixer; clips: THREE.AnimationClip[]; action: THREE.AnimationAction | null; clip: string | null }

/** Shows a 3D scene. The axes of the game and of Three.js are the same: metres, x right, y up, z to the front. */
export class View3d implements View {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.02, 200);
  private readonly controls: OrbitControls;
  private readonly objects = new Map<string, THREE.Object3D>();
  private readonly frame = new THREE.Box3Helper(new THREE.Box3(), 0xffb020);
  private readonly paths = new THREE.Group();
  private readonly points = new THREE.Group();
  private readonly models = new Map<string, Model | null>();
  private playing: { start: number; last: number; actors: Actor[] } | null = null;
  private readonly room = new THREE.Group();
  private readonly ray = new THREE.Raycaster();
  private readonly resize: ResizeObserver;
  private readonly off = new AbortController();
  private limited = false;
  /** What the room was built from; a change of it builds the room again. */
  private roomIs = '';
  private selected: string | null = null;
  private surface = false;
  /** True to show every path; the one of the selected thing always shows. */
  private showPaths = false;
  private waiting = 0;

  private constructor(private readonly host: HTMLElement, private scene: Scene, private things: Thing[], private readonly events: ViewEvents) {
    host.append(this.renderer.domElement);
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.world.background = new THREE.Color('#8f8078');
    const sun = new THREE.DirectionalLight('#ffedcc', 2.2);
    sun.position.set(0.45, 1, 0.35);
    (this.frame.material as THREE.LineBasicMaterial).depthTest = false;
    this.frame.renderOrder = 1;
    this.frame.visible = false;
    this.world.add(new THREE.AmbientLight('#c7bfc7', 2.2), sun, this.frame, this.paths, this.points, this.room);
    this.listen(); // before the controls, so a drag of a thing can stop them
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.draw());
    this.controls.zoomToCursor = true;
    this.resize = new ResizeObserver(() => this.fit());
  }

  /** Loads the models and shows the scene. */
  static async open(host: HTMLElement, scene: Scene, things: Thing[], events: ViewEvents): Promise<View3d> {
    const view = new View3d(host, scene, things, events);
    await view.build();
    return view;
  }

  private get settings(): typeof CAMERA {
    return { ...CAMERA, ...this.scene.camera };
  }

  private async build(): Promise<void> {
    await Promise.all([this.buildRoom(), ...this.things.filter((t) => t.kind !== 'copy').map((t) => this.loadModel(t))]);
    this.update(this.scene, this.things);
    this.resize.observe(this.host);
    this.fit();
    this.startView();
  }

  private async loadModel(t: Thing): Promise<void> {
    const path = objectFile(t.id, t.owner.model!);
    const url = this.events.file(path);
    this.models.set(t.id, url === null ? null : await readModel(url).catch(() => {
      this.events.broken(path);
      return null;
    }));
  }

  modelSize(id: string): { x: number; y: number; z: number } | null {
    const model = this.models.get(id);
    if (!model) return null;
    const size = new THREE.Box3().setFromObject(model.root).getSize(new THREE.Vector3());
    return { x: Number(size.x.toFixed(3)), y: Number(size.y.toFixed(3)), z: Number(size.z.toFixed(3)) };
  }

  async picture({ marks, ids, side }: PictureOptions): Promise<Blob> {
    const { width, depth, wall_height: high } = this.scene.room!;
    const s = this.settings;
    let camera: THREE.Camera;
    let [w, h] = [MAP_SIDE, Math.round((MAP_SIDE * 2) / 3)];
    if (side) {
      const eye = new THREE.PerspectiveCamera(s.field_of_view / 1.6, w / h, 0.02, 200);
      const [yaw, pitch] = [rad(side.turn), rad(side.tilt)];
      const target = new THREE.Vector3(0, s.look_height, 0);
      eye.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(s.distance / side.zoom).add(target);
      eye.lookAt(target);
      camera = eye;
    } else {
      // Exactly the floor of the room, the back at the top and the right side at the right.
      const k = MAP_SIDE / Math.max(width, depth);
      [w, h] = [Math.round(width * k), Math.round(depth * k)];
      camera = new THREE.OrthographicCamera(-width / 2, width / 2, depth / 2, -depth / 2, 0.01, high + 60);
      camera.position.set(0, high + 50, 0);
      camera.up.set(0, 0, -1);
      camera.lookAt(0, 0, 0);
    }
    camera.updateMatrixWorld();
    const { frame, points, paths, renderer } = this;
    const shown = [frame, points, paths].map((o) => o.visible);
    [frame, points, paths].forEach((o) => (o.visible = false));
    const ratio = renderer.getPixelRatio();
    renderer.setPixelRatio(1);
    renderer.setSize(w, h);
    renderer.render(this.world, camera);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: w, height: h });
    const c = canvas.getContext('2d')!;
    c.drawImage(renderer.domElement, 0, 0, w, h);
    renderer.setPixelRatio(ratio);
    [frame, points, paths].forEach((o, i) => (o.visible = shown[i]));
    this.fit();
    if (marks) {
      if (!side) drawGrid(c, -width / 2, width / 2, -depth / 2, depth / 2, ['x', 'z']);
      drawMarks(c, this.things.filter((t) => (ids ? ids.includes(t.key) : t.kind !== 'piece')).flatMap((t) => {
        const at = new THREE.Box3().setFromObject(this.objects.get(t.key)!).getCenter(new THREE.Vector3()).project(camera);
        if (Math.abs(at.x) > 1 || Math.abs(at.y) > 1 || at.z > 1) return [];
        return [{ x: ((at.x + 1) / 2) * w, y: ((1 - at.y) / 2) * h, text: t.key, color: t.kind === 'piece' ? '#7fc4ff' : '#ffb020' }];
      }));
    }
    return toBlob(canvas);
  }

  /** Takes the picture that the game would take of a model without an icon, see RoomAssets.photograph. */
  async icon(model: Blob): Promise<Blob> {
    const url = URL.createObjectURL(model);
    try {
      const { root } = await readModel(url);
      const box = new THREE.Box3().setFromObject(root);
      const middle = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3()).length();
      const camera = new THREE.PerspectiveCamera(ICON_VIEW, 1, size * 0.1, size * 5);
      const [turn, tilt] = [rad(scene3d.icon_turn), rad(scene3d.icon_tilt)];
      camera.position.set(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)).multiplyScalar(size * ICON_DISTANCE).add(middle);
      camera.lookAt(middle);
      const world = new THREE.Scene();
      const sun = new THREE.DirectionalLight('#ffffff', 2);
      sun.position.set(0.7, 0.7, 0.5);
      world.add(root, sun, new THREE.AmbientLight('#ffffff', 2.4));
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setSize(scene3d.icon_size, scene3d.icon_size);
      renderer.render(world, camera);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = scene3d.icon_size;
      canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
      renderer.dispose();
      renderer.forceContextLoss();
      return await toBlob(canvas);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async reload(id: string | null): Promise<void> {
    if (id === null) await this.buildRoom();
    else {
      const thing = this.things.find((t) => t.id === id && t.kind !== 'copy');
      if (thing) await this.loadModel(thing);
      for (const [key, o] of this.objects) {
        if (key !== id && !key.startsWith(`${id}#`)) continue;
        o.removeFromParent();
        this.objects.delete(key);
      }
    }
    this.update(this.scene, this.things);
  }

  size(): undefined {
    return undefined;
  }

  seen(): null {
    return null;
  }

  showDevice(): void {
    // The page gives the view the shape of the device, and the angle of view follows from that.
  }

  startNow(): Pick<Scene, 'start_zoom' | 'start_at' | 'camera'> {
    const s = this.settings;
    const { target } = this.controls;
    const from = this.camera.position.clone().sub(target);
    const fine = (v: number, digits: number): number => Number(v.toFixed(digits));
    const turn = (THREE.MathUtils.radToDeg(Math.atan2(from.x, from.z)) + 360) % 360;
    const tilt = clamp(THREE.MathUtils.radToDeg(Math.asin(from.y / from.length())), s.min_tilt, s.max_tilt);
    return {
      start_zoom: fine(clamp(s.distance / from.length(), 1, this.scene.max_zoom_factor ?? 3), 2),
      start_at: { x: fine(target.x, 2), y: fine(Math.max(0, target.y), 2), z: fine(target.z, 2) },
      camera: { ...this.scene.camera, turn: fine(turn, 0), tilt: fine(tilt, 0) },
    };
  }

  async thumbnail(width: number, height: number): Promise<Blob> {
    const { frame, points, paths, renderer } = this;
    const shown = [frame, points, paths].map((o) => o.visible);
    const [place, aim, ratio] = [this.camera.position.clone(), this.controls.target.clone(), renderer.getPixelRatio()];
    [frame, points, paths].forEach((o) => (o.visible = false));
    this.startView();
    renderer.setPixelRatio(1);
    this.shape(width, height);
    renderer.render(this.world, this.camera);
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0, width, height); // at once: the picture is gone after this task
    renderer.setPixelRatio(ratio);
    [frame, points, paths].forEach((o, i) => (o.visible = shown[i]));
    this.camera.position.copy(place);
    this.controls.target.copy(aim);
    this.controls.update();
    this.fit();
    return toBlob(canvas);
  }

  private async buildRoom(): Promise<void> {
    const { width, depth, wall_height: height } = this.scene.room!;
    this.roomIs = roomKey(this.scene);
    const mine = this.roomIs;
    const side = async (name: string | undefined, w: number, h: number, color: string): Promise<THREE.Mesh> => {
      const material = new THREE.MeshLambertMaterial({ color });
      const url = name ? this.events.file(imageFile(name)) : null;
      if (name && url !== null) {
        try {
          const picture = await new THREE.TextureLoader().loadAsync(url);
          picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
          picture.repeat.set(w / PICTURE_METRES, h / PICTURE_METRES);
          picture.colorSpace = THREE.SRGBColorSpace;
          material.map = picture;
          material.color.set('#ffffff');
        } catch {
          this.events.broken(imageFile(name));
        }
      }
      return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    };
    const { floor, walls } = this.scene.background ?? {};
    const ground = await side(floor, width, depth, '#a08a70');
    ground.rotation.x = -Math.PI / 2;
    // A wall is seen only from inside the room, so the one between the camera and the room is not in the way, as in the game.
    const [north, south, east, west] = await Promise.all([
      side(walls, width, height, '#b9aa98'), side(walls, width, height, '#b9aa98'), side(walls, depth, height, '#b9aa98'), side(walls, depth, height, '#b9aa98')]);
    north.position.set(0, height / 2, -depth / 2);
    south.position.set(0, height / 2, depth / 2);
    south.rotation.y = Math.PI;
    east.position.set(width / 2, height / 2, 0);
    east.rotation.y = -Math.PI / 2;
    west.position.set(-width / 2, height / 2, 0);
    west.rotation.y = Math.PI / 2;
    if (mine !== this.roomIs) return; // it was changed again while the pictures were loading
    this.room.clear();
    this.room.add(ground, north, south, east, west);
  }

  update(scene: Scene, things: Thing[]): void {
    const camera = JSON.stringify(this.scene.camera) !== JSON.stringify(scene.camera) || this.scene.max_zoom_factor !== scene.max_zoom_factor;
    this.scene = scene;
    this.things = things;
    if (roomKey(scene) !== this.roomIs) void this.buildRoom().then(() => this.draw());
    if (camera) {
      this.fit();
      this.setOption('limits', this.limited);
    }
    const keys = new Set(things.map((t) => t.key));
    for (const [key, o] of this.objects) {
      if (keys.has(key)) continue;
      o.removeFromParent(); // the shapes and pictures stay for an undo
      this.objects.delete(key);
    }
    for (const t of things) {
      let o = this.objects.get(t.key);
      if (!o) {
        const model = this.models.get(t.id);
        o = new THREE.Group();
        o.add(model ? clone(model.root) : placeholder(t.owner.placeholder?.color));
        o.userData.key = t.key;
        this.objects.set(t.key, o);
        this.world.add(o);
      }
      o.position.set(t.entry.x, t.entry.y, t.entry.z!);
      o.rotation.y = rad(t.entry.turn ?? t.owner.turn ?? 0);
      o.scale.setScalar(t.entry.scale ?? t.owner.scale ?? 1);
    }
    if (this.playing) this.play(true);
    this.drawPaths();
    this.markSelected();
  }

  alias(id: string, from: string): void {
    const model = this.models.get(from);
    if (model !== undefined) this.models.set(id, model);
  }

  clips(id: string): string[] {
    return this.models.get(id)?.clips.map((c) => c.name) ?? [];
  }

  /** The number of triangles in the whole room, every copy counted. */
  triangles(): number {
    return this.things.reduce((sum, t) => sum + (this.models.get(t.id)?.triangles ?? 0), 0);
  }

  play(on: boolean): void {
    if (this.playing) {
      const { actors } = this.playing;
      this.playing = null;
      for (const a of actors) a.mixer.stopAllAction();
      if (!on) this.update(this.scene, this.things); // everything goes back to its own place
    }
    if (on) {
      const now = performance.now();
      const actors = this.things.flatMap((t): Actor[] => {
        const path = pathOf(this.scene, t);
        const clips = this.models.get(t.id)?.clips ?? [];
        if (!path && !(t.entry.animation ?? t.owner.animation)) return [];
        return [{ thing: t, path, mixer: new THREE.AnimationMixer(this.objects.get(t.key)!), clips, action: null, clip: null }];
      });
      this.playing = { start: now, last: now, actors };
    }
    this.drawPaths();
    this.markSelected();
  }

  /** Moves the figures to where they are now. */
  private step(): void {
    const p = this.playing!;
    const now = performance.now();
    for (const a of p.actors) {
      const { thing: t } = a;
      const pose = a.path?.((now - p.start) / 1000);
      const o = this.objects.get(t.key)!;
      if (pose) {
        o.position.set(t.entry.x + pose.x, t.entry.y + pose.y, t.entry.z! + pose.z);
        o.rotation.y = rad((t.entry.turn ?? t.owner.turn ?? 0) + pose.turn);
      }
      const animation = t.entry.animation ?? t.owner.animation;
      const clip = pose?.clip ?? (animation ? animation.clip ?? a.clips[0]?.name : undefined) ?? '';
      if (clip !== a.clip) {
        const found = a.clips.find((c) => c.name === clip);
        const next = found ? a.mixer.clipAction(found).reset().play() : null;
        if (a.action && next) a.action.crossFadeTo(next, BLEND, false);
        else a.action?.fadeOut(BLEND);
        a.action = next;
        a.clip = clip;
      }
      a.mixer.update((now - p.last) / 1000);
    }
    p.last = now;
  }

  select(key: string | null): void {
    this.selected = key;
    this.drawPaths();
    this.markSelected();
  }

  private markSelected(): void {
    const o = this.selected === null ? undefined : this.objects.get(this.selected);
    this.frame.visible = o !== undefined && !this.playing;
    if (o) this.frame.box.setFromObject(o);
    this.draw();
  }

  private drawPaths(): void {
    for (const line of this.paths.children as THREE.Line[]) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.paths.clear();
    this.points.clear();
    if (this.playing) return;
    for (const t of this.things) {
      const points = t.entry.move?.points;
      if (!points || (!this.showPaths && t.key !== this.selected)) continue;
      const places = [t.entry, ...points, ...(t.entry.move?.mode === 'loop' ? [t.entry] : [])].map((p) => new THREE.Vector3(p.x, p.y + 0.01, p.z));
      this.paths.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(places), new THREE.LineBasicMaterial({ color: PATH_COLOR })));
      if (t.key === this.selected) {
        points.forEach((p, i) => {
          const ball = new THREE.Mesh(BALL, BALL_COLOR);
          ball.position.set(p.x, p.y, p.z!);
          ball.renderOrder = 2;
          ball.userData.point = i;
          this.points.add(ball);
        });
      }
    }
  }

  setOption(name: 'hits' | 'paths' | 'surface' | 'limits', on: boolean): void {
    if (name === 'surface') this.surface = on;
    if (name === 'paths') {
      this.showPaths = on;
      this.drawPaths();
      this.draw();
    }
    if (name === 'limits') {
      this.limited = on;
      const s = this.settings;
      const c = this.controls;
      c.minPolarAngle = on ? rad(90 - s.max_tilt) : 0;
      c.maxPolarAngle = on ? rad(90 - s.min_tilt) : Math.PI;
      c.minDistance = on ? s.distance / (this.scene.max_zoom_factor ?? 3) : 0;
      c.maxDistance = on ? s.distance : Infinity;
      c.update();
      this.draw();
    }
  }

  /** The same view as RoomCamera.reset() of the game. */
  startView(): void {
    const { turn, tilt, min_tilt, max_tilt, distance, look_height: look } = this.settings;
    const room = this.scene.room!;
    const zoom = clamp(this.scene.start_zoom ?? 1, 1, this.scene.max_zoom_factor ?? 3);
    const at = this.scene.start_at;
    const part = 1 - 1 / zoom;
    const target = this.controls.target.set(0, look, 0);
    if (at?.z !== undefined) {
      target.x = clamp(at.x, (-room.width / 2) * part, (room.width / 2) * part);
      target.z = clamp(at.z, (-room.depth / 2) * part, (room.depth / 2) * part);
      if (at.y !== undefined) target.y = clamp(at.y, look / zoom, look / zoom + room.wall_height * part);
    }
    const pitch = rad(clamp(tilt, min_tilt, max_tilt));
    const yaw = rad(turn);
    this.camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance / zoom).add(target);
    this.controls.update();
    this.draw();
  }

  /** The height of the nearest surface below a thing. */
  heightBelow(t: Thing): number {
    this.world.updateMatrixWorld();
    this.ray.set(new THREE.Vector3(t.entry.x, t.entry.y + SINK, t.entry.z), new THREE.Vector3(0, -1, 0));
    return this.ray.intersectObjects(this.others(t.key))[0]?.point.y ?? 0;
  }

  private others(key: string | null): THREE.Object3D[] {
    return [this.room, ...[...this.objects].filter(([k]) => k !== key).map(([, o]) => o)];
  }

  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w === 0 || h === 0) return;
    this.shape(w, h);
    this.draw();
  }

  /** Gives the picture a size, with the angle of view that the game has for that shape. */
  private shape(w: number, h: number): void {
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan((Math.tan(rad(this.settings.field_of_view / 2)) * Math.max(h / w, LOWEST_SHAPE)) / MEANT_SHAPE));
    this.camera.updateProjectionMatrix();
  }

  /** Draws once in the next frame. Nothing is drawn while nothing changes. */
  private draw(): void {
    this.waiting ||= requestAnimationFrame(() => {
      this.waiting = 0;
      for (const ball of this.points.children) ball.scale.setScalar(ball.position.distanceTo(this.camera.position) * POINT_SIZE);
      if (this.playing) this.step();
      this.renderer.render(this.world, this.camera);
      if (this.playing) this.draw();
    });
  }

  private aim(e: PointerEvent): void {
    const box = this.host.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), this.camera);
  }

  /** The point of the path under the pointer, seen through everything, or null. */
  private pointAt(): THREE.Object3D | null {
    const near = this.points.children.filter((b) => this.ray.ray.distanceToPoint(b.position) <= b.scale.x * POINT_REACH);
    return near.sort((a, b) => a.scale.x - b.scale.x)[0] ?? null;
  }

  private listen(): void {
    const { host } = this;
    const early = { signal: this.off.signal, capture: true };
    let down: { e: PointerEvent; moved: boolean; key: string | null; point: number; grip: THREE.Vector3; from: THREE.Vector3 } | null = null;
    host.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.aim(e);
      const ball = this.playing ? null : this.pointAt();
      const object = ball ?? (this.selected === null || this.playing ? undefined : this.objects.get(this.selected));
      const grip = ball ? ball.position.clone() : object && this.ray.intersectObject(object)[0]?.point;
      down = { e, moved: false, key: grip ? this.selected : null, point: (ball?.userData.point as number | undefined) ?? -1, grip: grip ?? new THREE.Vector3(), from: object?.position.clone() ?? new THREE.Vector3() };
      if (grip) {
        this.controls.enabled = false;
        host.setPointerCapture(e.pointerId);
      }
    }, early);
    host.addEventListener('pointermove', (e) => {
      if (!down) return;
      if (!down.moved) {
        if (Math.hypot(e.clientX - down.e.clientX, e.clientY - down.e.clientY) < CLICK_SLACK) return;
        down.moved = true;
        if (down.key !== null) this.events.dragStart();
      }
      if (down.key === null) return;
      this.aim(e);
      const { point } = down;
      const send = (p: THREE.Vector3): void => (point >= 0 ? this.events.handleTo(`path-${point}`, { x: p.x, y: p.y, z: p.z }, false) : this.events.dragTo({ x: p.x, y: p.y, z: p.z }));
      if (this.surface && !e.shiftKey) {
        const on = this.ray.intersectObjects(this.others(down.key)).find((h) => frontSide(h, this.ray.ray.direction))?.point;
        if (on) send(on);
        return;
      }
      // Along the floor, or with Shift up and down in a plane that faces the camera.
      const normal = e.shiftKey ? this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize() : new THREE.Vector3(0, 1, 0);
      const on = this.ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, down.grip), new THREE.Vector3());
      if (!on) return;
      const to = down.from.clone();
      if (e.shiftKey) to.y += on.y - down.grip.y;
      else to.add(on.sub(down.grip).setY(0));
      send(to);
    }, early);
    const end = (e: PointerEvent): void => {
      this.controls.enabled = true;
      if (down && !down.moved && e.type === 'pointerup') {
        this.aim(e);
        let o: THREE.Object3D | null = this.ray.intersectObjects(this.others(null)).find((h) => frontSide(h, this.ray.ray.direction))?.object ?? null;
        while (o && o.userData.key === undefined) o = o.parent;
        this.events.pick((o?.userData.key as string | undefined) ?? null);
      }
      down = null;
    };
    host.addEventListener('pointerup', end, early);
    host.addEventListener('pointercancel', end, early);
  }

  destroy(): void {
    this.playing = null;
    this.off.abort();
    this.resize.disconnect();
    cancelAnimationFrame(this.waiting);
    this.controls.dispose();
    for (const model of this.models.values()) if (model) this.world.add(model.root); // also those that no thing uses any more
    this.world.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      for (const m of [mesh.material ?? []].flat() as THREE.MeshStandardMaterial[]) {
        m.map?.dispose();
        m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/** Reads a model with what the game uses of it. */
async function readModel(url: string): Promise<Model> {
  const g = await new GLTFLoader().loadAsync(url);
  let triangles = 0;
  g.scene.traverse((o) => {
    const shape = (o as THREE.Mesh).geometry;
    if (shape) triangles += (shape.index ?? shape.attributes.position).count / 3;
    // The game uses only the color of a model. Without this a file that says nothing about metal would be black here.
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m?.isMeshStandardMaterial) Object.assign(m, { metalness: 0, roughness: 1, normalMap: null });
  });
  return { root: g.scene, clips: g.animations, triangles };
}

const roomKey = (s: Scene): string => JSON.stringify([s.room, s.background]);
const BALL = new THREE.SphereGeometry(1, 16, 12);
const BALL_COLOR = new THREE.MeshBasicMaterial({ color: PATH_COLOR, depthTest: false, transparent: true });

/** Tells whether a ray meets the side of a face that is drawn. */
function frontSide(hit: THREE.Intersection, direction: THREE.Vector3): boolean {
  const material = [(hit.object as THREE.Mesh).material].flat()[0];
  if (!hit.face || material?.side === THREE.DoubleSide) return true;
  return hit.face.normal.clone().transformDirection(hit.object.matrixWorld).dot(direction) < 0;
}

function placeholder(color = '#888888'): THREE.Object3D {
  const box = new THREE.Mesh(new THREE.BoxGeometry(MISSING_SIZE, MISSING_SIZE, MISSING_SIZE), new THREE.MeshLambertMaterial({ color }));
  box.position.y = MISSING_SIZE / 2;
  return box;
}
