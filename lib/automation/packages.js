// 任务包：data 包是纯数据 + 声明式硬策略；js 包属于受信代码扩展，导入后必须是用户显式标记“完全可信”。
// 包的 trust / enabled / origin 由本地决定，绝不采信分享包里的同名声明。
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TASK_PACKAGE_SCHEMA_VERSION = 1;
export const PACKAGE_TYPES = Object.freeze({ DATA: 'data', JS: 'js' });
export const PACKAGE_ORIGINS = Object.freeze({ IMPORTED: 'imported', EXPERIENCE: 'experience' });
export const TRUST_LEVELS = Object.freeze(['untrusted', 'reviewed', 'fully-trusted']);
export const TRIGGER_DEFAULTS = Object.freeze({ afterLogin: false, manual: true, tool: true });

// 插件默认只提供通用操作名；具体游戏/任务的专用操作名由调用方通过 options.allowedOps 传入。
export const DEFAULT_ALLOWED_OPS = Object.freeze([
  'wait',
  'log',
  'focus-window',
  'click',
  'key',
  'type-text',
  'assert-state',
]);

/** 这些操作即使被显式加入允许列表，也必须按高风险处理并要求人工确认。 */
export const HIGH_RISK_OPS = Object.freeze([
  'spend-currency',
  'purchase',
  'trade',
  'delete-item',
  'sell-item',
  'upgrade-equipment',
  'abandon-quest',
  'use-valuable-item',
  'open-cash-shop',
  'change-password',
]);

const MANIFEST_KEYS = new Set([
  'schemaVersion', 'id', 'name', 'version', 'description', 'author', 'type', 'entry',
  'steps', 'policy', 'triggers', 'risk', 'capabilities', 'requires', 'tags',
]);
const LOCAL_ONLY_KEYS = new Set(['trust', 'enabled', 'origin', 'approval', 'dir', 'manifestPath', 'entryPath']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertSafeJson(value, label, depth = 0) {
  if (depth > 32) throw new Error(label + ' 嵌套层级过深');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(label + ' 含非法数字');
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeJson(item, label + '[' + String(index) + ']', depth + 1));
    return;
  }
  if (!isPlainObject(value)) throw new Error(label + ' 必须是 JSON 安全值');
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error(label + ' 含被禁止的键：' + key);
    assertSafeJson(value[key], label + '.' + key, depth + 1);
  }
}

function stringArray(value, label) {
  if (!Array.isArray(value)) throw new TypeError(label + ' 必须是字符串数组');
  return value.map((item, index) => {
    if (typeof item !== 'string' || item.trim() === '') throw new TypeError(label + '[' + String(index) + '] 必须是非空字符串');
    return item.trim();
  });
}

function normalizeTriggers(input) {
  if (input === undefined) return { ...TRIGGER_DEFAULTS };
  if (!isPlainObject(input)) throw new TypeError('triggers 必须是对象');
  const allowed = new Set(['afterLogin', 'manual', 'tool']);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new Error('triggers 含未知字段：' + key);
    if (typeof input[key] !== 'boolean') throw new TypeError('triggers.' + key + ' 必须是布尔值');
  }
  return { ...TRIGGER_DEFAULTS, ...input };
}

function normalizeRisk(input) {
  if (input === undefined) input = {};
  if (!isPlainObject(input)) throw new TypeError('risk 必须是对象');
  const allowed = new Set(['level', 'highRiskActions', 'reason']);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new Error('risk 含未知字段：' + key);
  }
  const level = input.level === undefined ? 'normal' : input.level;
  if (level !== 'normal' && level !== 'high') throw new Error('risk.level 只能是 normal 或 high');
  const actions = input.highRiskActions === undefined ? [] : stringArray(input.highRiskActions, 'risk.highRiskActions');
  if (input.reason !== undefined && typeof input.reason !== 'string') throw new TypeError('risk.reason 必须是字符串');
  return { level, highRiskActions: [...new Set(actions)].sort(), reason: input.reason || '' };
}

