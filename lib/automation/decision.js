// 战斗决策策略：大技能按有效范围/AOE 排序；特殊技能按调用方传入的标签单独处理。
// 默认不内置任何游戏标签；AI 主决策超时、异常或低置信时，由本地 LargeSkillPolicy 兜底继续执行（默认开启）。
import { DecisionPolicy } from './contracts.js';

export const DEFAULT_SPECIAL_TAGS = Object.freeze([]);

function toNumber(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean);
  if (typeof tags === 'string') return tags.split(/[,\s|/]+/).map((tag) => tag.trim().toLowerCase()).filter(Boolean);
  return [];
}

/** 技能有效范围：优先使用 area/effectiveArea，其次按圆面积 πr² 估算。 */
export function effectiveSkillArea(skill) {
  const direct = Number.isFinite(skill.effectiveArea) ? skill.effectiveArea : (Number.isFinite(skill.area) ? skill.area : 0);
  if (direct > 0) return direct;
  const radius = Math.max(toNumber(skill.aoeRadius, 0), toNumber(skill.range, 0));
  return radius > 0 ? Math.PI * radius * radius : 0;
}

export function skillTags(skill) {
  return normalizeTags(skill && skill.tags);
}

/** 是否属于按标签单独处理的技能；标签集合由调用方传入。 */
export function isSpecialSkill(skill, specialTags = DEFAULT_SPECIAL_TAGS) {
  const source = specialTags || DEFAULT_SPECIAL_TAGS;
  const tagsList = source instanceof Set ? [...source] : Array.from(source);
  const wanted = new Set(tagsList.map((tag) => String(tag).trim().toLowerCase()));
  const tags = skillTags(skill);
  if (typeof skill.category === 'string' && wanted.has(skill.category.trim().toLowerCase())) return true;
  return tags.some((tag) => wanted.has(tag));
}

/** 技能是否可进入普通输出排序。 */
export function isUsableOutputSkill(skill, options = {}) {
  if (!skill || typeof skill !== 'object') return false;
  if (typeof skill.id !== 'string' || skill.id === '') return false;
  if (skill.enabled === false || skill.ready === false || skill.usable === false) return false;
  if (toNumber(skill.cooldownRemainingMs, 0) > 0) return false;
  const disabled = options.disabledSkillIds;
  if (Array.isArray(disabled) && disabled.includes(skill.id)) return false;
  if (isSpecialSkill(skill, options.specialTags || DEFAULT_SPECIAL_TAGS)) return false;
  if (typeof options.filter === 'function' && !options.filter(skill)) return false;
  return true;
}

export function scoreCombatSkill(skill) {
  return {
    skill,
    effectiveArea: effectiveSkillArea(skill),
    effectiveRange: Math.max(toNumber(skill.aoeRadius, 0), toNumber(skill.range, 0)),
    maxTargets: toNumber(skill.maxTargets, 0),
    priority: toNumber(skill.priority, 0),
    cooldownRemainingMs: toNumber(skill.cooldownRemainingMs, 0),
    cooldownMs: toNumber(skill.cooldownMs, 0),
    tags: skillTags(skill),
  };
}

function compareOutputSkills(a, b) {
  if (b.effectiveArea !== a.effectiveArea) return b.effectiveArea - a.effectiveArea;
  if (b.maxTargets !== a.maxTargets) return b.maxTargets - a.maxTargets;
  if (b.priority !== a.priority) return b.priority - a.priority;
  if (a.cooldownRemainingMs !== b.cooldownRemainingMs) return a.cooldownRemainingMs - b.cooldownRemainingMs;
  if (a.cooldownMs !== b.cooldownMs) return a.cooldownMs - b.cooldownMs;
  return a.skill.id.localeCompare(b.skill.id);
}

/** 普通输出技能按有效范围/AOE 从大到小排序；特殊技能被拆到 special。 */
export function rankOutputSkills(skills, options = {}) {
  const list = Array.isArray(skills) ? skills : [];
  const output = [];
  const special = [];
  for (const skill of list) {
    if (!skill || typeof skill !== 'object') continue;
    if (isSpecialSkill(skill, options.specialTags || DEFAULT_SPECIAL_TAGS)) {
      if (skill.enabled !== false) special.push(scoreCombatSkill(skill));
      continue;
    }
    if (isUsableOutputSkill(skill, options)) output.push(scoreCombatSkill(skill));
  }
  output.sort(compareOutputSkills);
  return { output, special };
}

/** 选出当前可用的最大范围普通输出技能；不会把特殊技能混入普通排序。 */
export function selectLargeSkill(skills, options = {}) {
  const { output, special } = rankOutputSkills(skills, options);
  return {
    skill: output.length > 0 ? output[0].skill : null,
    entry: output.length > 0 ? output[0] : null,
    ranked: output,
    special,
    reason: output.length > 0 ? 'largest-effective-area' : (special.length > 0 ? 'only-special-skills' : 'no-usable-output-skill'),
  };
}

/** 特殊技能的独立选择入口，只有在需要专门处理特殊技能时才调用。 */
export function selectSpecialSkill(skills, options = {}) {
  const specialTagList = options.specialTags instanceof Set ? [...options.specialTags] : Array.from(options.specialTags || DEFAULT_SPECIAL_TAGS);
  const wanted = new Set(specialTagList.map((tag) => String(tag).trim().toLowerCase()));
  const candidates = (Array.isArray(skills) ? skills : [])
    .filter((skill) => skill && typeof skill === 'object' && skill.enabled !== false && skill.ready !== false && skill.usable !== false)
    .filter((skill) => isSpecialSkill(skill, wanted))
    .map(scoreCombatSkill)
    .sort(compareOutputSkills);
  return { skill: candidates.length > 0 ? candidates[0].skill : null, entry: candidates.length > 0 ? candidates[0] : null, ranked: candidates, reason: candidates.length > 0 ? 'special-skill' : 'no-special-skill' };
}

