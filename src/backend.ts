import { DEMO, demoFiles } from './demo';
import { below, handleDisk, memoryDisk, type Disk } from './disk';
import { toBase64 } from './files';
import { overview, readScene, saveScene, type Overview, type Place, type Save } from './store';
import { dropScene, workspaceIn, type Workspace } from './transfer';
import { fileUrl } from './view';

export interface OpenScene { text: string; texts: Record<string, string>; /** The address of every file, by its path. */ files: Map<string, string> }

/** Where the page reads and writes: the server of this computer, the scenes kept in the browser, or a folder that the user opened. */
export interface Backend {
  kind: 'server' | 'browser' | 'folder';
  /** The scenes in the browser, which can be uploaded and downloaded. */
  workspace?: Workspace;
  /** False when the browser forgets everything with the page. */
  keeps?: boolean;
  overview(): Promise<Overview & { game: boolean }>;
  read(id: string): Promise<OpenScene>;
  save(id: string, save: Save<Blob>): Promise<void>;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const answer = await fetch(`/api${path}`, init);
  const data = (await answer.json()) as T & { error?: string };
  if (!answer.ok) throw new Error(data.error ?? `Lỗi ${answer.status}`);
  return data;
}

const server: Backend = {
  kind: 'server',
  overview: () => api('/scenes'),
  read: async (id) => {
    const { text, texts, files } = await api<{ text: string; texts: Record<string, string>; files: string[] }>(`/scenes/${encodeURIComponent(id)}`);
    return { text, texts, files: new Map(files.map((f) => [f, fileUrl(id, f)])) };
  },
  save: async (id, save) => {
    const files: Record<string, string> = {};
    for (const [path, blob] of Object.entries(save.files ?? {})) files[path] = await toBase64(blob);
    await api(`/scenes/${encodeURIComponent(id)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Level-Editor': '1' }, body: JSON.stringify({ ...save, files }),
    });
  },
};

const onPlace = (kind: 'folder' | 'browser', place: Place): Backend => ({
  kind,
  overview: async () => ({ ...(await overview(place)), game: false }),
  read: async (id) => {
    const { text, texts, files } = await readScene(place, id);
    return { text, texts, files: new Map(await Promise.all(files.map(async (f) => [f, await place.scenes.url!(`${id}/${f}`)] as const))) };
  },
  save: async (id, save) => {
    const files: Record<string, Uint8Array<ArrayBuffer>> = {};
    for (const [path, blob] of Object.entries(save.files ?? {})) files[path] = new Uint8Array(await blob.arrayBuffer());
    await saveScene(place, id, { ...save, files });
  },
});

/** The private folder that the browser keeps for this page, or null in a browser without one. */
async function keptFolder(): Promise<Disk | null> {
  if (typeof FileSystemFileHandle === 'undefined' || !('createWritable' in FileSystemFileHandle.prototype)) return null;
  try {
    return below(handleDisk(await navigator.storage.getDirectory()), 'workspace');
  } catch {
    return null; // for example in a private window
  }
}

/** Puts the demo scene on a page that has no scene, so there is something to try. */
export async function fillEmpty(w: Workspace): Promise<void> {
  const index = await w.scenes.text('scenes.json');
  if (index !== null && (JSON.parse(index) as { scenes: unknown[] }).scenes.length > 0) return;
  for (const [path, content] of Object.entries(await demoFiles())) await w.scenes.write(path, content);
  await w.root.remove('origin.json');
}

/** Takes the demo scene away when real scenes come, unless it was changed. */
export async function clearDemo(w: Workspace): Promise<void> {
  const text = await w.scenes.text(`${DEMO}/scene.json`);
  if (text !== null && text === (await demoFiles())[`${DEMO}/scene.json`]) await dropScene(w, DEMO);
}

/** The server of this computer when the page comes from it, otherwise the scenes in the browser. */
export async function firstBackend(): Promise<Backend> {
  // Only the development server has an /api; a page on the web must not ask for one.
  if (import.meta.env.DEV && (await fetch('/api/scenes').then((r) => r.headers.get('content-type')?.includes('json') ?? false, () => false))) return server;
  const kept = await keptFolder();
  const workspace = workspaceIn(kept ?? memoryDisk());
  await fillEmpty(workspace);
  return { ...onPlace('browser', workspace), workspace, keeps: kept !== null };
}

// --- A folder of the user ---

type Picker = (o: { id: string; mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
type WithPermission = FileSystemDirectoryHandle & { requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState> };
const picker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(window);
export const canOpenFolder = (): boolean => picker() !== undefined;

/** Below the opened folder the assets are looked for here. */
const ASSETS = ['assets', 'src/MyGame/assets', 'src/assets', 'android/assets', 'core/assets'];
const TRASH = '.level-editor-trash';

export async function placeInFolder(root: Disk): Promise<Place> {
  for (const assets of ASSETS) {
    if ((await root.text(`${assets}/scenes/scenes.json`)) === null) continue;
    const trash = below(root, TRASH);
    return {
      scenes: below(root, `${assets}/scenes`), languages: () => root.text(`${assets}/i18n/languages.json`),
      trash: {
        ...trash,
        write: async (path, content) => {
          // Git shall not see the trash.
          if ((await trash.text('.gitignore')) === null) await trash.write('.gitignore', '*\n');
          await trash.write(path, content);
        },
      },
    };
  }
  if ((await root.text('scenes.json')) !== null || (await root.text('scenes/scenes.json')) !== null) {
    throw new Error('Hãy chọn thư mục dự án game (thư mục chứa "assets"), không phải thư mục bên trong nó.');
  }
  throw new Error(`Không thấy scenes.json. Hãy chọn thư mục dự án game; tool tìm ở ${ASSETS.map((a) => `${a}/scenes`).join(', ')}.`);
}

/** The last folder waits in the browser, so it can be opened again with one click. */
function memory<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((yes, no) => {
    const open = indexedDB.open('level-editor', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('folder');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const request = work(open.result.transaction('folder', mode).objectStore('folder'));
      request.onsuccess = () => yes(request.result);
      request.onerror = () => no(request.error);
    };
  });
}
export const lastFolder = (): Promise<FileSystemDirectoryHandle | null> =>
  memory<FileSystemDirectoryHandle | undefined>('readonly', (s) => s.get('last')).then((h) => h ?? null, () => null);

/** Opens a folder: the last one, or one that the user chooses. Must be called by a click. */
export async function openFolder(last: FileSystemDirectoryHandle | null): Promise<Backend & { name: string }> {
  const handle = last ?? (await picker()!({ id: 'game', mode: 'readwrite' }));
  if (last && (await (last as WithPermission).requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Trình duyệt chưa được phép mở thư mục này.');
  const place = await placeInFolder(handleDisk(handle));
  await memory('readwrite', (s) => s.put(handle, 'last')).catch(() => {});
  return { ...onPlace('folder', place), name: handle.name };
}
