// Builds the demo for a frame in another page into demo/page-dist: plain files with relative addresses, for any folder on any server.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here('../web'),
  base: './',
  publicDir: false,
  plugins: [{
    name: 'demo-page',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => {
        const out = html.replace('/src/main.tsx', '../demo/page.ts').replace(/\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>/g, '').replace('<title>Nourish</title>', '<title>Nourish, made-up kitchen</title>');
        if (!out.includes('../demo/page.ts')) throw new Error('The page of the demo was not filled in');
        return out;
      },
    },
  }],
  resolve: { alias: { 'node:util': here('./deep-equal.ts') } },
  build: { outDir: here('./page-dist'), emptyOutDir: true, target: 'esnext' },
});
