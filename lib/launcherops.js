// 业务操作层：把「体检 / 读区服 / 启动 / 改配置」抽成普通函数。
//
// Host 工具（main.js 里的 dnf_status 等）和浏览器面板的后端路由（lib/bridge.js）
// 都调这里，保证两条入口走的是同一份逻辑。
import { launcherConfigStatus as configStatus, loadConfig, saveConfig } from './config.js';
import { probe, Session } from './cdp.js';
// 已停用（原 dnf-launcher「读取区服」功能）：CLOSE_MODAL / MODAL_ITEMS / clickScript 仅供下方 collectZones 使用。
// import { CLOSE_MODAL, MODAL_ITEMS, STATE, clickScript } from './page.js';
import { STATE } from './page.js';
import { dnfRunning, listClientProcesses, portOwner } from './ps.js';
// 已停用（原 dnf-launcher「读取区服」功能）：waitForUi 仅供 collectZones 使用。
// import { runLaunch, waitForUi } from './launch.js';
import { runLaunch } from './launch.js';
import { runFastLaunch } from './fastlaunch/index.js';

/** 配置里可写的键，以及它们的类型。用于 dnf_launcher_config 与面板的写配置校验。 */
export const WRITABLE = {
  port: 'number',
  oneupExe: 'string',
  zone: 'string',
  server: 'string',
  channelId: 'number',
  autoAgree: 'boolean',
  killExisting: 'boolean',
  connectTimeoutMs: 'number',
  uiReadyTimeoutMs: 'number',
  launchTimeoutMs: 'number',
  fastLaunch: 'boolean',
};

/** 把任意值按声明类型转换；转不动就抛错，别让脏值进等待循环。 */
export function coerce(key, value) {
  const kind = WRITABLE[key];
  if (kind === 'number') {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) throw new Error(key + ' 需要数字，收到 ' + JSON.stringify(value));
    return num;
  }
  if (kind === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new Error(key + ' 需要布尔值，收到 ' + JSON.stringify(value));
  }
  if (value === null || value === undefined) throw new Error(key + ' 不能为空');
  return String(value);
}

/** 校验并写入一批配置项，返回 { ok, written, status }。 */
export function applyConfigPatch(work, set) {
  if (set === null || typeof set !== 'object' || Array.isArray(set)) {
    throw new Error('set 需要是一个对象，收到 ' + JSON.stringify(set));
  }
  const patch = {};
  for (const [key, value] of Object.entries(set)) {
    if (!Object.prototype.hasOwnProperty.call(WRITABLE, key)) {
      throw new Error('不认识的配置项：' + key + '。可写的是：' + Object.keys(WRITABLE).join(', '));
    }
    patch[key] = coerce(key, value);
  }
  saveConfig(work, patch);
  return { ok: true, written: Object.keys(patch), status: configStatus(work) };
}

/** 只读体检：进程、端口、DNF、CDP、启动器界面实时状态。 */
export async function collectStatus(work) {
  const cfg = loadConfig(work);
  const result = {
    config: configStatus(work),
    processes: {
      client: [],
      dnf: false,
      portOwner: 0,
    },
    cdp: { reachable: false },
    ui: null,
  };
  result.processes.client = (await listClientProcesses()).map((item) => item.pid);
  result.processes.dnf = await dnfRunning();
  result.processes.portOwner = await portOwner(cfg.port);

  const version = await probe(cfg.port, 1500);
  if (!version) {
    result.cdp = {
      reachable: false,
      hint:
        result.processes.client.length > 0
          ? 'OneUp 在跑但没开调试端口。跑 dnf_launch 会自动带参重启它（受 killExisting 控制）。'
          : 'OneUp 没在跑。跑 dnf_launch 会启动它。',
    };
    return result;
  }
  result.cdp = {
    reachable: true,
    browser: version.Browser ?? null,
    protocol: version['Protocol-Version'] ?? null,
  };
  let session;
  try {
    session = await Session.open(cfg.port, { timeoutMs: 5000 });
    result.ui = await session.evaluateJson(STATE);
  } catch (error) {
    result.cdp.error = String(error && error.message ? error.message : error);
  } finally {
    if (session) await session.close().catch(() => undefined);
  }
  return result;
}

  // 已停用（原 dnf-launcher「读取区服」功能迁移而来）：设置页入口与 launcher-zones 路由均已移除，
  // 以下实现留作参考，不再被调用。
  /*
export async function collectZones(work, zone) {
  const cfg = loadConfig(work);
  if (!(await probe(cfg.port, 1500))) {
    throw new Error('连不上调试端口 ' + String(cfg.port) + '，先跑一次 dnf_launch（或手动带 --remote-debugging-port 启动 OneUp）。');
  }
  const session = await Session.open(cfg.port, { timeoutMs: 5000 });
  try {
    const ready = await waitForUi(session, cfg);
    const open = await session.evaluateJson(
      clickScript({ selector: '[class*=btnSltServerWrapper]' }),
    );
    if (!open || open.ok !== true) throw new Error('打不开区服弹窗：' + JSON.stringify(open));
    await new Promise((r) => setTimeout(r, 500));
    // MODAL_ITEMS 已按分组标题解析出 zones / servers，别按 groups 索引取。
    let modal = await session.evaluateJson(MODAL_ITEMS);
    const readZones = (m) => ((m && m.zones) || []).map((item) => ({ text: item.text, checked: item.checked }));
    const readServers = (m) => ((m && m.servers) || []).map((item) => item.text);
    let zones = readZones(modal);
    let servers = readServers(modal);
    if (zone !== undefined && zone !== '') {
      const hit = zones.find((item) => item.text === zone || item.text.includes(zone));
      if (!hit) {
        await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
        throw new Error('没有大区「' + zone + '」。可选：' + zones.map((i) => i.text).join('、'));
      }
      if (!hit.checked) {
        await session.evaluateJson(
          clickScript({ selector: '.ant-radio-wrapper', text: hit.text, scope: 'modal', group: 'zone' }),
        );
        await new Promise((r) => setTimeout(r, 600));
        // 切完大区必须连 zones 一起重读 —— 只重读 servers 会让返回里的选中态停在旧值。
        modal = await session.evaluateJson(MODAL_ITEMS);
        zones = readZones(modal);
        servers = readServers(modal);
      }
    }
    await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
    return {
      currentServer: ready.serverText,
      zones,
      servers,
      title: modal ? modal.title : null,
    };
  } finally {
    await session.close().catch(() => undefined);
  }
}
  */

/** 按配置（可带临时覆盖）走完整个启动流程。 */
export async function launchWithOverrides(work, args = {}) {
  const cfg = loadConfig(work);
  const effective = { ...cfg };
  if (args.zone !== undefined && args.zone !== '') effective.zone = args.zone;
  if (args.server !== undefined && args.server !== '') effective.server = args.server;
  if (args.skipServerSwitch === true) {
    effective.zone = '';
    effective.server = '';
  }
  const outcome = effective.fastLaunch ? await runFastLaunch(work, effective) : await runLaunch(effective);
  return {
    ok: outcome.ok,
    reusedExistingLauncher: outcome.reused,
    mode: effective.fastLaunch ? 'fast' : 'ui',
    zone: effective.zone || '(不切)',
    server: effective.server || '(不切)',
    steps: outcome.steps,
    result: outcome.result,
  };
}