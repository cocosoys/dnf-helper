// DNF 角色信息插件：扫码登录、遍历服务器、读取自己的角色数据。
// 只做一件事——把账号下所有大区服务器的角色原样取回来。不涉及任何表格写入。
//
// 协议常量（gameId / 设备指纹 / XXTEA 密钥）集中在 lib/constants.js，
// 其中密钥与设备指纹可以在 <workDir>/config.json 里覆盖，见 dnf_config。
import { oauthUrl } from './lib/auth.js';
import { workDir, loadServersCache, saveServersCache, loadRoles, saveRoles, clearCheckpoint } from './lib/store.js';
import { listAccounts } from './lib/tokenstore.js';
import { tokenStatus, tokenRefresh, tokenFinish, tokenRemove } from './lib/tokenops.js';
import { makeBridgeRoutes } from './lib/bridge.js';
import { flattenServers, syncAccount, dedupeRoles } from './lib/roles.js';
import { loadConfig, launcherConfigStatus } from './lib/config.js';
import { applyConfigPatch, collectStatus, launchWithOverrides } from './lib/launcherops.js';
import { migrateLauncherConfig, legacyLauncherDir } from './lib/dataops.js';
import { configStatus, configReset, configSetKey, configGrabKey, configSetDevice, configSetGame } from './lib/configops.js';
import { providerFor } from './lib/provider.js';
import { normalizeEquipment, isDress, EQUIP_ORDER } from './lib/growth.js';
import { GAME } from './lib/constants.js';
import { CROSS_ORDER, crossOfServer } from './lib/zones.js';

export const name = 'dnf-helper';
export const inject = ['tools'];

const text = (description) => ({ type: 'string', description });

// 每个 ctx.tools.register 都必须声明 output: { schema, render }，否则 register 直接抛
// TypeError: tool "xxx" must declare output { schema, render, presentationMeta? }，
// 而 apply 抛错会让整个插件不激活（工具、bridge 路由全都不存在）。
//
// 这些工具的 execute 都返回 JSON.stringify 的字符串，所以 schema 就是 string。
// 宿主只支持 object/array/string/number/integer/boolean/null 这几种 type
// （assertSupportedJsonSchema 会拒掉其它写法，包括 DSL 里的 json），
// 所以这里不能用无约束 schema，必须写明 string。
// render 返回 content 块数组；字符串原样输出，万一将来改成返回对象也能兜住。
const jsonOut = {
  schema: { type: 'string' },
  render: (_args, value) => [
    { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) },
  ],
};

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

/**
 * 解析出「要查哪个账号的哪个角色」，并做归属校验。
 *
 * 归属校验是必须的：接口本身不校验归属，随便给一个 roleId 也能拿到别人的角色，
 * 不挡一道这个插件就成了「按 ID 查任意玩家」的越权入口。
 * 不能用返回里的 userId/uin 判断 —— 实测这两个字段不稳定（有的真实值、有的为 0），
 * 唯一可靠的依据是本地已抓到的角色快照。
 */
async function resolveRole(ctx, work, args) {
  const all = await listAccounts(ctx, work);
  if (all.length === 0) throw new Error('还没有登录任何账号，先跑 dnf_login_start。');
  const account = pickAccounts(all, args.uin)[0];
  const cfg = loadConfig(work);
  const provider = providerFor(cfg.gameId);
  const role = { roleId: String(args.roleId), areaId: args.areaId ?? 0, serverId: args.serverId ?? 0 };
  const owned = loadRoles(work).roles.some((item) =>
    String(item.roleId) === role.roleId && String(item.uin) === String(account.uin));
  if (!owned) {
    throw new Error('角色 ' + role.roleId + ' 不在当前账号已抓取的角色里。先跑 dnf_sync_roles，或确认 roleId 是否写错。');
  }
  return { account, cfg, provider, role, auth: authOf(account, cfg) };
}

