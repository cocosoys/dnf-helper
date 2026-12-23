// CDP 客户端
//
// 为什么不用 ws 包：插件目录下 createRequire 解析不到宿主 node_modules 里的 ws，
// CDP 客户端
//
// 目标选择是这里最容易踩坑的地方：/json/list 里可能同时有
// windowType=main 的主窗口和 windowType=sub-account 的「绑定小号」窗口，
// 两者 type 都是 'page'、title 都是「client启动器」。
// 必须按 URL 里的 windowType 精确选，取 type==='page' 的第一个会拿错窗口。
import { EventEmitter } from 'events';

const HTTP_BASE = (port) => 'http://127.0.0.1:' + String(port);

/** 带超时的 fetch。CDP 的 HTTP 端点在 Electron 卡住时会一直不响应。 */
async function fetchJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + String(response.status));
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 端口上有没有活着的 CDP 端点。返回 version 对象或 undefined。 */
export async function probe(port, timeoutMs = 1500) {
  try {
    return await fetchJson(HTTP_BASE(port) + '/json/version', timeoutMs);
  } catch {
    return undefined;
  }
}

/** 列出所有 target。 */
export async function listTargets(port, timeoutMs = 3000) {
  return await fetchJson(HTTP_BASE(port) + '/json/list', timeoutMs);
}

/**
 * 找出 OneUp 主窗口。
 *
 * 判定顺序：URL 里 windowType=main → 有 webSocketDebuggerUrl 的 page。
 * 找不到就抛错并列出看到的所有 target，方便用户/模型判断是没开端口还是窗口还没出来。
 */
export async function findMainTarget(port, timeoutMs = 3000) {
  const targets = await listTargets(port, timeoutMs);
  const pages = (Array.isArray(targets) ? targets : []).filter(
    (t) => t && t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string',
  );
  const main = pages.find((t) => decodeURIComponent(t.url || '').includes('windowType=main'));
  if (main) return main;
  if (pages.length === 0) {
    throw new Error('9222 端口上没有 page 目标：OneUp 可能还没渲染出窗口。');
  }
  const seen = pages.map((t) => decodeURIComponent(t.url || '').split('?').pop() || '(无参数)').join(' | ');
  throw new Error('没有找到 windowType=main 的主窗口，看到的 target 是：' + seen);
}

/**
 * 一条 CDP 会话。
 *
 * 用法：
 *   const session = await Session.open(port);
 *   const value = await session.evaluate('document.title');
 *   await session.close();
 */
export class Session {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.events = new EventEmitter();
    this.closed = false;
    this.onMessage = (event) => this.#handle(event.data);
    this.onClose = () => this.#failAll(new Error('CDP 连接已断开'));
    ws.addEventListener('message', this.onMessage);
    ws.addEventListener('close', this.onClose);
  }

  static async open(port, options = {}) {
    const target = options.target ?? (await findMainTarget(port));
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连 CDP WebSocket 超时')), options.timeoutMs ?? 5000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('连 CDP WebSocket 失败')); }, { once: true });
    });
    const session = new Session(ws);
    session.target = target;
    return session;
  }

  #handle(raw) {
    let message;
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : raw.toString());
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const waiter = this.pending.get(message.id);
      if (waiter) {
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message || 'CDP 调用失败'));
        else waiter.resolve(message.result);
      }
      return;
    }
    if (typeof message.method === 'string') this.events.emit(message.method, message.params);
  }

  #failAll(error) {
    this.closed = true;
    for (const waiter of this.pending.values()) waiter.reject(error);
    this.pending.clear();
  }

  /** 发一条 CDP 命令。timeoutMs 必须给：窗口 hidden 后某些命令会永久挂起。 */
  send(method, params = {}, timeoutMs = 15000) {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP ' + method + ' 超时（' + String(timeoutMs) + 'ms）'));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** 在页面里求值，返回 JS 值（returnByValue）。表达式自己负责 JSON 序列化复杂结构。 */
  async evaluate(expression, timeoutMs = 15000) {
    const result = await this.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true, userGesture: true },
      timeoutMs,
    );
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails;
      const message = detail.exception?.description || detail.text || '页面求值抛错';
      throw new Error(message);
    }
    return result?.result?.value;
  }

  /** 求值并解析 JSON。页面里用 JSON.stringify 返回字符串。 */
  async evaluateJson(expression, timeoutMs = 15000) {
    const raw = await this.evaluate(expression, timeoutMs);
    if (typeof raw !== 'string') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error('页面返回的不是 JSON：' + raw.slice(0, 200));
    }
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try { this.ws.removeEventListener('message', this.onMessage); } catch { /* 已关 */ }
    try { this.ws.removeEventListener('close', this.onClose); } catch { /* 已关 */ }
    this.#failAll(new Error('CDP 会话已关闭'));
    try { this.ws.close(); } catch { /* 已关 */ }
  }
}
