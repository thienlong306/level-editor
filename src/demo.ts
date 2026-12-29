import { memoryDisk } from './disk';
import type { Place } from './store';
import { toBlob } from './view';

const [WIDTH, HEIGHT] = [1200, 1200];
type Draw = (c: CanvasRenderingContext2D) => void;

async function picture(width: number, height: number, draw: Draw): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  draw(canvas.getContext('2d')!);
  return new Uint8Array(await (await toBlob(canvas)).arrayBuffer());
}
const fill = (c: CanvasRenderingContext2D, color: string, shape: (c: CanvasRenderingContext2D) => void): void => {
  c.fillStyle = color;
  c.beginPath();
  shape(c);
  c.fill();
};

/** A small room that this file draws itself, so everybody can try the tool without files of a game. */
const THINGS: { id: string; en: string; vi: string; x: number; y: number; size: number; draw: Draw }[] = [
  { id: 'apple', en: 'Red apple', vi: 'Táo đỏ', x: 330, y: 806, size: 110, draw: (c) => {
    fill(c, '#c8402f', (p) => p.arc(100, 115, 72, 0, 7));
    fill(c, '#5d8a45', (p) => p.ellipse(125, 32, 30, 13, -0.5, 0, 7));
  } },
  { id: 'ball', en: 'Ball', vi: 'Quả bóng', x: 640, y: 190, size: 130, draw: (c) => {
    fill(c, '#3f8fa8', (p) => p.arc(100, 100, 90, 0, 7));
    fill(c, '#f3e3c0', (p) => p.rect(14, 84, 172, 32));
  } },
  { id: 'candle', en: 'Candle', vi: 'Cây nến', x: 860, y: 818, size: 130, draw: (c) => {
    fill(c, '#f2e6cf', (p) => p.rect(70, 70, 60, 120));
    fill(c, '#e8a33c', (p) => p.ellipse(100, 42, 16, 28, 0, 0, 7));
  } },
  { id: 'mug', en: 'Mug', vi: 'Cái cốc', x: 930, y: 427, size: 110, draw: (c) => {
    fill(c, '#7a9b76', (p) => p.rect(35, 45, 110, 140));
    c.lineWidth = 18;
    c.strokeStyle = '#7a9b76';
    c.beginPath();
    c.arc(145, 110, 38, -1.4, 1.4);
    c.stroke();
  } },
];

export async function demoPlace(): Promise<Place> {
  const background = await picture(WIDTH, HEIGHT, (c) => {
    fill(c, '#efe2c6', (p) => p.rect(0, 0, WIDTH, 860));
    fill(c, '#a97c55', (p) => p.rect(0, 860, WIDTH, 340));
    for (let x = 0; x < WIDTH; x += 150) fill(c, '#e6d5b4', (p) => p.rect(x, 0, 6, 860));
    for (const [x, y, w] of [[180, 440, 330], [700, 440, 330], [760, 820, 340]]) fill(c, '#8a5f3e', (p) => p.rect(x, y, w, 30));
    for (const x of [790, 1040]) fill(c, '#75502f', (p) => p.rect(x, 850, 30, 210));
  });
  const box = await picture(300, 200, (c) => {
    fill(c, '#6d4a35', (p) => p.roundRect(0, 0, 300, 200, 14));
    fill(c, '#85604a', (p) => p.rect(0, 60, 300, 12));
    fill(c, '#d4a94f', (p) => p.rect(130, 48, 40, 44));
  });
  const entry = (o: (typeof THINGS)[number]): string => JSON.stringify({
    id: o.id, name_key: `obj_${o.id}`, image: `obj_${o.id}.png`, icon: `icon_${o.id}.png`, x: o.x, y: o.y, width: o.size, height: o.size, layer: 10,
    hit: { type: 'circle', x: o.x, y: o.y, radius: Math.round(o.size * 0.57) }, ...(o.id === 'ball' && { move: { points: [{ x: 420, y: 190 }], speed: 60 } }),
  });
  const words = (code: 'en' | 'vi', name: string): string => `${JSON.stringify({ scene_name: name, ...Object.fromEntries(THINGS.map((o) => [`obj_${o.id}`, o[code]])) }, null, 2)}\n`;
  const files: Record<string, string | Uint8Array<ArrayBuffer>> = {
    'scenes.json': '{\n  "scenes": [\n    { "id": "demo_room", "unlock": { "type": "always" } }\n  ]\n}\n',
    'demo_room/scene.json': `{
  "schema_version": 1,
  "id": "demo_room",
  "width": ${WIDTH},
  "height": ${HEIGHT},
  "hints_per_scene": 3,
  "background": { "image": "background.png" },
  "pieces": [
    { "id": "fg_box", "image": "fg_box.png", "x": 560, "y": 130, "width": 300, "height": 200, "layer": 5 }
  ],
  "targets": [
    ${THINGS.map(entry).join(',\n    ')}
  ]
}
`,
    'demo_room/i18n/en.json': words('en', 'Demo room'), 'demo_room/i18n/vi.json': words('vi', 'Phòng mẫu'),
    'demo_room/images/background.png': background, 'demo_room/objects/fg_box/fg_box.png': box,
  };
  for (const o of THINGS) {
    files[`demo_room/objects/${o.id}/obj_${o.id}.png`] = await picture(200, 200, o.draw);
    files[`demo_room/objects/${o.id}/icon_${o.id}.png`] = await picture(128, 128, (c) => {
      c.scale(0.64, 0.64);
      o.draw(c);
    });
  }
  return { scenes: memoryDisk(files), trash: memoryDisk(), languages: async () => null };
}
