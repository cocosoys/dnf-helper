// 插件页「更新令牌」按钮的后端。
//
// 浏览器半边不能直接调 Host 方法，官方做法是自建一条 POST 路由：
// 页面按 document.baseURI 解析相对路径，Host 侧注册 exact 路由并做三段准入检查。
// 逻辑一律转给 lib/tokenops.js —— 和 dnf_token 工具是同一份实现。
import { tokenStatus, tokenRefresh, tokenFinish, tokenRemove } from './tokenops.js';
import { configStatus, configSetGame, configSetKey, configGrabKey, configReset, configSetDevice } from './configops.js';
import { loadConfig, launcherConfigStatus } from './config.js';
import { applyConfigPatch, collectStatus, launchWithOverrides } from './launcherops.js';
import { loadServersCache, setWorkDirPointer } from './store.js';
import { moveDataFiles } from './dataops.js';
import { describeAreas } from './zones.js';

/** 路由前缀。页面侧用相对路径 api/dnf-helper-token，两边必须一致。 */
export const BRIDGE_PREFIX = '/api/dnf-helper-token';

/** 请求体上限：只有一个回调地址或一个 QQ 号，8KB 足够。 */
const MAX_BODY_BYTES = 8192;

function writeJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}
/** 是不是 loopback 主机名。 */
function isLoopbackHostname(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

function isLoopbackAddress(address) {
  if (typeof address !== 'string') return false;
  const bare = address.startsWith('::ffff:') ? address.slice(7) : address;
  return bare === '::1' || bare.startsWith('127.');
}

/**
 * 请求是不是来自本机或受信主机。
 *
 * 与宿主 /api 的准入同义：先看 Host 头解析出的主机名，再看来源。
 * 这里不重复实现完整的受信主机表——宿主已经把非受信的请求挡在 /api 之外，
 * 本路由只是额外确认「同源 + 本机」，防止浏览器里别的站点直接 POST 过来。
 */
function isLocalRequest(req, trustedHosts) {
  // 跨站请求直接拒绝：浏览器会带这个头，攻击者伪造不了。
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const host = req.headers.host;
  if (typeof host !== 'string' || host === '') return false;
  let hostUrl;
  try {
    hostUrl = new URL('http://' + host);
  } catch {
    return false;
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    try {
      if (new URL(origin).host !== hostUrl.host) return false;
    } catch {
      return false;
    }
  }
  if (isLoopbackHostname(hostUrl.hostname)) return isLoopbackAddress(req.socket?.remoteAddress);
  // 非 loopback：只认调用方给的受信主机名，避免把绑定在局域网地址上的页面也放进来。
  for (const entry of trustedHosts ?? []) {
    if (typeof entry === 'string' && entry !== '' && entry.toLowerCase() === hostUrl.host.toLowerCase()) return true;
  }
  return false;
}
/**
 * 造出本插件的路由表。
 *
 * 返回的是 webServer.register 认的形状：[{ kind:'exact', path, handler }]。
 * 每条路由一个 handler，内部只做「准入 → 解析 → 调 tokenops → 回 JSON」，
 * 不放业务逻辑，业务全在 tokenops 里，工具与 UI 才会走同一份代码。
 *
 * @param ctx   插件上下文。
 * @param work  数据目录（字符串或取当前目录的函数）。
 * @param options { trustedHosts: () => string[] } 取宿主受信主机表。
 */
export function makeBridgeRoutes(ctx, work, options = {}) {
  // work 可以是字符串，也可以是取当前目录的函数：数据目录搬迁后要立刻切到新目录。
  const workOf = typeof work === 'function' ? work : () => work;
  const setWork = options.setWork ?? (() => {});
  const trustedHosts = options.trustedHosts ?? (() => []);
  // 设置页「工具测试」页签用这两个回调：列出本插件注册的工具、按名字跑一次。
  // 都从 index.js 的注册表来，所以页面能测到的永远是「真的注册过的工具」。
  const listTools = options.listTools ?? (() => []);
  const runTool = options.runTool ?? (async () => {
    throw new Error('当前宿主没有提供工具测试入口');
  });

  const guard = (req, res) => {
    if (!isLocalRequest(req, trustedHosts())) {
      writeJson(res, 403, { ok: false, error: '只接受本机或受信主机的同源请求' });
      return false;
    }
    if (req.method !== 'POST') {
      writeJson(res, 405, { ok: false, error: '只支持 POST：' + (req.method ?? '') });
      return false;
    }
    return true;
  };

  /** 统一收口：业务抛错回 400 + 原始 message，成功回 200 + result。 */
  const serve = (run) => async (req, res) => {
    if (!guard(req, res)) return;
    const body = await readJsonBody(req);
    if (body === undefined) {
      writeJson(res, 400, { ok: false, error: '请求体不是合法 JSON，或超过 ' + MAX_BODY_BYTES + ' 字节' });
      return;
    }
    try {
      writeJson(res, 200, { ok: true, value: await run(body) });
    } catch (error) {
      // 换令牌失败的原因（回调粘错、授权过期）对用户有意义，原样回。
      writeJson(res, 400, { ok: false, error: error?.message ?? String(error) });
    }
  };

  const route = (endpoint, run) => ({
    kind: 'exact',
    path: BRIDGE_PREFIX + '/' + endpoint,
    handler: serve(run),
  });

  return [
    // 登录令牌
    route('status', () => tokenStatus(ctx, workOf())),
    route('refresh', (body) => tokenRefresh(ctx, workOf(), body?.uin)),
    route('finish', (body) => tokenFinish(ctx, workOf(), body?.callback)),
    route('remove', (body) => tokenRemove(ctx, workOf(), body?.uin)),
    // 插件配置：设置页「DNF 助手」分区用这几条
    route('config', () => configStatus(workOf())),
    route('config-game', (body) => configSetGame(workOf(), body?.gameId)),
    route('config-key', (body) => configSetKey(workOf(), body?.key)),
    route('config-grab', (body) => configGrabKey(ctx, workOf(), body?.apkPath, body?.uin)),
    route('config-device', (body) => configSetDevice(workOf(), body?.device)),
    route('config-reset', () => configReset(workOf())),
    // 数据目录搬迁：把已加载的数据整体移到用户选的空目录，并让当前会话立刻切过去。
    route('data-move', (body) => {
      const target = body?.target;
      if (typeof target !== 'string' || target === '') throw new Error('请选择要移动到的目标目录。');
      const from = workOf();
      const moved = moveDataFiles(from, target);
      setWorkDirPointer(target);
      setWork(target);
      return { workDir: target, moved };
    }),
    // 设置页「区服视图」：把缓存里的服务器清单整理成 ISP / 跨区两种分组。
    //
    // 只读本地缓存，不发网络请求 —— 没缓存就让页面提示先跑一次 dnf_servers，
    // 免得点开设置页就触发一次「遍历全部服务器」的慢请求。
    route('servers', () => {
      const cfg = loadConfig(workOf());
      const cached = loadServersCache(workOf(), cfg.gameId);
      if (!cached) {
        return { cached: false, gameId: cfg.gameId, fetchedAt: '', areas: [], warnings: [] };
      }
      return {
        cached: true,
        gameId: cfg.gameId,
        fetchedAt: cached.fetchedAt,
        ...describeAreas(cached.areas),
      };
    }),
    // 设置页「工具测试」：列出全部工具，并按名字真跑一次。
    route('tools', () => ({ tools: listTools() })),
    route('tools-run', (body) => runTool(body?.name, body?.args)),
    // 启动器合并后的路由（与 dnf_launch / dnf_status 等工具共用实现）
    route('launcher-status', () => collectStatus(workOf())),
    // 已停用（原 dnf-launcher「读取区服」功能）：设置页入口已移除，不再注册该路由。
    // route('launcher-zones', (body) => collectZones(workOf(), body?.zone)),
    route('launcher-config', () => launcherConfigStatus(workOf())),
    route('launcher-config-set', (body) => applyConfigPatch(workOf(), body?.set)),
    route('launcher-start', (body) => launchWithOverrides(workOf(), body ?? {})),
  ];
}
