import {
  AutomationRuntime,
  PACKAGE_ORIGINS,
  TaskPackageRegistry,
  TRIGGER_SOURCES,
  validateTaskPackage,
} from '../lib/automation/index.js';
import { deepEqual, equal, ok } from './assert-lite.mjs';
import { dataManifest, makeEnabledRuntimePackage } from './automation-helpers.mjs';

export default [
  {
    name: 'AutomationRuntime 三种触发与执行门禁统一入口',
    async fn() {
      const registry = new TaskPackageRegistry();
      makeEnabledRuntimePackage(registry, dataManifest({ id: 'login-opt-in', name: '登录后', triggers: { afterLogin: true } }));
      makeEnabledRuntimePackage(registry, dataManifest({ id: 'login-default', name: '不自动登录' }));
      makeEnabledRuntimePackage(registry, dataManifest({ id: 'tool-off', name: '禁用工具', triggers: { tool: false } }));
      makeEnabledRuntimePackage(registry, dataManifest({ id: 'manual-off', name: '禁用面板', triggers: { manual: false } }));
      registry.register(validateTaskPackage(dataManifest({ id: 'disabled-skill', name: '未启用' }), { origin: PACKAGE_ORIGINS.EXPERIENCE }));
      registry.register(validateTaskPackage(dataManifest({ id: 'untrusted-data', name: '未审查' }), { enabled: true }));

      const calls = [];
      const executor = {
        id: 'fake',
        async run(pkg, ctx) {
          calls.push({ id: pkg.id, source: ctx.source, params: ctx.params, base: ctx.base, extra: ctx.extra });
          return { ok: true, result: pkg.id };
        },
      };
      const runtime = new AutomationRuntime({
        packages: registry,
        executor,
        getContext: async () => ({ base: 'ctx' }),
      });

      const loginResults = await runtime.onLogin({});
      deepEqual(loginResults.map((item) => item.packageId), ['login-opt-in']);
      equal(loginResults[0].ok, true);
      equal(loginResults[0].source, TRIGGER_SOURCES.LOGIN);
      equal(calls[0].id, 'login-opt-in');
      equal(calls[0].base, 'ctx');

      equal((await runtime.runPackage('login-default', { source: 'login' })).reason, 'not-opted-in-after-login');
      equal((await runtime.runPackage('tool-off', { source: 'tool' })).reason, 'tool-trigger-disabled');
      equal((await runtime.runPackage('manual-off', { source: 'panel' })).reason, 'manual-trigger-disabled');
      equal((await runtime.runPackage('tool-off', { source: 'panel' })).ok, true);
      equal((await runtime.runPackage('manual-off', { source: 'tool' })).ok, true);
      equal((await runtime.runPackage('disabled-skill', { source: 'tool' })).reason, 'disabled');
      equal((await runtime.runPackage('untrusted-data', { source: 'tool' })).reason, 'not-reviewed');
      equal((await runtime.runPackage('nope', { source: 'tool' })).reason, 'not-found');

      const viaTrigger = await runtime.trigger({
        source: 'tool',
        packageId: 'login-opt-in',
        params: { x: 1 },
        context: { extra: 2 },
      });
      equal(viaTrigger.ok, true);
      deepEqual(calls[calls.length - 1], {
        id: 'login-opt-in',
        source: 'tool',
        params: { x: 1 },
        base: 'ctx',
        extra: 2,
      });
      ok(Array.isArray(loginResults));
    },
  },
  {
    name: 'AutomationRuntime 登录后单个脚本失败不影响其它脚本',
    async fn() {
      const registry = new TaskPackageRegistry();
      makeEnabledRuntimePackage(registry, dataManifest({ id: 'boom', name: '会失败', triggers: { afterLogin: true } }));
      makeEnabledRuntimePackage(registry, dataManifest({ id: 'after-boom', name: '后续继续', triggers: { afterLogin: true } }));
      const calls = [];
      const runtime = new AutomationRuntime({
        packages: registry,
        executor: {
          id: 'fake',
          async run(pkg) {
            calls.push(pkg.id);
            if (pkg.id === 'boom') throw new Error('执行失败');
            return { ok: true };
          },
        },
      });
      const results = await runtime.onLogin({});
      deepEqual(results.map((item) => item.packageId), ['boom', 'after-boom']);
      equal(results[0].ok, false);
      equal(results[0].error, '执行失败');
      equal(results[1].ok, true);
      deepEqual(calls, ['boom', 'after-boom']);
    },
  },
];
