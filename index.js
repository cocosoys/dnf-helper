// DNF 角色信息插件：扫码登录、遍历服务器、读取自己的角色数据。
// 只做一件事——把账号下所有大区服务器的角色原样取回来。不涉及任何表格写入。
//
// 协议常量（gameId / 设备指纹 / XXTEA 密钥）集中在 lib/constants.js，
// 其中密钥与设备指纹可以在 <workDir>/config.json 里覆盖，见 dnf_config。
import { oauthUrl, exchange } from './lib/auth.js';
import { probeKey } from './lib/client.js';
import { workDir, loadAccounts, upsertAccount, removeAccount, loadServersCache, saveServersCache, loadRoles, saveRoles, clearCheckpoint } from './lib/store.js';
import { flattenServers, syncAccount, dedupeRoles } from './lib/roles.js';
import { loadConfig, saveConfig, configPath, extractKey } from './lib/config.js';
import { providerFor, listProviders } from './lib/provider.js';
import { DEFAULT_DEVICE, DEFAULT_GAME, GAME } from './lib/constants.js';

export const name = 'dnf-helper';
export const inject = ['tools'];

const text = (description) => ({ type: 'string', description });

function dir(config) {
  return workDir(config?.workDir);
}

function accountSummary(account) {
  return {
    uin: account.uin,
    nickname: account.nickname,
    userId: account.userId,
    expiresAt: account.expiresAt,
    expired: typeof account.expiresAt === 'number' ? account.expiresAt < Date.now() : false,
  };
}

// 多个账号要串行遍历，所以「不指定 uin」时默认全部账号，而不是报错。
function pickAccounts(accounts, uin) {
  if (uin === undefined || uin === '') return accounts;
  const wanted = String(uin);
  const found = accounts.filter((a) => a.uin === wanted || a.userId === wanted);
  if (found.length === 0) {
    throw new Error('没有这个账号：' + wanted + '，已登录的是 ' + accounts.map((a) => a.uin).join(', '));
  }
  return found;
}

/**
 * 组装请求用的 auth 上下文。
 *
 * 每次调用都从配置里现取密钥与设备指纹，这样 dnf_config 改完立刻生效，
 * 不需要重启插件。
 */
function authOf(account, cfg, gameId) {
  return {
    userId: account.userId,
    token: account.token,
    uin: account.uin,
    key: new TextEncoder().encode(cfg.xxteaKey),
    device: cfg.device,
    gameId: gameId ?? cfg.gameId,
  };
}

