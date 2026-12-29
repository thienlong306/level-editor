import { createServer as createSocket, type AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { createServer } from 'vite';
import type { Done } from '../src/ops.ts';
import type { PictureOptions } from '../src/view.ts';

/** What a command can ask the page of the level editor. */
export interface Editor {
  solid(): Promise<boolean>;
  run(scene: string, ops: unknown, files: Record<string, { type: string; base64: string }>): Promise<Done[]>;
  describe(all: boolean): Promise<object>;
  problems(): Promise<string[]>;
  picture(o: PictureOptions): Promise<Buffer>;
  save(): Promise<string | null>;
}

const freePort = (): Promise<number> => new Promise((yes, no) => {
  const s = createSocket();
  s.on('error', no);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => yes(port));
  });
});

/** Starts the browser that is on this computer. */
async function startBrowser(): Promise<Browser> {
  const usual = { headless: true, args: ['--window-size=1400,900', '--no-first-run'], defaultViewport: { width: 1400, height: 900 }, protocolTimeout: 180_000 };
  const own = process.env.LEVEL_EDITOR_BROWSER;
  if (own) return puppeteer.launch({ ...usual, executablePath: own });
  const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/microsoft-edge']
    .find((path) => existsSync(path));
  for (const which of [{ channel: 'chrome' as const }, ...(edge ? [{ executablePath: edge }] : [])]) {
    try {
      return await puppeteer.launch({ ...usual, ...which });
    } catch { /* the next one */ }
  }
  throw new Error('no Chrome or Edge was found; set LEVEL_EDITOR_BROWSER to the path of one');
}

/** Calls a function of the page. An error there comes back with its own words only. */
async function call<T>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  const r = await page.evaluate(async (fn, all) => {
    try {
      const door = (window as unknown as { levelEditor: Record<string, (...a: unknown[]) => unknown> }).levelEditor;
      return { value: await door[fn](...all) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, name, args as never[]) as { value?: T; error?: string };
  if (r.error !== undefined) throw new Error(r.error);
  return r.value as T;
}

/**
 * Opens a scene in a page nobody sees and does something with it. It has a server, a port and a cache of its own, so a level editor
 * that a person has open goes on undisturbed.
 */
export async function withEditor<T>(scenes: string, scene: string, mustExist: boolean, work: (e: Editor) => Promise<T>): Promise<T> {
  const root = resolve(import.meta.dirname, '..');
  const cacheDir = await mkdtemp(join(tmpdir(), 'level-editor-'));
  const server = await createServer({ root, configFile: join(root, 'vite.config.ts'), cacheDir, logLevel: 'silent', server: { port: await freePort(), hmr: false, watch: null } });
  let browser: Browser | undefined;
  try {
    await server.listen();
    browser = await startBrowser();
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push((e as Error).message));
    await page.goto(`${server.resolvedUrls!.local[0]}?agent`);
    await page.waitForFunction(() => 'levelEditor' in window && document.getElementById('status')!.textContent !== '', { timeout: 30_000 }).catch(() => {
      throw new Error(`the level editor did not start: ${errors.join('; ') || 'no answer'}`);
    });
    const there = await call<boolean>(page, 'open', scene);
    if (!there && mustExist) throw new Error(`there is no scene "${scene}" in ${scenes}; "list" shows them`);
    return await work({
      solid: () => page.evaluate(() => document.body.classList.contains('is3d')),
      run: (...a) => call(page, 'run', ...a),
      describe: (all) => call(page, 'describe', all),
      problems: () => call(page, 'problems'),
      picture: async (o) => Buffer.from(await call<string>(page, 'picture', o), 'base64'),
      save: () => call(page, 'save'),
    });
  } finally {
    await browser?.close();
    await server.close();
    await rm(cacheDir, { recursive: true, force: true }).catch(() => {});
  }
}
