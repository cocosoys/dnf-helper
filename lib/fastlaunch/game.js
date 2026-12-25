// 快速启动的运行期原语：RPC 子进程管理、DNF 启动参数、maple 地址解析。
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import dns from 'node:dns';

const SERVER_SCRIPT = fileURLToPath(new URL('./server.js', import.meta.url));
export const STATUS_FILE_NAME = 'fastlaunch-status.json';
export const LOG_FILE_NAME = 'fastlaunch.log';
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

/** 从 client.exe 路径推导的 DNF.exe 候选：优先配置里的 gameExePath，其次默认 DNF.exe。 */
export function chooseDnfExe(paths, game) {
  const configured = game && game.config && game.config.gameExePath;
  if (typeof configured === 'string' && configured.trim() !== '') {
    const full = isAbsolute(configured) ? configured : resolve(paths.gameDir, configured);
    if (existsSync(full)) return full;
  }
  if (existsSync(paths.dnfExe)) return paths.dnfExe;
  throw new Error('找不到 DNF.exe：' + paths.dnfExe + '（请确认 oneupExe 指向 OneUp 的 client.exe）');
}

/** 按 OneUp GameSdk.buildGameStartArgs 的实测结果拼 DNF 启动参数。 */
export function buildDnfArgs(session, options) {
  const { game, maple, cfg } = session;
  const gameId = game.identify.gameId;
  const gameChid = game.identify.channelId;
  const launcherChid = cfg.launcherConfig.channelId;
  const optional = Array.isArray(game.config.optionalGameStartArgs) ? game.config.optionalGameStartArgs : [];
  const optionalArgs =
    optional.length > 0 && optional[0] && typeof optional[0].args === 'string'
      ? optional[0].args.split(' ').filter((item) => item.trim() !== '')
      : [];
  const gameStartArgs = Array.isArray(game.config.gameStartArgs) ? game.config.gameStartArgs : [];
  return [
    ' ',
    ...gameStartArgs,
    '--port=' + options.port,
    '--game-id=' + gameId,
    '--game-chid=' + gameChid,
    '--launcher-chid=' + launcherChid,
    '--maple-url=' + options.mapleUrl,
    '--maple-id=' + (maple && maple.id ? maple.id : 0),
    '--sdk-login-mode=1',
    '--disable-helper=1',
    '--device-id=' + options.deviceId,
    ...optionalArgs,
  ].map((item) => String(item));
}

function tcpReachable(host, port, timeoutMs = 800) {
  return new Promise((resolvePromise) => {
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolvePromise(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.on('connect', () => finish(true));
    socket.on('error', () => finish(false));
  });
}

/** 把域名形式的服务器地址解析成 IPv4（DNF 不认域名），多个 IP 时选 TCP 可达的那个。 */
export async function resolveMapleUrl(raw) {
  const idx = raw.lastIndexOf(':');
  const host = idx > 0 ? raw.slice(0, idx) : raw;
  const port = idx > 0 ? raw.slice(idx + 1) : '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || !port) return raw;
  try {
    const list = await dns.promises.lookup(host, { family: 4, all: true });
    const ips = [...new Set(list.map((item) => item.address))];
    if (ips.length === 0) return raw;
    if (ips.length === 1) return ips[0] + ':' + port;
    for (const ip of ips) {
      if (await tcpReachable(ip, Number(port), 800)) return ip + ':' + port;
    }
    return ips[0] + ':' + port;
  } catch {
    return raw;
  }
}

export function readStatus(work) {
  try {
    const text = readFileSync(join(work, STATUS_FILE_NAME), 'utf8');
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export function readLogTail(work, max = 3000) {
  try {
    return readFileSync(join(work, LOG_FILE_NAME), 'utf8').slice(-max);
  } catch {
    return '';
  }
}

async function pollStatus(work, accept, timeoutMs, intervalMs = 300) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const state = readStatus(work);
    if (state) {
      last = state;
      if (accept(state)) return state;
    }
    await sleep(intervalMs);
  }
  return last;
}

/** 起 RPC 子进程（detached），会话经 stdin 传入内存，等它就绪后返回端口与 PID。 */
export async function startRpcServer(work, session, oneupExe, timeoutMs = 15000) {
  mkdirSync(work, { recursive: true });
  const statusFile = join(work, STATUS_FILE_NAME);
  const logFile = join(work, LOG_FILE_NAME);
  try { unlinkSync(statusFile); } catch { /* 不存在 */ }
  const logFd = openSync(logFile, 'w');
  let child;
  try {
    child = spawn(process.execPath, [SERVER_SCRIPT, statusFile], {
      cwd: work,
      detached: true,
      stdio: ['pipe', logFd, logFd],
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
  } finally {
    closeSync(logFd);
  }
  if (!child.pid) throw new Error('拉起 RPC 子进程失败（没有 PID）');
  child.on('error', () => { /* 启动失败的细节会进日志/状态 */ });
  child.stdin.on('error', () => { /* 子进程提前退出时忽略 EPIPE */ });
  child.stdin.end(JSON.stringify({ session, oneupExe }));
  child.unref();

  const state = await pollStatus(
    work,
    (item) => item.pid === child.pid && item.port && item.phase === 'ready',
    timeoutMs,
    250,
  );
  if (!state || state.pid !== child.pid || !state.port || state.phase !== 'ready') {
    try { child.kill(); } catch { /* 已退出 */ }
    const detail = state && state.error ? state.error : timeoutMs / 1000 + ' 秒内没有就绪';
    throw new Error('RPC 子进程启动失败：' + detail + '\n日志尾部：\n' + readLogTail(work));
  }
  return { child, pid: child.pid, port: state.port, statusFile, logFile };
}

/** 拉起 DNF（detached，独立窗口）。 */
export function startDnfGame(dnfExe, args, cwd) {
  const child = spawn(dnfExe, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
  let spawnError = null;
  child.on('error', (error) => { spawnError = error; });
  child.unref();
  if (!child.pid) throw new Error('拉起 DNF 失败：' + (spawnError ? spawnError.message : '没有 PID'));
  return child;
}

/** 等 RPC 子进程收到 DNF 的 MSDK 登录结果事件（eventCode=23）。 */
export async function waitForLoginResult(work, rpcPid, timeoutMs) {
  return pollStatus(
    work,
    (item) => item.pid === rpcPid && ((item.loginCode !== null && item.loginCode !== undefined) || item.phase === 'error'),
    timeoutMs,
    400,
  );
}
