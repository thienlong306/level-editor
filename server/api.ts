import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { plain } from '../src/disk.ts';
import { overview, readScene, saveScene, StoreError, type Place, type Save } from '../src/store.ts';
import { openGame, projectOf, runTests } from './game.ts';
import { nodeDisk } from './node-disk.ts';

const TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg', '.json': 'application/json',
};
const MAX_BODY = 300_000_000;

export const placeOf = (scenes: string, trash: string): Place => ({
  scenes: nodeDisk(scenes), trash: nodeDisk(trash),
  languages: () => readFile(resolve(scenes, '../i18n/languages.json'), 'utf8').catch(() => null),
});

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > MAX_BODY) throw new StoreError(413, 'Dữ liệu quá lớn');
    parts.push(part as Buffer);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function handle(root: string, place: Place, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  const scene = /^\/scenes\/([^/]+)$/.exec(path);
  if (req.method !== 'GET') {
    // A page of another site cannot send this header without permission, so it cannot write files or start programs through this server.
    if (req.headers['x-level-editor'] !== '1') throw new StoreError(403, 'Yêu cầu không đến từ Level Editor');
    if (req.method === 'POST' && path === '/test') return json(res, 200, await runTests(projectOf(root)));
    if (req.method === 'POST' && path === '/game') return json(res, 200, await openGame(projectOf(root)));
    if (req.method !== 'PUT' || !scene) throw new StoreError(404, 'Không có địa chỉ này');
    const body = JSON.parse(await readBody(req)) as Save<string>;
    if ((typeof body.base !== 'string' && body.base !== null) || typeof body.text !== 'string') throw new StoreError(400, 'Thiếu nội dung');
    const files = Object.fromEntries(Object.entries(body.files ?? {}).map(([name, base64]) => [name, new Uint8Array(Buffer.from(base64, 'base64'))]));
    await saveScene(place, scene[1], { ...body, files });
    return json(res, 200, {});
  }
  if (path === '/scenes') return json(res, 200, { ...(await overview(place)), game: await stat(join(projectOf(root), 'gradlew')).then(() => true, () => false) });
  if (scene) return json(res, 200, await readScene(place, scene[1]));
  if (path.startsWith('/files/')) {
    let file: string;
    try {
      file = join(root, ...plain(path.slice('/files/'.length)));
    } catch {
      throw new StoreError(403, 'Đường dẫn nằm ngoài thư mục màn chơi');
    }
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw new StoreError(404, 'Không có file này');
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size, 'Cache-Control': 'no-cache',
    });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return;
  }
  throw new StoreError(404, 'Không có địa chỉ này');
}

function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

/** Adds the addresses under /api to the server of Vite. They read and write only inside the scenes folder. */
export function sceneApi(root: string, trash: string): Plugin {
  const place = placeOf(root, trash);
  return {
    name: 'level-editor-scenes',
    configureServer(server) {
      server.config.logger.info(`  Thư mục màn chơi: ${root}`);
      server.middlewares.use('/api', (req, res) => {
        handle(root, place, req, res).catch((e: unknown) => {
          const status = e instanceof StoreError ? e.status : 500;
          if (status === 500) server.config.logger.error(String(e));
          json(res, status, { error: e instanceof Error ? e.message : String(e) });
        });
      });
    },
  };
}
