// 启动流程的状态机：把 cdp / page / ps 三个原语层拼成一条可报告的流水线。
//
// 每一步都返回结构化结果，而不是抛一个笼统的错 —— 出问题时用户要能看出
// 卡在「连不上端口」还是「弹窗里找不到华北区」，这两件事的处置完全不同。
//
// 流程：
//   1. 确保有可用的 CDP 会话（已开就直连；没开就杀 client.exe 带参重启）
//   2. 等主界面渲染出「开始游戏」
//   3. 需要时勾协议
//   4. 需要时切区服（大区 → 等服务器列表刷新 → 服务器 → 确定）
//   5. 点开始游戏，轮询 DNF.exe 出现
import { existsSync } from 'fs';
import { probe, Session } from './cdp.js';
import { AGREE, AGREE_CHECK, CLOSE_MODAL, CONFIRM_MODAL, MODAL_ITEMS, STATE, clickScript } from './page.js';
import { dnfRunning, findOneUpExe, killClient, listClientProcesses, startClient } from './ps.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 记录一步的开始与结果，方便最后一次性汇报。 */
function makeTrace() {
  const steps = [];
  const started = Date.now();
  return {
    steps,
    async step(name, fn) {
      const at = Date.now() - started;
      try {
        const detail = await fn();
        steps.push({ name, ok: true, atMs: at, detail });
        return detail;
      } catch (error) {
        steps.push({ name, ok: false, atMs: at, error: String(error && error.message ? error.message : error) });
        throw error;
      }
    },
  };
}

/** 轮询一个页面表达式直到条件满足。返回最后一次解析结果。 */
async function pollJson(session, script, accept, timeoutMs, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await session.evaluateJson(script);
    if (accept(last)) return last;
    await sleep(intervalMs);
  }
  return last;
}

/**
 * 确保有可用的 CDP 会话。
 * 已有端口且能拿到主窗口就复用；否则按配置决定是否重启 OneUp。
 */
export async function ensureSession(cfg, trace) {
  const existing = await probe(cfg.port, 1500);
  if (existing) {
    try {
      const session = await Session.open(cfg.port, { timeoutMs: 5000 });
      return { session, reused: true, browser: existing.Browser ?? null };
    } catch {
      // 端口在但拿不到主窗口（窗口还没渲染出来），往下走重启逻辑或等待。
    }
  }

  const running = await listClientProcesses();
  if (running.length > 0 && !cfg.killExisting) {
    throw new Error(
      'OneUp 已在运行，但没有开调试端口（' + String(cfg.port) + '）。' +
        '要么先关掉它，要么把 killExisting 设为 true 让插件自己重启。',
    );
  }

  let child = null;
  await trace.step('重启 OneUp 以开启调试端口', async () => {
    const killed = await killClient();
    let exe = cfg.oneupExe;
    if (!exe) exe = await findOneUpExe();
    if (!exe) {
      throw new Error(
        '找不到 client.exe。OneUp 没在跑时无法从进程里取路径，请在配置里填写 oneupExe（client.exe 的完整路径）。',
      );
    }
    if (!existsSync(exe)) {
      throw new Error(
        '配置里的 oneupExe 不存在：' + exe + '。请在「设置 → DNF 助手 → 启动器」页签或 config.json 里改成正确的 client.exe 完整路径。',
      );
    }
    child = startClient(exe, cfg.port);
    return { killed: killed.killed, exe };
  });

  // 等端口起来。
  const waitMs = Math.max(cfg.connectTimeoutMs, 3000);
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await probe(cfg.port, 1000)) break;
    await sleep(400);
  }
  try {
    const session = await Session.open(cfg.port, { timeoutMs: cfg.connectTimeoutMs });
    return { session, reused: false };
  } catch (error) {
    const running = await listClientProcesses();
    const reasons = [];
    if (child && child.launchError) {
      const hint = child.launchError.code === 'EACCES'
        ? '（OneUp 需要管理员权限：请先手动以管理员身份打开并登录 OneUp，或让 DSH 以管理员身份运行）'
        : '';
      reasons.push('启动 OneUp 失败：' + child.launchError.message + hint);
    }
    if (child && child.launchExit) {
      reasons.push('OneUp 提前退出（code=' + child.launchExit.code + ', signal=' + child.launchExit.signal + '）');
    }
    if (running.length === 0) reasons.push('没有 client.exe 进程在运行');
    else reasons.push('client.exe 在运行（pid=' + running.map((item) => item.pid).join(',') + '）但调试端口没有响应');
    throw new Error(
      '无法连接 OneUp 的调试端口 ' + cfg.port + '（等了 ' + Math.round(waitMs / 1000) + ' 秒）：' +
        error.message + '；' + reasons.join('；'),
    );
  }
}

