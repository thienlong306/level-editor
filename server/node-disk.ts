import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { plain, type Disk } from '../src/disk.ts';

/** A folder on this computer. */
export function nodeDisk(root: string): Disk {
  const at = (path: string): string => join(root, ...plain(path));
  const orNull = async <T>(work: Promise<T>): Promise<T | null> => {
    try {
      return await work;
    } catch (e) {
      if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return null;
      throw e;
    }
  };
  return {
    text: (path) => orNull(readFile(at(path), 'utf8')),
    bytes: async (path) => {
      const b = await orNull(readFile(at(path)));
      return b && new Uint8Array(b);
    },
    write: async (path, content) => {
      const to = at(path);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(`${to}.tmp`, content);
      await rename(`${to}.tmp`, to);
    },
    remove: (path) => rm(at(path), { recursive: true, force: true }),
    list: async (folder) => {
      const from = resolve(root, folder);
      const all = await orNull(readdir(from, { recursive: true, withFileTypes: true }));
      return (all ?? []).filter((f) => f.isFile()).map((f) => relative(from, join(f.parentPath, f.name)).replaceAll('\\', '/'));
    },
  };
}