function normalizePolicy(input, { globalAllowedOps, globalMaxSteps }) {
  if (input === undefined) input = {};
  if (!isPlainObject(input)) throw new TypeError('policy 必须是对象');
  assertSafeJson(input, 'policy');
  const allowed = new Set(['allowedOps', 'deniedOps', 'maxSteps', 'requireUserConfirm']);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new Error('policy 含未知字段：' + key);
  }
  const globalSet = new Set(globalAllowedOps);
  let effective = new Set(globalSet);
  if (input.allowedOps !== undefined) {
    const listed = stringArray(input.allowedOps, 'policy.allowedOps');
    for (const op of listed) {
      if (!globalSet.has(op)) throw new Error('policy.allowedOps 不能扩大全局白名单：' + op);
    }
    effective = new Set(listed);
  }
  if (input.deniedOps !== undefined) {
    for (const op of stringArray(input.deniedOps, 'policy.deniedOps')) effective.delete(op);
  }
  let maxSteps = globalMaxSteps;
  if (input.maxSteps !== undefined) {
    if (!Number.isInteger(input.maxSteps) || input.maxSteps <= 0) throw new TypeError('policy.maxSteps 必须是正整数');
    if (input.maxSteps > globalMaxSteps) throw new Error('policy.maxSteps 不能超过全局上限：' + String(globalMaxSteps));
    maxSteps = input.maxSteps;
  }
  const requireUserConfirm = input.requireUserConfirm === undefined ? false : input.requireUserConfirm;
  if (typeof requireUserConfirm !== 'boolean') throw new TypeError('policy.requireUserConfirm 必须是布尔值');
  return {
    policy: {
      allowedOps: [...effective].sort(),
      deniedOps: input.deniedOps === undefined ? [] : stringArray(input.deniedOps, 'policy.deniedOps'),
      maxSteps,
      requireUserConfirm,
    },
    effectiveAllowedOps: effective,
  };
}

function normalizeEntry(entry) {
  if (typeof entry !== 'string' || entry.trim() === '') throw new TypeError('js 任务包需要 entry');
  const cleaned = entry.trim().replace(/\\/g, '/');
  if (cleaned.startsWith('/') || /^[A-Za-z]:/.test(cleaned)) throw new Error('entry 必须是相对路径');
  if (cleaned.split('/').includes('..')) throw new Error('entry 不允许包含 ..');
  if (!/\.(?:mjs|cjs|js)$/i.test(cleaned)) throw new Error('entry 必须是 .js/.mjs/.cjs 文件');
  return cleaned;
}

/**
 * 校验并规范化任务包。
 * options.trust/enabled/origin 由本地调用方决定；manifest 中出现这些字段会被拒绝。
 */
