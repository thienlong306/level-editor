import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeDisk } from '../server/node-disk';
import { placeInFolder } from '../src/backend';
import { memoryDisk, plain, type Disk } from '../src/disk';
import { overview, readScene, saveScene, type Place } from '../src/store';

const ROOM = '{"id":"room","targets":[{"id":"cup"}]}';
const MORE = '{"id":"room","targets":[{"id":"cup"}],"a":1}';
const bytes = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);

// The server and the page save by the same rules, so both kinds of folders go through the same tests.
describe.each(['node', 'memory'])('a %s folder', (kind) => {
  let root = '';
  let scenes: Disk;
  let trash: Disk;
  let place: Place;
  beforeEach(async () => {
    if (kind === 'node') root = await mkdtemp(join(tmpdir(), 'level-editor-'));
    [scenes, trash] = kind === 'node' ? [nodeDisk(join(root, 'scenes')), nodeDisk(join(root, 'trash'))] : [memoryDisk(), memoryDisk()];
    place = { scenes, trash, languages: async () => null };
    await scenes.write('room/scene.json', ROOM);
    await scenes.write('scenes.json', '{\n  "scenes": [\n    {\n      "id": "room"\n    }\n  ]\n}\n');
  });
  afterEach(async () => {
    if (root) await rm(root, { recursive: true });
    root = '';
  });

  it('lists and reads', async () => {
    expect(await overview(place)).toMatchObject({ scenes: [{ id: 'room', available: true }], languages: [{ code: 'en' }, { code: 'vi' }] });
    expect(await readScene(place, 'room')).toEqual({ text: ROOM, texts: { en: '{\n}\n', vi: '{\n}\n' }, files: ['scene.json'] });
    await expect(readScene(place, '..')).rejects.toMatchObject({ status: 400 });
    await expect(readScene(place, 'nope')).rejects.toMatchObject({ status: 404 });
  });

  it('saves and leaves no other file', async () => {
    await saveScene(place, 'room', { base: ROOM, text: MORE });
    expect(await scenes.text('room/scene.json')).toBe(MORE);
    expect(await scenes.list('room')).toEqual(['scene.json']);
  });

  it('refuses a changed file, broken JSON, another id and a folder outside', async () => {
    await expect(saveScene(place, 'room', { base: '{"id":"old"}', text: ROOM })).rejects.toMatchObject({ status: 409 });
    await expect(saveScene(place, 'room', { base: ROOM, text: '{' })).rejects.toMatchObject({ status: 400 });
    await expect(saveScene(place, 'room', { base: ROOM, text: '{"id":"other"}' })).rejects.toMatchObject({ status: 400 });
    await expect(saveScene(place, '..', { base: null, text: '{}' })).rejects.toMatchObject({ status: 400 });
    expect(await scenes.text('room/scene.json')).toBe(ROOM);
  });

  describe('the folders of the objects', () => {
    const text = (...pieces: string[]): string => JSON.stringify({ id: 'room', targets: [{ id: 'cup' }], pieces: pieces.map((id) => ({ id })) });
    const created = { tree_copy2: { from: 'tree', files: { 'tree.png': 'tree_copy2.png', 'lost.png': 'lost.png' } } };
    beforeEach(async () => {
      await scenes.write('room/scene.json', text('tree'));
      await scenes.write('room/objects/tree/tree.png', 'picture');
    });

    it('gives a new piece its own files, also from one that is deleted at the same time', async () => {
      await saveScene(place, 'room', { base: text('tree'), text: text('tree_copy2'), created });
      expect(await scenes.list('room/objects')).toEqual(['tree_copy2/tree_copy2.png']);
      expect(await scenes.text('room/objects/tree_copy2/tree_copy2.png')).toBe('picture');
    });

    it('puts a deleted object into the trash, and brings it back', async () => {
      await saveScene(place, 'room', { base: text('tree'), text: text() });
      expect(await scenes.list('room/objects')).toEqual([]);
      expect(await trash.list('room')).toEqual(['tree/tree.png']);
      await saveScene(place, 'room', { base: text(), text: text('tree') });
      expect(await scenes.text('room/objects/tree/tree.png')).toBe('picture');
    });

    it('refuses names that lead outside and changes nothing', async () => {
      const bad = { x: { from: 'tree', files: { '../../scene.json': 'a.png' } } };
      await expect(saveScene(place, 'room', { base: text('tree'), text: text('tree', 'x'), created: bad })).rejects.toMatchObject({ status: 400 });
      expect(await scenes.list('room/objects')).toEqual(['tree/tree.png']);
    });
  });

  it('keeps a file that is replaced or no longer named in the trash', async () => {
    const withSound = '{"id":"room","targets":[{"id":"cup","sound":"cup.mp3"}]}';
    await saveScene(place, 'room', { base: ROOM, text: withSound, files: { 'objects/cup/cup.mp3': bytes('one') } });
    await saveScene(place, 'room', { base: withSound, text: withSound, files: { 'objects/cup/cup.mp3': bytes('two') } });
    expect(await scenes.text('room/objects/cup/cup.mp3')).toBe('two');
    expect(await trash.text('room/files/objects/cup/cup.mp3')).toBe('one');
    await saveScene(place, 'room', { base: withSound, text: ROOM });
    expect(await scenes.list('room/objects')).toEqual([]);
  });

  it('refuses a file outside the places for files', async () => {
    for (const name of ['../x.png', 'scene.json', 'objects/cup/../../x.png', 'objects/cup/a.exe']) {
      await expect(saveScene(place, 'room', { base: ROOM, text: MORE, files: { [name]: bytes('') } })).rejects.toMatchObject({ status: 400 });
    }
  });

  it('writes the words, but not over words that were changed somewhere else', async () => {
    await saveScene(place, 'room', { base: ROOM, text: ROOM, texts: { vi: '{"scene_name":"Phòng"}' } });
    expect(await scenes.text('room/i18n/vi.json')).toBe('{"scene_name":"Phòng"}');
    await expect(saveScene(place, 'room', { base: ROOM, text: ROOM, baseTexts: { vi: '{}' }, texts: { vi: '{"a":"b"}' } })).rejects.toMatchObject({ status: 409 });
  });

  it('puts a new scene at the end of the list, once, and only with something to find', async () => {
    const text = '{"id":"garden","targets":[{"id":"cup"}]}';
    await expect(saveScene(place, 'garden', { base: null, text: '{"id":"garden","targets":[]}' })).rejects.toMatchObject({ status: 400 });
    await saveScene(place, 'garden', { base: null, text, texts: { en: '{"scene_name":"Garden"}' } });
    expect(JSON.parse((await scenes.text('scenes.json'))!).scenes).toEqual([{ id: 'room' }, { id: 'garden', unlock: { type: 'scene_completed', scene: 'room' } }]);
    await expect(saveScene(place, 'garden', { base: null, text })).rejects.toMatchObject({ status: 409 });
  });
});

it('takes only plain paths', () => {
  expect(plain('a/b.png')).toEqual(['a', 'b.png']);
  for (const bad of ['../a', 'a/../b', '/a', 'a//b', 'C:/a', 'a\\b', '.']) expect(() => plain(bad)).toThrow();
});

describe('placeInFolder', () => {
  it('finds the scenes of a project and hides the trash from git', async () => {
    const root = memoryDisk({ 'assets/scenes/scenes.json': '{"scenes":[]}', 'assets/i18n/languages.json': '{"languages":[{"code":"fr","name":"Français"}]}' });
    const place = await placeInFolder(root);
    expect((await overview(place)).languages).toEqual([{ code: 'fr', name: 'Français' }]);
    await place.trash.write('room/a.png', 'x');
    expect([...root.files.keys()].slice(-2)).toEqual(['.level-editor-trash/.gitignore', '.level-editor-trash/room/a.png']);
  });
  it('says which folder to choose', async () => {
    await expect(placeInFolder(memoryDisk({ 'scenes.json': '' }))).rejects.toThrow('thư mục dự án');
    await expect(placeInFolder(memoryDisk())).rejects.toThrow('Không thấy scenes.json');
  });
});
