import { cp, mkdir, access } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const output = new URL('../www/', import.meta.url);

await mkdir(output, { recursive: true });

for (const file of ['index.html', 'pulse.html', 'manifest.webmanifest', 'service-worker.js']) {
  await cp(new URL(file, root), new URL(file, output));
}

await cp(new URL('icons/', root), new URL('icons/', output), { recursive: true });

try {
  await access(new URL('school-logo.jpg', root));
  await cp(new URL('school-logo.jpg', root), new URL('school-logo.jpg', output));
} catch {
  // The school logo is optional; the app displays without it.
}

console.log('TTR web app files prepared in www/.');