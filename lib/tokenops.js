// 令牌相关的操作，Host 侧唯一实现。
//
// 三个调用者共用这里：agent 工具 dnf_token、插件页上的「更新令牌」按钮（走 bridge），
// 以及将来的任何入口。UI 与工具各写一份逻辑迟早会走偏，所以逻辑只留在这里。
import { oauthUrl, exchange } from './auth.js';
import { loadConfig } from './config.js';
import { listAccounts, saveAccount, deleteAccount, backendInfo, migrateOnce } from './tokenstore.js';

/** 报给用户/界面的账号摘要，不含 token 本身。 */
export function accountSummary(account) {
  return {
    uin: account.uin,
    nickname: account.nickname,
    userId: account.userId,
    expiresAt: account.expiresAt,
    expired: typeof account.expiresAt === 'number' ? account.expiresAt < Date.now() : false,
  };
}

const BACKEND_HINT = {
  storage: '令牌存放在 DSH 官方存储（跟着 profile 走）。',
  file: '官方存储不可用，令牌退回本地 accounts.json。',
};

/** 每个账号的令牌还剩几天，以及要不要提示换令牌。 */
export async function tokenStatus(ctx, work) {
  const accounts = await listAccounts(ctx, work);
  const backend = await backendInfo(ctx);
  const now = Date.now();
  return {
    backend,
    backendHint: BACKEND_HINT[backend],
    accounts: accounts.map((account) => {
      const expiresAt = Number(account.expiresAt ?? 0) || 0;
      const daysLeft = expiresAt === 0 ? null : Math.floor((expiresAt - now) / 86400000);
      return {
        ...accountSummary(account),
        savedAt: account.savedAt ?? null,
        daysLeft,
        needsRefresh: daysLeft !== null && daysLeft <= 7,
      };
    }),
  };
}

/**
 * 取一个新的扫码授权地址。
 *
 * 服务端没有「拿旧令牌换新令牌」的接口（/user/refresh 一类路径都不存在），
 * 所以「更新令牌」只能是重新授权一次，再覆盖同一个 QQ 号的记录。
 */
export async function tokenRefresh(ctx, work, uin) {
  const cfg = loadConfig(work);
  const accounts = await listAccounts(ctx, work);
  const wanted = uin === undefined || uin === '' ? null : String(uin);
  const target = wanted === null
    ? null
    : accounts.find((a) => a.uin === wanted || a.userId === wanted) ?? null;
  return {
    url: oauthUrl(cfg.device),
    target: target ? accountSummary(target) : null,
    note:
      'DNF 助手没有「用旧令牌换新令牌」的接口，换令牌只能重新走一次 QQ 授权；' +
      '同一个 QQ 号授权后会覆盖原来的记录，不会多出一条。',
    steps: [
      '在浏览器打开 url，用要更新的 QQ 扫码并确认授权。',
      '授权后跳到 auth://tauth.qq.com/#access_token=... 打不开是正常的。',
      '把地址栏整段内容提交回来，令牌就换好了。',
    ],
  };
}

/** 用扫码回调换令牌并覆盖旧记录。 */
export async function tokenFinish(ctx, work, callback) {
  if (!callback) throw new Error('缺少 callback（扫码后跳转的完整地址）');
  const cfg = loadConfig(work);
  const account = await exchange(callback, {
    key: new TextEncoder().encode(cfg.xxteaKey),
    device: cfg.device,
    gameId: cfg.gameId,
  });
  const saved = await saveAccount(ctx, work, account);
  return { ok: true, account: accountSummary(saved), expiresAt: saved.expiresAt };
}

/** 删除一个账号。 */
export async function tokenRemove(ctx, work, uin) {
  if (!uin) throw new Error('缺少 uin');
  const left = await deleteAccount(ctx, work, uin);
  return { ok: true, accounts: left.map(accountSummary) };
}

/** 把本地文件里的旧账号搬进官方存储。 */
export async function tokenMigrate(ctx, work) {
  const moved = await migrateOnce(ctx, work);
  return {
    ok: true,
    moved,
    note:
      moved === 0
        ? '没有需要迁移的账号（官方存储里已有数据，或本地文件是空的）。'
        : '已把本地账号搬进官方存储。',
  };
}