export function validateTaskPackage(input, options = {}) {
  if (!isPlainObject(input)) throw new TypeError('任务包必须是对象');
  for (const key of Object.keys(input)) {
    if (LOCAL_ONLY_KEYS.has(key)) throw new Error('本地字段不能由任务包声明：' + key);
    if (!MANIFEST_KEYS.has(key)) throw new Error('任务包含未知字段：' + key);
  }
  const schemaVersion = input.schemaVersion === undefined ? TASK_PACKAGE_SCHEMA_VERSION : input.schemaVersion;
  if (schemaVersion !== TASK_PACKAGE_SCHEMA_VERSION) throw new Error('不支持的任务包 schemaVersion：' + String(schemaVersion));
  if (typeof input.id !== 'string' || !ID_PATTERN.test(input.id)) throw new Error('任务包 id 需匹配 ' + ID_PATTERN.source);
  if (typeof input.name !== 'string' || input.name.trim() === '') throw new TypeError('任务包 name 必须是非空字符串');
  if (typeof input.version !== 'string' || !VERSION_PATTERN.test(input.version)) throw new Error('任务包 version 必须是 semver（如 1.0.0）');
  const type = input.type;
  if (type !== PACKAGE_TYPES.DATA && type !== PACKAGE_TYPES.JS) throw new Error('任务包 type 必须是 data 或 js');
  if (input.description !== undefined && typeof input.description !== 'string') throw new TypeError('description 必须是字符串');
  if (input.author !== undefined && typeof input.author !== 'string') throw new TypeError('author 必须是字符串');

  const globalAllowedOps = options.allowedOps || DEFAULT_ALLOWED_OPS;
  if (!Array.isArray(globalAllowedOps) || globalAllowedOps.some((op) => typeof op !== 'string')) {
    throw new TypeError('allowedOps 必须是字符串数组');
  }
  const globalMaxSteps = options.maxSteps ?? 100;
  if (!Number.isInteger(globalMaxSteps) || globalMaxSteps <= 0) throw new TypeError('maxSteps 必须是正整数');
  const triggers = normalizeTriggers(input.triggers);
  const declaredRisk = normalizeRisk(input.risk);
  const capabilities = input.capabilities === undefined ? [] : stringArray(input.capabilities, 'capabilities');
  const requires = input.requires === undefined ? [] : stringArray(input.requires, 'requires');
  const tags = input.tags === undefined ? [] : stringArray(input.tags, 'tags');

  let entry;
  let steps;
  let policy = null;
  const highRisk = new Set(declaredRisk.highRiskActions);

  if (type === PACKAGE_TYPES.DATA) {
    if (input.entry !== undefined) throw new Error('data 任务包不允许 entry');
    const normalized = normalizePolicy(input.policy, { globalAllowedOps, globalMaxSteps });
    policy = normalized.policy;
    if (!Array.isArray(input.steps) || input.steps.length === 0) throw new Error('data 任务包需要非空 steps 数组');
    if (input.steps.length > policy.maxSteps) throw new Error('steps 数量超过 policy.maxSteps：' + String(policy.maxSteps));
    input.steps.forEach((step, index) => {
      const label = 'steps[' + String(index) + ']';
      if (!isPlainObject(step)) throw new TypeError(label + ' 必须是对象');
      assertSafeJson(step, label);
      if (typeof step.op !== 'string' || step.op.trim() === '') throw new TypeError(label + '.op 必须是非空字符串');
      if (!normalized.effectiveAllowedOps.has(step.op)) throw new Error(label + ' 使用了不允许的操作：' + step.op);
      if (HIGH_RISK_OPS.includes(step.op)) highRisk.add(step.op);
    });
    steps = JSON.parse(JSON.stringify(input.steps));
  } else {
    if (input.steps !== undefined) throw new Error('js 任务包不允许 steps');
    if (input.policy !== undefined) throw new Error('js 任务包不允许 policy；请通过信任标记与人工确认控制');
    entry = normalizeEntry(input.entry);
  }

  const riskLevel = declaredRisk.level === 'high' || highRisk.size > 0 ? 'high' : 'normal';
  const trust = options.trust ?? 'untrusted';
  if (!TRUST_LEVELS.includes(trust)) throw new Error('未知信任级别：' + String(trust));
  const origin = options.origin ?? PACKAGE_ORIGINS.IMPORTED;
  if (!Object.values(PACKAGE_ORIGINS).includes(origin)) throw new Error('未知来源：' + String(origin));
  const enabled = options.enabled === true;

  return {
    schemaVersion: TASK_PACKAGE_SCHEMA_VERSION,
    id: input.id,
    name: input.name.trim(),
    version: input.version,
    description: input.description || '',
    author: input.author || '',
    type,
    ...(type === PACKAGE_TYPES.DATA ? { steps, policy } : { entry }),
    triggers,
    risk: { level: riskLevel, highRiskActions: [...highRisk].sort(), reason: declaredRisk.reason },
    capabilities: [...new Set(capabilities)],
    requires: [...new Set(requires)],
    tags: [...new Set(tags)],
    trust,
    origin,
    enabled,
    approval: { state: 'pending', by: null, at: null },
  };
}

/** 汇总声明式与显式风险，供自动确认/人工确认判断。 */
export function collectHighRiskActions(pkg) {
  const actions = new Set((pkg && pkg.risk && Array.isArray(pkg.risk.highRiskActions)) ? pkg.risk.highRiskActions : []);
  if (pkg && pkg.type === PACKAGE_TYPES.DATA && Array.isArray(pkg.steps)) {
    for (const step of pkg.steps) {
      if (step && typeof step.op === 'string' && HIGH_RISK_OPS.includes(step.op)) actions.add(step.op);
    }
  }
  return [...actions].sort();
}

export function isHighRiskPackage(pkg) {
  return !!(pkg && ((pkg.risk && pkg.risk.level === 'high') || collectHighRiskActions(pkg).length > 0));
}