export class LargeSkillPolicy extends DecisionPolicy {
  constructor({ id = 'large-skill', name = '大技能策略', specialTags = DEFAULT_SPECIAL_TAGS, priority = 0 } = {}) {
    super({ id, name, kind: 'combat', priority });
    this.specialTags = Object.freeze([...(specialTags || DEFAULT_SPECIAL_TAGS)]);
  }

  decide(context = {}) {
    const selected = selectLargeSkill(context.skills, {
      specialTags: this.specialTags,
      disabledSkillIds: context.disabledSkillIds,
      filter: context.filter,
    });
    if (!selected.skill) {
      return {
        action: 'noop',
        reason: selected.reason,
        source: 'local',
        policy: this.id,
        confidence: 1,
        specialSkills: selected.special.map((entry) => entry.skill.id),
      };
    }
    return {
      action: 'cast-skill',
      skill: selected.skill,
      skillId: selected.skill.id,
      effectiveArea: selected.entry.effectiveArea,
      maxTargets: selected.entry.maxTargets,
      reason: selected.reason,
      source: 'local',
      policy: this.id,
      confidence: 1,
      specialSkills: selected.special.map((entry) => entry.skill.id),
    };
  }

  decideSpecial(context = {}) {
    const selected = selectSpecialSkill(context.skills, { specialTags: this.specialTags });
    if (!selected.skill) return { action: 'noop', reason: selected.reason, source: 'local', policy: this.id, confidence: 1 };
    return { action: 'cast-skill', skill: selected.skill, skillId: selected.skill.id, reason: selected.reason, source: 'local', policy: this.id, confidence: 1, special: true };
  }
}

function abortError(message) {
  const error = new Error(message);
  error.code = 'AI_ABORTED';
  return error;
}

function withTimeout(run, timeoutMs, outerSignal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = new AbortController();
    const cleanup = () => {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onOuterAbort = () => {
      const error = abortError('AI 决策已取消');
      controller.abort(error);
      finish(reject, error);
    };
    const timer = setTimeout(() => {
      const error = new Error('AI 决策超时（' + String(Math.round(timeoutMs)) + 'ms）');
      error.code = 'AI_TIMEOUT';
      controller.abort(error);
      finish(reject, error);
    }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1200);
    if (outerSignal) {
      if (outerSignal.aborted) {
        onOuterAbort();
        return;
      }
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    Promise.resolve()
      .then(() => run(controller.signal))
      .then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

/** 主决策（AI）+ 本地兜底仲裁。默认 fallbackEnabled=true。 */
export class FallbackCombatArbiter {
  constructor({
    primary = null,
    fallback = new LargeSkillPolicy(),
    fallbackEnabled = true,
    minConfidence = 0.6,
    timeoutMs = 1200,
  } = {}) {
    if (primary && typeof primary.decide !== 'function') throw new TypeError('primary 需要 decide 方法');
    if (fallback && typeof fallback.decide !== 'function') throw new TypeError('fallback 需要 decide 方法');
    this.primary = primary;
    this.fallback = fallback;
    this.fallbackEnabled = fallbackEnabled !== false;
    this.minConfidence = minConfidence;
    this.timeoutMs = timeoutMs;
  }

  async #fallbackDecide(context, reason, detail = {}) {
    if (!this.fallbackEnabled || !this.fallback) {
      return {
        action: 'noop',
        ok: false,
        source: 'none',
        fallbackUsed: false,
        fallbackReason: reason,
        reason: this.fallbackEnabled ? 'no-fallback-policy' : 'fallback-disabled',
        ...detail,
      };
    }
    try {
      const result = await this.fallback.decide(context);
      return {
        ...result,
        ok: true,
        fallbackUsed: true,
        fallbackReason: reason,
        fallbackPolicyId: this.fallback.id || null,
        chosenBy: 'fallback',
        ...detail,
      };
    } catch (error) {
      return {
        action: 'noop',
        ok: false,
        source: 'none',
        fallbackUsed: true,
        fallbackReason: reason,
        fallbackPolicyId: this.fallback.id || null,
        chosenBy: 'fallback',
        error: String(error && error.message ? error.message : error),
        ...detail,
      };
    }
  }

  async decide(context = {}) {
    if (!this.primary) return this.#fallbackDecide(context, 'no-primary');
    let result;
    try {
      // 把可取消的 signal 注入上下文；主策略应把它透传给模型请求。
      result = await withTimeout(
        (signal) => this.primary.decide({ ...context, signal }),
        this.timeoutMs,
        context.signal,
      );
    } catch (error) {
      const code = error && error.code;
      const reason = code === 'AI_TIMEOUT' ? 'ai-timeout' : (code === 'AI_ABORTED' ? 'ai-aborted' : 'ai-error');
      return this.#fallbackDecide(context, reason, { aiError: String(error && error.message ? error.message : error) });
    }

    if (!result || typeof result !== 'object' || typeof result.action !== 'string' || result.action === '') {
      return this.#fallbackDecide(context, 'invalid-decision', { aiResult: result ?? null });
    }
    const confidence = result.confidence;
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      return this.#fallbackDecide(context, 'missing-or-invalid-confidence', { aiResult: result });
    }
    if (confidence < this.minConfidence) {
      return this.#fallbackDecide(context, 'low-confidence', { aiResult: result, aiConfidence: confidence });
    }
    return {
      ...result,
      ok: true,
      source: result.source || 'ai',
      chosenBy: 'ai',
      fallbackUsed: false,
      aiPolicyId: this.primary.id || null,
      confidence,
    };
  }
}
