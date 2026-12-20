// 角色养成数据：装备、属性、金币、誓约、成就、团本、冒险团。
//
// 全部走 /play/ 命名空间 —— /game/ 下没有这些接口（穷举 400+ 条路径全部 401），
// 这是本插件踩过的坑之一，写在这里免得后来人再去 /game/ 里找。
//
// 与 lib/detail.js 的分工：detail.js 负责 /game/ 下的角色级基础数据，
// 这里负责 /play/ 下的养成向数据，两者共用同一套加密与登录态。
import { callWithRetry } from './client.js';
import { DEFAULT_GAME } from './constants.js';

/** 角色定位参数。/play 的接口都要 roleId + areaId + serverId 三件套。 */
function roleParams(auth, role) {
  return {
    roleId: String(role.roleId),
    areaId: String(role.areaId ?? 0),
    serverId: String(role.serverId ?? 0),
    gameId: auth.gameId ?? DEFAULT_GAME.id,
  };
}

/** 账号级参数。 */
function uinParams(auth) {
  return { uin: String(auth.uin ?? ''), gameId: auth.gameId ?? DEFAULT_GAME.id };
}

/** 已穿戴装备与装扮：实测 14 件实装 + 19 件装扮（含幻化），光环归在装扮栏。 */
export async function fetchEquipment(auth, role) {
  const payload = await callWithRetry('/play/dnfrolewc', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/** 核心属性：战力、名望阶段、战力排名、名望阶梯表。 */
export async function fetchCoreAttrs(auth, role) {
  const payload = await callWithRetry('/play/dnfrolecoreattrs', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/** 金币、点券、临期道具数。 */
export async function fetchRoleMoney(auth, role) {
  const payload = await callWithRetry('/play/dnfrolemoneyinfo', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/** 誓约等级与徽章星级。 */
export async function fetchOathBadge(auth, role) {
  const payload = await callWithRetry('/play/dnfrolewcother', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/** 成就数、荣誉截图数、战斗力。 */
export async function fetchSimpleAttrs(auth, role) {
  const payload = await callWithRetry('/play/getdnfsimpleattrs', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/** 团本记录：副本名、累计通关、最佳时间、首通时间。 */
export async function fetchRaidData(auth, role) {
  const payload = await callWithRetry('/play/getdnfmraiddata', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/** 冒险团卡片：深渊记录、誓约产出、星蕴石产出。 */
export async function fetchTeamData(auth, role) {
  const payload = await callWithRetry('/play/getteamdata', roleParams(auth, role), auth);
  return payload.data ?? null;
}

/**
 * 账号下的角色列表，字段比 /game/arearoles 更全。
 *
 * 实测必须带 roleId：只给 areaId + serverId 会报「参数异常，请稍后重试」，
 * 只给 uin 也一样 —— 这个接口名字像账号级，实际按角色定位。
 */
export async function fetchUserServerRoles(auth, role) {
  const payload = await callWithRetry('/play/getuserserverrolelist', roleParams(auth, role), auth);
  return Array.isArray(payload.data) ? payload.data : [];
}

/** 账号的登录设备记录。 */
export async function fetchLoginDevices(auth) {
  const payload = await callWithRetry('/user/getlogindevicelog', uinParams(auth), auth);
  return Array.isArray(payload.data) ? payload.data : [];
}

/** 账号头像历史。 */
export async function fetchAvatars(auth) {
  const payload = await callWithRetry('/user/avatars', uinParams(auth), auth);
  return Array.isArray(payload.data) ? payload.data : [];
}

/**
 * 把装备项摊平成好读的形状。
 *
 * 原始字段名不好猜（attr1 是增幅、attr2 是锻造、colorName 是品质），
 * 这里保留原始值再补一层语义名，两边都能用。
 */
export function normalizeEquipment(item) {
  const grow = item.growAttr ?? {};
  return {
    pos: String(item.posName ?? ''),
    name: String(item.name ?? ''),
    quality: String(item.colorName ?? ''),
    amplify: String(item.attr1 ?? ''),
    refine: String(item.attr2 ?? ''),
    extra: String(item.attr3 ?? ''),
    growLevel: String(grow.level ?? ''),
    emblems: Array.isArray(item.emblemInfos) ? item.emblemInfos : [],
    icon: String(item.icon ?? ''),
    itemId: String(item.id ?? ''),
    dressOf: item.directDress ? String(item.directDress.posName ?? '') : '',
  };
}

/** 实装与装扮分两栏，顺序按游戏内的装备栏顺序。 */
export const EQUIP_ORDER = ['武器', '称号', '上衣', '头肩', '下装', '鞋', '腰带', '项链', '手镯', '戒指', '辅助装备', '魔法石', '耳环', '宠物', '光环装扮'];

/** 是不是装扮（位置名以「装扮」结尾）。 */
export function isDress(posName) {
  return String(posName ?? '').endsWith('装扮');
}