/** 等主界面渲染出「开始游戏」。 */
export async function waitForUi(session, cfg) {
  const state = await pollJson(
    session,
    STATE,
    (s) => s && (s.canStart || s.playing),
    cfg.uiReadyTimeoutMs,
    600,
  );
  if (!state || (!state.canStart && !state.playing)) {
    throw new Error(
      '等了 ' + String(Math.round(cfg.uiReadyTimeoutMs / 1000)) + ' 秒，主界面还没出现「开始游戏」。' +
        '当前状态：' + JSON.stringify(state),
    );
  }
  return state;
}

/** 需要时勾上协议。 */
export async function ensureAgreed(session, cfg, state) {
  if (!cfg.autoAgree) return { changed: false, reason: 'autoAgree 关闭' };
  if (state && state.agreed === true) return { changed: false, reason: '已勾选' };
  const result = await session.evaluateJson(AGREE);
  if (!result || result.ok !== true) {
    throw new Error('勾选协议失败：' + JSON.stringify(result));
  }
  const check = await session.evaluateJson(AGREE_CHECK);
  if (!check || check.agreed !== true) {
    throw new Error('勾选协议后复核仍为未勾选：' + JSON.stringify(check));
  }
  return { changed: true, already: !!result.already };
}

/** 当前区服文本是否已经是目标。 */
function serverMatches(state, cfg) {
  if (!state || typeof state.serverText !== 'string') return false;
  if (!cfg.server) return true;
  return state.serverText.includes(cfg.server);
}

/**
 * 切区服。
 *
 * 关键点：大区和服务器是两个 .ant-radio-group，必须先点大区、等服务器列表刷新，
 * 再点服务器。直接按文本全局找会命中错的那个（「华北1区」包含「华北区」）。
 */
