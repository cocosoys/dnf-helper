// 数据目录搬迁：把已加载的数据整体移动到用户选择的空目录。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, renameSync, unlinkSync, existsSync, statSync } from 'fs';
import { join, basename } from 'path';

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