/** 秒级时间戳转成可读时间；空值原样返回。 */
function stamp(seconds) {
  const value = Number(seconds ?? 0);
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

/**
 * /game/roleinfo 有 29 个字段，其中一半是单字母或含义不明的缩写。
 * 这里补一层语义名，同时把原始响应原样留在 raw 里 —— 猜错的字段还能回原始值核对。
 */
function explainRoleInfo(info) {
  if (!info) return null;
  return {
    roleId: info.roleId,
    roleName: info.roleName,
    level: info.level,
    job: info.roleJobName ?? info.roleJob,
    jobId: info.roleJobId,
    areaName: info.areaName,
    serverName: info.serverName,
    serverStatus: info.serverStatus,
    fight: info.fight,
    honorLevel: info.honorLevel,
    guildId: info.groupId,
    originalRoleId: info.originalRoleId,
    online: Number(info.gameOnline ?? 0) === 1,
    appOnline: Number(info.appOnline ?? 0) === 1,
    lastOnlineAt: stamp(info.onlineTime),
    createdAt: stamp(info.roleTime),
    roleIcon: info.roleIcon,
    raw: info,
  };
}

/**
 * /game/rolecard 的展示型字段：公会、觉醒阶段、游戏年龄、标签页。
 */
function explainRoleCard(card) {
  if (!card) return null;
  return {
    roleName: card.roleName,
    level: card.level,
    guild: card.guild,
    guildId: card.guildId,
    awaken: card.jx,
    gameAge: card.gameAge,
    roleDesc: card.roleDesc,
    tabs: card.tabs,
    roleIcon: card.roleIcon,
    jobName: card.jobName,
    areaServer: card.areaServerText,
    createdAt: stamp(card.roleTime),
    raw: card,
  };
}

export function apply(ctx, config) {
  // 数据目录搬迁后会原地改成新目录；工具与 bridge 都读这个变量，切换即时生效。
  let work = dir(config);

  // 合并：把旧启动器的 config.json 一次性并入统一配置（helper 现有值优先、幂等），
  // 并入后删掉旧文件与空目录。启动时做一次即可，失败不影响插件工作。
  try {
    migrateLauncherConfig(work, legacyLauncherDir());
  } catch (error) {
    if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('dnf-helper: 迁移启动器配置失败：' + (error?.message ?? String(error)));
  }

  // 工具表：注册时留一份定义，设置页「工具测试」页签按名字调用。
  //
  // 网页侧只能调到这张表里的工具 —— 路由拿到的是工具名，查不到就报错，
  // 不会变成「网页可以执行宿主任意工具」的入口。
  const registered = new Map();
  const registerTool = (definition) => {
    registered.set(definition.name, definition);
    ctx.tools.register(definition);
  };
  // 给测试页用：名字、说明、参数 schema。schema 直接复用注册时的 parameters，
  // 页面据此生成表单，以后给工具增删参数不用改前端。
  const listTools = () => [...registered.values()].map((definition) => ({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
  }));
  // 跑一次工具。返回值按注册时的约定就是 JSON 字符串，原样回给页面。
  const runTool = async (name, args) => {
    const definition = registered.get(name);
    if (definition === undefined) throw new Error('没有这个工具：' + String(name));
    const value = await definition.execute(args ?? {}, undefined);
    return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  };

  registerTool({
    name: 'dnf_login_start',
    output: jsonOut,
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

  registerTool({
    name: 'dnf_login_finish',
    output: jsonOut,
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
      // 与 dnf_token 的 finish 是同一套实现：换令牌和首次登录没有区别，
      // 都是「扫码回调 → exchange → 覆盖同一个 QQ 号的记录」。
      const result = await tokenFinish(ctx, work, args.callback);
      return JSON.stringify({ ...result, workDir: work });
    },
  });

  registerTool({
    name: 'dnf_accounts',
    output: jsonOut,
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
      if (action === 'remove') return JSON.stringify(await tokenRemove(ctx, work, args.uin));
      // schema 的 enum 只是给模型看的提示，运行期不会替我们拒绝越界值，这里必须自己校验。
      if (action !== 'list') throw new Error('未知 action：' + action + '，只支持 list 或 remove。');
      const accounts = await listAccounts(ctx, work);
      return JSON.stringify({ accounts: accounts.map(accountSummary), workDir: work });
    },
  });

  registerTool({
    name: 'dnf_token',
    output: jsonOut,
    description:
      '登录令牌管理。action=status 看每个账号的令牌有效期；' +
      'action=refresh 拿一个新的扫码授权地址（服务端没有续期接口，换令牌必须重新扫码）；' +
      'action=finish 用扫码回调完成换令牌并覆盖旧记录。' +
      '插件页上的「更新令牌」按钮调的是同一套实现。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'refresh', 'finish'],
          description: 'status 查看；refresh 取授权地址；finish 提交回调。',
        },
        uin: text('refresh 时要更新的账号（省略表示新增或任意账号重新授权）。'),
        callback: text('finish 时粘扫码后浏览器跳转的完整地址。'),
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const action = args.action ?? 'status';
      if (action === 'status') return JSON.stringify(await tokenStatus(ctx, work));
      if (action === 'refresh') return JSON.stringify(await tokenRefresh(ctx, work, args.uin));
      if (action === 'finish') return JSON.stringify(await tokenFinish(ctx, work, args.callback));
      throw new Error('未知 action：' + action + '，只支持 status / refresh / finish。');
    },
  });

  registerTool({
    name: 'dnf_config',
    output: jsonOut,
    description:
      '查看或修改插件配置（XXTEA 密钥、设备指纹、默认游戏）。' +
      'action=get 查看；set-key 手动设密钥；grab-key 从 DNF 助手 APK 自动提取密钥（推荐）；' +
      'set-device 改设备指纹（不推荐）；set-game 切换端游/手游；reset 恢复默认（设备 ID 会重新随机生成）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['get', 'set-key', 'grab-key', 'set-device', 'set-game', 'reset'],
          description: '默认 get。reset 会把设备 ID 重新随机生成，已登录账号可能需要重新登录。',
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

      // 六个 action 全部转给 lib/configops.js：设置页「DNF 助手」分区走 bridge 调的是
      // 同一份实现，两边行为不会走偏。
      if (action === 'get') {
        // 工具是给模型看的，密钥给全值；界面那边才打码。
        return JSON.stringify({ ...configStatus(work), xxteaKey: loadConfig(work).xxteaKey });
      }
      if (action === 'reset') return JSON.stringify(configReset(work));
      if (action === 'set-key') return JSON.stringify(await configSetKey(work, args.key));
      if (action === 'grab-key') return JSON.stringify(await configGrabKey(ctx, work, args.apkPath, args.uin));
      if (action === 'set-device') return JSON.stringify(configSetDevice(work, args.device));
      if (action === 'set-game') return JSON.stringify(configSetGame(work, args.gameId));

      throw new Error('未知 action：' + action + '，只支持 get / set-key / grab-key / set-device / set-game / reset。');
    },
  });

  registerTool({
    name: 'dnf_servers',
    output: jsonOut,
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
      const all = await listAccounts(ctx, work);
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

  registerTool({
    name: 'dnf_sync_roles',
    output: jsonOut,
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
      const all = await listAccounts(ctx, work);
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

  registerTool({
    name: 'dnf_roles',
    output: jsonOut,
    description: '读取已抓到的角色数据。可按账号、跨区、大区、服务器、等级下限、职业关键字过滤。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        uin: text('只看某个 QQ 号的角色。'),
        cross: { type: 'string', enum: CROSS_ORDER, description: '只看某个跨区，例如 跨一、跨三A。归属见 lib/zones.js。' },
        area: text('只看某个大区，按名字模糊匹配，例如 广东。'),
        server: text('只看某个服务器，按名字模糊匹配，例如 广东一区。'),
        minLevel: { type: 'integer', minimum: 0, maximum: 200, description: '只看等级不低于该值的角色（含）。' },
        job: text('按职业名过滤，支持中文子串，例如 剑魂。'),
        maxLevel: { type: 'integer', minimum: 0, maximum: 200, description: '只看等级不高于该值的角色。' },
        limit: { type: 'integer', minimum: 1, maximum: 2000, description: '最多返回多少条，默认 200。' },
        offset: { type: 'integer', minimum: 0, maximum: 100000, description: '跳过前面多少条，默认 0；配合 limit 翻页。' },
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

      // 跨区不是接口字段，用本地归属表按服务器 id 过滤；
      // 表里查不到的服务器 cross 是 ''，按跨区筛时自然不会命中。
      if (args.cross !== undefined && args.cross !== '') {
        const wanted = String(args.cross);
        rows = rows.filter((role) => crossOfServer(role.serverId) === wanted);
      }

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
      const offset = args.offset ?? 0;
      const page = rows.slice(offset, offset + limit);
      return JSON.stringify({
        ...stats,
        returned: page.length,
        truncated: rows.length > offset + limit,
        offset,
        limit,
        roles: page.map((role) => ({
          uin: role.uin,
          roleId: role.roleId,
          areaId: role.areaId,
          serverId: role.serverId,
          cross: crossOfServer(role.serverId),
          area: role.areaName,
          server: role.serverName,
          name: role.roleName,
          job: role.roleJob,
          level: role.level,
        })),
      });
    },
  });

  registerTool({
    name: 'dnf_role_detail',
    output: jsonOut,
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
      const { provider, role, auth } = await resolveRole(ctx, work, args);
      const info = await provider.fetchRoleInfo(auth, role);
      if (!info) throw new Error('没查到角色 ' + role.roleId + '，确认 roleId / areaId / serverId 是否配套。');
      const result = { roleId: role.roleId, info: explainRoleInfo(info) };
      if (args.includeCard) result.card = explainRoleCard(await provider.fetchRoleCard(auth, role));
      return JSON.stringify(result);
    },
  });

  registerTool({
    name: 'dnf_role_overview',
    output: jsonOut,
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
      const all = await listAccounts(ctx, work);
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

  registerTool({
    name: 'dnf_role_equipment',
    output: jsonOut,
    description: '查角色的装备与装扮：14 件实装（武器/称号/防具/首饰/特殊装备/宠物）加 19 件装扮（含幻化），含品质、增幅、锻造、徽章。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roleId: text('角色 ID，从 dnf_roles 的返回里取。'),
        areaId: { type: 'integer', description: '大区 ID，与 roleId 配套。' },
        serverId: { type: 'integer', description: '服务器 ID，与 roleId 配套。' },
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        includeDress: { type: 'boolean', description: 'true 时一并返回 19 件装扮（含幻化），默认只返回 14 件实装。' },
      },
      required: ['roleId'],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const { provider, role, auth } = await resolveRole(ctx, work, args);
      const data = await provider.fetchEquipment(auth, role);
      if (!data) throw new Error('没拿到装备数据：' + role.roleId);
      const all = Array.isArray(data.wear) ? data.wear : [];
      // 接口顺序基本就是装备栏顺序，但偶尔把装扮插在中间，这里按 EQUIP_ORDER 稳定排序。
      const rank = (pos) => {
        const index = EQUIP_ORDER.indexOf(pos);
        return index === -1 ? EQUIP_ORDER.length : index;
      };
      const rows = all.map(normalizeEquipment).sort((a, b) => rank(a.pos) - rank(b.pos));
      const worn = rows.filter((item) => !isDress(item.pos));
      const dressed = rows.filter((item) => isDress(item.pos));
      const result = {
        roleId: role.roleId,
        // 这两个字段与装备同包返回，顺手带上，省一次请求。
        fight: data.fight?.value ?? '',
        fightTag: data.fight?.tag ?? '',
        coreAttrs: Array.isArray(data.core?.list) ? data.core.list : [],
        equipment: worn,
      };
      if (args.includeDress) result.dress = dressed;
      return JSON.stringify(result);
    },
  });

  registerTool({
    name: 'dnf_role_stats',
    output: jsonOut,
    description: '查角色的战力与名望：战力值、名望阶段与下一阶段差距、战力排名、名望阶梯表，以及成就数、荣誉截图数、誓约等级、徽章星级。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roleId: text('角色 ID，从 dnf_roles 的返回里取。'),
        areaId: { type: 'integer', description: '大区 ID，与 roleId 配套。' },
        serverId: { type: 'integer', description: '服务器 ID，与 roleId 配套。' },
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        only: {
          type: 'string',
          enum: ['core', 'simple', 'oath'],
          description: '只看某一块：core 战力名望、simple 成就荣誉、oath 誓约徽章；省略时全部返回。',
        },
      },
      required: ['roleId'],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const { provider, role, auth } = await resolveRole(ctx, work, args);
      const want = args.only;
      const result = { roleId: role.roleId };
      if (want === undefined || want === 'core') {
        const core = await provider.fetchCoreAttrs(auth, role);
        result.core = core
          ? {
              fight: core.fight,
              nextStage: core.fightNameText,
              fightRate: core.fightRate,
              rank: core.roleRank,
              stageTable: core.fightValList,
              renownHistory: core.historyRenown,
            }
          : null;
      }
      if (want === undefined || want === 'simple') {
        const simple = await provider.fetchSimpleAttrs(auth, role);
        // autoInfo 是 [{title, info:{field, value, jumpUrl}}]，摊平成 名称→数值 更好读。
        const counters = {};
        for (const entry of simple?.autoInfo ?? []) {
          const field = entry?.info?.field;
          if (field) counters[field] = entry.info.value;
        }
        result.counters = counters;
      }
      if (want === undefined || want === 'oath') {
        const other = await provider.fetchOathBadge(auth, role);
        result.oath = other?.oath ?? null;
        result.badge = other?.badge ?? null;
      }
      return JSON.stringify(result);
    },
  });

  registerTool({
    name: 'dnf_role_assets',
    output: jsonOut,
    description: '查角色的资产与进度：金币、点券、临期道具数，团本通关记录，冒险团卡片（深渊记录/誓约产出/星蕴石产出）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roleId: text('角色 ID，从 dnf_roles 的返回里取。'),
        areaId: { type: 'integer', description: '大区 ID，与 roleId 配套。' },
        serverId: { type: 'integer', description: '服务器 ID，与 roleId 配套。' },
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        only: {
          type: 'string',
          enum: ['money', 'raid', 'team'],
          description: '只看某一块：money 金币点券、raid 团本、team 冒险团；省略时全部返回。',
        },
      },
      required: ['roleId'],
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const { provider, role, auth } = await resolveRole(ctx, work, args);
      const want = args.only;
      const result = { roleId: role.roleId };
      if (want === undefined || want === 'money') {
        const money = await provider.fetchRoleMoney(auth, role);
        result.money = money
          ? {
              gold: money.money,
              coupons: money.coupons,
              nearExpire: money.nearExpireNum,
              roleIcon: money.roleIcon,
            }
          : null;
      }
      if (want === undefined || want === 'raid') {
        const raid = await provider.fetchRaidData(auth, role);
        result.raid = raid
          ? {
              dungeon: raid.raidName,
              clearCount: raid.copyInfo?.value,
              bestTime: raid.timeInfo?.value,
              firstClear: raid.fightInfo?.value,
            }
          : null;
      }
      if (want === undefined || want === 'team') {
        const team = await provider.fetchTeamData(auth, role);
        const cards = Array.isArray(team?.cardList) ? team.cardList : [];
        result.teamCards = cards.map((card) => ({ id: card.id, name: card.name, type: card.type }));
      }
      return JSON.stringify(result);
    },
  });

  registerTool({
    name: 'dnf_account_info',
    output: jsonOut,
    description: '查账号本身的信息：登录设备记录、头像历史，以及该账号在助手侧登记的角色列表（字段比 dnf_roles 更全，含是否主角色与战力）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        roleId: text('取角色列表时的定位角色；省略时自动用该账号等级最高的已抓角色。'),
        only: {
          type: 'string',
          enum: ['devices', 'avatars', 'roles'],
          description: '只看某一块：devices 登录设备、avatars 头像、roles 角色列表；省略时全部返回。',
        },
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const all = await listAccounts(ctx, work);
      if (all.length === 0) throw new Error('还没有登录任何账号，先跑 dnf_login_start。');
      const account = pickAccounts(all, args.uin)[0];
      const cfg = loadConfig(work);
      const provider = providerFor(cfg.gameId);
      const auth = authOf(account, cfg);
      const want = args.only;
      const result = { uin: account.uin, nickname: account.nickname };
      if (want === undefined || want === 'devices') {
        result.devices = await provider.fetchLoginDevices(auth);
      }
      if (want === undefined || want === 'avatars') {
        result.avatars = await provider.fetchAvatars(auth);
      }
      if (want === undefined || want === 'roles') {
        // 这个接口名字像账号级，实际必须带 roleId 定位；没给就挑该账号等级最高的角色。
        const mine = loadRoles(work).roles.filter((item) => String(item.uin) === String(account.uin));
        const picked = args.roleId !== undefined && args.roleId !== ''
          ? mine.find((item) => String(item.roleId) === String(args.roleId))
          : [...mine].sort((a, b) => b.level - a.level)[0];
        if (!picked) throw new Error('本地没有该账号的角色快照，先跑 dnf_sync_roles。');
        const list = await provider.fetchUserServerRoles(auth, picked);
        result.rolesAnchor = { roleId: picked.roleId, roleName: picked.roleName };
        result.roles = list;
      }
      return JSON.stringify(result);
    },
  });

  registerTool({
    name: 'dnf_sign_in',
    output: jsonOut,
    description:
      '当天签到（会真的签，不可撤销）。只签今天一天：这个接口做不了补签历史，传历史日期一样按今天处理。' +
      '重复调用安全 —— 已签过会返回 already:true 而不是报错。' +
      '注意查不到「本月还能补几次」：状态查询接口被网关挡住（401），只能从调用结果反推。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roleId: text('角色 ID，从 dnf_roles 的返回里取。'),
        areaId: { type: 'integer', description: '大区 ID，与 roleId 配套。' },
        serverId: { type: 'integer', description: '服务器 ID，与 roleId 配套。' },
        uin: text('用哪个账号的登录态；省略时用第一个。'),
      },
      required: ['roleId'],
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const { provider, role, auth } = await resolveRole(ctx, work, args);
      const result = await provider.signInToday(auth, role);
      return JSON.stringify({ roleId: role.roleId, ...result });
    },
  });

  registerTool({
    name: 'dnf_claim_gift',
    output: jsonOut,
    description:
      '领周/月签到礼包（会真的领，不可撤销）。type=0 当日签到型、type=1 周/月礼包型，默认 1。' +
      '不满足条件时返回 ok:false 与原因（如「当前日期不可签到」），不算工具失败；' +
      '遇到「您操作太频繁」会带 retryable:true，等 60~90 秒再试。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        roleId: text('角色 ID，从 dnf_roles 的返回里取。'),
        areaId: { type: 'integer', description: '大区 ID，与 roleId 配套。' },
        serverId: { type: 'integer', description: '服务器 ID，与 roleId 配套。' },
        uin: text('用哪个账号的登录态；省略时用第一个。'),
        type: {
          type: 'integer',
          enum: [0, 1],
          description: '0 当日签到型，1 周/月礼包型；默认 1。其它值服务端会返回「签到类型不合法」。',
        },
      },
      required: ['roleId'],
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const { provider, role, auth } = await resolveRole(ctx, work, args);
      const result = await provider.claimGift(auth, role, { type: args.type });
      return JSON.stringify({ roleId: role.roleId, ...result });
    },
  });

  // ---- 一键启动（原 dnf-launcher 插件合并而来）----

  registerTool({
    name: 'dnf_launch',
    output: jsonOut,
    description:
      '一键启动 DNF：默认快速启动——连上 OneUp 取登录态（OneUp 保持运行；OneUp 需要管理员权限，未启动时请先手动以管理员身份打开并登录）→ 由插件自建本地 RPC 服务并直接拉起 DNF → 等到 DNF 回报登录成功即算成功。' +
      'fastLaunch=false 时仍走旧流程：勾协议 → 切区服 → 点「开始游戏」。会真的把游戏拉起来，不可撤销。' +
      '整个过程可能持续 1~2 分钟（游戏先显示健康忠告黑屏 20~30 秒）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        zone: text('临时覆盖大区名，如「华北区」。省略则用配置值。'),
        server: text('临时覆盖服务器名，如「华北1区」。省略则用配置值。'),
        skipServerSwitch: {
          type: 'boolean',
          description: 'true 表示不切区服，直接用界面上的当前选择。',
        },
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      return JSON.stringify(await launchWithOverrides(work, args ?? {}));
    },
  });

  registerTool({
    name: 'dnf_status',
    output: jsonOut,
    description:
      '只读体检：OneUp 进程、调试端口、DNF 是否在跑、以及（能连上时）启动器界面上的实时状态——按钮文案、当前区服、协议是否勾选、版本通道。' +
      '不改任何东西，不会重启 OneUp。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    isConcurrencySafe: () => true,
    async execute() {
      return JSON.stringify(await collectStatus(work));
    },
  });

  // 已停用（原 dnf-launcher「读取区服」功能迁移而来）：设置页入口已移除，此工具保留在注释里不再注册。
  /*
  registerTool({
    name: 'dnf_zones',
    output: jsonOut,
    description:
      '列出启动器区服弹窗里的大区与服务器（会打开再关掉弹窗，不改任何选择）。' +
      '用来查配置里该填什么名字。需要 OneUp 已带调试端口在跑。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        zone: text('只看某个大区下的服务器；省略则列出全部大区。'),
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      return JSON.stringify(await collectZones(work, args?.zone));
    },
  });
  */

  registerTool({
    name: 'dnf_launcher_config',
    output: jsonOut,
    description:
      '读或写启动器配置（与助手共用 <workDir>/config.json，不动 OneUp 自己的配置文件）。' +
      '不传 set 就是读。set 是一个对象，键必须是白名单里的，值会按类型校验。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        set: {
          type: 'object',
          additionalProperties: true,
          description:
            '要写入的键值。可写：port / oneupExe / zone / server / channelId / autoAgree / killExisting / ' +
            'connectTimeoutMs / uiReadyTimeoutMs / launchTimeoutMs / fastLaunch（true 走快速启动，false 走 OneUp 界面点击）。',
        },
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      if (args?.set === undefined) return JSON.stringify(launcherConfigStatus(work));
      return JSON.stringify(applyConfigPatch(work, args.set));
    },
  });

  // 插件页「更新令牌」按钮的后端。
  //
  // 只在宿主提供 webServer 时才挂：没有 Web 界面的宿主上这个服务不存在，
  // 把 webServer 写进插件根的 inject 会让整个插件不加载，所以放 ctx.inject 子级里。
  // 逐条 effect 注册是照 free-search 的做法：register 撞名抛的是普通 Error，
  // 若先 map 成数组再返回清理函数，中途抛错会让已登记的路由留在 webServer 上没人撤销，
  // 下次启用和自己残留撞名，bridge 再也起不来。一条一个 effect，第 k 条失败时前 k-1 条随 fiber 撤销。
  ctx.inject(['webServer'], (sctx) => {
    const trustedHosts = () => {
      try {
        const connection = typeof sctx.get === 'function' ? sctx.get('connection') : undefined;
        return connection?.trustedHosts ?? [];
      } catch {
        return [];
      }
    };
    const routes = makeBridgeRoutes(ctx, () => work, {
      trustedHosts, listTools, runTool,
      setWork: (next) => { work = next; },
    });
    for (const route of routes) {
      sctx.effect(() => sctx.get('webServer').register(route), 'dnf-helper: ' + route.path);
    }
  });
}