export async function ensureServer(session, cfg, state) {
  if (!cfg.server && !cfg.zone) return { changed: false, reason: '未配置目标区服' };
  if (serverMatches(state, cfg)) {
    return { changed: false, reason: '已在目标区服', current: state.serverText };
  }

  // 打开区服弹窗。
  const open = await session.evaluateJson(
    clickScript({ selector: '[class*=btnSltServerWrapper]' }),
  );
  if (!open || open.ok !== true) {
    throw new Error('打不开区服弹窗：' + JSON.stringify(open));
  }

  // 弹窗里其实有三个单选组：「上次登录」「选择大区」「选择服务器」。
  // MODAL_ITEMS 已按分组标题把它们解析成 zones / servers，这里直接用，
  // 不要退回去按 groups 索引取 —— 有「上次登录」时索引整体后移一位。
  const modal = await pollJson(
    session,
    MODAL_ITEMS,
    (m) => m && m.ok === true && Array.isArray(m.zones) && m.zones.length > 0 && Array.isArray(m.servers),
    8000,
    300,
  );
  if (!modal || modal.ok !== true) {
    await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
    throw new Error('区服弹窗没有出现或结构不符：' + JSON.stringify(modal));
  }

  const zoneGroup = modal.zones || [];
  const zoneHit = cfg.zone
    ? zoneGroup.find((item) => item.text === cfg.zone || item.text.includes(cfg.zone))
    : zoneGroup.find((item) => item.checked);
  if (!zoneHit) {
    await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
    throw new Error(
      '大区列表里没有「' + cfg.zone + '」。可选：' + zoneGroup.map((i) => i.text).join('、'),
    );
  }

  // 已经在这个大区就不用点，省一次重排。
  if (!zoneHit.checked) {
    const zoneClick = await session.evaluateJson(
      clickScript({ selector: '.ant-radio-wrapper', text: zoneHit.text, scope: 'modal', group: 'zone' }),
    );
    if (!zoneClick || zoneClick.ok !== true) {
      await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
      throw new Error('点大区「' + zoneHit.text + '」失败：' + JSON.stringify(zoneClick));
    }
    // 等服务器列表按新大区刷新完。
    await sleep(600);
  }

  // 切大区后服务器列表会整体重排，必须重读，不能复用刚才那份。
  const afterZone = await session.evaluateJson(MODAL_ITEMS);
  const servers = (afterZone && afterZone.servers) || [];
  const serverHit = cfg.server
    ? servers.find((item) => item.text === cfg.server || item.text.includes(cfg.server))
    : servers.find((item) => item.checked);
  if (!serverHit) {
    await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
    throw new Error(
      '「' + zoneHit.text + '」下没有服务器「' + cfg.server + '」。可选：' + servers.map((i) => i.text).join('、'),
    );
  }

  if (!serverHit.checked) {
    const serverClick = await session.evaluateJson(
      clickScript({ selector: '.ant-radio-wrapper', text: serverHit.text, scope: 'modal', group: 'server' }),
    );
    if (!serverClick || serverClick.ok !== true) {
      await session.evaluateJson(CLOSE_MODAL).catch(() => undefined);
      throw new Error('点服务器「' + serverHit.text + '」失败：' + JSON.stringify(serverClick));
    }
  }

  const confirm = await session.evaluateJson(CONFIRM_MODAL);
  if (!confirm || confirm.ok !== true) {
    throw new Error('点弹窗「确定」失败：' + JSON.stringify(confirm));
  }

  // 复核主界面上的区服文本。
  const after = await pollJson(
    session,
    STATE,
    (s) => s && serverMatches(s, cfg),
    8000,
    400,
  );
  if (!serverMatches(after, cfg)) {
    throw new Error(
      '切区服后主界面显示「' + String(after && after.serverText) + '」，与目标「' + cfg.server + '」不符。',
    );
  }
  return { changed: true, zone: zoneHit.text, server: serverHit.text, now: after.serverText };
}

/** 点「开始游戏」，等 DNF.exe 出现。 */
export async function startGame(session, cfg) {
  if (await dnfRunning()) {
    return { alreadyRunning: true, clickedAt: null, waitedMs: 0 };
  }
  const click = await session.evaluateJson(
    clickScript({ selector: '[class*=mainButton]' }),
  );
  if (!click || click.ok !== true) {
    throw new Error('点「开始游戏」失败：' + JSON.stringify(click));
  }
  const clickedAt = Date.now();
  const deadline = clickedAt + cfg.launchTimeoutMs;
  while (Date.now() < deadline) {
    if (await dnfRunning()) {
      return {
        alreadyRunning: false,
        clickedAt,
        waitedMs: Date.now() - clickedAt,
        buttonText: click.text,
      };
    }
    await sleep(1000);
  }
  // 超时前再确认一次状态，把界面信息带回去，方便判断是被协议/公告挡住还是单纯慢。
  let state;
  try {
    state = await session.evaluateJson(STATE);
  } catch {
    state = null;
  }
  throw new Error(
    '点了「开始游戏」后等了 ' + String(Math.round(cfg.launchTimeoutMs / 1000)) +
      ' 秒仍没看到 DNF.exe。界面状态：' + JSON.stringify(state),
  );
}

/** 完整流程。返回 { ok, trace, session }；session 由调用方负责关闭。 */
export async function runLaunch(cfg) {
  const trace = makeTrace();
  let session = null;
  const opened = await trace.step('连接 OneUp', async () => {
    const info = await ensureSession(cfg, trace);
    session = info.session;
    return { reused: !!info.reused, browser: info.browser ?? null };
  });
  try {
    const state = await trace.step('等待主界面', async () => waitForUi(session, cfg));
    await trace.step('确认协议', async () => ensureAgreed(session, cfg, state));
    const refreshed = await session.evaluateJson(STATE);
    await trace.step('确认区服', async () => ensureServer(session, cfg, refreshed));
    const result = await trace.step('启动游戏', async () => startGame(session, cfg));
    return { ok: true, reused: opened.reused, steps: trace.steps, result };
  } finally {
    await session.close().catch(() => undefined);
  }
}