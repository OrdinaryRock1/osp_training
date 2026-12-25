import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

const MIME: Record<string, string> = {
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/**
 * Vývojový server pouze v režimu `--mode fixtures`: servíruje syntetická data z `dev-fixtures/`
 * pod `/__dev-fixtures__/`. Plugin se do produkčního buildu nikdy nedostane (`apply: 'serve'`).
 */
function devFixtures(): Plugin {
  const root = resolve('dev-fixtures');
  return {
    name: 'dev-fixtures',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev-fixtures__/', async (req, res) => {
        const rel = decodeURIComponent(
          new URL(req.url ?? '/', 'http://localhost').pathname,
        ).replace(/^\/+/, '');
        const file = resolve(root, rel);
        if (!file.startsWith(root + sep)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        try {
          const data = await readFile(file);
          res.setHeader('content-type', MIME[extname(file)] ?? 'application/octet-stream');
          res.end(req.method === 'HEAD' ? undefined : data);
        } catch {
          res.statusCode = 404;
          res.end('Not found');
        }
      });
    },
  };
}

// `base: './'` = relativní cesty k assetům, aby build fungoval v kořeni i v podadresáři.
// Pro jinou strategii lze přepsat proměnnou VITE_BASE (např. VITE_BASE=/osp/ npm run build).
export default defineConfig(({ command, mode }) => {
  if (command === 'build' && mode === 'fixtures') {
    throw new Error('Režim „fixtures“ (syntetická data) nelze použít pro produkční build.');
  }
  return {
    base: process.env.VITE_BASE ?? './',
    plugins: [react(), tailwindcss(), ...(mode === 'fixtures' ? [devFixtures()] : [])],
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      // E2E testy spouští Playwright.
      exclude: ['**/node_modules/**', 'e2e/**'],
    },
  };
});
