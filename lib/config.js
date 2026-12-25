// 插件配置文件：<workDir>/config.json（助手与启动器共用）。
//
// 存放可以变、且用户可能需要调整的值：
//   - xxteaKey  协议密钥，客户端升级后会变，可用 dnf_config 的 grab-key 自动重新提取
//   - device    设备指纹，不推荐修改（改错会被服务端拒，且报错信息不会说明原因）
//   - gameId    默认游戏（端游 10014 / 手游 20014）
//
// 文件不存在时按默认值工作，不会因为缺配置而报错。
// 例外：没有登录态的安装会在首次加载时随机生成 cDeviceId 并写回 config.json。
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDir, loadAccounts } from './store.js';
import { DEFAULT_DEVICE, DEFAULT_GAME, DEFAULT_XXTEA_KEY, GAME } from './constants.js';
import { candidateBinaries, readEntry } from './apk.js';

const CONFIG_FILE = 'config.json';

/** 可选的默认游戏 id。 */
const KNOWN_GAMES = new Set([GAME.PC.id, GAME.MOBILE.id]);

/** 完整版 channelId。极速版是 2140014599。 */
export const CHANNEL_FULL = 1452613663;
export const CHANNEL_FAST = 2140014599;

/** 启动器配置默认值（合并后与助手配置共用 config.json）。 */
export const LAUNCHER_DEFAULTS = {
  port: 9222,
  oneupExe: '',
  zone: '华北区',
  server: '华北1区',
  channelId: CHANNEL_FULL,
  autoAgree: true,
  killExisting: true,
  connectTimeoutMs: 8000,
  uiReadyTimeoutMs: 45000,
  launchTimeoutMs: 120000,
  fastLaunch: true,
};

function fileOf(dir) {
  return join(dir, CONFIG_FILE);
}

/** 生成 16 位十六进制设备 ID（与内置 cDeviceId 格式一致）。 */
export function newDeviceId() {
  return randomBytes(8).toString('hex');
}

function pickDeviceIdSource(value) {
  return value === 'auto' || value === 'manual' ? value : '';
}

