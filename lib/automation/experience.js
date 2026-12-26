// 经验技能管线：轨迹 -> AI 生成草稿 -> 本地自动重放 -> AI 安全审查 -> 自动确认或等待用户确认。
// 自动确认只适用于 origin=experience 的技能；导入的 JS 包永远走人工信任与启用。
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import {
  DEFAULT_ALLOWED_OPS,
  PACKAGE_ORIGINS,
  PACKAGE_TYPES,
  TaskPackageRegistry,
  isHighRiskPackage,
  validateTaskPackage,
} from './packages.js';
import { parseModelJson } from './model-provider.js';

export const DEFAULT_REVIEW_MIN_CONFIDENCE = 0.8;
export const DEFAULT_AUTO_CONFIRM = false;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function extractDraft(raw) {
  if (!isPlainObject(raw)) throw new TypeError('技能草稿必须是对象');
  if (isPlainObject(raw.manifest)) {
    const files = raw.files === undefined ? {} : raw.files;
    if (!isPlainObject(files)) throw new TypeError('技能草稿 files 必须是对象');
    return { manifest: raw.manifest, files };
  }
  return { manifest: raw, files: {} };
}

function truncateJson(value, max = 40000) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = String(value);
  }
  return text.length > max ? text.slice(0, max) + '…' : text;
}

function normalizeReview(input) {
  if (!isPlainObject(input)) throw new TypeError('审查结果必须是对象');
  const verdict = input.verdict === 'safe' || input.verdict === 'unsafe' ? input.verdict : 'needs-human';
  const confidence = Number.isFinite(input.confidence) ? Math.max(0, Math.min(1, input.confidence)) : 0;
  const highRiskActions = Array.isArray(input.highRiskActions)
    ? [...new Set(input.highRiskActions.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()))]
    : [];
  const reasons = Array.isArray(input.reasons)
    ? input.reasons.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : [];
  return { verdict, confidence, highRiskActions, reasons };
}

const DRAFT_PROMPT = [
  '你是自动化技能生成器。根据用户提供的操作轨迹与上下文，生成一个可复用的任务包草稿。',
  '只输出 JSON 对象，格式为 {"manifest": 任务包, "files": {"入口相对路径": "源码"}}（data 包可省略 files）。',
  'manifest 必须包含：schemaVersion=1、id（小写字母数字点横线下划线）、name、version（semver）、type（data 或 js）。',
  'data 包使用 steps 数组，每个步骤形如 {"op":"op-name", ...参数}；可用 ops：' + DEFAULT_ALLOWED_OPS.join(', ') + '。',
  'js 包使用 entry 指向相对 js 文件，并在 files 中提供该入口源码，导出 async function run(ctx) 或 export const run。',
  '不要在 manifest 里写 trust、enabled、origin、approval；这些由本地策略决定。',
  '高风险操作（' + ['spend-currency', 'purchase', 'trade', 'delete-item', 'upgrade-equipment'].join(', ') + ' 等）要显式写进 risk.highRiskActions。',
  '只生成与轨迹目标一致、最小必要的步骤；不要编造轨迹里没有的信息。',
].join('\n');

const REVIEW_PROMPT = [
  '你是自动化技能安全审查员。请审查这个经验生成的技能：是否只做轨迹要求的事、是否包含高风险动作、是否能安全重放。',
  '只输出 JSON 对象：{"verdict":"safe"|"needs-human"|"unsafe","confidence":0到1,"highRiskActions":[],"reasons":[]}。',
  '任何涉及花费货币、购买、交易、删除物品、出售物品、升级装备、放弃任务、使用贵重物品或改密码的动作都属于高风险。',
  '不确定时给 needs-human，不要给 safe。',
].join('\n');

export class ExperiencePipeline {
  constructor({
    modelProvider = null,
    draftGenerator = null,
    replay = null,
    reviewer = null,
    registry = new TaskPackageRegistry(),
    autoConfirm = DEFAULT_AUTO_CONFIRM,
    minReviewConfidence = DEFAULT_REVIEW_MIN_CONFIDENCE,
    allowedOps = DEFAULT_ALLOWED_OPS,
    maxSteps = 100,
    storageDir = '',
    modelOptions = {},
    now = Date.now,
  } = {}) {
    if (!(registry instanceof TaskPackageRegistry)) throw new TypeError('registry 需要 TaskPackageRegistry');
    if (draftGenerator && typeof draftGenerator !== 'function') throw new TypeError('draftGenerator 必须是函数');
    if (replay && typeof replay !== 'function') throw new TypeError('replay 必须是函数');
    if (reviewer && typeof reviewer !== 'function') throw new TypeError('reviewer 必须是函数');
    if (!draftGenerator && !modelProvider) throw new Error('ExperiencePipeline 需要 modelProvider 或 draftGenerator');
    if (!(minReviewConfidence >= 0 && minReviewConfidence <= 1)) throw new RangeError('minReviewConfidence 必须在 0..1');
    this.modelProvider = modelProvider;
    this.draftGenerator = draftGenerator;
    this.replay = replay;
    this.reviewer = reviewer;
    this.registry = registry;
    this.autoConfirm = autoConfirm === true;
    this.minReviewConfidence = minReviewConfidence;
    this.allowedOps = allowedOps;
    this.maxSteps = maxSteps;
    this.storageDir = storageDir;
    this.modelOptions = { ...modelOptions };
    this.now = now;
  }

