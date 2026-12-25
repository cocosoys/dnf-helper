// 原生依赖加载：OneUp 自带的 rpckit.node / info_assist.dll，以及调用 DLL 用的 koffi。
//
// 所有路径都从配置里的 oneupExe（.../OneUp/<版本>/client.exe）推导，不写死安装目录。
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);

/**
 * koffi 是第三方原生模块，可能装在插件自己的 node_modules，也可能随宿主一起带。
 * 这里按顺序尝试，找不到时给出可操作的提示。
 */
function koffiCandidates() {
  const list = [];
  if (process.env.DNF_HELPER_KOFFI) list.push(process.env.DNF_HELPER_KOFFI);
  list.push('koffi');
  if (process.resourcesPath) list.push(join(process.resourcesPath, 'app', 'node_modules', 'koffi'));
  const exeDir = dirname(process.execPath);
  list.push(join(exeDir, 'resources', 'app', 'node_modules', 'koffi'));
  list.push(join(exeDir, 'node_modules', 'koffi'));
  list.push(join(exeDir, '..', 'lib', 'node_modules', 'koffi'));
  return [...new Set(list)];
}

export function loadKoffi() {
  const candidates = koffiCandidates();
  for (const candidate of candidates) {
    try {
      if (candidate === 'koffi' || existsSync(candidate)) return require(candidate);
    } catch {
      // 换下一个候选
    }
  }
  throw new Error(
    '找不到 koffi（快速启动需要用 Koffi 调用 OneUp 的 info_assist.dll）。' +
      '请在插件目录执行 npm install koffi，或用环境变量 DNF_HELPER_KOFFI 指向已有的 koffi 目录。试过：' +
      candidates.join('；'),
  );
}

/** 从 client.exe 的路径推导 OneUp 版本目录、原生模块目录与游戏目录。 */
export function pathsFromOneUp(oneupExe) {
  const versionDir = dirname(oneupExe);
  const dllRoot = join(versionDir, 'resources', 'app.asar.unpacked', 'game');
  const gameDir = resolve(versionDir, '..', '..');
  return {
    versionDir,
    dllRoot,
    rpckit: join(dllRoot, 'native', 'rpckit.node'),
    infoAssist: join(dllRoot, 'info_assist.dll'),
    gameDir,
    dnfExe: join(gameDir, 'DNF.exe'),
  };
}

export function assertNativeFiles(paths) {
  for (const [label, file] of [
    ['rpckit.node', paths.rpckit],
    ['info_assist.dll', paths.infoAssist],
  ]) {
    if (!existsSync(file)) throw new Error('找不到 OneUp 的 ' + label + '：' + file + '。请确认 oneupExe 指向的是 OneUp 的 client.exe。');
  }
}

/**
 * 加载 info_assist.dll，得到与 OneUp 一致的设备标识。
 * machineCode(gameId) 按游戏 id 缓存；machineInfo() 每次重新取（timestamp 需要新鲜）。
 */
export function createDevice(oneupExe) {
  const paths = pathsFromOneUp(oneupExe);
  assertNativeFiles(paths);
  const koffi = loadKoffi();
  const dll = koffi.load(paths.infoAssist);
  const getMc = dll.func('__stdcall', 'GLauncherGetMachineCode', 'const char *', ['int64_t']);
  const getMi = dll.func('__stdcall', 'GLauncherGetMachineID', 'const char *', []);
  const cache = new Map();
  return {
    paths,
    machineCode(gameId) {
      const key = String(gameId);
      if (!cache.has(key)) {
        const num = Number(gameId);
        const arg = Number.isSafeInteger(num) ? num : BigInt(gameId);
        const code = getMc(arg);
        if (!code) throw new Error('GLauncherGetMachineCode 返回空（gameId=' + key + '）');
        cache.set(key, code);
      }
      return cache.get(key);
    },
    machineInfo() {
      const raw = getMi();
      if (!raw) throw new Error('GLauncherGetMachineID 返回空');
      let info;
      try {
        info = JSON.parse(raw);
      } catch {
        throw new Error('GLauncherGetMachineID 返回的不是 JSON');
      }
      for (const key of ['machineID', 'random', 'timestamp']) {
        if (info[key] === undefined || info[key] === null || info[key] === '') {
          throw new Error('GLauncherGetMachineID 缺少字段 ' + key);
        }
      }
      return info;
    },
  };
}
