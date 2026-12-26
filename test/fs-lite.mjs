import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeText(file, text) {
  writeFileSync(file, text, 'utf8');
}

export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

export function joinPath(...parts) {
  return join(...parts);
}

export function fileExists(file) {
  return existsSync(file);
}
