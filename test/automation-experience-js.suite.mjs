import {
  ExperiencePipeline,
  PACKAGE_TYPES,
  TaskPackageRegistry,
  loadJsPackageModule,
} from '../lib/automation/index.js';
import { deepEqual, equal, ok } from './assert-lite.mjs';
import { fileExists, makeTempDir, removeDir } from './fs-lite.mjs';

export default [
  {
    name: 'ExperiencePipeline 经验生成的 JS 技能写入 storageDir 并通过门禁后启用',
    async fn() {
      const dir = makeTempDir('dnf-helper-exp-');
      try {
        const registry = new TaskPackageRegistry();
        const source = 'export async function run() { return { ok: true, from: "experience-js" }; }';
        const manifest = {
          schemaVersion: 1,
          id: 'exp-js',
          name: '经验 JS',
          version: '0.1.0',
          type: 'js',
          entry: 'run.mjs',
        };
        const pipeline = new ExperiencePipeline({
          registry,
          autoConfirm: true,
          storageDir: dir,
          now: () => 1700000000000,
          draftGenerator: async () => ({ manifest, files: { 'run.mjs': source } }),
          replay: async (pkg) => ({ ok: true, checks: [fileExists(pkg.entryPath)] }),
          reviewer: async (pkg, info) => ({
            verdict: 'safe',
            confidence: 0.97,
            highRiskActions: [],
            reasons: [info.code ? '有源码' : '无源码'],
          }),
        });
        const result = await pipeline.processTrace([]);
        equal(result.decision, 'auto-enabled');
        const pkg = registry.require('exp-js');
        equal(pkg.type, PACKAGE_TYPES.JS);
        ok(fileExists(pkg.entryPath), '入口文件应已写入临时目录');
        const mod = await loadJsPackageModule(pkg);
        deepEqual(await mod.run({}), { ok: true, from: 'experience-js' });
      } finally {
        removeDir(dir);
      }
    },
  },
];
