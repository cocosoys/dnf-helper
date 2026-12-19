// 角色遍历：按服务器并发拉取，带断点续传。
import { fetchAreaRoles } from './client.js';
import { loadCheckpoint, saveCheckpoint } from './store.js';

/** 把服务器清单摊平成 [{areaId, areaName, serverId, serverName}]。 */
export function flattenServers(areas) {
  const out = [];
  for (const area of areas ?? []) {
    for (const server of area.servers ?? []) {
      out.push({
        areaId: Number(area.areaId),
        areaName: String(area.areaName ?? ''),
        serverId: Number(server.serverId),
        serverName: String(server.serverName ?? ''),
      });
    }
  }
  return out;
}

const keyOf = (item) => item.areaId + '|' + item.serverId;

/**
 * 遍历一个账号在全部服务器上的角色。
 *
 * 断点按 runId 分组：换了账号或换了服务器清单，旧断点自动作废。
 * 并发默认 6，每批之间抖动 50~150ms，避免连续打接口触发风控。
 */
export async function syncAccount(options) {
  const { auth, servers, dir, runId, concurrency = 6, onProgress, provider } = options;
  // provider 由 lib/provider.js 按 gameId 选出来；不传时退回端游实现，保持向后兼容。
  const fetchRoles = provider ? provider.fetchAreaRoles : fetchAreaRoles;
  const checkpoint = loadCheckpoint(dir);
  const done = checkpoint.runId === runId ? { ...checkpoint.done } : {};
  const roles = [];
  const failures = [];
  const pending = servers.filter((item) => done[keyOf(item)] === undefined);
  const skipped = servers.length - pending.length;

  const state = { runId, done, startedAt: checkpoint.runId === runId ? checkpoint.startedAt : new Date().toISOString() };
  saveCheckpoint(dir, state);

  let cursor = 0;
  let finished = 0;
  const total = pending.length;

  async function worker() {
    while (cursor < pending.length) {
      const index = cursor;
      cursor += 1;
      const item = pending[index];
      try {
        const payload = await fetchRoles(auth, item.areaId, item.serverId);
        const list = Array.isArray(payload.data) ? payload.data : [];
        for (const role of list) {
          roles.push({
            areaId: item.areaId,
            areaName: item.areaName,
            serverId: item.serverId,
            serverName: item.serverName,
            roleId: String(role.roleId ?? ''),
            roleName: String(role.roleName ?? ''),
            roleJob: String(role.roleJob ?? ''),
            level: Number(role.level ?? 0),
            uin: String(role.uin ?? auth.uin ?? ''),
          });
        }
        done[keyOf(item)] = list.length;
        state.done = done;
        saveCheckpoint(dir, state);
      } catch (error) {
        failures.push({
          areaId: item.areaId,
          serverId: item.serverId,
          serverName: item.serverName,
          message: error instanceof Error ? error.message : String(error),
          code: error?.code ?? 0,
        });
      }
      finished += 1;
      if (onProgress) onProgress({ finished, total, roles: roles.length, failures: failures.length });
      const jitter = 50 + Math.floor(Math.random() * 100);
      await new Promise((resolve) => setTimeout(resolve, jitter));
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(pending.length, 1)) }, () => worker());
  await Promise.all(workers);

  return { roles, failures, skipped, total };
}

/** 按 qq|roleId 去重，保留首次出现的。 */
export function dedupeRoles(roles) {
  const seen = new Set();
  const out = [];
  for (const role of roles) {
    const key = role.uin + '|' + role.roleId;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(role);
  }
  return out;
}