/** 执行门禁：导入的 JS 必须完全可信；经验技能只接受用户或 AI 自动确认，且高风险必须人工确认。 */
export function canExecutePackage(pkg) {
  if (!pkg || typeof pkg !== 'object') return { ok: false, reason: 'invalid-package' };
  if (pkg.enabled !== true) return { ok: false, reason: 'disabled' };
  if (pkg.origin === PACKAGE_ORIGINS.EXPERIENCE) {
    const approval = pkg.approval || {};
    if (approval.state !== 'enabled' || (approval.by !== 'ai-auto' && approval.by !== 'user')) {
      return { ok: false, reason: 'not-approved' };
    }
    if (approval.by === 'ai-auto') {
      if (isHighRiskPackage(pkg)) return { ok: false, reason: 'high-risk-needs-human' };
      if (pkg.policy && pkg.policy.requireUserConfirm === true) return { ok: false, reason: 'manual-confirm-required' };
    }
    return { ok: true };
  }
  if (pkg.origin !== PACKAGE_ORIGINS.IMPORTED) return { ok: false, reason: 'unknown-origin' };
  if (pkg.type === PACKAGE_TYPES.JS) {
    if (pkg.trust !== 'fully-trusted') return { ok: false, reason: 'js-trust-required' };
    return { ok: true };
  }
  if (pkg.trust === 'untrusted') return { ok: false, reason: 'not-reviewed' };
  return { ok: true };
}

function readJson(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error('读取任务包失败：' + file + '：' + String(error && error.message ? error.message : error));
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error('任务包 JSON 解析失败：' + file + '：' + String(error && error.message ? error.message : error));
  }
}

function sanitizeIdFromFile(file) {
  const base = basename(file, extname(file)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|[-._]+$/g, '');
  let id = base || 'task';
  if (!/^[a-z0-9]/.test(id)) id = 'js-' + id;
  return id.slice(0, 64);
}

function ensureInside(dir, target, label) {
  const rel = relative(dir, target);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(label + ' 超出任务包目录');
}

/**
 * 从路径导入任务包（只读取与校验，不执行 JS）。
 * 支持：目录（task.json / manifest.json）、manifest JSON 文件、单文件 .js/.mjs/.cjs。
 */
export function loadTaskPackage(sourcePath, options = {}) {
  if (typeof sourcePath !== 'string' || sourcePath.trim() === '') throw new TypeError('任务包路径必须是非空字符串');
  const abs = resolve(sourcePath);
  if (!existsSync(abs)) throw new Error('任务包路径不存在：' + abs);
  const stat = statSync(abs);
  const common = {
    allowedOps: options.allowedOps,
    maxSteps: options.maxSteps,
    trust: options.trust ?? 'untrusted',
    origin: PACKAGE_ORIGINS.IMPORTED,
    enabled: options.enabled === true,
  };

  if (stat.isFile()) {
    const ext = extname(abs).toLowerCase();
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      const manifest = {
        schemaVersion: TASK_PACKAGE_SCHEMA_VERSION,
        id: options.id || sanitizeIdFromFile(abs),
        name: options.name || basename(abs),
        version: options.version || '0.0.0',
        description: options.description || '',
        type: PACKAGE_TYPES.JS,
        entry: basename(abs),
        triggers: options.triggers,
        risk: options.risk,
      };
      const pkg = validateTaskPackage(manifest, common);
      return { ...pkg, dir: dirname(abs), manifestPath: null, entryPath: abs };
    }
    if (ext !== '.json') throw new Error('无法识别的任务包文件：' + abs);
  }

  let manifestPath;
  let packageDir;
  if (stat.isDirectory()) {
    packageDir = abs;
    const candidates = [join(abs, 'task.json'), join(abs, 'manifest.json')];
    manifestPath = candidates.find((candidate) => existsSync(candidate));
    if (!manifestPath) throw new Error('任务包目录缺少 task.json 或 manifest.json：' + abs);
  } else {
    manifestPath = abs;
    packageDir = dirname(abs);
  }
  const manifest = readJson(manifestPath);
  const pkg = validateTaskPackage(manifest, common);
  let entryPath = null;
  if (pkg.type === PACKAGE_TYPES.JS) {
    entryPath = resolve(packageDir, pkg.entry);
    ensureInside(packageDir, entryPath, 'entry');
    if (!existsSync(entryPath)) throw new Error('JS 任务包入口不存在：' + entryPath);
  }
  return { ...pkg, dir: packageDir, manifestPath, entryPath };
}

