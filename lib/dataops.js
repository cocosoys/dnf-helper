// 数据目录搬迁：把已加载的数据整体移动到用户选择的空目录。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, unlinkSync, rmdirSync, existsSync, statSync } from 'fs';
import { join, basename } from 'path';
import { LAUNCHER_DEFAULTS, readRawConfig, saveConfig } from './config.js';

/** 旧启动器的数据目录（合并前）。 */
export function legacyLauncherDir() {
  const home = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '', '.dsh');
  return join(home, 'dnf-launcher');
}

// 需要搬迁的数据文件（插件自身状态文件）。
const DATA_FILES = ['config.json', 'accounts.json', 'servers.json', 'roles.json', 'checkpoint.json'];

/** 目标目录必须存在、且为空目录（没有任何文件或子目录）。 */
export function assertEmptyDir(target) {
  if (!existsSync(target)) throw new Error('目标目录不存在：' + target);
  if (!statSync(target).isDirectory()) throw new Error('目标不是目录：' + target);
  const entries = readdirSync(target);
  if (entries.length > 0) throw new Error('目标目录不是空目录，里面已有 ' + entries.length + ' 个文件/目录：' + target);
}

/** 把 from 里的数据文件移动到 target，返回实际移动的文件名列表。 */
export function moveDataFiles(from, target) {
  assertEmptyDir(target);
  if (!existsSync(from)) throw new Error('源数据目录不存在：' + from);
  mkdirSync(target, { recursive: true });
  const moved = [];
  for (const name of DATA_FILES) {
    const src = join(from, name);
    if (!existsSync(src)) continue;
    const dst = join(target, name);
    try { renameSync(src, dst); } catch (e) {
      writeFileSync(dst, readFileSync(src));
      unlinkSync(src);
    }
    moved.push(name);
  }
  return moved;
}

/** 源目录（搬空后）里是否还有我们关心的数据文件。 */
export function hasDataFiles(from) {
  if (!existsSync(from)) return false;
  return DATA_FILES.some((n) => existsSync(join(from, n)));
}

/**
 * 一次性把旧启动器的 config.json 并入本插件，并删掉旧文件与空目录。
 * helper 现有值优先：统一配置里已经出现的键不会被旧值覆盖。
 */
export function migrateLauncherConfig(work, legacyDir) {
  const candidates = [legacyDir, legacyLauncherDir()].filter(Boolean);
  const seen = new Set();
  const migrated = [];
  for (const dir of candidates) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const oldFile = join(dir, 'config.json');
    let raw;
    try {
      raw = JSON.parse(readFileSync(oldFile, 'utf8'));
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object') continue;
    const existing = readRawConfig(work);
    const patch = {};
    for (const [key, fallback] of Object.entries(LAUNCHER_DEFAULTS)) {
      if (Object.prototype.hasOwnProperty.call(existing, key)) continue;
      const value = raw[key];
      if (value === undefined || value === null || typeof value !== typeof fallback) continue;
      patch[key] = value;
    }
    if (Object.keys(patch).length > 0) saveConfig(work, patch);
    let deleted = false;
    try { unlinkSync(oldFile); deleted = true; } catch { /* 已删或不可写 */ }
    try { rmdirSync(dir); } catch { /* 非空或不存在 */ }
    migrated.push({ from: oldFile, applied: Object.keys(patch), deleted });
  }
  return migrated;
}
