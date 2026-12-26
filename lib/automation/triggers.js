// 统一触发入口：登录后 opt-in、面板手动、工具调用都走同一条 runPackage 管线。
import { TaskPackageRegistry, canExecutePackage } from './packages.js';

export const TRIGGER_SOURCES = Object.freeze({
  LOGIN: 'login',
  PANEL: 'panel',
  TOOL: 'tool',
});

function normalizeExecutor(executor) {
  if (!executor) return null;
  if (typeof executor === 'function') return { id: 'custom-executor', run: executor };
  if (typeof executor === 'object' && typeof executor.run === 'function') return executor;
  throw new TypeError('executor 需要 run 方法');
}

/** 自动化运行时：按触发源检查脚本 opt-in 与信任/启用门禁，再交给执行器。 */
export class AutomationRuntime {
  constructor({
    packages = new TaskPackageRegistry(),
    executor = null,
    getContext = null,
  } = {}) {
    if (!(packages instanceof TaskPackageRegistry)) throw new TypeError('packages 需要 TaskPackageRegistry');
    this.packages = packages;
    this.executor = normalizeExecutor(executor);
    if (getContext !== null && typeof getContext !== 'function') throw new TypeError('getContext 必须是函数');
    this.getContext = getContext;
  }

  #triggerAllowed(pkg, source) {
    const triggers = pkg.triggers || {};
    if (source === TRIGGER_SOURCES.LOGIN) {
      return triggers.afterLogin === true ? { ok: true } : { ok: false, reason: 'not-opted-in-after-login' };
    }
    if (source === TRIGGER_SOURCES.PANEL) {
      return triggers.manual !== false ? { ok: true } : { ok: false, reason: 'manual-trigger-disabled' };
    }
    if (source === TRIGGER_SOURCES.TOOL) {
      return triggers.tool !== false ? { ok: true } : { ok: false, reason: 'tool-trigger-disabled' };
    }
    return { ok: false, reason: 'unknown-trigger' };
  }

  /** 显式触发单个包；source 决定检查哪种触发许可。 */
  async runPackage(packageId, { source = TRIGGER_SOURCES.TOOL, params = undefined, context = null, signal = undefined } = {}) {
    if (!Object.values(TRIGGER_SOURCES).includes(source)) throw new Error('未知触发源：' + String(source));
    const started = Date.now();
    const pkg = this.packages.get(packageId);
    if (!pkg) {
      return { packageId, source, ok: false, skipped: true, reason: 'not-found', durationMs: Date.now() - started };
    }
    const trigger = this.#triggerAllowed(pkg, source);
    if (!trigger.ok) {
      return { packageId, source, ok: false, skipped: true, reason: trigger.reason, durationMs: Date.now() - started };
    }
    const gate = canExecutePackage(pkg);
    if (!gate.ok) {
      return { packageId, source, ok: false, skipped: true, reason: gate.reason, durationMs: Date.now() - started };
    }
    if (!this.executor) {
      return { packageId, source, ok: false, skipped: true, reason: 'executor-unavailable', durationMs: Date.now() - started };
    }
    try {
      let baseContext = {};
      if (this.getContext) {
        const supplied = await this.getContext({ source, packageId, params });
        if (supplied && typeof supplied === 'object') baseContext = supplied;
      }
      const runContext = {
        ...baseContext,
        ...(context && typeof context === 'object' ? context : {}),
        source,
        packageId,
        params,
        package: pkg,
        ...(signal ? { signal } : {}),
      };
      const output = await this.executor.run(pkg, runContext);
      const ok = output && typeof output === 'object' && 'ok' in output ? output.ok === true : true;
      return {
        packageId,
        source,
        ok,
        skipped: false,
        output,
        ...(ok ? {} : { error: output && output.error ? String(output.error) : '执行器返回失败' }),
        durationMs: Date.now() - started,
      };
    } catch (error) {
      return {
        packageId,
        source,
        ok: false,
        skipped: false,
        error: String(error && error.message ? error.message : error),
        durationMs: Date.now() - started,
      };
    }
  }

  /** 面板/工具统一入口的别名；login 未指定 packageId 时等同于 onLogin。 */
  async trigger({ source = TRIGGER_SOURCES.TOOL, packageId = null, params = undefined, context = null, signal = undefined } = {}) {
    if (source === TRIGGER_SOURCES.LOGIN && !packageId) return this.onLogin(context || {});
    if (!packageId) throw new TypeError('panel/tool 触发需要 packageId');
    return this.runPackage(packageId, { source, params, context, signal });
  }

  /** 登录后只运行显式 opt-in（triggers.afterLogin=true）的脚本，逐个隔离错误。 */
  async onLogin(context = {}) {
    const results = [];
    for (const pkg of this.packages.list()) {
      if (!pkg.triggers || pkg.triggers.afterLogin !== true) continue;
      results.push(await this.runPackage(pkg.id, { source: TRIGGER_SOURCES.LOGIN, context }));
    }
    return results;
  }
}
