import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const root = new URL('../', import.meta.url);
const output = new URL('../www/', import.meta.url);
await mkdir(output, { recursive: true });

// Bundle the social app's Supabase client locally. Android WebView must not
// depend on downloading a JavaScript module from jsDelivr at startup.
const indexPath = new URL('index.html', root);
let indexHtml = await readFile(indexPath, 'utf8');
const moduleMatch = indexHtml.match(/<script type="module">([\\s\\S]*?)<\\/script>/);
if (!moduleMatch) throw new Error('Could not find the TTR social app module in index.html.');

const moduleSource = moduleMatch[1].replace(
  /import\\s+\\{\\s*createClient\\s*\\}\\s+from\\s+['"]https:\\/\\/cdn\\.jsdelivr\\.net\\/npm\\/@supabase\\/supabase-js\\@2\\/+esm['"];?/,
  "import { createClient } from '@supabase/supabase-js';"
);
if (moduleSource === moduleMatch[1]) {
  throw new Error('Could not replace the remote Supabase CDN import; refusing to build an incomplete Android app.');
}

const bundled = await build({
  stdin: {
    contents: moduleSource,
    resolveDir: root.pathname,
    sourcefile: 'ttr-social-app.js',
    loader: 'js'
  },
  bundle: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
  write: false
});
await writeFile(new URL('app.js', output), bundled.outputFiles[0].contents);
indexHtml = indexHtml.replace(moduleMatch[0], '<script type="module" src="./app.js"></script>');
await writeFile(new URL('index.html', output), indexHtml);

for (const file of [
  'pulse.html',
  'studio.html',
  'timeline.js',
  'manifest.webmanifest',
  'service-worker.js'
]) {
  await cp(new URL(file, root), new URL(file, output));
}

await cp(new URL('icons/', root), new URL('icons/', output), { recursive: true });
console.log('TTR social app bundled with local Supabase client; Pulse and Studio prepared in www/.');
