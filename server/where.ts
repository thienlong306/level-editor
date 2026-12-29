import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
/** Written by each user for the own computer; git ignores it. */
export const SETTINGS = resolve(root, 'local.json');

/** The folder "scenes" of the game on this computer, or null when none was named. */
export function scenesFolder(): string | null {
  const own = process.env.LEVEL_EDITOR_SCENES;
  if (own) return resolve(own);
  if (!existsSync(SETTINGS)) return null;
  const { scenes } = JSON.parse(readFileSync(SETTINGS, 'utf8')) as { scenes?: string };
  return scenes ? resolve(root, scenes) : null;
}

/** Deleted files lie beside the tool; those of a folder named by the environment (a trial copy) beside that. */
export const trashFolder = (scenes: string): string => (process.env.LEVEL_EDITOR_SCENES ? resolve(scenes, '../../.level-editor-trash') : resolve(root, '.trash'));
