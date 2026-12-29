import { defineConfig, type Plugin } from 'vite';
import { sceneApi } from './server/api.ts';
import { scenesFolder, trashFolder } from './server/where.ts';
import { makeGuide } from './src/gemini.ts';
import { fullSchema } from './src/ops-schema.ts';

const scenes = scenesFolder();

/** Puts the guide and the schema for AI assistants beside the page. They are made from the code, so they are never out of date. */
const guide: Plugin = {
  name: 'level-editor-guide',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'guide.md', source: makeGuide(process.env.SITE_URL ?? '') });
    this.emitFile({ type: 'asset', fileName: 'ops.schema.json', source: `${JSON.stringify(fullSchema(), null, 2)}\n` });
  },
};

export default defineConfig({
  base: './', // the page works in every folder of a web site
  plugins: [guide, ...(scenes ? [sceneApi(scenes, trashFolder(scenes))] : [])],
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  server: { host: '127.0.0.1', port: Number(process.env.LEVEL_EDITOR_PORT ?? 5178), strictPort: true },
});
