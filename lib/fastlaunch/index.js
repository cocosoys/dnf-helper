// 快速启动流程编排：OneUp 只用来取登录态并保持运行，由插件拉起自己的 RPC 子进程与 DNF。
import { ensureAgreed, ensureServer, ensureSession, waitForUi } from '../launch.js';
import { STATE } from '../page.js';
import { dnfRunning, findOneUpExe } from '../ps.js';
import { assertNativeFiles, createDevice, pathsFromOneUp } from './native.js';
import { fetchGameLoginData } from './ticket.js';
import { collectSession, waitForLogin } from './session.js';
import {
  buildDnfArgs,
  chooseDnfExe,
  readLogTail,
  resolveMapleUrl,
  startDnfGame,
  startRpcServer,
  waitForLoginResult,
} from './game.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** 脱敏摘要：只保留判断流程需要的字段，绝不包含登录凭据。 */
function summarizeSession(data) {
  const loginInfo = (data && data.loginState && data.loginState.loginInfo) || {};
  const game = (data && data.game) || {};
  const identify = game.identify || {};
  const maple = (data && data.maple) || {};
  const cfg = (data && data.cfg) || {};
  return {
    isLogin: !!(data && data.loginState && data.loginState.isLogin),
    channel: loginInfo.channel || null,
    accountType: loginInfo.accountType ?? null,
    openidLen: typeof loginInfo.openid === 'string' ? loginInfo.openid.length : 0,
    launcherJWTLen: typeof loginInfo.launcherJWT === 'string' ? loginInfo.launcherJWT.length : 0,
    gameId: identify.gameId ?? null,
    gameChannelId: identify.channelId ?? null,
    launcherChannelId: (cfg.launcherConfig && cfg.launcherConfig.channelId) ?? null,
    mapleId: maple.id ?? null,
    mapleName: maple.name || null,
    isCollection: !!cfg.isCollection,
  };
}

async function resolveOneUpExe(cfg) {
  for (let i = 0; i < 10; i += 1) {
    let found = '';
    try {
      found = await findOneUpExe();
    } catch {
      found = '';
    }
    if (found) return found;
    if (cfg.oneupExe) return cfg.oneupExe;
    await sleep(300);
  }
  throw new Error('找不到 OneUp 的 client.exe。请确认 OneUp 正在运行，或在配置里填写 oneupExe（client.exe 的完整路径）。');
}

/** 快速启动：返回与 runLaunch 相同的 { ok, reused, steps, result }。 */
export async function runFastLaunch(work, cfg) {
  const trace = makeTrace();
  if (await dnfRunning()) {
    trace.steps.push({ name: 'DNF 已在运行', ok: true, atMs: 0, detail: { alreadyRunning: true } });
    return { ok: true, reused: true, steps: trace.steps, result: { alreadyRunning: true } };
  }

  let session = null;
  const opened = await trace.step('连接 OneUp', async () => {
    const result = await ensureSession(cfg, trace);
    session = result.session;
    return { reused: !!result.reused, browser: result.browser ?? null };
  });
  let data = null;
  let exe = '';
  let native = null;

  try {
    exe = await trace.step('定位 OneUp 安装', async () => resolveOneUpExe(cfg));
    const uiState = await trace.step('等待主界面', async () => waitForUi(session, cfg));
    await trace.step('确认协议', async () => ensureAgreed(session, cfg, uiState));
    const refreshed = await session.evaluateJson(STATE);
    await trace.step('确认区服', async () => ensureServer(session, cfg, refreshed));
    await trace.step('确认登录态', async () => waitForLogin(session, 15000));
    await trace.step('读取登录态', async () => {
      data = await collectSession(session);
      return summarizeSession(data);
    });

    await trace.step('加载原生组件', async () => {
      const paths = pathsFromOneUp(exe);
      assertNativeFiles(paths);
      const dnfExe = chooseDnfExe(paths, data.game);
      const device = createDevice(exe);
      const gameId = data.game.identify.gameId;
      device.machineCode(gameId);
      device.machineInfo();
      native = { paths, dnfExe, device, gameId };
      return { gameDir: paths.gameDir, dnfExe, gameId };
    });

    await trace.step('预检票据接口', async () => {
      const result = await fetchGameLoginData(data, native.device, { timeoutMs: 10000 });
      if (!result.ok) {
        throw new Error(
          '票据接口预检失败：http=' + result.httpStatus + ' ret=' + result.ret +
            ' msg=' + result.msg + ' ticketLen=' + result.ticketLen,
        );
      }
      return { ok: true, ret: result.ret, httpStatus: result.httpStatus, ticketLen: result.ticketLen };
    });
  } finally {
    await session.close().catch(() => undefined);
  }

  // OneUp 保持运行即可：DNF 通过 --port 连到我们自己的 RPC 服务，与 OneUp 的 RPC 服务互不冲突。
  const started = await trace.step('启动 RPC 服务', async () => {
    const info = await startRpcServer(work, data, exe);
    return { pid: info.pid, port: info.port };
  });

  const maple = data.maple;
  const mapleUrlRaw = maple && maple.url ? maple.url : '1';
  const mapleUrl = mapleUrlRaw === '1' ? '1' : await resolveMapleUrl(mapleUrlRaw);
  const args = buildDnfArgs(data, {
    port: started.port,
    mapleUrl,
    deviceId: native.device.machineCode(native.gameId),
  });

  const dnf = await trace.step('拉起 DNF', async () => {
    const child = startDnfGame(native.dnfExe, args, native.paths.gameDir);
    return { pid: child.pid };
  });

  const result = await trace.step('等待 DNF 登录结果', async () => {
    const finalState = await waitForLoginResult(work, started.pid, cfg.launchTimeoutMs);
    if (!finalState) throw new Error('等待 DNF 登录结果超时：状态文件不可读');
    if (finalState.phase === 'error') throw new Error('RPC 子进程出错：' + finalState.error);
    if (finalState.loginCode === null || finalState.loginCode === undefined) {
      throw new Error(
        '等了 ' + String(Math.round(cfg.launchTimeoutMs / 1000)) + ' 秒没有收到 DNF 登录结果（RPC 日志尾部）：\n' +
          readLogTail(work),
      );
    }
    if (finalState.loginCode !== 0) {
      throw new Error('DNF 登录失败：MSDK 返回 ret=' + finalState.loginCode + '（RPC 日志尾部）：\n' + readLogTail(work));
    }
    return {
      dnfPid: dnf.pid,
      rpcPid: started.pid,
      rpcPort: started.port,
      loginResultFound: true,
      loginCode: finalState.loginCode,
      gameId: native.gameId,
      gameChannelId: data.game.identify.channelId,
      launcherChannelId: data.cfg.launcherConfig.channelId,
      mapleUrl,
    };
  });

  return { ok: true, reused: opened.reused, steps: trace.steps, result };
}
