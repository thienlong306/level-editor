/** The longest side of a picture for an agent (pixels): large enough to read the names, small enough to look at. */
export const MAP_SIDE = 1536;

export interface Mark { x: number; y: number; text: string; color: string; box?: { left: number; top: number; width: number; height: number } }

/** A step of 1, 2 or 5 with zeros, so that about ten lines cross the range. */
function niceStep(range: number): number {
  const rough = range / 10;
  const ten = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= rough)!;
}

function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
  c.font = 'bold 15px system-ui, sans-serif';
  const width = c.measureText(text).width + 8;
  const left = Math.min(Math.max(0, x), c.canvas.width - width);
  const top = Math.min(Math.max(0, y), c.canvas.height - 20);
  c.fillStyle = '#000000c8';
  c.fillRect(left, top, width, 20);
  c.fillStyle = color;
  c.textBaseline = 'middle';
  c.fillText(text, left + 4, top + 11);
}

/** Draws lines with the coordinates of the scene over a picture that shows exactly the whole scene. */
export function drawGrid(c: CanvasRenderingContext2D, left: number, right: number, top: number, bottom: number, names: [string, string]): void {
  const { width, height } = c.canvas;
  const lines = (from: number, to: number, draw: (at: number, part: number) => void): void => {
    const [low, high] = [Math.min(from, to), Math.max(from, to)];
    const step = niceStep(high - low);
    for (let v = Math.ceil(low / step) * step; v <= high + step / 1000; v += step) draw(Number(v.toFixed(6)), (v - from) / (to - from));
  };
  c.strokeStyle = '#ffffff70';
  c.lineWidth = 1;
  lines(left, right, (v, part) => {
    c.beginPath();
    c.moveTo(part * width, 0);
    c.lineTo(part * width, height);
    c.stroke();
    write(c, `${names[0]} ${v}`, part * width + 2, 0, '#ffffff');
  });
  lines(top, bottom, (v, part) => {
    c.beginPath();
    c.moveTo(0, part * height);
    c.lineTo(width, part * height);
    c.stroke();
    write(c, `${names[1]} ${v}`, 0, part * height + 2, '#ffffff');
  });
}

/** Draws the names of the things, with their frames. */
export function drawMarks(c: CanvasRenderingContext2D, marks: Mark[]): void {
  for (const { box, color } of marks) {
    if (!box) continue;
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.strokeRect(box.left, box.top, box.width, box.height);
  }
  for (const m of marks) write(c, m.text, m.box ? m.box.left : m.x, m.box ? m.box.top + m.box.height : m.y, m.color);
}
