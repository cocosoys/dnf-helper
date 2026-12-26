import {
  DEFAULT_AUTO_CONFIRM,
  PACKAGE_ORIGINS,
  TaskPackageRegistry,
  canExecutePackage,
} from '../lib/automation/index.js';
import { deepEqual, equal, ok, throws } from './assert-lite.mjs';
import { createPipeline, dataManifest } from './automation-helpers.mjs';

export default [
  {
    name: 'ExperiencePipeline 自动确认关闭时等待用户确认',
    async fn() {
      equal(DEFAULT_AUTO_CONFIRM, false);
      let reviewCalls = 0;
      const registry = new TaskPackageRegistry();
      const pipeline = createPipeline({
        registry,
        autoConfirm: false,
        manifest: dataManifest({ id: 'exp-manual', name: '经验手动确认' }),
        reviewer: async () => {
          reviewCalls += 1;
          return { verdict: 'safe', confidence: 0.99 };
        },
      });
      const result = await pipeline.processTrace([{ op: 'wait', ms: 100 }]);
      equal(result.decision, 'needs-user');
      equal(result.autoConfirmed, false);
      equal(reviewCalls, 0);
      const pending = pipeline.listPending();
      equal(pending.length, 1);
      equal(pending[0].id, 'exp-manual');
      equal(pending[0].enabled, false);
      equal(pending[0].approval.replay.ok, true);
      const approved = pipeline.approve('exp-manual');
      equal(approved.enabled, true);
      equal(approved.approval.state, 'enabled');
      equal(approved.approval.by, 'user');
      equal(canExecutePackage(approved).ok, true);
      equal(pipeline.listPending().length, 0);
    },
  },
  {
    name: 'ExperiencePipeline 通过重放和 AI 审查后自动启用',
    async fn() {
      const registry = new TaskPackageRegistry();
      let reviewerSeen;
      const pipeline = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-auto', name: '经验自动' }),
        reviewer: async (pkg, info) => {
          reviewerSeen = { id: pkg.id, replayOk: info.replay.ok };
          return { verdict: 'safe', confidence: 0.95, highRiskActions: [], reasons: ['只包含等待'] };
        },
      });
      const result = await pipeline.processTrace([{ op: 'wait', ms: 100 }], { summary: '等待' });
      equal(result.decision, 'auto-enabled');
      equal(result.autoConfirmed, true);
      deepEqual(reviewerSeen, { id: 'exp-auto', replayOk: true });
      const pkg = registry.require('exp-auto');
      equal(pkg.enabled, true);
      equal(pkg.approval.state, 'enabled');
      equal(pkg.approval.by, 'ai-auto');
      equal(pkg.origin, PACKAGE_ORIGINS.EXPERIENCE);
      equal(canExecutePackage(pkg).ok, true);
    },
  },
  {
    name: 'ExperiencePipeline 高风险（声明或审查报告）只允许人工确认',
    async fn() {
      const registry = new TaskPackageRegistry();
      const declared = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-declared-risk', name: '风险声明', risk: { highRiskActions: ['purchase'] } }),
        reviewer: async () => ({ verdict: 'safe', confidence: 0.99, highRiskActions: [], reasons: [] }),
      });
      const out1 = await declared.processTrace([]);
      equal(out1.decision, 'high-risk-needs-human');
      const pkg1 = registry.require('exp-declared-risk');
      equal(pkg1.enabled, false);
      equal(pkg1.risk.level, 'high');
      throws(() => registry.setEnabled('exp-declared-risk', true, { by: 'ai-auto' }), '高风险任务包必须人工确认');
      const approved1 = declared.approve('exp-declared-risk');
      equal(approved1.approval.by, 'user');
      equal(canExecutePackage(approved1).ok, true);

      const reported = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-reported-risk', name: '审查发现风险' }),
        reviewer: async () => ({ verdict: 'safe', confidence: 0.99, highRiskActions: ['trade'], reasons: ['发现交易动作'] }),
      });
      const out2 = await reported.processTrace([]);
      equal(out2.decision, 'high-risk-needs-human');
      const pkg2 = registry.require('exp-reported-risk');
      equal(pkg2.enabled, false);
      deepEqual(pkg2.risk.highRiskActions, ['trade']);
      equal(pkg2.risk.level, 'high');
    },
  },
  {
    name: 'ExperiencePipeline 低置信或缺少审查时不自动启用',
    async fn() {
      const registry = new TaskPackageRegistry();
      const low = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-low', name: '低置信' }),
        reviewer: async () => ({ verdict: 'safe', confidence: 0.5 }),
      });
      const outLow = await low.processTrace([]);
      equal(outLow.decision, 'low-confidence');
      equal(registry.require('exp-low').enabled, false);

      const noReviewer = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-no-reviewer', name: '无审查' }),
      });
      const outNo = await noReviewer.processTrace([]);
      equal(outNo.decision, 'review-unavailable');
      equal(registry.require('exp-no-reviewer').enabled, false);
      const approved = noReviewer.approve('exp-no-reviewer');
      equal(approved.approval.by, 'user');
      equal(canExecutePackage(approved).ok, true);
      ok(approved.enabled, '用户确认后应启用');
    },
  },
  {
    name: 'ExperiencePipeline 审查结论非 safe 时不自动启用',
    async fn() {
      const registry = new TaskPackageRegistry();
      const pipeline = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-review-unsafe', name: '审查不通过' }),
        reviewer: async () => ({ verdict: 'needs-human', confidence: 0.99, highRiskActions: [], reasons: ['需要人工确认'] }),
      });
      const out = await pipeline.processTrace([]);
      equal(out.decision, 'review-not-safe');
      equal(out.autoConfirmed, false);
      equal(registry.require('exp-review-unsafe').enabled, false);
    },
  },
  {
    name: 'ExperiencePipeline 重放失败的经验技能不能启用',
    async fn() {
      const registry = new TaskPackageRegistry();
      const pipeline = createPipeline({
        registry,
        autoConfirm: true,
        manifest: dataManifest({ id: 'exp-replay-fail', name: '重放失败' }),
        replay: async () => ({ ok: false, error: '回放中断' }),
        reviewer: async () => ({ verdict: 'safe', confidence: 0.99 }),
      });
      const result = await pipeline.processTrace([]);
      equal(result.decision, 'replay-failed');
      equal(result.package.approval.replay.ok, false);
      equal(registry.require('exp-replay-fail').enabled, false);
      throws(() => pipeline.approve('exp-replay-fail'), '尚未通过自动重放验证');
    },
  },
];
