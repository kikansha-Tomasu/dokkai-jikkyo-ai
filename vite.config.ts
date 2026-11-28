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
  let configuredOutDir: string | undefined;
  return {
    name: 'clean-stale-build-assets',
    apply: 'build',
    configResolved(config) {
      configuredOutDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle(options, bundle) {
      const emitted = new Set(Object.keys(bundle).map((name) => path.basename(name)));
      // Always clean the directory this build actually wrote to. Cleaning the
      // repository's default dist/ here would delete chunks from an earlier
      // build when a Pages check builds into a temporary outDir.
      const outputDir = path.resolve(options.dir || configuredOutDir || path.resolve(__dirname, 'dist'));
      if (!fs.existsSync(outputDir)) return;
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
      visit(outputDir);
    },
  };
}

// Defense-in-depth headers for both dev and preview servers, aligned with server/index.ts.
// CSP is deliberately preview-only: Vite HMR and injected a11y scripts need a
// permissive dev document, but the production build has no such requirement.
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

// The production build uses module scripts, externally loaded Google Fonts,
// React inline styles, blob AudioWorklets and same-origin /api calls. Gemini
// Live is the only browser-side external WebSocket. Everything else is locked down.
const previewCsp = [
  "default-src 'self'",
  "script-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const previewHeaders = { ...securityHeaders, 'Content-Security-Policy': previewCsp };

/**
 * GitHub Pages cannot set response headers. For static-host builds only, pin a
 * meta CSP into index.html at build time. `frame-ancestors` is deliberately
 * omitted because browsers ignore it in meta policies; the preview header
 * still supplies it where headers are configurable.
 */
function staticDemoCsp(): Plugin {
  return {
    name: 'static-demo-meta-csp',
    apply: 'build',
    transformIndexHtml(html) {
      if (process.env.VITE_STATIC_HOST !== 'true') return html;
      const connectSources = ["'self'"];
      const configuredApi = (process.env.VITE_API_BASE_URL ?? '').trim();
      if (configuredApi) {
        try {
          const apiOrigin = new URL(configuredApi).origin;
          if (/^https?:$/.test(new URL(configuredApi).protocol)) {
            connectSources.push(apiOrigin);
          }
        } catch {
          // Build still succeeds; an invalid value is rejected at runtime.
        }
      }
      const csp = previewCsp
        .split('; ')
        .map((directive) =>
          directive.startsWith('connect-src ')
            ? `connect-src ${[...new Set([...connectSources, 'https://generativelanguage.googleapis.com', 'wss://generativelanguage.googleapis.com'])].join(' ')}`
            : directive,
        )
        .filter((directive) => !directive.startsWith('frame-ancestors '))
        .join('; ');
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

export default defineConfig({
  // Default '/' keeps local dev/preview unchanged. Static hosts set
  // VITE_BASE_PATH to the repository subpath (e.g. /dokkai-jikkyo-ai/).
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss(), cleanStaleBuildAssets(), staticDemoCsp()],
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
    headers: previewHeaders,
    // Mirror dev so `npm run preview` can exercise the full production flow.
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
    // Global warning threshold (not pdfjs-specific): the lazily loaded pdfjs
    // chunk is 500.15 kB / gzip 149.79 kB, just over Vite's 500 kB default.
    chunkSizeWarningLimit: 600,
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
