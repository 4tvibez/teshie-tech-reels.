import { cp, mkdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const output = new URL('../www/', import.meta.url);
await mkdir(output, { recursive: true });

for (const file of [
  'index.html',
  'pulse.html',
  'studio.html',
  'timeline.js',
  'manifest.webmanifest',
  'service-worker.js'
]) {
  await cp(new URL(file, root), new URL(file, output));
}

await cp(new URL('icons/', root), new URL('icons/', output), { recursive: true });
console.log('TTR Reels, Pulse and Studio web files prepared in www/.');