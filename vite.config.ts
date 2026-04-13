import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { copyFileSync, mkdirSync, existsSync, writeFileSync, readFileSync, readdirSync } from 'fs';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'chrome-extension-assets',
      closeBundle() {
        if (!existsSync('dist')) mkdirSync('dist', { recursive: true });

        // Copy manifest
        copyFileSync('manifest.json', 'dist/manifest.json');

        // Fix HTML paths — Vite outputs them mirroring the src dir structure.
        // We need devtools-page.html and panel.html at the dist root.
        const devtoolsSrc = 'dist/src/devtools-page/index.html';
        const panelSrc = 'dist/src/panel/index.html';

        if (existsSync(devtoolsSrc)) {
          // Rewrite asset paths in the HTML (they use relative ../../ references)
          let html = readFileSync(devtoolsSrc, 'utf-8');
          // Fix relative paths like ../../devtools-page.js → devtools-page.js
          html = html.replace(/["']\.\.\/\.\.\/([^"']+)["']/g, '"$1"');
          writeFileSync('dist/devtools-page.html', html);
        }

        if (existsSync(panelSrc)) {
          let html = readFileSync(panelSrc, 'utf-8');
          html = html.replace(/["']\.\.\/\.\.\/([^"']+)["']/g, '"$1"');
          writeFileSync('dist/panel.html', html);
        }

        // Copy icons
        const iconSrc = 'public/assets';
        const iconDest = 'dist/assets/icons';
        if (existsSync(iconSrc)) {
          mkdirSync(iconDest, { recursive: true });
          for (const file of readdirSync(iconSrc)) {
            copyFileSync(`${iconSrc}/${file}`, `${iconDest}/${file}`);
          }
        }
      },
    },
  ],
  // Chrome extensions require relative paths — no leading slash
  base: '',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        // DevTools page (the hidden HTML loaded by chrome devtools_page)
        'devtools-page': resolve(__dirname, 'src/devtools-page/index.html'),
        // Panel UI
        panel: resolve(__dirname, 'src/panel/index.html'),
        // Content script (runs in page context - isolated world)
        'content-script': resolve(__dirname, 'src/content-script/index.ts'),
        // Injected hook (runs in main world - page context)
        'injected-hook': resolve(__dirname, 'src/injected-hook/index.ts'),
        // Service worker
        'service-worker': resolve(__dirname, 'src/service-worker/index.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