export function apply(ctx, config) {
  const work = dir(config);

  ctx.tools.register({
    name: 'dnf_login_start',
    description: '开始一个 QQ 扫码登录：返回授权页 URL，用户在浏览器打开并扫码，然后把跳转后的地址栏内容粘给 dnf_login_finish。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    isConcurrencySafe: () => true,
    async execute() {
      const cfg = loadConfig(work);
      return JSON.stringify({
        url: oauthUrl(cfg.device),
        steps: [
          '在浏览器打开 url（手机与电脑同一网络时也可直接用手机扫码）。',
          '用要登录的 QQ 扫码并在手机上确认授权。',
          '授权后浏览器会跳到 auth://tauth.qq.com/#access_token=... 打不开是正常的。',
          '把地址栏整段内容复制给 dnf_login_finish。',
        ],
      });
    },
  });

  ctx.tools.register({
    name: 'dnf_login_finish',
    description: '用扫码后跳转地址里的票据换取助手登录态，并保存到本地。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        callback: text('扫码后浏览器跳转的完整地址（含 #access_token=...），或只粘 hash 部分。'),
      },
      required: ['callback'],
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const cfg = loadConfig(work);
      const account = await exchange(args.callback, {
        key: new TextEncoder().encode(cfg.xxteaKey),
        device: cfg.device,
        gameId: cfg.gameId,
      });
      upsertAccount(work, account);
      return JSON.stringify({ ok: true, account: accountSummary(account), workDir: work });
    },
  });

  ctx.tools.register({
    name: 'dnf_accounts',
    description: '列出、删除已保存的 DNF 助手登录态。不传 action 时只列。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'remove'], description: 'list 只查看；remove 需要 uin。' },
        uin: text('要删除的 QQ 号或 userId。'),
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const action = args.action ?? 'list';
      if (action === 'remove') {
        if (!args.uin) throw new Error('remove 需要 uin');
        const left = removeAccount(work, args.uin);
        return JSON.stringify({ ok: true, accounts: left.map(accountSummary) });
      }
      // schema 的 enum 只是给模型看的提示，运行期不会替我们拒绝越界值，这里必须自己校验。
      if (action !== 'list') throw new Error('未知 action：' + action + '，只支持 list 或 remove。');
      const accounts = loadAccounts(work);
      return JSON.stringify({ accounts: accounts.map(accountSummary), workDir: work });
    },
  });

  ctx.tools.register({
    name: 'dnf_config',
    description:
      '查看或修改插件配置（XXTEA 密钥、设备指纹、默认游戏）。' +
      'action=get 查看；set-key 手动设密钥；grab-key 从 DNF 助手 APK 自动提取密钥（推荐）；' +
      'set-device 改设备指纹（不推荐）；set-game 切换端游/手游；reset 恢复默认。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['get', 'set-key', 'grab-key', 'set-device', 'set-game', 'reset'],
          description: '默认 get。',
        },
        key: text('set-key 时用：16 位十六进制密钥。'),
        apkPath: text('grab-key 时用：DNF 助手 APK 的完整路径。'),
        device: { type: 'object', description: 'set-device 时用：要覆盖的设备指纹字段，只需传要改的项。' },
        gameId: { type: 'string', enum: [GAME.PC.id, GAME.MOBILE.id], description: 'set-game 时用：' + GAME.PC.id + ' 端游 / ' + GAME.MOBILE.id + ' 手游。' },
        uin: text('grab-key 时用：拿哪个账号的登录态去验证候选密钥；省略时用第一个。'),
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const action = args.action ?? 'get';

      if (action === 'get') {
        const cfg = loadConfig(work);
        return JSON.stringify({
          configFile: configPath(work),
          exists: loadConfig(work).xxteaKey !== undefined,
          xxteaKey: cfg.xxteaKey,
          gameId: cfg.gameId,
          gameLabel: cfg.gameId === GAME.MOBILE.id ? GAME.MOBILE.name : GAME.PC.name,
          device: cfg.device,
          deviceNote: '设备指纹不推荐修改：改错会被服务端拒绝，且错误信息不会说明原因。',
          games: listProviders(),
        });
      }

      if (action === 'reset') {
        const next = saveConfig(work, {
          xxteaKey: undefined,
          gameId: DEFAULT_GAME.id,
          device: { ...DEFAULT_DEVICE },
        });
        return JSON.stringify({ ok: true, configFile: configPath(work), xxteaKey: next.xxteaKey, gameId: next.gameId });
      }

      if (action === 'set-key') {
        if (!args.key) throw new Error('set-key 需要 key（16 位十六进制）');
        if (!/^[0-9a-fA-F]{16}$/.test(args.key)) throw new Error('密钥格式不对：应为 16 位十六进制，实际 ' + args.key);
        const cfg = loadConfig(work);
        const ok = await probeKey(args.key, { key: new TextEncoder().encode(args.key), device: cfg.device, gameId: cfg.gameId }, { gameId: cfg.gameId });
        if (!ok) throw new Error('这个密钥解不开响应，没有保存。确认是否抄错，或用 grab-key 自动提取。');
        const next = saveConfig(work, { xxteaKey: args.key.toLowerCase() });
        return JSON.stringify({ ok: true, xxteaKey: next.xxteaKey, configFile: configPath(work) });
      }

      if (action === 'grab-key') {
        if (!args.apkPath) throw new Error('grab-key 需要 apkPath（DNF 助手 APK 的完整路径）');
        const all = loadAccounts(work);
        if (all.length === 0) throw new Error('grab-key 需要先用一个账号验证密钥，先跑 dnf_login_start。');
        const account = pickAccounts(all, args.uin)[0];
        const cfg = loadConfig(work);

        const result = await extractKey(args.apkPath, (candidate) =>
          probeKey(
            candidate,
            { userId: account.userId, token: account.token, uin: account.uin, device: cfg.device, gameId: cfg.gameId },
            { gameId: cfg.gameId },
          ),
        );
        const next = saveConfig(work, { xxteaKey: result.key });
        return JSON.stringify({
          ok: true,
          xxteaKey: next.xxteaKey,
          from: result.from,
          triedCandidates: result.candidates.length,
          configFile: configPath(work),
        });
      }

      if (action === 'set-device') {
        if (!args.device || typeof args.device !== 'object') throw new Error('set-device 需要 device 对象');
        const unknown = Object.keys(args.device).filter((k) => !(k in DEFAULT_DEVICE));
        if (unknown.length > 0) {
          throw new Error('不认识的设备字段：' + unknown.join(', ') + '。可用字段见 dnf_config 的 get 返回。');
        }
        const next = saveConfig(work, { device: args.device });
        return JSON.stringify({
          ok: true,
          device: next.device,
          warning: '设备指纹不推荐修改。改错会被服务端拒绝，且错误信息不会说明原因。',
        });
      }

      if (action === 'set-game') {
        if (!args.gameId) throw new Error('set-game 需要 gameId');
        providerFor(args.gameId); // 不认识的 id 在这里就会报错
        const next = saveConfig(work, { gameId: String(args.gameId) });
        const provider = providerFor(next.gameId);
        return JSON.stringify({
          ok: true,
          gameId: next.gameId,
          gameLabel: provider.label,
          note: next.gameId === GAME.MOBILE.id
            ? '手游侧尚未实现，切过去以后角色相关工具会明确报错。'
            : '端游侧已实现。',
        });
      }

      throw new Error('未知 action：' + action + '，只支持 get / set-key / grab-key / set-device / set-game / reset。');
    },
  });

  ctx.tools.register({
    name: 'dnf_servers',
    description: '拉取全部大区与服务器清单，默认缓存 7 天。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        uin: text('用哪个账号的登录态拉取；省略时用第一个。'),
        refresh: { type: 'boolean', description: 'true 时忽略缓存重新拉取。' },
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const all = loadAccounts(work);
      if (all.length === 0) throw new Error('还没有登录任何账号，先跑 dnf_login_start。');
      const account = pickAccounts(all, args.uin)[0];
      const cfg = loadConfig(work);
      const provider = providerFor(cfg.gameId);
      if (!args.refresh) {
        const cached = loadServersCache(work, cfg.gameId);
        // 命中缓存时的返回字段要和重新拉取时一致，否则调用方得写两套取值逻辑。
        if (cached) {
          return JSON.stringify({
            cached: true,
            gameId: cfg.gameId,
            fetchedAt: cached.fetchedAt,
            areaCount: cached.areas.length,
            serverCount: flattenServers(cached.areas).length,
            areas: cached.areas,
          });
        }
      }
      const payload = await provider.fetchServers(authOf(account, cfg));
      const areas = payload.data ?? [];
      saveServersCache(work, areas, cfg.gameId);
      return JSON.stringify({ cached: false, gameId: cfg.gameId, fetchedAt: new Date().toISOString(), areaCount: areas.length, serverCount: flattenServers(areas).length, areas });
    },
  });

  ctx.tools.register({
    name: 'dnf_sync_roles',
    description: '遍历服务器拉取角色列表，带断点续传；跑完结果落本地供 dnf_roles 查询。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        uin: text('只同步某个账号；省略时按顺序跑完全部已登录账号。'),
        reset: { type: 'boolean', description: 'true 时清空断点重新遍历。' },
        concurrency: { type: 'integer', minimum: 1, maximum: 12, description: '并发数，默认 6。' },
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const all = loadAccounts(work);
      if (all.length === 0) throw new Error('还没有登录任何账号，先跑 dnf_login_start。');
      const accounts = pickAccounts(all, args.uin);
      const cfg = loadConfig(work);
      const provider = providerFor(cfg.gameId);

      // 服务器清单与账号无关，拉一次共享。
      let cache = loadServersCache(work, cfg.gameId);
      if (!cache) {
        const first = accounts[0];
        const payload = await provider.fetchServers(authOf(first, cfg));
        saveServersCache(work, payload.data ?? [], cfg.gameId);
        cache = loadServersCache(work, cfg.gameId);
      }
      const servers = flattenServers(cache?.areas ?? []);
      if (servers.length === 0) throw new Error('服务器清单为空，先用 dnf_servers 拉一次。');

      const fingerprint = servers.map((s) => s.areaId + '-' + s.serverId).join(',');
      if (args.reset) clearCheckpoint(work);

      const summary = [];
      let collected = [];
      for (const account of accounts) {
        const runId = 'sync-' + account.uin + '-' + fingerprint;
        const result = await syncAccount({
          auth: authOf(account, cfg),
          servers,
          dir: work,
          runId,
          concurrency: args.concurrency ?? 6,
          provider,
        });
        collected = collected.concat(result.roles);
        summary.push({
          uin: account.uin,
          fetched: result.roles.length,
          skipped: result.skipped,
          failureCount: result.failures.length,
          failures: result.failures.slice(0, 5),
        });
      }

      const merged = dedupeRoles([...loadRoles(work).roles, ...collected]);
      saveRoles(work, merged);
      return JSON.stringify({
        accounts: summary,
        fetched: collected.length,
        storedRoles: merged.length,
      });
    },
  });

  ctx.tools.register({
    name: 'dnf_roles',
    description: '读取已抓到的角色数据。可按账号、大区、服务器、等级下限、职业关键字过滤。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        uin: text('只看某个 QQ 号的角色。'),
        area: text('只看某个大区，按名字模糊匹配，例如 广东。'),
        server: text('只看某个服务器，按名字模糊匹配，例如 广东一区。'),
        minLevel: { type: 'integer', minimum: 0, maximum: 200, description: '只看等级不低于该值的角色（含）。' },
        job: text('按职业名过滤，支持中文子串，例如 剑魂。'),
        maxLevel: { type: 'integer', minimum: 0, maximum: 200, description: '只看等级不高于该值的角色。' },
        limit: { type: 'integer', minimum: 1, maximum: 2000, description: '最多返回多少条，默认 200。' },
        sort: { type: 'string', enum: ['level', 'area', 'name'], description: '排序方式，默认按等级从高到低。' },
        summary: { type: 'boolean', description: 'true 时只返回统计数字，不返回角色明细。' },
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const store = loadRoles(work);
      const all = store.roles;
      if (all.length === 0) throw new Error('还没有角色数据，先跑 dnf_sync_roles。');

      const has = (value, needle) => needle === undefined || needle === ''
        || String(value ?? '').toLowerCase().includes(String(needle).toLowerCase());

      let rows = all.filter((role) => {
        if (args.uin !== undefined && args.uin !== '' && String(role.uin) !== String(args.uin)) return false;
        if (!has(role.areaName, args.area)) return false;
        if (!has(role.serverName, args.server)) return false;
        if (!has(role.roleJob, args.job)) return false;
        if (args.minLevel !== undefined && Number(role.level) < args.minLevel) return false;
        if (args.maxLevel !== undefined && Number(role.level) > args.maxLevel) return false;
        return true;
      });

      const byLevelDesc = (a, b) => Number(b.level) - Number(a.level) || String(a.roleName).localeCompare(String(b.roleName));
      if (args.sort === 'area') rows.sort((a, b) => String(a.areaName).localeCompare(String(b.areaName)) || Number(a.serverId) - Number(b.serverId) || byLevelDesc(a, b));
      else if (args.sort === 'name') rows.sort((a, b) => String(a.roleName).localeCompare(String(b.roleName)));
      else rows.sort(byLevelDesc);

      const accounts = [...new Set(all.map((role) => String(role.uin)))];
      const levels = rows.map((role) => Number(role.level));
      const stats = {
        accounts,
        matched: rows.length,
        total: all.length,
        servers: new Set(rows.map((role) => role.areaId + '|' + role.serverId)).size,
        maxLevel: levels.length > 0 ? Math.max(...levels) : 0,
        minLevel: levels.length > 0 ? Math.min(...levels) : 0,
        fetchedAt: store.fetchedAt,
      };
      if (args.summary) return JSON.stringify(stats);

      const limit = args.limit ?? 200;
      return JSON.stringify({
        ...stats,
        returned: Math.min(rows.length, limit),
        truncated: rows.length > limit,
        roles: rows.slice(0, limit).map((role) => ({
          uin: role.uin,
          roleId: role.roleId,
          areaId: role.areaId,
          serverId: role.serverId,
          area: role.areaName,
          server: role.serverName,
          name: role.roleName,
          job: role.roleJob,
          level: role.level,
        })),
      });
    },
  });

  ctx.tools.register({
    name: 'dnf_role_detail',
    description: '查单个角色的完整信息：战力、公会、觉醒阶段、游戏年龄、在线状态、图标等。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roleId: text('角色 ID，从 dnf_roles 的返回里取。'),
        areaId: { type: 'integer', description: '大区 ID，与 roleId 配套。' },
        serverId: { type: 'integer', description: '服务器 ID，与 roleId 配套。' },
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        includeCard: { type: 'boolean', description: 'true 时一并返回角色卡（含图标地址与标签页）。' },
      },
      required: ['roleId'],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const all = loadAccounts(work);
      if (all.length === 0) throw new Error('还没有登录任何账号，先跑 dnf_login_start。');
      const account = pickAccounts(all, args.uin)[0];
      const cfg = loadConfig(work);
      const provider = providerFor(cfg.gameId);
      const auth = authOf(account, cfg);
      const role = { roleId: String(args.roleId), areaId: args.areaId ?? 0, serverId: args.serverId ?? 0 };
      const info = await provider.fetchRoleInfo(auth, role);
      if (!info) throw new Error('没查到角色 ' + role.roleId + '，确认 roleId / areaId / serverId 是否配套。');
      // 接口本身不校验归属：随便给一个 roleId 也能拿到别人的角色。
      // 这里必须自己挡一道，否则工具会变成「按 ID 查任意玩家」的越权入口。
      //
      // 不能用返回里的 userId/uin 判断归属 —— 实测这两个字段不稳定：
      // 同一批自己的角色里，有的 userId 是真实值、有的直接是 0，uin 有的是内部 ID。
      // 唯一可靠的依据是本地已抓到的角色快照：不在自己快照里的 roleId 一律拒绝。
      const owned = loadRoles(work).roles.some((item) =>
        String(item.roleId) === role.roleId && String(item.uin) === String(account.uin));
      if (!owned) {
        throw new Error('角色 ' + role.roleId + ' 不在当前账号已抓取的角色里。先跑 dnf_sync_roles，或确认 roleId 是否写错。');
      }
      const result = { roleId: role.roleId, info };
      if (args.includeCard) result.card = await provider.fetchRoleCard(auth, role);
      return JSON.stringify(result);
    },
  });

  ctx.tools.register({
    name: 'dnf_role_overview',
    description: '一次取回账号下的主要角色总览（跨服），含战力。比全量遍历快，但只覆盖部分服务器。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        sort: { type: 'string', enum: ['level', 'fight', 'name'], description: '排序方式，默认按等级。' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: '最多返回多少条，默认 100。' },
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const all = loadAccounts(work);
      if (all.length === 0) throw new Error('还没有登录任何账号，先跑 dnf_login_start。');
      const account = pickAccounts(all, args.uin)[0];
      const cfg = loadConfig(work);
      const provider = providerFor(cfg.gameId);
      const overview = await provider.fetchRoleOverview(authOf(account, cfg));
      const rows = [...overview.roles];
      if (args.sort === 'fight') rows.sort((a, b) => b.fight - a.fight || b.level - a.level);
      else if (args.sort === 'name') rows.sort((a, b) => a.roleName.localeCompare(b.roleName));
      else rows.sort((a, b) => b.level - a.level || b.fight - a.fight);
      const limit = args.limit ?? 100;
      return JSON.stringify({
        uin: account.uin,
        total: rows.length,
        returned: Math.min(rows.length, limit),
        truncated: rows.length > limit,
        roles: rows.slice(0, limit),
      });
    },
  });
}
