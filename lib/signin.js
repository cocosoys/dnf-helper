// 签到与礼包领取。
//
// 这两个是**写操作**，且服务端不可撤销（补签次数、礼包次数用掉就没了），
// 所以调用前必须明确知道自己在做什么 —— 本插件不额外加 confirm 参数，
// 由调用方（模型/用户）自己负责，这是 m07608 与用户确认过的口径。
//
// 踩坑记录：
//   - date 必须是 YYYY-MM-DD 带横线；写成 YYYYMMDD 会返回「参数异常，请稍后重试」，
//     看起来像参数缺失，实际只是格式不对。
//   - /game/signin 只能签「当天」，传历史日期一样返回「今天已经补签过了」，
//     所以它做不了补签历史，只能做今天。
//   - 状态查询接口 /game/getsigninstatus、/game/getsignin 被网关挡在 401
//     （路径不在白名单，不是鉴权问题），拿不到「本月还能补几次」，
//     只能靠调用结果反推：成功 = data:true，已签 = 「今天已经补签过了」。
//   - /game/gamesignin 的 type 只接受 0 和 1，其余返回「签到类型不合法」。
//   - 服务端按账号+接口限流，连续探测会返回「您操作太频繁，请稍后重试」，
//     这种情况是 retryable，等 60~90 秒再试即可，不要当失败结论。
import { call, DnfError } from './client.js';
import { DEFAULT_GAME } from './constants.js';

/** 「今天已经签过」是幂等结果，不是错误。 */
const ALREADY_SIGNED = /已经(补签|签到)过|已签到/;
/** 限流，可重试。 */
const TOO_FREQUENT = /太频繁/;

/**
 * 拆出年月日。
 *
 * 用本地时间而不是 UTC：游戏签到按北京时间算天，
 * 用 UTC 会在每天 0~8 点之间签错日期（返回「当前日期不可签到」）。
 */
export function ymd(date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const pad = (n) => String(n).padStart(2, '0');
  return { year, month, day, date: year + '-' + pad(month) + '-' + pad(day) };
}

/**
 * 当天签到（/game/signin）。
 *
 * 返回里的 ok/already 是语义层结论，原始响应放在 raw：
 *   - ok:true, already:false → 这次真的签上了
 *   - ok:true, already:true  → 今天已经签过（重复调用就是这个结果，安全）
 * 其它业务错误（如补签次数用完）照常抛 DnfError，交给上层显示。
 */
export async function signInToday(auth, role, options = {}) {
  const when = options.date ? parseYmd(options.date) : ymd();
  const params = {
    roleId: String(role.roleId),
    year: when.year,
    month: when.month,
    day: when.day,
    date: when.date,
  };
  try {
    const payload = await call('/game/signin', params, auth);
    return { ok: true, already: false, date: when.date, raw: payload.data ?? null };
  } catch (error) {
    if (error instanceof DnfError && error.code !== 0 && ALREADY_SIGNED.test(error.message)) {
      return { ok: true, already: true, date: when.date, message: error.message };
    }
    throw error;
  }
}

/**
 * 领周/月礼包（/game/gamesignin）。
 *
 * type：0 = 当日签到型，1 = 周/月礼包型（dex 里 SignInForGiftActivity 用 2，
 * 但实测 2 返回「签到类型不合法」，真正能过的是 0 和 1）。
 *
 * 与 signInToday 不同，这里把业务失败**作为返回值**而不是抛错：
 * 礼包经常因为「不满足领取条件」「当前日期不可签到」而失败，
 * 那属于正常业务状态，抛错会让调用方误以为工具坏了。
 * 传输层错误（无法解密、网络）仍然抛。
 */
export async function claimGift(auth, role, options = {}) {
  const type = String(options.type ?? 1);
  if (type !== '0' && type !== '1') {
    throw new Error('type 只支持 0 或 1（0 当日签到型，1 周/月礼包型），收到 ' + type);
  }
  const when = options.date ? parseYmd(options.date) : ymd();
  const params = {
    roleId: String(role.roleId),
    type,
    date: when.date,
    gameId: auth.gameId ?? DEFAULT_GAME.id,
  };
  try {
    const payload = await call('/game/gamesignin', params, auth);
    return { ok: true, type, date: when.date, raw: payload.data ?? null };
  } catch (error) {
    if (error instanceof DnfError && error.code !== 0) {
      return {
        ok: false,
        type,
        date: when.date,
        code: error.code,
        message: error.message,
        retryable: TOO_FREQUENT.test(error.message),
      };
    }
    throw error;
  }
}

/** 解析 YYYY-MM-DD；给测试与将来的补签留口子。 */
function parseYmd(value) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!matched) throw new Error('date 必须是 YYYY-MM-DD 格式，收到 ' + value);
  return {
    year: Number(matched[1]),
    month: Number(matched[2]),
    day: Number(matched[3]),
    date: matched[0],
  };
}
