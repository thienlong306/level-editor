import { spawn, type ChildProcess } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** The Gradle project of the game: the scenes lie in its folder assets/scenes. */
export const projectOf = (scenes: string): string => resolve(scenes, '../..');

export interface TestResult { ok: boolean; count: number; failures: { test: string; message: string }[]; log: string }

/** Only one run of each kind at a time: two would write into the same build folder. */
let testing: Promise<TestResult> | null = null;
let game: ChildProcess | null = null;
/** So much of the end of a log is kept (characters). */
const LOG_END = 6000;

function gradle(project: string, task: string): ChildProcess {
  const windows = process.platform === 'win32';
  // The wrapper of Windows is a .bat file, which only a shell can start. Nothing in this line comes from the browser.
  return windows
    ? spawn(`"${join(project, 'gradlew.bat')}" -p "${project}" ${task}`, { shell: true, windowsHide: true })
    : spawn('sh', [join(project, 'gradlew'), '-p', project, ...task.split(' ')]);
}

/** Collects what a program writes, and tells when it is over. */
function listen(child: ChildProcess): { log: () => string; done: Promise<number> } {
  let log = '';
  const add = (part: Buffer): void => void (log = (log + part.toString('utf8')).slice(-LOG_END));
  child.stdout?.on('data', add);
  child.stderr?.on('data', add);
  const done = new Promise<number>((over) => {
    child.on('error', (e) => {
      log += String(e);
      over(1);
    });
    child.on('close', (code) => over(code ?? 1));
  });
  return { log: () => log, done };
}

const plain = (xml: string): string =>
  xml.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replaceAll('&amp;', '&');

/** Reads the failures out of one report of JUnit. */
export function readReport(xml: string): { count: number; failures: TestResult['failures'] } {
  const failures: TestResult['failures'] = [];
  for (const [, name, body] of xml.matchAll(/<testcase name="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const message = /<(?:failure|error) message="([^"]*)"/.exec(body ?? '')?.[1];
    if (message !== undefined) {
      const sentence = plain(message).replace(/^[\w.$]+(?:Error|Exception|Failure): /, '').replace(/ ==> expected: .*$/s, '');
      failures.push({ test: plain(name).replace(/\(\)$/, ''), message: sentence });
    }
  }
  return { count: Number(/<testsuite [^>]*\btests="(\d+)"/.exec(xml)?.[1] ?? 0), failures };
}

/** Runs the tests of the game and collects what they say. */
export function runTests(project: string): Promise<TestResult> {
  testing ??= (async () => {
    const start = Date.now();
    // Gradle does not know that the tests read the scenes, so it would call an old result up to date.
    const { log, done } = listen(gradle(project, 'core:test --rerun'));
    const code = await done;
    const folder = join(project, 'core/build/test-results/test');
    const result: TestResult = { ok: code === 0, count: 0, failures: [], log: log() };
    for (const file of await readdir(folder).catch(() => [])) {
      const path = join(folder, file);
      if (!file.endsWith('.xml') || (await stat(path)).mtimeMs < start) continue; // a report of an earlier run
      const { count, failures } = readReport(await readFile(path, 'utf8'));
      result.count += count;
      result.failures.push(...failures);
    }
    return result;
  })().finally(() => (testing = null));
  return testing;
}

/** Starts the game on the desktop. The answer comes when it runs, or when it failed to start. */
export async function openGame(project: string): Promise<{ message: string }> {
  if (game) return { message: 'Game đang mở rồi.' };
  const child = gradle(project, 'lwjgl3:run');
  game = child;
  const { log, done } = listen(child);
  void done.then(() => (game = null));
  // Gradle says nothing in this project; the first line of the game itself comes when its window is there.
  const started = new Promise<null>((yes) => child.stdout?.on('data', () => log().includes('[Screen]') && yes(null)));
  const code = await Promise.race([started, done]);
  if (code !== null && code !== 0) throw new Error(`Game không mở được:\n${log().slice(-1500)}`);
  return { message: 'Game đang mở.' };
}
