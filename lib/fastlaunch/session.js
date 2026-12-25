// 从 OneUp 页面读取登录态与当前游戏/账号/区服配置（只读，不落盘）。

const LOGIN_STATE_EXPR =
  "(async () => { const s = await window.modules.launcherLogin.getUserLoginState(); return JSON.stringify(s); })()";

const COLLECT_EXPR =
  '(async () => { const loginState = await window.modules.launcherLogin.getUserLoginState();' +
  ' const game = await window.modules.game.getCurrentGame();' +
  ' const account = await window.modules.gameLogin.getCurrentAccount();' +
  ' const maple = await window.modules.maple.getCurrentMaple();' +
  ' const cfg = await window.infras.config.getSerializedConfig();' +
  ' return JSON.stringify({ loginState, game, account, maple, cfg }); })()';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 等 OneUp 进入已登录状态；超时抛错。 */
export async function waitForLogin(session, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await session.evaluateJson(LOGIN_STATE_EXPR);
    if (last && last.isLogin === true) return { isLogin: true };
    await sleep(500);
  }
  throw new Error('OneUp 当前未登录，无法提取登录态' + (last ? '（isLogin=' + String(last.isLogin) + '）' : ''));
}

/** 一次求值取回登录态、当前游戏、账号、区服与 OneUp 配置。 */
export async function collectSession(session) {
  const data = await session.evaluateJson(COLLECT_EXPR);
  validateSession(data);
  return data;
}

export function validateSession(session) {
  const loginState = session && session.loginState;
  if (!loginState || !loginState.loginInfo) throw new Error('OneUp 登录态为空：请先在 OneUp 里登录');
  if (loginState.isLogin !== true) throw new Error('OneUp 当前不是已登录状态');
  if (!session.game || !session.game.identify || session.game.identify.gameId === undefined) {
    throw new Error('OneUp 配置里没有当前游戏');
  }
  if (!session.account || !session.account.channel) throw new Error('OneUp 没有当前游戏账号');
  if (!session.cfg || !session.cfg.launcherConfig || !session.cfg.serviceEndpoints) {
    throw new Error('OneUp 配置缺少 launcherConfig / serviceEndpoints');
  }
}
