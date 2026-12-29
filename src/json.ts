import { findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';

export type Path = (string | number)[];

/**
 * Changes one value in a JSON text and leaves every other character as it is. A field or a list entry that is not there yet is
 * added after the last one, in the style of the file. {@code undefined} takes the value out.
 */
export function setValue(text: string, path: Path, value: unknown): string {
  const root = parseTree(text)!;
  const node = findNodeAtLocation(root, path);
  if (value === undefined) return node ? without(text, typeof path.at(-1) === 'string' ? node.parent! : node) : text;
  const written = compact(value, /\{ "/.test(text));
  if (node) return text.slice(0, node.offset) + written + text.slice(node.offset + node.length);

  const parent = findNodeAtLocation(root, path.slice(0, -1));
  if (!parent?.children) throw new Error(`Không có chỗ cho ${path.join('.')}`);
  const entry = parent.type === 'array' ? written : `${JSON.stringify(path.at(-1))}: ${written}`;
  const last = parent.children.at(-1);
  if (!last) {
    const close = parent.offset + parent.length - 1;
    const line = /\r?\n([ \t]*)$/.exec(text.slice(parent.offset + 1, close));
    // An empty list that is open over two lines gets its first entry on a line between them.
    const written = line ? `${line[0]}  ${entry}${line[0]}` : entry;
    return text.slice(0, parent.offset + 1) + written + text.slice(close);
  }
  const end = last.offset + last.length;
  // Where each entry has a line of its own the new one gets one too.
  const before = /\r?\n[ \t]*$/.exec(text.slice(0, last.offset))?.[0];
  return `${text.slice(0, end)},${before ?? ' '}${entry}${text.slice(end)}`;
}

/** Takes a field or a list entry out, with the comma that belongs to it. */
function without(text: string, node: Node): string {
  const siblings = node.parent!.children!;
  const i = siblings.indexOf(node);
  const end = (n: Node): number => n.offset + n.length;
  if (i > 0) return text.slice(0, end(siblings[i - 1])) + text.slice(end(node));
  if (siblings.length > 1) return text.slice(0, node.offset) + text.slice(siblings[1].offset);
  return text.slice(0, node.offset) + text.slice(end(node));
}

/** Writes a value on one line, with or without spaces inside the braces. */
function compact(value: unknown, spaced: boolean): string {
  if (Array.isArray(value)) return `[${value.map((v) => compact(v, spaced)).join(', ')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const fields = Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => `${JSON.stringify(k)}: ${compact(v, spaced)}`);
  const pad = spaced && fields.length > 0 ? ' ' : '';
  return `{${pad}${fields.join(', ')}${pad}}`;
}
