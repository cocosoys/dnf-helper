/**
 * DNF 助手接口客户端。
 *
 * 协议要点（踩过坑的地方）：
 *   - 请求体是 urlencoded 表单串，先 XXTEA 加密再当 raw body 发；不是 JSON。
 *   - 响应整包 XXTEA 解密；解出来若首两字节是 1f 8b，还要再 gunzip 一次。
 *   - Gh-Header 的版本号段必须对：2-1-<cGameId>-<cSystemVersionCode>-<userId>，
 *     两个版本号现在从 device 拼（以前是手抄，改一处漏一处会静默失败）。
 */
import { decryptBytes, encrypt } from './xxtea.js';
import { APP_ID, DEFAULT_DEVICE, DEFAULT_GAME, ghHeader } from './constants.js';

export const HOST = 'https://api.dnfhelper.qq.com';

/** 业务码：登录态失效，调用方据此提示重新扫码。 */
export const CODE_TOKEN_INVALID = -30003;

export class DnfError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'DnfError';
    this.code = options.code ?? 0;
    this.path = options.path ?? '';
    this.retryable = options.retryable ?? false;
  }
}

function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

/**
 * 组装每次请求都带的公共参数。
 * device 与 gameId 都从配置来，这样换设备指纹或切端游/手游时不用改代码。
 */
function commonParams(options) {
  const device = options.device ?? DEFAULT_DEVICE;
  const gameId = options.gameId ?? DEFAULT_GAME.id;
  return { ...device, cCurrentGameId: gameId };
}

/**
 * 发一个接口请求。
 * @param {string} path 接口路径，如 '/game/server'
 * @param {Record<string,string>} params 业务参数
 * @param {{userId?:string, token?:string, uin?:string, signal?:AbortSignal,
 *          key?:Uint8Array, device?:object, gameId?:string}} auth 登录态与配置
 */
export async function call(path, params = {}, auth = {}) {
  const key = auth.key;
  if (!key) throw new DnfError('缺少 XXTEA 密钥：先跑 dnf_config 确认配置', { path });

  const body = new URLSearchParams({ ...commonParams(auth), ...params, cRand: String(Date.now()) });
  if (auth.userId) body.set('userId', auth.userId);
  if (auth.token) body.set('token', auth.token);
  if (auth.uin) body.set('cUin', auth.uin);

  const response = await fetch(HOST + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Encrypt': '',
      'Accept-Encrypt': '',
      'Gh-Header': ghHeader(auth.userId, auth.device ?? DEFAULT_DEVICE),
      'User-Agent': 'okhttp/3.12.1',
    },
    body: encrypt(body.toString(), key),
    signal: auth.signal,
  });

  // 顺序很重要：先 XXTEA 解密拿到字节，再判断是不是 gzip。
  // 反过来做（先看响应字节）永远判不到 —— 密文首字节是随机的。
  const raw = new Uint8Array(await response.arrayBuffer());
  let plainBytes = decryptBytes(raw, key);
  if (plainBytes === null) {
    throw new DnfError('响应无法解密：' + new TextDecoder().decode(raw).slice(0, 200), { path });
  }
  if (plainBytes.length >= 2 && plainBytes[0] === 0x1f && plainBytes[1] === 0x8b) {
    plainBytes = await gunzip(plainBytes);
  }
  const plain = new TextDecoder().decode(plainBytes);

  let payload;
  try {
    payload = JSON.parse(plain);
  } catch {
    throw new DnfError('响应不是 JSON：' + plain.slice(0, 200), { path });
  }

  // result 恒为 0（传输成功），真正的业务码在 returnCode。
  if (payload.returnCode !== 0) {
    throw new DnfError(payload.returnMsg || '接口返回失败', {
      code: payload.returnCode ?? 0,
      path,
      retryable: payload.returnCode > 0,
    });
  }
  return payload;
}

/** 带退避的重试包装：只重试网络错误与 5xx，业务错误原样抛出。 */
export async function callWithRetry(path, params, auth, options = {}) {
  const attempts = options.attempts ?? 3;
  const baseDelay = options.baseDelay ?? 400;
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await call(path, params, auth);
    } catch (error) {
      lastError = error;
      if (error instanceof DnfError && !error.retryable && error.code !== 0) throw error;
      if (i === attempts - 1) break;
      const jitter = Math.floor(Math.random() * 100);
      await new Promise((resolve) => setTimeout(resolve, baseDelay * 2 ** i + jitter));
    }
  }
  throw lastError;
}

/**
 * 拉服务器清单。返回大区与服务器。
 *
 * gameId 必须显式带上：缺了它服务端返回 -20005「服务器繁忙」，
 * 看起来像限流，实际是参数缺失 —— 这个坑很难从错误信息反推。
 */
export function fetchServers(auth, options) {
  return callWithRetry('/game/server', { gameId: auth.gameId ?? DEFAULT_GAME.id }, auth, options);
}

/** 拉单个服务器的角色列表。 */
export function fetchAreaRoles(auth, areaId, serverId, options) {
  return callWithRetry('/game/arearoles', {
    uin: auth.uin ?? '',
    areaId: String(areaId),
    serverId: String(serverId),
    gameId: auth.gameId ?? DEFAULT_GAME.id,
  }, auth, options);
}

/** 用 QQ OAuth 拿到的票据换取助手登录态。 */
export function loginWithTicket(ticket, options) {
  return callWithRetry('/user/login', {
    keyType: '0',
    appId: APP_ID,
    openid: ticket.openid,
    accessToken: ticket.accessToken,
    payToken: ticket.payToken ?? '',
    expiresIn: String(ticket.expiresIn ?? 5184000),
    nickname: ticket.nickname ?? '',
    userIcon: ticket.userIcon ?? '',
    loginType: 'qqConnect',
    autoLogin: '0',
    smallUinLogin: '0',
  }, { key: options?.key }, options);
}

/**
 * 验证一个候选密钥是否可用：发一个最轻的请求，能解出合法响应就算通过。
 * 供 dnf_config 的 grab-key 在多个候选里挑出真密钥。
 */
export async function probeKey(keyText, auth = {}, options = {}) {
  const key = new TextEncoder().encode(keyText);
  try {
    await call('/game/server', { gameId: options.gameId ?? DEFAULT_GAME.id }, { ...auth, key });
    return true;
  } catch (error) {
    // 「响应无法解密」说明密钥不对；其它错误（如业务码）说明密钥是对的，只是请求内容有问题。
    if (error instanceof DnfError && /无法解密/.test(error.message)) return false;
    if (error instanceof DnfError && error.code !== 0) return true;
    return false;
  }
}
