import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  main: {
    build: {
      // Bundle the workspace package so a packaged app does not need the monorepo.
      externalizeDeps: { exclude: ['@nodestudio/shared'] },
      rollupOptions: {
        input: {
          index: resolve(root, 'electron/main.ts'),
        },
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs',
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(root, 'electron/preload.ts'),
        },
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs',
        },
      },
    },
  },
  renderer: {
    root,
    build: {
      rollupOptions: {
        input: {
          index: resolve(root, 'index.html'),
        },
      },
    },
    plugins: [react(), tailwindcss()],
    optimizeDeps: {
      exclude: ['manifold-3d'],
    },
    assetsInclude: ['**/*.wasm'],
  },
});
