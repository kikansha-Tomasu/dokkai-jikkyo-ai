import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Vite's recursive dist cleanup exits silently with code 127 inside this
 * OneDrive-synced folder. After a successful build we delete only hashed
 * assets that were NOT emitted by that build, so a failed build can never
 * leave index.html pointing at missing chunks.
 */
const HASHED_ASSET = /-[A-Za-z0-9_-]{8,}\.(js|mjs|css|map|png|jpe?g|svg|woff2?)$/i;

function cleanStaleBuildAssets(): Plugin {
  return {
    name: 'clean-stale-build-assets',
    apply: 'build',
    writeBundle(_options, bundle) {
      const emitted = new Set(Object.keys(bundle).map((name) => path.basename(name)));
      const assetsDir = path.resolve(__dirname, 'dist/assets');
      if (!fs.existsSync(assetsDir)) return;
      for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
        if (!entry.isFile() || emitted.has(entry.name) || !HASHED_ASSET.test(entry.name)) continue;
        try {
          fs.unlinkSync(path.join(assetsDir, entry.name));
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            console.warn(`[clean-stale-build-assets] could not remove ${entry.name}:`, err);
          }
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cleanStaleBuildAssets()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    // The plugin above cleans generated assets individually (recursive cleanup
    // fails silently in the OneDrive-synced folder).
    emptyOutDir: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react';
          }
          if (id.includes('node_modules/pdfjs-dist')) {
            return 'pdfjs';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons';
          }
          if (id.includes('node_modules/@google/genai')) {
            return 'genai';
          }
          if (id.includes('authenticExamBank') || id.includes('demoExams')) {
            return 'exam-bank';
          }
          if (id.includes('sampleExamImage') || id.includes('AnnotationSvgLayer')) {
            return 'exam-canvas';
          }
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
});
