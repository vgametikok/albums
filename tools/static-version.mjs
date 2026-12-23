// GitHub Pages serves tracked HTML and ES modules without running build.mjs.
// When shipping coordinated module changes, bump the version below and run
// node tools/static-version.mjs. The optional dist build uses its content hash.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const release = 'ink261223f';

export function stampJs(s, version = release) {
  return s
    .replace(/((?:from\s*|import\(\s*|import\s+)['"]\.\.?\/[^'"\n?]+?\.js)(?:\?v=[\w.-]+)?(['"])/g, '$1?v=' + version + '$2')
    .replace(/(import\(\s*`\.\/i18n\/\$\{lang\}\.js)(?:\?v=[\w.-]+)?(`)/g, '$1?v=' + version + '$2');
}
export function stampHtml(s, version = release) {
  if (s.includes('id="shell"')) {
    s = s.replace(/<link rel="stylesheet" href="\/css\/navigation\.css(?:\?v=[\w.-]+)?">\n?/g, '');
    s = s.replace('</head>', '<link rel="stylesheet" href="/css/navigation.css">\n</head>');
  }
  return s.replace(/(<(?:script|link)\b[^>]*(?:src|href)="\/?(?:js|css|assets\/fonts)\/[^"?]+?\.(?:css|js))(?:\?v=[\w.-]+)?(")/g,
    '$1?v=' + version + '$2');
}

const root = fileURLToPath(new URL('../', import.meta.url));
async function update(file, transform) {
  const src = await readFile(file,'utf8');
  const out = transform(src);
  if (src !== out) await writeFile(file,out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const file of await readdir(join(root,'js'))) {
    if (file.endsWith('.js')) await update(join(root,'js',file),stampJs);
  }
  for (const file of [...await readdir(root), 'events/index.html', 'social/index.html', 'qr/index.html', 'personal/index.html']) {
    if (file.endsWith('.html')) await update(join(root,file),stampHtml);
  }
  // guide-pages also imports these helpers. Start it after this module
  // finishes initializing, to avoid an await cycle.
  import('./guide-pages.mjs').then(async ({buildDirectories}) => {
    await buildDirectories();
    console.log('Browser asset revision',release);
  }).catch(e => { console.error(e); process.exitCode = 1; });
}
