// 角色详情：单角色完整信息、角色卡、跨角色总览。
import { callWithRetry } from './client.js';
import { DEFAULT_GAME } from './constants.js';

// /game/roleinfo：33 个扁平字段，唯一带战力/公会/在线状态的接口。
export async function fetchRoleInfo(auth, role) {
  const payload = await callWithRetry('/game/roleinfo', {
    roleId: String(role.roleId),
    areaId: String(role.areaId),
    serverId: String(role.serverId),
    gameId: auth.gameId ?? DEFAULT_GAME.id,
  }, auth);
  return payload.data ?? null;
}

// /game/rolecard：公会、觉醒阶段、游戏年龄、图标等展示型字段。
export async function fetchRoleCard(auth, role) {
  const payload = await callWithRetry('/game/rolecard', {
    roleId: String(role.roleId),
    areaId: String(role.areaId),
    serverId: String(role.serverId),
    gameId: auth.gameId ?? DEFAULT_GAME.id,
  }, auth);
  return payload.data ?? null;
}

// /game/getrolemoney：名字像资产接口，实际返回跨服角色列表。
// 实测只覆盖部分服务器（78/526），是「主要角色」概览，不能替代全量遍历。
export async function fetchRoleOverview(auth) {
  const payload = await callWithRetry('/game/getrolemoney', {
    uin: String(auth.uin ?? ''),
    gameId: auth.gameId ?? DEFAULT_GAME.id,
  }, auth);
  const list = Array.isArray(payload.data?.list) ? payload.data.list : [];
  return {
    maxExchange: payload.data?.maxExchange ?? '',
    roles: list.map((item) => ({
      roleId: String(item.roleId ?? ''),
      roleName: String(item.roleName ?? ''),
      roleJob: String(item.roleJob ?? ''),
      level: Number(item.level ?? 0),
      fight: Number(item.fight ?? 0),
      areaId: Number(item.areaId ?? 0),
      areaName: String(item.areaName ?? ''),
      serverId: Number(item.serverId ?? 0),
      serverName: String(item.serverName ?? ''),
      nickname: String(item.nickname ?? ''),
      online: Number(item.online ?? 0),
    })),
  };
}
