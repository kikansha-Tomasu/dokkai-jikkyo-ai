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
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(distDir)) return;
      const visit = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            visit(fullPath);
          } else if (
            entry.isFile() &&
            !emitted.has(entry.name) &&
            HASHED_ASSET.test(entry.name)
          ) {
            try {
              fs.unlinkSync(fullPath);
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
                console.warn(`[clean-stale-build-assets] could not remove ${entry.name}:`, err);
              }
            }
          }
        }
      };
      visit(distDir);
    },
  };
}

// Defense-in-depth for the dev/preview servers, aligned with server/index.ts.
// CSP is intentionally omitted here because it would break Vite HMR, inline
// styles and injected a11y test scripts.
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

export default defineConfig({
  plugins: [react(), tailwindcss(), cleanStaleBuildAssets()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    headers: securityHeaders,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  preview: {
    headers: securityHeaders,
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
