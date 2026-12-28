// Builds the online demo into demo/dist: plain files, no server needed. The app itself is the same as in web/.
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { agentPage, startPage } from './pages.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
/** Where it will be, for the addresses in llms.txt. */
const SITE = process.env.DEMO_SITE ?? 'http://localhost:3044';

const pages: Plugin = {
  name: 'demo-pages',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => {
      const out = html.replace('/src/main.tsx', '../demo/start.ts').replace(/\s*<link rel="manifest"[^>]*>/, '')
        .replace('<title>Nourish</title>', '<title>Nourish demo</title>\n    <link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents" />')
        .replace('<body>', '<body>\n    <noscript><p>This demo needs JavaScript. <a href="/stories">What it is and the stories to try</a>, <a href="/llms.txt">guide for AI agents</a>.</p></noscript>');
      if (!out.includes('../demo/start.ts') || !out.includes('<noscript>')) throw new Error('The page of the demo was not filled in');
      return out;
    },
  },
  writeBundle({ dir }) {
    writeFileSync(`${dir}/stories.html`, startPage());
    writeFileSync(`${dir}/llms.txt`, agentPage(SITE));
    // It keeps the real app for when there is no internet, and shows reminders.
    rmSync(`${dir}/sw.js`);
  },
};

export default defineConfig({
  root: here('../web'),
  plugins: [pages],
  resolve: { alias: { 'node:util': here('./deep-equal.ts') } },
  build: { outDir: here('./dist'), emptyOutDir: true, target: 'esnext' },
  preview: { port: 3044, strictPort: true },
});
