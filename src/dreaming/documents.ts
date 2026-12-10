import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { IMPORT_NAME, MemoryError } from '../memory/memory.ts';

/** Where documents are imported from: a file or a folder, and the origin their names start with. */
export interface ImportSource {
  origin: string;
  from: string;
}

export interface SourceDocument {
  /** <origin>/<path in the folder>, or <origin>/<file name> for a file. */
  name: string;
  path: string;
  text: string;
  hash: string;
}

const DOCUMENT = /\.(md|markdown|txt)$/i;

/**
 * The documents of a source, in name order: a file as it is, or a folder's Markdown and text files, leaving out
 * hidden ones and what Git ignores there. A file whose name cannot be a source, or with no text, is left out.
 */
export function sourceDocuments({ origin, from }: ImportSource): SourceDocument[] {
  const root = resolve(from);
  let isFolder: boolean;
  try {
    isFolder = statSync(root).isDirectory();
  } catch {
    throw new MemoryError(`no such file or folder: ${from}`);
  }
  const paths = isFolder ? notIgnored(root, walk(root)) : [root];
  const base = isFolder ? root : dirname(root);
  return paths
    .map((path) => ({ name: `${origin}/${relative(base, path).split(sep).join('/')}`, path }))
    .filter(({ name }) => IMPORT_NAME.test(name))
    .map(({ name, path }) => {
      const text = readFileSync(path, 'utf8');
      return { name, path, text, hash: hashOf(text) };
    })
    .filter(({ text }) => text.trim() !== '')
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function walk(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.')) return [];
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.isFile() && DOCUMENT.test(entry.name) ? [path] : [];
  });
}

/** Leave out what Git ignores, when the folder is in a Git working tree. */
function notIgnored(folder: string, paths: string[]): string[] {
  if (paths.length === 0) return paths;
  const result = spawnSync('git', ['check-ignore', '--stdin', '-z'], {
    cwd: folder,
    input: paths.map((path) => relative(folder, path)).join('\0'),
    encoding: 'utf8',
  });
  if (result.status !== 0) return paths;
  const ignored = new Set(
    result.stdout
      .split('\0')
      .filter(Boolean)
      .map((path) => join(folder, path)),
  );
  return paths.filter((path) => !ignored.has(path));
}
