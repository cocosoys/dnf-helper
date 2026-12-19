/**
 * DNF 助手接口客户端。
 *
 * 协议要点（踩过坑的地方）：
 *   - 请求体是 urlencoded 表单串，先 XXTEA 加密再当 raw body 发；不是 JSON。
 *   - 响应整包 XXTEA 解密；解出来若首两字节是 1f 8b，还要再 gunzip 一次。
 *   - Gh-Header 的版本号段必须对：2-1-1006-30-<userId>。
 */
import { decryptBytes, encrypt, XXTEA_KEY } from './xxtea.js';

export const HOST = 'https://api.dnfhelper.qq.com';

/** 每次请求都带的公共参数，值照抄客户端即可。 */
const COMMON = {
  cDeviceId: 'a1b2c3d4e5f60718',
  cDevicePPI: '420',
  cDeviceScreenWidth: '1080',
  cDeviceScreenHeight: '2400',
  cDeviceModel: 'Android',
  cDeviceMem: '8589934592',
  cDeviceCPU: 'arm64-v8a$',
  cClientVersionName: '4.15.0',
  cClientVersionCode: '2104150001',
  cChannelId: '1000',
  cGameId: '1006',
  cCurrentGameId: '10014',
  cSystem: 'android',
  cSystemVersionCode: '30',
  cSystemVersionName: '11',
  cGzip: '1',
  cDeviceNet: 'WIFI',
  cLoginType: 'qqConnect',
  lang: 'zh_CN',
  cEnableTeenMode: '0',
};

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
 * 发一个接口请求。
 * @param {string} path 接口路径，如 '/game/server'
 * @param {Record<string,string>} params 业务参数
 * @param {{userId?:string, token?:string, uin?:string, signal?:AbortSignal}} auth 登录态
 */
export async function call(path, params = {}, auth = {}) {
  const body = new URLSearchParams({ ...COMMON, ...params, cRand: String(Date.now()) });
  if (auth.userId) body.set('userId', auth.userId);
  if (auth.token) body.set('token', auth.token);
  if (auth.uin) body.set('cUin', auth.uin);

  const response = await fetch(HOST + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Encrypt': '',
      'Accept-Encrypt': '',
      'Gh-Header': '2-1-1006-30-' + (auth.userId ?? ''),
      'User-Agent': 'okhttp/3.12.1',
    },
    body: encrypt(body.toString(), XXTEA_KEY),
    signal: auth.signal,
  });

  // 顺序很重要：先 XXTEA 解密拿到字节，再判断是不是 gzip。
  // 反过来做（先看响应字节）永远判不到 —— 密文首字节是随机的。
  const raw = new Uint8Array(await response.arrayBuffer());
  let plainBytes = decryptBytes(raw, XXTEA_KEY);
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
 * 拉服务器清单。返回 30 个大区，每区若干服务器。
 *
 * gameId 必须显式带上：缺了它服务端返回 -20005「服务器繁忙」，
 * 看起来像限流，实际是参数缺失 —— 这个坑很难从错误信息反推。
 */
export function fetchServers(auth, options) {
  return callWithRetry('/game/server', { gameId: '10014' }, auth, options);
}

/** 拉单个服务器的角色列表。 */
export function fetchAreaRoles(auth, areaId, serverId, options) {
  return callWithRetry('/game/arearoles', {
    uin: auth.uin ?? '',
    areaId: String(areaId),
    serverId: String(serverId),
    gameId: '10014',
  }, auth, options);
}

/** 用 QQ OAuth 拿到的票据换取助手登录态。 */
export function loginWithTicket(ticket, options) {
  return callWithRetry('/user/login', {
    keyType: '0',
    appId: '1105742785',
    openid: ticket.openid,
    accessToken: ticket.accessToken,
    payToken: ticket.payToken ?? '',
    expiresIn: String(ticket.expiresIn ?? 5184000),
    nickname: ticket.nickname ?? '',
    userIcon: ticket.userIcon ?? '',
    loginType: 'qqConnect',
    autoLogin: '0',
    smallUinLogin: '0',
  }, {}, options);
}
