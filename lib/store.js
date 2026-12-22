// 本地状态文件读写。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function baseWorkDir() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, 'dnf-helper');
}

const POINTER_FILE = 'location.json';

export function workDir(configured) {
  if (configured && configured !== '') return configured;
  const base = baseWorkDir();
  try {
    const pointer = JSON.parse(readFileSync(join(base, POINTER_FILE), 'utf8'));
    if (pointer && typeof pointer.workDir === 'string' && pointer.workDir !== '') {
      return pointer.workDir;
    }
  } catch {
    // 没有指针或内容坏了：退回默认目录。
  }
  return base;
}

export function setWorkDirPointer(target) {
  const base = baseWorkDir();
  ensureDir(base);
  writeFileSync(join(base, POINTER_FILE), JSON.stringify({ workDir: target }, null, 2), { mode: 0o600 });
  return base;
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

// 0600：accounts.json 里存的是登录 token，同机其他用户不该读到。
function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
}

const fileOf = (dir, name) => join(dir, name);

export function loadAccounts(dir) {
  const data = readJson(fileOf(dir, 'accounts.json'), { accounts: [] });
  const list = Array.isArray(data.accounts) ? data.accounts : [];
  return list.filter((item) => item && item.userId && item.token);
}

export function saveAccounts(dir, accounts) {
  ensureDir(dir);
  writeJson(fileOf(dir, 'accounts.json'), { accounts, updatedAt: new Date().toISOString() });
}

export function upsertAccount(dir, account) {
  const key = account.uin || account.userId;
  const accounts = loadAccounts(dir).filter((item) => (item.uin || item.userId) !== key);
  accounts.push({ ...account, key });
  saveAccounts(dir, accounts);
  return accounts;
}

export function removeAccount(dir, key) {
  const accounts = loadAccounts(dir).filter((item) => (item.uin || item.userId) !== key && item.userId !== key);
  saveAccounts(dir, accounts);
  return accounts;
}

export function loadCheckpoint(dir) {
  return readJson(fileOf(dir, 'checkpoint.json'), { runId: '', done: {}, startedAt: '' });
}

export function saveCheckpoint(dir, checkpoint) {
  ensureDir(dir);
  writeJson(fileOf(dir, 'checkpoint.json'), checkpoint);
}

export function clearCheckpoint(dir) {
  ensureDir(dir);
  writeJson(fileOf(dir, 'checkpoint.json'), { runId: '', done: {}, startedAt: '' });
}

// 服务器清单按 gameId 分开存：端游 30 个大区、手游 5 个，混在一起会张冠李戴。
// gameId 缺省按端游处理，兼容旧版只有一个 servers.json 的情况。
export function loadServersCache(dir, gameId = '10014', maxAgeMs = 7 * 24 * 3600 * 1000) {
  const data = readJson(fileOf(dir, 'servers.json'), null);
  if (!data || !Array.isArray(data.areas)) return null;
  // 旧文件没有 gameId 字段，视作端游。
  const cachedGame = String(data.gameId ?? '10014');
  if (cachedGame !== String(gameId)) return null;
  const age = Date.now() - Date.parse(data.fetchedAt ?? '');
  if (!Number.isFinite(age) || age > maxAgeMs) return null;
  return data;
}

export function saveServersCache(dir, areas, gameId = '10014') {
  ensureDir(dir);
  writeJson(fileOf(dir, 'servers.json'), { gameId: String(gameId), fetchedAt: new Date().toISOString(), areas });
}

export function loadRoles(dir) {
  return readJson(fileOf(dir, 'roles.json'), { fetchedAt: '', roles: [] });
}

export function saveRoles(dir, roles) {
  ensureDir(dir);
  writeJson(fileOf(dir, 'roles.json'), { fetchedAt: new Date().toISOString(), roles });
}
