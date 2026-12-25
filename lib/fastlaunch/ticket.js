// 用 OneUp 的登录态换取 MSDK 登录票据：构造请求头、POST get_login_game_data。
//
// 所有会变的字段（openid / JWT / encryptedToken / 渠道 / appid / 端点 / 区服等）
// 全部来自 CDP 抓到的会话对象，不在代码里写死；会话只存在于内存与子进程 stdin 中。
import { loginChannelToNumber } from './protocol.js';

function requiredString(value, label) {
  if (typeof value !== 'string' || value === '') throw new Error('登录态缺少字段：' + label);
  return value;
}

function stringOrEmpty(value) {
  if (value === undefined || value === null) return '';
  return String(value);
}

/** 按 OneUp LauncherHeaderBuilder 的规则组装请求头。 */
export function buildLoginHeaders(session, device) {
  const { loginState, game, cfg } = session;
  const p = loginState && loginState.loginInfo;
  const a = cfg && cfg.launcherConfig;
  if (!p) throw new Error('OneUp 登录态里没有 loginInfo（可能还没登录）');
  if (!a) throw new Error('OneUp 配置里没有 launcherConfig');
  const mi = device.machineInfo();
  const headers = {
    'Content-Type': 'application/json',
    'L-Game-Id': String(a.gameId),
    'L-Dolphin-Channel-Id': String(a.channelId),
    'L-Launcher-Version': requiredString(a.version, 'launcherConfig.version'),
    'L-Client-Type': '1',
    'L-Os': 'windows',
    'L-Device-Id': device.machineCode(a.gameId),
    'L-Gopenid': requiredString(p.openid, 'loginInfo.openid'),
    'L-Login-Channel-Id': String(loginChannelToNumber(p.channel)),
    'L-Encrypted-Token': stringOrEmpty(p.encryptedToken),
    'L-Account-Type': String(p.accountType),
    'L-Account-Jwt': stringOrEmpty(p.launcherJWT),
    'L-Device-Id-Enc': mi.machineID,
    'L-Device-Id-Random': mi.random,
    'L-Timestamp-Enc': mi.timestamp,
    'L-Itop-Game-Id': a.itopGameId ? String(a.itopGameId) : '',
    'L-Itop-Channel-Id': p.itopChannel ? String(p.itopChannel) : '',
  };
  return headers;
}

function endpointFromSession(cfg) {
  const ep = (cfg && cfg.serviceEndpoints) || {};
  let base = ep.loginGameSrv;
  if (!base && ep.launcherHost) {
    base = String(ep.launcherHost);
    if (!base.endsWith('/')) base += '/';
    base += 'logingamesrv';
  }
  if (!base) throw new Error('OneUp 配置里没有 loginGameSrv / launcherHost 端点');
  return String(base).replace(/\/+$/, '') + '/get_login_game_data';
}

/**
 * 请求一次票据。返回值里的 ticket 只交给 RPC 子进程内存使用，不要打印或落盘；
 * summary 字段（ok/ret/msg/ticketLen/...）可以安全写日志。
 */
export async function fetchGameLoginData(session, device, options = {}) {
  const { loginState, game, account, cfg } = session;
  const p = loginState && loginState.loginInfo;
  if (!p || !p.openid) throw new Error('OneUp 还没登录（loginInfo 为空）');
  if (!account || !account.channel) throw new Error('OneUp 配置里没有当前游戏账号');
  if (!game || !game.config) throw new Error('OneUp 配置里没有当前游戏');
  const url = endpointFromSession(cfg);
  const appid = account.channel === 'QQ' ? game.config.qqAppId : game.config.wechatAppId;
  if (appid === undefined || appid === null || appid === '') {
    throw new Error('OneUp 配置里没有 ' + account.channel + ' 渠道的 appid');
  }
  const body = {
    game_login_channel: loginChannelToNumber(account.channel),
    game_appid: appid,
    is_bound_account: account.isBoundAccount === true,
  };
  if (account.accountId !== undefined && account.accountId !== null) body.bound_account_id = account.accountId;
  const headers = buildLoginHeaders(session, device);
  const timeoutMs = options.timeoutMs ?? 10000;
  const t0 = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
  const data = (json && json.data) || {};
  const ticket = typeof data.msdk_login_extra_json === 'string' ? data.msdk_login_extra_json : '';
  const summary = {
    httpStatus: res.status,
    ms: Date.now() - t0,
    ret: json ? json.ret : null,
    msg: json ? String(json.msg ?? '') : 'HTTP ' + res.status + ' 非 JSON 响应：' + text.slice(0, 120),
    ticketLen: ticket.length,
    dataKeys: Object.keys(data),
  };
  return { ...summary, ok: res.ok && json !== null && json.ret === 0 && ticket.length > 0, ticket };
}
