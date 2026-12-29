/** A folder. Paths are relative and use "/". There is one for Node, one for a folder opened in the browser and one in the memory. */
export interface Disk {
  /** The text of a file, or null when it is not there. */
  text(path: string): Promise<string | null>;
  bytes(path: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Writes a whole file and makes its folders. A crash never leaves half a file. */
  write(path: string, content: string | Uint8Array<ArrayBuffer>): Promise<void>;
  /** Takes a file or a folder away; nothing happens when it is not there. */
  remove(path: string): Promise<void>;
  /** Every file below a folder, as paths from that folder. A folder that is not there has none. */
  list(folder: string): Promise<string[]>;
  /** An address from which the page can read a file. */
  url?(path: string): Promise<string>;
}

/** Only plain relative paths: a name from outside must never lead out of the folder. */
export function plain(path: string): string[] {
  const names = path.split('/');
  if (names.some((n) => n === '' || n === '.' || n === '..' || /[\\:]/.test(n))) throw new Error(`Đường dẫn không hợp lệ: ${path}`);
  return names;
}

export async function copyFolder(from: Disk, source: string, to: Disk, target: string): Promise<void> {
  for (const file of await from.list(source)) await to.write(`${target}/${file}`, (await from.bytes(`${source}/${file}`))!);
}

/** A part of a folder as a folder of its own. */
export function below(disk: Disk, folder: string): Disk {
  const at = (path: string): string => (path === '' ? folder : `${folder}/${path}`);
  return {
    text: (p) => disk.text(at(p)), bytes: (p) => disk.bytes(at(p)), write: (p, c) => disk.write(at(p), c),
    remove: (p) => disk.remove(at(p)), list: (p) => disk.list(at(p)), url: (p) => disk.url!(at(p)),
  };
}

/** A folder in the memory, for browsers that keep nothing and for the tests. */
export function memoryDisk(files: Record<string, string | Uint8Array<ArrayBuffer>> = {}): Disk & { files: Map<string, string | Uint8Array<ArrayBuffer>> } {
  const all = new Map(Object.entries(files));
  return {
    files: all,
    text: async (path) => {
      const f = all.get(path);
      return f === undefined ? null : typeof f === 'string' ? f : new TextDecoder().decode(f);
    },
    bytes: async (path) => {
      const f = all.get(path);
      return f === undefined ? null : typeof f === 'string' ? new TextEncoder().encode(f) : f;
    },
    write: async (path, content) => void all.set(plain(path).join('/'), content),
    remove: async (path) => {
      for (const key of [...all.keys()]) if (key === path || key.startsWith(`${path}/`)) all.delete(key);
    },
    list: async (folder) => [...all.keys()].filter((k) => k.startsWith(`${folder}/`)).map((k) => k.slice(folder.length + 1)),
    url: async (path) => URL.createObjectURL(new Blob([all.get(path)!])),
  };
}

/** A folder that the user opened in the browser. */
export function handleDisk(root: FileSystemDirectoryHandle): Disk {
  const missing = (e: unknown): boolean => e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');
  const folder = async (names: string[], create = false): Promise<FileSystemDirectoryHandle> => {
    let at = root;
    for (const n of names) at = await at.getDirectoryHandle(n, { create });
    return at;
  };
  const file = async (path: string): Promise<File | null> => {
    const names = plain(path);
    try {
      return await (await (await folder(names.slice(0, -1))).getFileHandle(names.at(-1)!)).getFile();
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  };
  return {
    text: async (path) => (await file(path))?.text() ?? null,
    bytes: async (path) => {
      const f = await file(path);
      return f && new Uint8Array(await f.arrayBuffer());
    },
    write: async (path, content) => {
      const names = plain(path);
      const handle = await (await folder(names.slice(0, -1), true)).getFileHandle(names.at(-1)!, { create: true });
      const stream = await handle.createWritable(); // the browser puts the file in place only when it is closed
      await stream.write(content);
      await stream.close();
    },
    remove: async (path) => {
      const names = plain(path);
      try {
        await (await folder(names.slice(0, -1))).removeEntry(names.at(-1)!, { recursive: true });
      } catch (e) {
        if (!missing(e)) throw e;
      }
    },
    list: async (path) => {
      const out: string[] = [];
      const walk = async (at: FileSystemDirectoryHandle, before: string): Promise<void> => {
        for await (const [name, entry] of at as unknown as AsyncIterable<[string, FileSystemHandle]>) {
          if (entry.kind === 'directory') await walk(entry as FileSystemDirectoryHandle, `${before}${name}/`);
          else out.push(before + name);
        }
      };
      try {
        await walk(await folder(path === '' ? [] : plain(path)), '');
      } catch (e) {
        if (!missing(e)) throw e;
      }
      return out;
    },
    url: async (path) => URL.createObjectURL((await file(path))!),
  };
}
