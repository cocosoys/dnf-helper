// 登录令牌的持久化：统一使用 <workDir>/accounts.json。
//
// 曾经支持 DSH 官方存储（storageDomain），现已移除：
// 令牌只落在本地 accounts.json，不再因为宿主是否挂载存储服务而换后端。
import { loadAccounts, upsertAccount, removeAccount } from './store.js';

/** 记录的键：优先 QQ 号，其次 userId。两者都没有就没法存。 */
export function keyOf(account) {
  return String(account?.uin || account?.userId || '');
}

/** 统一成存储里那一份字段，避免不同入口写进来的记录形状不一样。 */
function normalize(account) {
  const now = Date.now();
  return {
    uin: String(account.uin ?? ''),
    userId: String(account.userId ?? ''),
    nickname: String(account.nickname ?? ''),
    avatar: String(account.avatar ?? ''),
    token: String(account.token ?? ''),
    userSig: String(account.userSig ?? ''),
    expiresAt: Number(account.expiresAt ?? 0) || 0,
    savedAt: Number(account.savedAt ?? 0) || now,
    updatedAt: now,
  };
}

/** 读全部账号。 */
export async function listAccounts(_ctx, work) {
  return loadAccounts(work);
}

/** 写入或覆盖一个账号。同一个 QQ 号只会有一条记录。 */
export async function saveAccount(_ctx, work, account) {
  const record = normalize(account);
  const key = keyOf(record);
  if (key === '') throw new Error('账号既没有 uin 也没有 userId，无法保存');
  upsertAccount(work, record);
  return record;
}

/** 删除一个账号。key 可以是 uin 也可以是 userId。 */
export async function deleteAccount(_ctx, work, key) {
  return removeAccount(work, key);
}