/** 执行 JS 任务包的前置门禁 + 动态加载；未完全可信的导入包直接拒绝。 */
export async function loadJsPackageModule(pkg, { cacheBust = true } = {}) {
  if (!pkg || pkg.type !== PACKAGE_TYPES.JS) throw new TypeError('loadJsPackageModule 只接受 js 任务包');
  if (!pkg.entryPath) throw new Error('JS 任务包缺少 entryPath');
  const gate = canExecutePackage(pkg);
  if (!gate.ok) {
    const error = new Error(
      gate.reason === 'js-trust-required'
        ? 'JS 任务包必须由用户标记为完全可信后才能执行：' + pkg.id
        : '任务包当前不能执行（' + gate.reason + '）：' + pkg.id,
    );
    error.code = gate.reason === 'js-trust-required' ? 'JS_TRUST_REQUIRED' : 'PACKAGE_NOT_EXECUTABLE';
    error.reason = gate.reason;
    throw error;
  }
  const href = pathToFileURL(pkg.entryPath).href + (cacheBust ? '?t=' + String(Date.now()) : '');
  const mod = await import(href);
  const candidate = mod.default ?? mod;
  const run = typeof candidate === 'function' ? candidate : candidate && candidate.run;
  if (typeof run !== 'function') throw new Error('JS 任务包必须导出 run 函数：' + pkg.id);
  return { run, meta: mod.meta ?? (candidate && candidate.meta) ?? null, module: mod };
}

/** 本地任务包仓库：enabled/trust 只在本机变更，分享包内容无权修改。 */
export class TaskPackageRegistry {
  #items = new Map();

  register(pkg, { replace = false } = {}) {
    if (!pkg || typeof pkg !== 'object' || typeof pkg.id !== 'string' || pkg.id === '') {
      throw new TypeError('任务包需要非空 id');
    }
    if (!replace && this.#items.has(pkg.id)) throw new Error('任务包已注册：' + pkg.id);
    this.#items.set(pkg.id, pkg);
    return pkg;
  }

  replace(pkg) { return this.register(pkg, { replace: true }); }
  get(id) { return this.#items.get(id); }
  has(id) { return this.#items.has(id); }
  remove(id) { return this.#items.delete(id); }
  list() { return [...this.#items.values()]; }
  require(id) {
    const pkg = this.#items.get(id);
    if (!pkg) throw new Error('任务包未注册：' + String(id));
    return pkg;
  }

  /** 人工标记信任级别（如导入的 JS 标记 fully-trusted）；不会自动启用。 */
  setTrust(id, trust) {
    if (!TRUST_LEVELS.includes(trust)) throw new Error('未知信任级别：' + String(trust));
    const pkg = this.require(id);
    pkg.trust = trust;
    return pkg;
  }

  /** 启用/停用；AI 自动确认仅允许经验来源，且受高风险与手动确认约束。 */
  setEnabled(id, enabled, { by = 'user' } = {}) {
    if (by !== 'user' && by !== 'ai-auto') throw new Error('approval.by 只能是 user 或 ai-auto');
    const pkg = this.require(id);
    if (by === 'ai-auto') {
      if (pkg.origin !== PACKAGE_ORIGINS.EXPERIENCE) throw new Error('自动确认只能启用经验生成的技能：' + id);
      if (pkg.policy && pkg.policy.requireUserConfirm === true) throw new Error('任务包要求人工确认：' + id);
      if (isHighRiskPackage(pkg)) throw new Error('高风险任务包必须人工确认：' + id);
    }
    pkg.enabled = enabled === true;
    pkg.approval = {
      ...(pkg.approval || {}),
      state: pkg.enabled ? 'enabled' : 'disabled',
      by,
      at: Date.now(),
    };
    return pkg;
  }

  canExecute(id) { return canExecutePackage(this.require(id)); }
}
