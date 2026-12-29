import limits from '../game-config/move_config.json';
import { allowedPoint, is3d, type Move, type Point, type Scene, type Stop, type Thing } from './scene';

/** The defaults and the limits of the game, read from its own file. */
export const speedLimits = (flat: boolean): { usual: number; min: number; max: number } =>
  flat ? { usual: limits.speed, min: limits.min_speed, max: limits.max_speed }
    : { usual: limits.scene_3d.speed, min: limits.scene_3d.min_speed, max: limits.scene_3d.max_speed };
export const USUAL = { mode: limits.mode as 'ping_pong' | 'loop', pause: limits.pause_seconds, start: limits.start_seconds, flip: limits.flip };
export const MAX_PAUSE = limits.max_pause_seconds;
export const MAX_START = limits.max_start_seconds;

/** Where a thing is at a moment, seen from its own place. */
export interface Pose { x: number; y: number; z: number; turn: number; mirrored: boolean; clip: string | undefined }
export type PoseAt = (seconds: number) => Pose;

const SIDEWAYS = 0.001;
const inside = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
const between = (from: number, to: number, part: number): number => from + shortest(to - from) * inside(part, 0, 1);
function shortest(degrees: number): number {
  const d = degrees % 360;
  return d > 180 ? d - 360 : d < -180 ? d + 360 : d;
}

/**
 * Works out the movement of a thing by the rules of MoveConfig.java and MovePath.java, so what the tool plays is what the game
 * does. Returns null for a thing that stands still.
 */
export function pathOf(scene: Scene, t: Thing): PoseAt | null {
  const move: Move | undefined = t.entry.move;
  if (!move?.points?.length) return null;
  const solid = is3d(scene);
  const { usual, min, max } = speedLimits(!solid);
  const speed = inside(move.speed ?? usual, min, max);
  const usualPause = inside(move.pause_seconds ?? USUAL.pause, 0, MAX_PAUSE);
  const start = inside(move.start_seconds ?? USUAL.start, 0, MAX_START);
  const mode = move.mode ?? USUAL.mode;
  const flip = move.flip ?? USUAL.flip;
  const ownTurn = t.entry.turn ?? t.owner.turn ?? 0;
  const plain = (s: Stop): boolean => !solid || (s.pause_seconds == null && s.turn == null && s.clip == null);

  // The places it stops at, its own place first. A point where it already is says nothing new, unless it says what to do there.
  const home: Point = { x: t.entry.x, y: t.entry.y, z: t.entry.z ?? 0 };
  const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y && (a.z ?? 0) === (b.z ?? 0);
  const places: Stop[] = [home];
  for (const p of move.points) {
    const at: Stop = { ...p, ...allowedPoint(scene, t, p) };
    if (same(at, places.at(-1)!)) {
      if (plain(at)) continue;
      if (places.length === 1 && plain(places[0])) {
        places[0] = at;
        continue;
      }
    }
    places.push(at);
  }
  if (mode === 'loop' && places.length > 1 && same(places.at(-1)!, home) && plain(places.at(-1)!)) places.pop();
  if (places.length === 1) return null;

  const round = mode === 'loop' ? places : [...places, ...places.slice(1, -1).reverse()];
  const n = round.length;
  const next = (i: number): number => (i + 1) % n;
  const before = (i: number): number => (i + n - 1) % n;
  const offset = round.map((p) => ({ x: p.x - home.x, y: p.y - home.y, z: (p.z ?? 0) - home.z! }));
  const pause = round.map((p) => (solid && p.pause_seconds != null ? inside(p.pause_seconds, 0, MAX_PAUSE) : usualPause));
  const look = round.map((p) => (solid && p.turn != null ? shortest(p.turn - ownTurn) : null));
  const leg = offset.map((a, i) => Math.hypot(offset[next(i)].x - a.x, offset[next(i)].y - a.y, offset[next(i)].z - a.z) / speed);
  const arrive: number[] = [];
  let cycle = 0;
  for (let i = 0; i < n; i++) {
    arrive.push(cycle);
    cycle += pause[i] + leg[i];
  }
  cycle = Math.max(cycle, 1e-6);

  const left: boolean[] = [];
  let now = false;
  for (let k = 0; k < 2 * n; k++) {
    const dx = offset[next(k % n)].x - offset[k % n].x;
    if (Math.abs(dx) > SIDEWAYS) now = dx < 0;
    left[k % n] = now;
  }

  const ahead = solid && move.face_ahead === true;
  const turnsOf = (front: number | null): number[] => {
    const out: number[] = [];
    let first = front;
    let turn = 0;
    for (let k = front === null ? n : 0; k < 2 * n; k++) {
      const i = k % n;
      const [dx, dz] = [offset[next(i)].x - offset[i].x, offset[next(i)].z - offset[i].z];
      if (Math.hypot(dx, dz) > SIDEWAYS) {
        const heading = (Math.atan2(dx, dz) * 180) / Math.PI;
        first ??= heading;
        turn = shortest(heading - first);
      }
      out[i] = turn;
    }
    return out;
  };
  const legTurn = ahead ? turnsOf(ownTurn) : flip && solid ? turnsOf(null) : look.some((v) => v !== null) ? round.map(() => 0) : null;
  if (legTurn) look.forEach((v, i) => leg[i] <= 0 && v !== null && (legTurn[i] = v));
  const turnSeconds = limits.scene_3d.turn_seconds;

  const atRest = (i: number, first: boolean, rested: number): number => {
    const goal = look[i];
    const time = Math.min(turnSeconds, goal !== null ? pause[i] / 2 : pause[i]);
    let turn = first ? (ahead ? 0 : legTurn![i]) : legTurn![before(i)];
    if (goal !== null) turn = between(turn, goal, time <= 0 ? 1 : rested / time);
    const rest = pause[i] - rested;
    return between(turn, legTurn![i], time <= 0 ? (rest > 0 ? 0 : 1) : 1 - rest / time);
  };
  const corner = (i: number, j: number): number => (pause[j] > 0 ? 0 : Math.min(turnSeconds, leg[i], leg[j]) / 2);
  const onLeg = (i: number, travelled: number): number => {
    if (!ahead) return legTurn![i];
    const begin = corner(before(i), i);
    if (travelled < begin) return between(legTurn![before(i)], legTurn![i], 0.5 + travelled / (2 * begin));
    const end = corner(i, next(i));
    const rest = leg[i] - travelled;
    return rest < end ? between(legTurn![i], legTurn![next(i)], 0.5 - rest / (2 * end)) : legTurn![i];
  };

  return (seconds) => {
    const time = Math.max(0, seconds) + start;
    const into = time % cycle;
    let i = n - 1;
    while (i > 0 && into < arrive[i]) i--;
    const travelled = into - arrive[i] - pause[i];
    if (travelled < 0 || leg[i] <= 0) {
      const mirrored = !solid && flip && left[before(i)] && time >= pause[0];
      return { ...offset[i], mirrored, turn: legTurn ? atRest(i, time < pause[0], pause[i] + travelled) : 0, clip: round[i].clip };
    }
    const part = Math.min(1, travelled / leg[i]);
    const [a, b] = [offset[i], offset[next(i)]];
    return {
      x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part, z: a.z + (b.z - a.z) * part,
      mirrored: !solid && flip && left[i], turn: legTurn ? onLeg(i, travelled) : 0, clip: move.clip,
    };
  };
}
