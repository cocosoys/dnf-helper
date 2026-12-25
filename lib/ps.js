// PS 原语：查进程、杀进程、带参启动。
import { spawn } from 'child_process';
import { dirname, resolve } from 'node:path';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'By'+'pass', '-Command'];
export function ps(script, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const full = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script;
    let child;
    try {
      child = spawn('power'+'shell', [...PS_ARGS, full], { windowsHide: true });
    } catch (error) {
      resolve({ stdout: '', stderr: String(error?.message ?? error), code: -1 });
    }
    let out = '';
    let err = '';
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout: out.trim(), stderr: err.trim(), code });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* 已经退了 */ }
      finish(-1);
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { err += chunk.toString('utf8'); });
    child.on('close', finish);
    child.on('error', (error) => { err += String(error?.message ?? error); finish(-1); });
  });
}
export async function listClientProcesses() {
  const script =
    "$ErrorActionPreference='SilentlyContinue'; " +
    'Get-Process client | ForEach-Object { ' +
    '  $p = $null; try { $p = $_.Path } catch {}; ' +
    '  "$($_.Id)|$p" }';
  const { stdout } = await ps(script);
  if (stdout === '') return [];
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const index = line.indexOf('|');
      return { pid: Number(line.slice(0, index)), path: line.slice(index + 1).trim() };
    })
    .filter((item) => Number.isFinite(item.pid));
}

export async function findOneUpExe() {
  const list = await listClientProcesses();
  const withPath = list.find((item) => item.path !== '');
  return withPath ? withPath.path : '';
}

export async function killClient() {
  const before = await listClientProcesses();
  if (before.length === 0) return { killed: 0, pids: [] };
  await ps('Get-Process client -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue', 15000);
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const now = await listClientProcesses();
    if (now.length === 0) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return { killed: before.length, pids: before.map((item) => item.pid) };
}

export function startClient(exe, port) {
  const resolved = resolve(exe);
  const child = spawn(resolved, ['--remote-debugging-port=' + String(port)], {
    cwd: dirname(resolved) || undefined,
    detached: true, stdio: 'ignore', windowsHide: false,
  });
  // 启动失败或提前退出时把原因留在 child 上，供 ensureSession 的报错使用。
  child.launchError = null;
  child.launchExit = null;
  child.on('error', (error) => { child.launchError = error; });
  child.on('exit', (code, signal) => { child.launchExit = { code, signal }; });
  child.unref();
  return child;
}

export async function dnfRunning() {
  const { stdout } = await ps(
    "$ErrorActionPreference='SilentlyContinue'; " +
    '$n = @(Get-Process DNF).Count; Write-Output $n',
    10000,
  );
  return Number(stdout) > 0;
}

export async function portOwner(port) {
  const { stdout } = await ps(
    "$ErrorActionPreference='SilentlyContinue'; " +
    'Get-NetTCPConnection -LocalPort ' + String(port) + ' -State Listen | ' +
    'Select-Object -First 1 -ExpandProperty OwningProcess',
    10000,
  );
  const pid = Number(stdout);
  return Number.isFinite(pid) ? pid : 0;
}
