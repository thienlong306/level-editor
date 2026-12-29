import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { memoryDisk } from '../src/disk';
import { overview, saveScene } from '../src/store';
import { bring, dropScene, hasIndex, inspect, pickUp, readZip, workspaceIn, type Given, type Workspace } from '../src/transfer';

const text = (s: Uint8Array): string => new TextDecoder().decode(s);
const give = (files: Record<string, string>): Given[] => Object.entries(files).map(([path, content]) => ({ path, bytes: async () => new TextEncoder().encode(content) }));
const scene = (id: string): string => `{ "id": "${id}",  "targets": [ { "id": "cup" } ] }`;
const under = (folder: string, files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([p, c]) => [`${folder}/${p}`, c]));
const attic = { 'scene.json': scene('attic'), 'i18n/en.json': '{}', 'objects/cup/obj_cup.png': 'png', 'audio/background/music_loop.mp3': 'mp3' };
const INDEX = '{ "scenes": [ { "id": "attic", "unlock": { "type": "always" } },\n  { "id": "town", "unlock": { "type": "scene_completed", "scene": "attic" } } ] }';
const whole = { 'scenes.json': INDEX, ...under('attic', attic), 'town/scene.json': scene('town'), 'soon/i18n/en.json': '{}' };

let w: Workspace;
beforeEach(() => {
  w = workspaceIn(memoryDisk());
});
const upload = async (files: Record<string, string>): Promise<void> => bring(w, await inspect(give(files)));
const out = async (id: string | null): Promise<Record<string, string>> =>
  Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await (await pickUp(w, id)).arrayBuffer()))).map(([p, c]) => [p, text(c)]));

describe('a scene goes in and comes out', () => {
  it('as the same files, whatever the folder is called', async () => {
    await upload(under('my copy (2)', { ...attic, 'Thumbs.db': 'x' }));
    expect(await hasIndex(w)).toBe(false);
    expect(await out('attic')).toEqual(under('attic', attic));
  });

  it('from the root of a ZIP too', async () => {
    await upload(attic);
    const again = await readZip(await pickUp(w, 'attic'));
    w = workspaceIn(memoryDisk());
    await bring(w, await inspect(again));
    expect(await out('attic')).toEqual(under('attic', attic));
  });

  it('beside another one, and takes the place of an old copy with all its files', async () => {
    await upload(under('attic', { ...attic, 'objects/old/obj_old.png': 'x' }));
    await upload(under('town', { 'scene.json': scene('town') }));
    await upload(under('attic', attic));
    expect((await overview(w)).scenes.map((s) => s.id)).toEqual(['attic', 'town']);
    expect(await out('attic')).toEqual(under('attic', attic));
  });
});

describe('the whole folder', () => {
  it('goes in and comes out as it was, with scenes that are not made yet', async () => {
    await upload(under('scenes', whole));
    expect(await hasIndex(w)).toBe(true);
    expect(await out(null)).toEqual(under('scenes', whole));
  });

  it('is found in a project, not in the copies of a build, with the languages of the game', async () => {
    await upload({
      ...under('game/assets/scenes', whole), ...under('game/core/build/assets/scenes', { ...whole, 'attic/scene.json': scene('attic').replace('cup', 'WRONG') }),
      'game/assets/i18n/languages.json': '{ "languages": [ { "code": "fr", "name": "Français" } ] }', 'game/readme.txt': 'x',
    });
    expect(await out(null)).toEqual(under('scenes', whole));
    expect((await overview(w)).languages).toEqual([{ code: 'fr', name: 'Français' }]);
  });

  it('takes the place of what was there', async () => {
    await upload(under('other', { 'scene.json': scene('other') }));
    await upload(under('scenes', whole));
    expect((await overview(w)).scenes.map((s) => s.id)).toEqual(['attic', 'town']);
  });
});

it('says how a scene that was made here gets into the game', async () => {
  await upload(attic);
  await saveScene(w, 'garden', { base: null, text: scene('garden') });
  const files = await out('garden');
  expect(Object.keys(files).sort()).toEqual(['THEM-VAO-scenes.json.txt', 'garden/scene.json']);
  expect(files['THEM-VAO-scenes.json.txt']).toContain('"id": "garden"');
});

it('takes a scene away and keeps the others open', async () => {
  await upload(under('scenes', whole));
  await dropScene(w, 'attic');
  expect(JSON.parse((await w.scenes.text('scenes.json'))!).scenes).toEqual([{ id: 'town', unlock: { type: 'always' } }]);
  expect(await w.scenes.list('attic')).toEqual([]);
});

it('says what is wrong with an upload', async () => {
  await expect(inspect(give({ 'a/b.png': '' }))).rejects.toThrow('Không thấy file scene.json');
  await expect(inspect(give({ 'a/scene.json': '{' }))).rejects.toThrow('không phải JSON');
  await expect(inspect(give({ 'a/scene.json': '{"id":"../x"}' }))).rejects.toThrow('"id" hợp lệ');
});
