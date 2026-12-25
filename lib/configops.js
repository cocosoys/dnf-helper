// 配置操作，Host 侧唯一实现。
//
// 两个调用者共用这里：agent 工具 dnf_config、设置页「DNF 助手」分区（走 bridge）。
// 和 tokenops.js 同一个理由：UI 与工具各写一份逻辑迟早会走偏。
import { loadConfig, saveConfig, configPath, configExists, extractKey, newDeviceId } from './config.js';
import { probeKey } from './client.js';
import { listAccounts } from './tokenstore.js';
import { DEFAULT_DEVICE, DEFAULT_GAME, DEFAULT_XXTEA_KEY, GAME } from './constants.js';
import { providerFor, listProviders } from './provider.js';

/** 密钥格式：16 位十六进制。 */
const KEY_RE = /^[0-9a-fA-F]{16}$/;

/**
 * 把密钥打码后再给界面看。
 *
 * 设置页是浏览器里的普通界面，把完整密钥铺在页面上没有意义，
 * 留头尾四位足够让用户确认「是不是换过了」。
 */
export function maskKey(key) {
  if (typeof key !== 'string' || key.length < 8) return '';
  return key.slice(0, 4) + '·'.repeat(8) + key.slice(-4);
}

/** 设置页与 dnf_config 的 get 共用的配置快照。 */
export function configStatus(work) {
  const cfg = loadConfig(work);
  const file = configPath(work);
  return {
    workDir: work,
    configFile: file,
    exists: configExists(work),
    xxteaKeyMasked: maskKey(cfg.xxteaKey),
    xxteaKeyIsDefault: cfg.xxteaKey === DEFAULT_XXTEA_KEY,
    gameId: cfg.gameId,
    gameLabel: cfg.gameId === GAME.MOBILE.id ? GAME.MOBILE.name : GAME.PC.name,
    device: cfg.device,
    deviceNote: '设备指纹不推荐修改：改错会被服务端拒绝，且错误信息不会说明原因。cDeviceId 按安装随机生成。',
    games: listProviders(),
  };
}

/** 切换默认游戏。 */
export function configSetGame(work, gameId) {
  if (!gameId) throw new Error('需要 gameId（' + GAME.PC.id + ' 端游 / ' + GAME.MOBILE.id + ' 手游）');
  providerFor(gameId); // 不认识的 id 在这里就会报错
  const next = saveConfig(work, { gameId: String(gameId) });
  const provider = providerFor(next.gameId);
  return {
    ok: true,
    gameId: next.gameId,
    gameLabel: provider.label,
    note: next.gameId === GAME.MOBILE.id
      ? '手游侧尚未实现，切过去以后角色相关工具会明确报错。'
      : '端游侧已实现。',
  };
}

/**
 * 手动设置密钥：先真的拿它发一次请求，解不开就不保存。
 *
 * 只写文件不验证的话，用户抄错一位要等到下一次拉角色才会发现，
 * 而那时的报错是「响应无法解密」，很难联想到是密钥抄错。
 */
export async function configSetKey(work, key) {
  if (!key) throw new Error('需要 key（16 位十六进制）');
  if (!KEY_RE.test(key)) throw new Error('密钥格式不对：应为 16 位十六进制，实际 ' + key);
  const cfg = loadConfig(work);
  const ok = await probeKey(key, { key: new TextEncoder().encode(key), device: cfg.device, gameId: cfg.gameId }, { gameId: cfg.gameId });
  if (!ok) throw new Error('这个密钥解不开响应，没有保存。确认是否抄错，或用「从 APK 提取」自动找。');
  const next = saveConfig(work, { xxteaKey: key.toLowerCase() });
  return { ok: true, xxteaKeyMasked: maskKey(next.xxteaKey), configFile: configPath(work) };
}

/** 从 APK 里提取密钥：解包、收集候选、逐个用真实请求验证。 */
export async function configGrabKey(ctx, work, apkPath, uin) {
  if (!apkPath) throw new Error('需要 apkPath（DNF 助手 APK 的完整路径）');
  const all = await listAccounts(ctx, work);
  if (all.length === 0) throw new Error('提取密钥需要先用一个账号验证，请先登录一次。');
  const wanted = uin === undefined || uin === '' ? null : String(uin);
  const account = wanted === null
    ? all[0]
    : all.find((a) => a.uin === wanted || a.userId === wanted);
  if (!account) throw new Error('没有这个账号：' + wanted);
  const cfg = loadConfig(work);

  const result = await extractKey(apkPath, (candidate) =>
    probeKey(
      candidate,
      { userId: account.userId, token: account.token, uin: account.uin, device: cfg.device, gameId: cfg.gameId },
      { gameId: cfg.gameId },
    ),
  );
  const next = saveConfig(work, { xxteaKey: result.key });
  return {
    ok: true,
    xxteaKeyMasked: maskKey(next.xxteaKey),
    from: result.from,
    triedCandidates: result.candidates.length,
    configFile: configPath(work),
  };
}

/** 改设备指纹。只接受已知字段，避免把拼错的键写进配置文件。 */
export function configSetDevice(work, device) {
  if (!device || typeof device !== 'object') throw new Error('需要 device 对象');
  const unknown = Object.keys(device).filter((k) => !(k in DEFAULT_DEVICE));
  if (unknown.length > 0) {
    throw new Error('不认识的设备字段：' + unknown.join(', ') + '。可用字段见配置快照里的 device。');
  }
  const next = saveConfig(work, {
    device,
    // 手动保存过的 cDeviceId 不再被自动迁移规则替换，哪怕它恰好等于内置默认值。
    ...(Object.prototype.hasOwnProperty.call(device, 'cDeviceId') ? { deviceIdSource: 'manual' } : {}),
  });
  return {
    ok: true,
    device: next.device,
    warning: '设备指纹不推荐修改。改错会被服务端拒绝，且错误信息不会说明原因。',
  };
}

/** 恢复默认：密钥回兜底值、游戏回端游、设备回内置指纹，但设备 ID 重新随机生成。 */
export function configReset(work) {
  // xxteaKey 传 undefined 会被 JSON.stringify 丢掉，落盘后 loadConfig 自动回兜底值；
  // 但 saveConfig 返回的是合并后的内存对象，那里 xxteaKey 是 undefined，
  // 直接拿它打码会得到空串，所以回读一次再报。
  saveConfig(work, {
    xxteaKey: undefined,
    gameId: DEFAULT_GAME.id,
    device: { ...DEFAULT_DEVICE, cDeviceId: newDeviceId() },
    deviceIdSource: 'auto',
  });
  const next = loadConfig(work);
  return {
    ok: true,
    configFile: configPath(work),
    xxteaKeyMasked: maskKey(next.xxteaKey),
    xxteaKeyIsDefault: next.xxteaKey === DEFAULT_XXTEA_KEY,
    gameId: next.gameId,
    deviceId: next.device.cDeviceId,
  };
}