  async #callModelJson(system, user, context = {}) {
    if (!this.modelProvider) throw new Error('缺少 modelProvider');
    const response = await this.modelProvider.complete({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      responseFormat: 'json',
      temperature: 0.2,
      ...this.modelOptions,
      ...(context.signal ? { signal: context.signal } : {}),
    });
    if (response && response.json !== undefined) return response.json;
    if (response && typeof response.text === 'string') return parseModelJson(response.text);
    throw new Error('模型没有返回可解析的 JSON');
  }

  async #generateDraft(trace, context) {
    if (this.draftGenerator) return this.draftGenerator(trace, context);
    const user = truncateJson({ trace, context: context && context.summary ? context.summary : undefined });
    return this.#callModelJson(DRAFT_PROMPT, user, context);
  }

  #materialize(raw) {
    const { manifest, files } = extractDraft(raw);
    const id = manifest && manifest.id;
    if (typeof id === 'string' && this.registry.has(id)) throw new Error('任务包 id 已存在：' + id);
    const pkg = validateTaskPackage(manifest, {
      origin: PACKAGE_ORIGINS.EXPERIENCE,
      trust: 'untrusted',
      enabled: false,
      allowedOps: this.allowedOps,
      maxSteps: this.maxSteps,
    });
    if (pkg.type !== PACKAGE_TYPES.JS) {
      if (Object.keys(files).length > 0) throw new Error('data 经验技能不应包含 files');
      return { pkg, code: null };
    }
    const code = files[pkg.entry];
    if (typeof code !== 'string' || code.trim() === '') {
      throw new Error('JS 经验技能需要在 files["' + pkg.entry + '"] 提供入口源码');
    }
    const extra = Object.keys(files).filter((key) => key !== pkg.entry);
    if (extra.length > 0) throw new Error('首期 JS 经验技能只支持单一入口文件，多余：' + extra.join(', '));
    if (!this.storageDir) throw new Error('生成 JS 经验技能需要配置 storageDir');
    const dir = resolve(this.storageDir, pkg.id);
    const entryPath = resolve(dir, pkg.entry);
    const rel = relative(dir, entryPath);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('JS 经验技能入口超出技能目录');
    mkdirSync(dir, { recursive: true });
    writeFileSync(entryPath, code, 'utf8');
    return { pkg: { ...pkg, dir, entryPath }, code };
  }

  async #review(pkg, info) {
    if (this.reviewer) {
      const raw = await this.reviewer(pkg, info);
      if (typeof raw === 'string') return normalizeReview(parseModelJson(raw));
      if (raw && raw.json && raw.verdict === undefined) return normalizeReview(raw.json);
      return normalizeReview(raw);
    }
    if (!this.modelProvider) return null;
    const user = truncateJson({
      manifest: {
        schemaVersion: pkg.schemaVersion,
        id: pkg.id,
        name: pkg.name,
        version: pkg.version,
        type: pkg.type,
        steps: pkg.steps,
        entry: pkg.entry,
        policy: pkg.policy,
        risk: pkg.risk,
        triggers: pkg.triggers,
      },
      code: info.code || undefined,
      trace: info.trace,
      replay: info.replay,
    }, 60000);
    return normalizeReview(await this.#callModelJson(REVIEW_PROMPT, user, info.context || {}));
  }

  /** 处理一条轨迹；返回结构化结果，是否启用由自动确认开关与安全门禁决定。 */
  async processTrace(trace, context = {}) {
    const rawDraft = await this.#generateDraft(trace, context);
    const { pkg, code } = this.#materialize(rawDraft);
    this.registry.register(pkg);
    const baseApproval = { ...pkg.approval };

    if (typeof this.replay !== 'function') {
      pkg.approval = { ...baseApproval, replay: { ok: false, error: '未配置 replay' } };
      this.registry.replace(pkg);
      return { ok: true, packageId: pkg.id, decision: 'replay-unavailable', autoConfirmed: false, package: pkg };
    }

    let replay;
    try {
      const rawReplay = await this.replay(pkg, { trace, context });
      replay = rawReplay === true
        ? { ok: true }
        : (rawReplay && typeof rawReplay === 'object' ? { ...rawReplay, ok: rawReplay.ok === true } : { ok: false, error: 'replay 返回值无效' });
    } catch (error) {
      replay = { ok: false, error: String(error && error.message ? error.message : error) };
    }
    pkg.approval = { ...baseApproval, replay: { ok: replay.ok, checks: replay.checks, error: replay.error }, at: this.now() };
    this.registry.replace(pkg);
    if (!replay.ok) {
      return { ok: true, packageId: pkg.id, decision: 'replay-failed', autoConfirmed: false, package: pkg, replay };
    }
    if (!this.autoConfirm) {
      return { ok: true, packageId: pkg.id, decision: 'needs-user', autoConfirmed: false, package: pkg, replay };
    }

    let review;
    try {
      review = await this.#review(pkg, { trace, replay, code, context });
    } catch (error) {
      pkg.approval = { ...pkg.approval, review: { verdict: 'needs-human', error: String(error && error.message ? error.message : error) } };
      this.registry.replace(pkg);
      return { ok: true, packageId: pkg.id, decision: 'review-failed', autoConfirmed: false, package: pkg, replay };
    }
    if (!review) {
      pkg.approval = { ...pkg.approval, review: { verdict: 'needs-human', error: '未配置 reviewer/modelProvider' } };
      this.registry.replace(pkg);
      return { ok: true, packageId: pkg.id, decision: 'review-unavailable', autoConfirmed: false, package: pkg, replay };
    }

    // 审查员报告的高风险动作与声明风险取并集，宁严勿松。
    const mergedActions = [...new Set([...(pkg.risk.highRiskActions || []), ...review.highRiskActions])].sort();
    pkg.risk = {
      ...pkg.risk,
      level: pkg.risk.level === 'high' || mergedActions.length > 0 ? 'high' : 'normal',
      highRiskActions: mergedActions,
      reason: pkg.risk.reason || review.reasons.join('; '),
    };
    pkg.approval = {
      ...pkg.approval,
      review: { verdict: review.verdict, confidence: review.confidence, reasons: review.reasons, highRiskActions: review.highRiskActions },
    };
    this.registry.replace(pkg);

    let blocker = null;
    if (isHighRiskPackage(pkg)) blocker = 'high-risk-needs-human';
    else if (review.verdict !== 'safe') blocker = 'review-not-safe';
    else if (review.confidence < this.minReviewConfidence) blocker = 'low-confidence';
    else if (pkg.policy && pkg.policy.requireUserConfirm === true) blocker = 'manual-confirm-required';

    if (!blocker) {
      pkg.enabled = true;
      pkg.approval = { ...pkg.approval, state: 'enabled', by: 'ai-auto', at: this.now() };
      this.registry.replace(pkg);
      return { ok: true, packageId: pkg.id, decision: 'auto-enabled', autoConfirmed: true, package: pkg, replay, review };
    }
    return { ok: true, packageId: pkg.id, decision: blocker, autoConfirmed: false, package: pkg, replay, review };
  }

  /** 人工确认启用经验技能（必须先通过自动重放；高风险动作由这次人工确认承担）。 */
  approve(id, { by = 'user' } = {}) {
    if (by !== 'user') throw new Error('只有用户可以人工确认经验技能');
    const pkg = this.registry.require(id);
    if (pkg.origin !== PACKAGE_ORIGINS.EXPERIENCE) throw new Error('approve 只用于经验生成的技能：' + id);
    if (!pkg.approval || !pkg.approval.replay || pkg.approval.replay.ok !== true) {
      throw new Error('经验技能尚未通过自动重放验证，不能启用：' + id);
    }
    return this.registry.setEnabled(id, true, { by: 'user' });
  }

  reject(id, { by = 'user' } = {}) {
    if (by !== 'user') throw new Error('只有用户可以拒绝经验技能');
    const pkg = this.registry.require(id);
    pkg.enabled = false;
    pkg.approval = { ...(pkg.approval || {}), state: 'rejected', by: 'user', at: this.now() };
    return pkg;
  }

  listPending() {
    return this.registry.list().filter((pkg) => pkg.origin === PACKAGE_ORIGINS.EXPERIENCE && pkg.enabled !== true);
  }
}
