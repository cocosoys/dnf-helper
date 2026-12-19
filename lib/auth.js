/**
 * QQ 扫码登录。
 *
 * 采用「手动粘贴回调」而不是本地回调服务：
 *   1. 工具返回授权页 URL，用户在浏览器打开并扫码；
 *   2. QQ 授权后跳转到 auth://tauth.qq.com/#access_token=...，浏览器打不开这个协议，
 *      但地址栏会保留完整 URL；
 *   3. 用户把地址栏内容整段粘回工具，这里解析出票据再换助手 token。
 *
 * 好处是不需要在本机起服务收票据，凭证也不会经由一个临时 HTTP 端点中转。
 */
import { loginWithTicket } from './client.js';
import { APP_ID, DEFAULT_DEVICE } from './constants.js';

const OAUTH_BASE = 'https://openmobile.qq.com/oauth2.0/m_authorize';

/**
 * 授权页参数。
 *
 * status_os / status_version 必须与设备指纹的 cSystemVersionName / cSystemVersionCode 一致，
 * 否则会出现「授权成功但换 token 失败」—— 两边描述的是同一台设备。
 */
function oauthQuery(device = DEFAULT_DEVICE) {
  return {
    cancel_display: '1',
    sdkp: 'a',
    display: 'mobile',
    response_type: 'token',
    status_os: device.cSystemVersionName,
    client_id: APP_ID,
    switch: '1',
    status_version: device.cSystemVersionCode,
    show_download_ui: 'true',
    pf: 'openmobile_android',
    scope: 'all',
    compat_v: '1',
    status_machine: 'Android',
    style: 'qr',
    redirect_uri: 'auth://tauth.qq.com/',
  };
}

/** 授权页 URL，用户在浏览器打开它扫码。 */
export function oauthUrl(device) {
  return OAUTH_BASE + '?' + new URLSearchParams(oauthQuery(device)).toString();
}

/**
 * 从用户粘贴的内容里取票据。
 * 接受整段 URL、只有 hash、或只有 a=b&c=d 的查询串三种形态。
 */
export function parseTicket(pasted) {
  const raw = String(pasted ?? '').trim();
  if (raw === '') throw new Error('粘贴内容为空');
  const hashAt = raw.indexOf('#');
  const queryAt = raw.indexOf('?');
  let body = raw;
  if (hashAt >= 0) body = raw.slice(hashAt + 1);
  else if (queryAt >= 0) body = raw.slice(queryAt + 1);
  const params = new URLSearchParams(body);
  const ticket = {
    accessToken: params.get('access_token') ?? '',
    payToken: params.get('pay_token') ?? '',
    openid: params.get('openid') ?? '',
    expiresIn: Number(params.get('expires_in') ?? 0) || 5184000,
  };
  if (ticket.accessToken === '' || ticket.openid === '') {
    throw new Error('没解析出 access_token / openid，请确认粘贴的是扫码后跳转的完整地址');
  }
  return ticket;
}

/** 解析票据并换成助手登录态。 */
export async function exchange(pasted, options = {}) {
  const ticket = parseTicket(pasted);
  const payload = await loginWithTicket(ticket, options);
  const data = payload.data ?? {};
  if (!data.userId || !data.token) {
    throw new Error('换取登录态失败：响应里没有 userId / token');
  }
  return {
    uin: String(data.uin ?? ''),
    userId: String(data.userId),
    token: String(data.token),
    userSig: String(data.userSig ?? ''),
    nickname: String(data.userName ?? ''),
    avatar: String(data.avatar ?? ''),
    expiresAt: Date.now() + ticket.expiresIn * 1000,
    savedAt: Date.now(),
  };
}
