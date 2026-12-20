// 角色信息获取的抽象层。
//
// 端游与手游的接口形态不同（端游 /game/ + /play/，手游另有体系），
// 所以这里只定义「要做什么」，具体实现放到各自的 provider 里。
// 当前只提供端游实现；手游侧按需求暂不实现，调用会明确报错而不是静默返回空。
//
// 新增一个游戏侧时，实现下面这些方法即可，上层工具不需要改：
//   - fetchServers(auth, options)                → { areas: [...] }
//   - fetchAreaRoles(auth, areaId, serverId, o)  → { data: [...] }
//   - fetchRoleInfo(auth, role)                  → 详情对象或 null
//   - fetchRoleCard(auth, role)                  → 角色卡对象或 null
//   - fetchRoleOverview(auth)                    → 跨服总览
//   - signInToday(auth, role)                    → 当天签到（写操作）
//   - claimGift(auth, role, options)             → 领周/月礼包（写操作）
import { GAME } from './constants.js';
import {
  fetchServers as pcFetchServers,
  fetchAreaRoles as pcFetchAreaRoles,
} from './client.js';
import {
  fetchRoleInfo as pcFetchRoleInfo,
  fetchRoleCard as pcFetchRoleCard,
  fetchRoleOverview as pcFetchRoleOverview,
} from './detail.js';
import {
  fetchEquipment as pcFetchEquipment,
  fetchCoreAttrs as pcFetchCoreAttrs,
  fetchRoleMoney as pcFetchRoleMoney,
  fetchOathBadge as pcFetchOathBadge,
  fetchSimpleAttrs as pcFetchSimpleAttrs,
  fetchRaidData as pcFetchRaidData,
  fetchTeamData as pcFetchTeamData,
  fetchUserServerRoles as pcFetchUserServerRoles,
  fetchLoginDevices as pcFetchLoginDevices,
  fetchAvatars as pcFetchAvatars,
} from './growth.js';
import { signInToday as pcSignInToday, claimGift as pcClaimGift } from './signin.js';

/** 端游（DNF，gameId 10014）实现。 */
const pcProvider = {
  gameId: GAME.PC.id,
  label: GAME.PC.name,
  fetchServers: pcFetchServers,
  fetchAreaRoles: pcFetchAreaRoles,
  fetchRoleInfo: pcFetchRoleInfo,
  fetchRoleCard: pcFetchRoleCard,
  fetchRoleOverview: pcFetchRoleOverview,
  fetchEquipment: pcFetchEquipment,
  fetchCoreAttrs: pcFetchCoreAttrs,
  fetchRoleMoney: pcFetchRoleMoney,
  fetchOathBadge: pcFetchOathBadge,
  fetchSimpleAttrs: pcFetchSimpleAttrs,
  fetchRaidData: pcFetchRaidData,
  fetchTeamData: pcFetchTeamData,
  fetchUserServerRoles: pcFetchUserServerRoles,
  fetchLoginDevices: pcFetchLoginDevices,
  fetchAvatars: pcFetchAvatars,
  signInToday: pcSignInToday,
  claimGift: pcClaimGift,
};

/**
 * 手游（DNF手游，gameId 20014）占位。
 *
 * 已经确认手游的 gameId 是 20014（/game/commongames 的「手游」分组，
 * 且 /game/server 用 20014 能拉到 5 个大区），但角色相关的接口形态尚未验证，
 * 所以这里不提供任何实现 —— 宁可明确报错，也不要返回看起来成功但内容是空的结果。
 */
const mobileProvider = {
  gameId: GAME.MOBILE.id,
  label: GAME.MOBILE.name,
  fetchServers() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchAreaRoles() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchRoleInfo() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchRoleCard() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchRoleOverview() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchEquipment() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchCoreAttrs() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchRoleMoney() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchOathBadge() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchSimpleAttrs() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchRaidData() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchTeamData() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchUserServerRoles() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchLoginDevices() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  fetchAvatars() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  signInToday() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
  claimGift() {
    throw new Error('DNF手游侧尚未实现。当前只支持端游（gameId ' + GAME.PC.id + '）。');
  },
};

const PROVIDERS = new Map([
  [GAME.PC.id, pcProvider],
  [GAME.MOBILE.id, mobileProvider],
]);

/**
 * 按 gameId 取 provider。
 * 不传时用端游；传了不认识的 id 直接报错，避免拿端游接口去请求别的游戏。
 */
export function providerFor(gameId) {
  const id = gameId === undefined || gameId === null || gameId === '' ? GAME.PC.id : String(gameId);
  const provider = PROVIDERS.get(id);
  if (!provider) {
    throw new Error(
      '不支持的游戏 id：' + id + '。当前可选 ' +
        [...PROVIDERS.keys()].map((k) => k + '(' + PROVIDERS.get(k).label + ')').join(' / '),
    );
  }
  return provider;
}

/** 当前有哪些游戏侧可用（手游侧会标注未实现）。 */
export function listProviders() {
  return [...PROVIDERS.values()].map((p) => ({
    gameId: p.gameId,
    label: p.label,
    implemented: p.gameId === GAME.PC.id,
  }));
}