// 快速启动的 RPC 子进程：不启动 OneUp，只用 rpckit.node 扮演 launcher_ui。
//
// 用法：node server.js <status-file>，stdin 传入 JSON：{ session, oneupExe }。
// 会话只在本进程内存中使用，不写盘、不打印；status 文件只放端口、PID 与登录结果码。
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  RPC_MASTER_NAME,
  CMD_LOGIN_STR,
  CMD_CHECK_UPGRADE,
  CMD_LAUNCHER_EVENT_NOTIFY,
  CMD_GAME_EVENT_NOTIFY,
  EVENT_MSDK_LOGIN_RESULT,
  decodeFields,
  decodeRpcFrame,
  encodeRpcFrame,
  encodeLoginStrRsp,
  encodeCheckUpgradeRsp,
} from './protocol.js';
import { pathsFromOneUp, createDevice } from './native.js';
import { fetchGameLoginData } from './ticket.js';

const require = createRequire(import.meta.url);
const CTRL_IMD_RSP_DYN_REQ = 1048577; // KitCtrlCode.ImdRsp | KitCtrlCode.DynReq
const statusFile = process.argv[2];

function log(line) {
  // 只记录不含凭据的内容；父进程把这个进程的 stdout 重定向到 fastlaunch.log。
  console.log(new Date().toISOString() + ' ' + line);
}

const state = {
  pid: process.pid,
  phase: 'starting',
  port: null,
  startedAt: Date.now(),
  updatedAt: Date.now(),
  loginCode: null,
  error: null,
};

function writeStatus(patch) {
  Object.assign(state, patch || {}, { updatedAt: Date.now() });
  if (!statusFile) return;
  try {
    writeFileSync(statusFile, JSON.stringify(state));
  } catch (error) {
    log('[server] 写状态文件失败：' + String(error && error.message ? error.message : error));
  }
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', (chunk) => chunks.push(chunk));
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    process.stdin.on('error', reject);
  });
}

function describeError(error) {
  return String(error && error.stack ? error.stack : error);
}

async function main() {
  writeStatus({ phase: 'starting' });
  const payload = await readStdin();
  const session = payload && payload.session;
  const oneupExe = payload && payload.oneupExe;
  if (!session || !oneupExe) throw new Error('stdin 缺少 session 或 oneupExe');
  const paths = pathsFromOneUp(oneupExe);
  const device = createDevice(oneupExe);
  const gameId = session.game && session.game.identify && session.game.identify.gameId;
  if (gameId === undefined || gameId === null) throw new Error('会话里没有 gameId');

  const lib = require(paths.rpckit);
  lib.setLogFn((s) => log('[rpc_kit] ' + s));
  lib.initChannel();
  log('[server] rpc_kit version ' + lib.version());
  lib.setGlobalCtrlCode(0);
  const rc = lib.startRpcServer(0, RPC_MASTER_NAME, true);
  const port = lib.getRpcServerPort();
  if (!port) throw new Error('startRpcServer 没有返回端口（rc=' + rc + '）');
  log('[server] startRpcServer rc=' + rc + ' port=' + port + ' pid=' + process.pid);

  function sendRsp(worker, cmd, payloadBuf) {
    const frame = encodeRpcFrame(cmd, payloadBuf, 1, 0);
    log('[rsp] -> ' + worker + ' cmd=' + cmd + ' payloadLen=' + payloadBuf.length);
    try {
      lib.routeToAsync(worker, frame, RPC_MASTER_NAME, 10000, 0, CTRL_IMD_RSP_DYN_REQ);
    } catch (error) {
      log('[rsp] routeToAsync 失败：' + describeError(error));
    }
  }

  function handleRequest(from, frame) {
    const { cmd, payload } = frame;

    if (cmd === CMD_GAME_EVENT_NOTIFY) {
      const f = decodeFields(payload);
      const eventCode = f[3] !== undefined ? Number(f[3]) : -1;
      if (eventCode === EVENT_MSDK_LOGIN_RESULT) {
        const msg = f[4] ? f[4].toString('utf8') : '';
        let code = -999;
        try {
          const parsed = JSON.parse(msg);
          if (parsed && typeof parsed.ret === 'number') code = parsed.ret;
        } catch {
          code = -999;
        }
        log('[event] game eventCode=' + eventCode + ' ret=' + code);
        writeStatus({ phase: 'login', loginCode: code });
        return;
      }
      log('[event] game eventCode=' + eventCode);
      return;
    }

    if (cmd === CMD_LAUNCHER_EVENT_NOTIFY) {
      const f = decodeFields(payload);
      const eventCode = f[3] !== undefined ? Number(f[3]) : -1;
      log('[event] launcher eventCode=' + eventCode);
      return;
    }

    if (cmd === CMD_CHECK_UPGRADE) {
      const f = decodeFields(payload);
      const sequence = f[1] !== undefined ? Number(f[1]) : 0;
      log('[cmd] CheckGameUpgradeReq sequence=' + sequence);
      sendRsp(from, CMD_CHECK_UPGRADE, encodeCheckUpgradeRsp(sequence, 0, 0));
      return;
    }

    if (cmd === CMD_LOGIN_STR) {
      const f = decodeFields(payload);
      const sequence = f[1] !== undefined ? Number(f[1]) : 0;
      const reqGameId = f[2] !== undefined ? Number(f[2]) : 0;
      log('[cmd] GetGameAccountLoginStrReq sequence=' + sequence + ' gameId=' + reqGameId);
      fetchGameLoginData(session, device, { timeoutMs: 10000 })
        .then((result) => {
          log(
            '[ticket] fetch ok=' + result.ok + ' ret=' + result.ret + ' http=' + result.httpStatus +
              ' ms=' + result.ms + ' ticketLen=' + result.ticketLen,
          );
          if (result.ok) {
            sendRsp(from, CMD_LOGIN_STR, encodeLoginStrRsp(sequence, 2, result.ticket));
          } else {
            sendRsp(from, CMD_LOGIN_STR, encodeLoginStrRsp(sequence, 1, ''));
          }
        })
        .catch((error) => {
          log('[ticket] fetch 失败：' + describeError(error));
          sendRsp(from, CMD_LOGIN_STR, encodeLoginStrRsp(sequence, 1, ''));
        });
      return;
    }

    log('[cmd] unhandled cmd=' + cmd + ' payloadLen=' + payload.length);
  }

  lib.registerCallbacks(
    (from, to, buf) => {
      try {
        const frame = decodeRpcFrame(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
        if (!frame) return Buffer.alloc(0);
        log('[rpc] req from=' + from + ' to=' + to + ' type=' + frame.type + ' seq=' + frame.seq + ' cmd=' + frame.cmd + ' payloadLen=' + frame.payload.length);
        handleRequest(String(from), frame);
      } catch (error) {
        log('[rpc] handler 失败：' + describeError(error));
      }
      return Buffer.alloc(0);
    },
    (code, info) => {
      log('[conn] code=' + code + ' info=' + info);
    },
    (code, to, buf, from) => {
      log('[async-rsp] code=' + code + ' to=' + to + ' from=' + from + ' bufLen=' + (buf ? buf.length : 0));
    },
  );

  writeStatus({ phase: 'ready', port });
  log('[server] ready');
}

main().catch((error) => {
  log('[server] FATAL: ' + describeError(error));
  writeStatus({ phase: 'error', error: String(error && error.message ? error.message : error) });
  process.exitCode = 1;
  // 让事件循环尽快退出（RPC 还没启动成功时没有其他句柄）。
  setTimeout(() => process.exit(1), 200);
});