/** 读原始配置文件，缺失或损坏时返回空对象。 */
export function readRawConfig(dir) {
  const file = fileOf(dir);
  if (!existsSync(file)) return {};
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

/** 读配置；文件缺失或损坏时返回默认值，绝不抛错。 */
export function loadConfig(dir) {
  const data = readRawConfig(dir);
  const merged = { ...LAUNCHER_DEFAULTS };
  // 逐项兜底：某一项缺失或被改成非法值，只回退这一项，不影响其它项。
  for (const [key, fallback] of Object.entries(LAUNCHER_DEFAULTS)) {
    const value = data[key];
    if (value === undefined || value === null) continue;
    if (typeof fallback === 'number' && typeof value !== 'number') continue;
    if (typeof fallback === 'boolean' && typeof value !== 'boolean') continue;
    if (typeof fallback === 'string' && typeof value !== 'string') continue;
    merged[key] = value;
  }
  const key = typeof data.xxteaKey === 'string' && data.xxteaKey !== '' ? data.xxteaKey : DEFAULT_XXTEA_KEY;
  const gameId = KNOWN_GAMES.has(String(data.gameId ?? '')) ? String(data.gameId) : DEFAULT_GAME.id;
  const device = { ...DEFAULT_DEVICE };
  if (data.device && typeof data.device === 'object') {
    for (const [k, v] of Object.entries(data.device)) {
      if (k in device && typeof v === 'string' && v !== '') device[k] = v;
    }
  }
  let deviceIdSource = pickDeviceIdSource(data.deviceIdSource);
  // 内置的 cDeviceId 是所有安装共用的公开值，公开发布后固定不变容易触发风控。
  // 没有登录态的安装首次读到它时换成随机 ID 并落盘；已有登录态的安装保留旧值，
  // 避免升级后现有令牌失效。用户手动保存过的 ID 标记为 manual，不再自动替换。
  if (device.cDeviceId === DEFAULT_DEVICE.cDeviceId && deviceIdSource !== 'manual') {
    const accounts = loadAccounts(dir);
    if (accounts.length === 0) {
      const generated = newDeviceId();
      const rawDevice =
        data.device && typeof data.device === 'object' && !Array.isArray(data.device) ? data.device : {};
      try {
        ensureDir(dir);
        writeFileSync(
          fileOf(dir),
          JSON.stringify(
            { ...data, device: { ...rawDevice, cDeviceId: generated }, deviceIdSource: 'auto' },
            null,
            2,
          ),
          { mode: 0o600 },
        );
        device.cDeviceId = generated;
        deviceIdSource = 'auto';
      } catch {
        // 写不进去就继续用兜底值：临时生成一个不落盘的 ID，只会让每次调用换一个身份。
      }
    }
  }
  const snapshot = { ...merged, xxteaKey: key, gameId, device };
  if (deviceIdSource !== '') snapshot.deviceIdSource = deviceIdSource;
  return snapshot;
}

/** 写配置。只写传进来的字段，其余保持原样。 */
export function saveConfig(dir, patch) {
  const current = loadConfig(dir);
  const next = {
    ...current,
    ...patch,
    device: { ...current.device, ...(patch.device ?? {}) },
  };
  ensureDir(dir);
  writeFileSync(fileOf(dir), JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

/** 配置文件是否已存在（设置页用来区分「默认值」与「用户改过」）。 */
export function configExists(dir) {
  return existsSync(fileOf(dir));
}

/** 配置文件路径，报错时告诉用户去哪改。 */
export function configPath(dir) {
  return fileOf(dir);
}

/** 启动器配置快照，供 dnf_launcher_config 与启动器页签共用。 */
export function launcherConfigStatus(dir) {
  const cfg = loadConfig(dir);
  return {
    workDir: dir,
    configFile: configPath(dir),
    config: cfg,
    defaults: { ...LAUNCHER_DEFAULTS },
    channelName: cfg.channelId === CHANNEL_FULL ? '完整版' : cfg.channelId === CHANNEL_FAST ? '极速版' : '不校验',
  };
}

/**
 * 从一段二进制里筛出候选密钥。
 *
 * 密钥是 16 位十六进制串，但二进制里还有别的十六进制串会误命中，
 * 最典型的是 Dart 池里的字母表片段 "0123456789abcdef"。所以这里只负责
 * 收集候选，最终哪个是真的要靠 probeKey 用真实请求验证。
 */
export function findKeyCandidates(bytes) {
  const text = bytes.toString('latin1');
  const re = /(?<![0-9a-zA-Z])([0-9a-f]{16})(?![0-9a-zA-Z])/g;
  const hits = new Set();
  let m;
  while ((m = re.exec(text)) !== null) hits.add(m[1]);
  // 纯数字的几乎都是版本号或长度，直接排除。
  return [...hits].filter((s) => /[a-f]/.test(s));
}

/**
 * 从 APK 里提取 XXTEA 密钥。
 *
 * 流程：解包 libapp.so 与 classes*.dex → 各自找候选 → 用 probe 逐个验证，
 * 第一个能成功解密响应的就是真密钥。
 *
 * 为什么要 probe：单靠正则无法区分真密钥与 "0123456789abcdef" 这类误报，
 * 而错密钥的表现是「响应无法解密」，正好可以和正确密钥区分开。
 */
export async function extractKey(apkPath, probe) {
  const entries = candidateBinaries(apkPath);
  const tried = new Set();
  const rejected = [];

  for (const entry of entries) {
    let bytes;
    try {
      bytes = readEntry(apkPath, entry);
    } catch {
      continue;
    }
    for (const candidate of findKeyCandidates(bytes)) {
      if (tried.has(candidate)) continue;
      tried.add(candidate);
      if (await probe(candidate)) {
        return { key: candidate, from: entry.name, candidates: [...tried] };
      }
      rejected.push(candidate);
    }
  }

  throw new Error(
    '在 APK 里试过 ' + tried.size + ' 个候选密钥都没能解出响应' +
      (rejected.length ? '（' + rejected.join(', ') + '）' : '') +
      '，可能客户端换了算法或 APK 版本不匹配',
  );
}
