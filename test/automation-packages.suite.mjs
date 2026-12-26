import {
  DEFAULT_ALLOWED_OPS,
  HIGH_RISK_OPS,
  PACKAGE_ORIGINS,
  PACKAGE_TYPES,
  TaskPackageRegistry,
  canExecutePackage,
  loadJsPackageModule,
  loadTaskPackage,
  validateTaskPackage,
} from '../lib/automation/index.js';
import { deepEqual, equal, ok, throws } from './assert-lite.mjs';
import { dataManifest, jsManifest } from './automation-helpers.mjs';
import { joinPath, makeTempDir, removeDir, writeText } from './fs-lite.mjs';

export default [
  {
    name: '任务包校验：本地字段不可声明，未知操作与非法入口被拒绝',
    fn() {
      throws(() => validateTaskPackage(dataManifest({ trust: 'fully-trusted' })), '本地字段不能由任务包声明：trust');
      throws(() => validateTaskPackage(dataManifest({ enabled: true })), '本地字段不能由任务包声明：enabled');
      throws(() => validateTaskPackage(dataManifest({ steps: [{ op: 'fly' }] })), '不允许的操作：fly');
      throws(() => validateTaskPackage(jsManifest({ steps: [{ op: 'wait' }] })), 'js 任务包不允许 steps');
      throws(() => validateTaskPackage(jsManifest({ entry: '../outside.mjs' })), 'entry 不允许包含');
      throws(() => validateTaskPackage(dataManifest({ version: '1.0' })), 'semver');
    },
  },
  {
    name: '导入包门禁：未审查 data 不可执行，JS 必须完全可信',
    fn() {
      const untrusted = validateTaskPackage(dataManifest(), { trust: 'untrusted', enabled: true });
      equal(canExecutePackage(untrusted).reason, 'not-reviewed');
      const reviewed = validateTaskPackage(dataManifest(), { trust: 'reviewed', enabled: true });
      equal(canExecutePackage(reviewed).ok, true);
      const untrustedJs = validateTaskPackage(jsManifest(), { trust: 'untrusted', enabled: true });
      equal(canExecutePackage(untrustedJs).reason, 'js-trust-required');
      const trustedJs = validateTaskPackage(jsManifest(), { trust: 'fully-trusted', enabled: true });
      equal(canExecutePackage(trustedJs).ok, true);
      const disabled = validateTaskPackage(dataManifest(), { trust: 'reviewed', enabled: false });
      equal(canExecutePackage(disabled).reason, 'disabled');
    },
  },
  {
    name: '经验技能：AI 自动确认不能启用高风险或要求人工确认的包',
    fn() {
      ok(HIGH_RISK_OPS.includes('purchase'));
      const allowedOps = [...DEFAULT_ALLOWED_OPS, 'purchase'];
      const high = validateTaskPackage(dataManifest({ id: 'exp-high', steps: [{ op: 'purchase', item: 'x' }] }), {
        origin: PACKAGE_ORIGINS.EXPERIENCE,
        allowedOps,
      });
      equal(high.risk.level, 'high');
      deepEqual(high.risk.highRiskActions, ['purchase']);
      equal(canExecutePackage({ ...high, enabled: true, approval: { state: 'enabled', by: 'ai-auto', at: 1 } }).reason, 'high-risk-needs-human');
      equal(canExecutePackage({ ...high, enabled: true, approval: { state: 'enabled', by: 'user', at: 1 } }).ok, true);
      const manual = validateTaskPackage(dataManifest({ id: 'exp-manual', policy: { requireUserConfirm: true } }), {
        origin: PACKAGE_ORIGINS.EXPERIENCE,
      });
      equal(canExecutePackage({ ...manual, enabled: true, approval: { state: 'enabled', by: 'ai-auto', at: 1 } }).reason, 'manual-confirm-required');
      equal(canExecutePackage({ ...manual, enabled: true, approval: { state: 'enabled', by: 'user', at: 1 } }).ok, true);
    },
  },
  {
    name: 'TaskPackageRegistry：AI 自动确认只能启用经验包',
    fn() {
      const registry = new TaskPackageRegistry();
      const imported = validateTaskPackage(dataManifest({ id: 'imported-data' }), { trust: 'reviewed', enabled: false });
      registry.register(imported);
      throws(() => registry.setEnabled('imported-data', true, { by: 'ai-auto' }), '自动确认只能启用经验生成的技能');
      equal(imported.enabled, false);
      const experience = validateTaskPackage(dataManifest({ id: 'experience-data' }), { origin: PACKAGE_ORIGINS.EXPERIENCE });
      registry.register(experience);
      const enabledPkg = registry.setEnabled('experience-data', true, { by: 'ai-auto' });
      equal(enabledPkg.enabled, true);
      equal(enabledPkg.approval.by, 'ai-auto');
      equal(canExecutePackage(enabledPkg).ok, true);
    },
  },
  {
    name: 'loadTaskPackage 读取 JS 包但不执行；未受信/未启用拒绝加载',
    async fn() {
      const dir = makeTempDir('dnf-helper-auto-');
      try {
        const file = joinPath(dir, 'sample.mjs');
        const source = [
          'export const meta = { ok: true };',
          'export async function run(ctx) { return { ok: true, params: ctx.params }; }',
        ].join('\n');
        writeText(file, source);
        const pkg = loadTaskPackage(file);
        equal(pkg.id, 'sample');
        equal(pkg.type, PACKAGE_TYPES.JS);
        equal(pkg.origin, PACKAGE_ORIGINS.IMPORTED);
        equal(pkg.trust, 'untrusted');
        equal(pkg.enabled, false);

        const untrustedError = await loadJsPackageModule({ ...pkg, enabled: true }).then(() => null, (error) => error);
        ok(untrustedError, '未受信 JS 应被拒绝');
        equal(untrustedError.code, 'JS_TRUST_REQUIRED');
        const disabledError = await loadJsPackageModule(pkg).then(() => null, (error) => error);
        ok(disabledError, '未启用 JS 应被拒绝');
        equal(disabledError.code, 'PACKAGE_NOT_EXECUTABLE');

        const registry = new TaskPackageRegistry();
        registry.register(pkg);
        registry.setTrust(pkg.id, 'fully-trusted');
        const stillDisabled = await loadJsPackageModule(pkg).then(() => null, (error) => error);
        ok(stillDisabled, '仅标记可信但未启用时仍应拒绝');
        equal(stillDisabled.code, 'PACKAGE_NOT_EXECUTABLE');
        registry.setEnabled(pkg.id, true, { by: 'user' });
        const mod = await loadJsPackageModule(pkg);
        equal(typeof mod.run, 'function');
        deepEqual(mod.meta, { ok: true });
        deepEqual(await mod.run({ params: { a: 1 } }), { ok: true, params: { a: 1 } });
      } finally {
        removeDir(dir);
      }
    },
  },
];
