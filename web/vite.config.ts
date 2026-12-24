import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** Tells the service worker which files to keep on the phone: the app, its main fonts and the pictures it shows. */
const keepFiles = {
  name: 'keep-files',
  apply: 'build' as const,
  writeBundle({ dir }: { dir?: string }, bundle: object) {
    const files = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f) || /-latin-wght-.*\.woff2$/.test(f)).map((f) => `/${f}`);
    const text = readFileSync(new URL('public/sw.js', import.meta.url), 'utf8');
    const all = [...files, '/bowl.svg', '/icon.svg'];
    const hash = createHash('sha256');
    for (const f of ['/index.html', ...all]) hash.update(f).update(readFileSync(`${dir}${f}`));
    const filled = text.replace('const FILES = [];', `const FILES = ${JSON.stringify(all)};`).replace("'dev'", `'${hash.digest('hex').slice(0, 12)}'`);
    if (!filled.includes(all[0]!) || filled.includes("'dev'") || !files.some((f) => f.endsWith('.js'))) throw new Error('sw.js did not get its list of files');
    writeFileSync(`${dir}/sw.js`, filled);
  },
};

export default defineConfig({
  plugins: [keepFiles],
  server: { proxy: { '/api': 'http://127.0.0.1:3040' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
