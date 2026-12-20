// 登录令牌的持久化。
//
// 首选 DSH 官方存储（ctx.storageDomain）：数据跟着 profile 走，有 schema 校验，
// 写入是「先落盘再改内存」，符合插件开发规范里「插件自有数据放 storage 服务」的要求。
// 宿主没挂载 storage 时退回 <workDir>/accounts.json，这样插件在任何组合下都还能用，
// 不会因为少一个服务就整个加载失败。
import { loadAccounts, upsertAccount, removeAccount } from './store.js';

/** 领域名与表名必须匹配 /^[a-z][a-z0-9_]*$/，见 dsh-storage 的 UNIT_NAME_RE。 */
export const DOMAIN_NAME = 'dnf_helper';
export const TOKEN_TABLE = 'tokens';
export const DOMAIN_VERSION = 1;

/** 记录的键：优先 QQ 号，其次 userId。两者都没有就没法存。 */
export function keyOf(account) {
  return String(account?.uin || account?.userId || '');
}

/** 统一成存储里那一份字段，避免文件模式和存储模式的记录形状不一样。 */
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

/**
 * 打开官方存储领域；任何一步不可用都返回 null，由调用方退回文件。
 *
 * 这里刻意不把 storageDomain 写进插件根的 inject：那会让整个插件在没挂 storage
 * 的宿主上根本不加载。运行时惰性取，取不到只是降级，不是失败。
 */
async function openDomain(ctx) {
  if (!ctx) return null;
  // ctx.get 对未注入的服务返回 undefined，直接点 ctx.storageDomain 会抛
  // "cannot get required service"，所以先走 get 再退回属性访问。
  let facility = null;
  try {
    facility = typeof ctx.get === 'function' ? ctx.get('storageDomain') : undefined;
  } catch {
    facility = null;
  }
  if (!facility) {
    try {
      facility = ctx.storageDomain;
    } catch {
      facility = null;
    }
  }
  if (typeof facility?.open !== 'function') return null;
  try {
    return await facility.open(buildSpec());
  } catch {
    return null;
  }
}

/**
 * 手写记录校验。
 *
 * 领域层只用到 schema 的两个方法：`parse(raw)`（读盘时校验，不合法要抛）与
 * `safeParse(null)`（只对 global 调，用来拒绝「可为 null 的 global」）。
 * 自己实现这两个方法就够了，不必把 zod 变成运行期依赖 —— 插件是 link 安装的，
 * 从插件目录 import 宿主 node_modules 里的 zod 并不可靠。
 */
const STRING_FIELDS = ['uin', 'userId', 'nickname', 'avatar', 'token', 'userSig'];
const NUMBER_FIELDS = ['expiresAt', 'savedAt', 'updatedAt'];

function checkRecord(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('记录不是对象');
  const out = {};
  for (const field of STRING_FIELDS) {
    if (typeof raw[field] !== 'string') throw new Error('字段 ' + field + ' 不是字符串');
    out[field] = raw[field];
  }
  for (const field of NUMBER_FIELDS) {
    if (typeof raw[field] !== 'number' || !Number.isFinite(raw[field])) {
      throw new Error('字段 ' + field + ' 不是有限数字');
    }
    out[field] = raw[field];
  }
  return out;
}

/** 与 dsh-storage-domain 的 domainTable(schema) 同形。 */
function recordTable() {
  return {
    valueSchema: {
      parse: checkRecord,
      safeParse: (value) => {
        try {
          checkRecord(value);
          return { success: true, data: value };
        } catch (error) {
          return { success: false, error };
        }
      },
    },
  };
}

/**
 * 领域声明 + 后端描述符。
 *
 * descriptorOf 的形状取自 dsh-storage-domain/lib/index.js：
 * { name, version, tables: [表名], hasGlobal, layout?, compatibleVersions? }。
 * 这里只声明一张表、不带 global，所以字段是固定的。
 */
function buildSpec() {
  const tables = { [TOKEN_TABLE]: recordTable() };
  const spec = { name: DOMAIN_NAME, version: DOMAIN_VERSION, tables };
  spec.descriptor = {
    name: DOMAIN_NAME,
    version: DOMAIN_VERSION,
    tables: Object.keys(tables),
    hasGlobal: false,
  };
  return spec;
}

/**
 * 令牌仓库：对外只有 list / save / remove 三个动作，调用方不需要知道后端是谁。
 *
 * 每次调用都重新 open 一次是刻意的：领域句柄的生命周期归调用方，
 * 而工具调用是一次性的，用完就 close，避免插件重载时留下没人关的句柄。
 */
export async function withTokenStore(ctx, work, fn) {
  const domain = await openDomain(ctx);
  if (domain === null) return fn(null);
  try {
    return await fn(domain);
  } finally {
    await domain.close().catch(() => {});
  }
}

/** 读全部账号；存储可用时读存储，否则读本地文件。 */
export async function listAccounts(ctx, work) {
  return withTokenStore(ctx, work, async (domain) => {
    if (domain === null) return loadAccounts(work);
    const table = domain.table(TOKEN_TABLE);
    return [...table.entries()].map(([, value]) => value);
  });
}

/** 写入或覆盖一个账号。两种后端都写一份，切换后端时不会丢。 */
export async function saveAccount(ctx, work, account) {
  const record = normalize(account);
  const key = keyOf(record);
  if (key === '') throw new Error('账号既没有 uin 也没有 userId，无法保存');
  upsertAccount(work, record);
  await withTokenStore(ctx, work, async (domain) => {
    if (domain === null) return;
    await domain.table(TOKEN_TABLE).put(key, record);
  });
  return record;
}

/** 删除一个账号。key 可以是 uin 也可以是 userId。 */
export async function deleteAccount(ctx, work, key) {
  const left = removeAccount(work, key);
  await withTokenStore(ctx, work, async (domain) => {
    if (domain === null) return;
    const table = domain.table(TOKEN_TABLE);
    if (table.get(key) !== undefined) {
      await table.delete(key);
      return;
    }
    // 调用方可能给的是 userId 而记录键是 uin，反查一遍再删。
    for (const [k, value] of table.entries()) {
      if (value.userId === key) {
        await table.delete(k);
        return;
      }
    }
  });
  return left;
}
/** 当前用的是哪种后端，报给用户看，便于排查「为什么换了机器令牌不见了」。 */
export async function backendInfo(ctx) {
  return (await openDomain(ctx)) === null ? 'file' : 'storage';
}

/**
 * 首次升级时把本地文件里的账号搬进官方存储。
 *
 * 只在「存储为空、文件里有」时搬一次，之后以存储为准；
 * 这样老用户升级后不用重新扫码，也不会每次启动都覆盖用户在存储里删掉的记录。
 */
export async function migrateOnce(ctx, work) {
  return withTokenStore(ctx, work, async (domain) => {
    if (domain === null) return 0;
    const table = domain.table(TOKEN_TABLE);
    if (table.size > 0) return 0;
    const local = loadAccounts(work);
    let moved = 0;
    for (const account of local) {
      const key = keyOf(account);
      if (key === '') continue;
      await table.put(key, normalize(account));
      moved += 1;
    }
    return moved;
  });
}
