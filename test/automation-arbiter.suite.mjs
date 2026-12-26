import { FallbackCombatArbiter, LargeSkillPolicy } from '../lib/automation/index.js';
import { deepEqual, equal, ok } from './assert-lite.mjs';
import { sampleSkills } from './automation-helpers.mjs';

const fallbackPolicy = () => new LargeSkillPolicy({ specialTags: ['support', 'burst'] });

export default [
  {
    name: 'FallbackCombatArbiter 高置信采用 AI 决策',
    async fn() {
      const high = new FallbackCombatArbiter({
        primary: { id: 'ai', decide: async () => ({ action: 'cast-skill', skillId: 'ai-choice', confidence: 0.9 }) },
        timeoutMs: 100,
      });
      const result = await high.decide({ skills: sampleSkills() });
      equal(result.chosenBy, 'ai');
      equal(result.fallbackUsed, false);
      equal(result.skillId, 'ai-choice');
      equal(result.ok, true);
    },
  },
  {
    name: 'FallbackCombatArbiter 低置信/缺置信度走本地大技能兜底',
    async fn() {
      const low = new FallbackCombatArbiter({
        primary: { id: 'ai', decide: async () => ({ action: 'cast-skill', skillId: 'ai-choice', confidence: 0.2 }) },
        fallback: fallbackPolicy(),
        timeoutMs: 100,
      });
      const lowOut = await low.decide({ skills: sampleSkills() });
      equal(lowOut.chosenBy, 'fallback');
      equal(lowOut.fallbackUsed, true);
      equal(lowOut.fallbackReason, 'low-confidence');
      equal(lowOut.skillId, 'big');

      const missing = new FallbackCombatArbiter({
        primary: { id: 'ai', decide: async () => ({ action: 'noop' }) },
        fallback: fallbackPolicy(),
        timeoutMs: 100,
      });
      const missingOut = await missing.decide({ skills: sampleSkills() });
      equal(missingOut.fallbackUsed, true);
      equal(missingOut.fallbackReason, 'missing-or-invalid-confidence');
    },
  },
  {
    name: 'FallbackCombatArbiter 超时、异常走本地兜底且默认开启',
    async fn() {
      const slow = new FallbackCombatArbiter({
        primary: { id: 'ai', decide: () => new Promise(() => {}) },
        fallback: fallbackPolicy(),
        timeoutMs: 20,
      });
      const slowOut = await slow.decide({ skills: sampleSkills() });
      equal(slowOut.fallbackUsed, true);
      equal(slowOut.fallbackReason, 'ai-timeout');
      equal(slowOut.skillId, 'big');

      const defaultFallback = new FallbackCombatArbiter({
        primary: { id: 'ai', decide: async () => { throw new Error('ai down'); } },
        fallback: fallbackPolicy(),
        timeoutMs: 100,
      });
      const errorOut = await defaultFallback.decide({ skills: sampleSkills() });
      equal(errorOut.fallbackUsed, true);
      equal(errorOut.fallbackReason, 'ai-error');
      equal(errorOut.skillId, 'big');
    },
  },
  {
    name: 'FallbackCombatArbiter 关闭兜底时不再继续执行',
    async fn() {
      const disabled = new FallbackCombatArbiter({
        primary: { id: 'ai', decide: async () => ({ action: 'cast-skill', skillId: 'ai-choice', confidence: 0.2 }) },
        fallbackEnabled: false,
        timeoutMs: 100,
      });
      const result = await disabled.decide({ skills: sampleSkills() });
      equal(result.fallbackUsed, false);
      equal(result.ok, false);
      equal(result.action, 'noop');
      equal(result.reason, 'fallback-disabled');
      deepEqual(result.skillId, undefined);
    },
  },
];
