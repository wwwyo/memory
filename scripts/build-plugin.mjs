// Build the Claude Code plugin's server: one file made from src/, since an installed plugin is copied on its
// own and gets no dependencies. Next to it goes THIRD-PARTY-NOTICES.md, the licenses of everything bundled in.
// CI runs this and fails if the committed files differ.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'integrations/claude-code/server');

const { metafile } = await build({
  entryPoints: [join(ROOT, 'src/local/main.ts')],
  outfile: join(OUT, 'seahorse.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

// Every package a bundled file came from, found by the last node_modules/<name> in its path.
const packages = new Map();
for (const input of Object.keys(metafile.inputs)) {
  const match = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(input);
  if (match) packages.set(match[2], join(ROOT, match[1]));
}

const notices = [
  '# Third-party notices',
  '',
  'seahorse.mjs is seahorse (MIT, below) bundled with these packages, each under its own license.',
  '',
  section('seahorse', readFileSync(join(ROOT, 'LICENSE'), 'utf8')),
];
for (const [name, dir] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
  const { version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
  if (!file || !existsSync(join(dir, file))) throw new Error(`no license file in ${name}`);
  notices.push(section(`${name} ${version} (${license})`, readFileSync(join(dir, file), 'utf8')));
}
writeFileSync(join(OUT, 'THIRD-PARTY-NOTICES.md'), `${notices.join('\n')}\n`);

function section(title, text) {
  return `## ${title}\n\n\`\`\`text\n${text.trim()}\n\`\`\`\n`;
}
