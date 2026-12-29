import { defineConfig } from 'vite';
import { sceneApi } from './server/api.ts';
import { scenesFolder, trashFolder } from './server/where.ts';

const scenes = scenesFolder();

export default defineConfig({
  base: './', // the page works in every folder of a web site
  plugins: scenes ? [sceneApi(scenes, trashFolder(scenes))] : [],
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  server: { host: '127.0.0.1', port: Number(process.env.LEVEL_EDITOR_PORT ?? 5178), strictPort: true },
});
