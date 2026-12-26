import {
  ExperiencePipeline,
  PACKAGE_ORIGINS,
  TaskPackageRegistry,
  validateTaskPackage,
} from '../lib/automation/index.js';

export function dataManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'daily-run',
    name: '每日流程',
    version: '1.0.0',
    type: 'data',
    steps: [{ op: 'wait', ms: 100 }],
    ...overrides,
  };
}

export function jsManifest(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'custom-js',
    name: '自定义 JS',
    version: '1.0.0',
    type: 'js',
    entry: 'script.mjs',
    ...overrides,
  };
}

export function sampleSkills() {
  return [
    { id: 'support', tags: ['support'], effectiveArea: 999999, ready: true },
    { id: 'burst', tags: ['burst'], effectiveArea: 888888, ready: true },
    { id: 'small', effectiveArea: 100, ready: true },
    { id: 'big', aoeRadius: 100, ready: true, maxTargets: 5 },
    { id: 'mid', range: 50, ready: true, maxTargets: 10 },
    { id: 'cooling', effectiveArea: 9999, cooldownRemainingMs: 1000, ready: true },
    { id: 'disabled', effectiveArea: 9999, enabled: false, ready: true },
  ];
}

export function makeEnabledRuntimePackage(registry, manifest) {
  const pkg = validateTaskPackage(manifest, {
    origin: PACKAGE_ORIGINS.EXPERIENCE,
    trust: 'untrusted',
    enabled: false,
  });
  registry.register(pkg);
  registry.setEnabled(pkg.id, true, { by: 'ai-auto' });
  return pkg;
}

export function createPipeline({
  registry = new TaskPackageRegistry(),
  autoConfirm = false,
  manifest = dataManifest({ id: 'exp-skill', name: '经验技能' }),
  replay,
  reviewer,
  storageDir,
  modelProvider,
} = {}) {
  return new ExperiencePipeline({
    registry,
    autoConfirm,
    modelProvider,
    minReviewConfidence: 0.8,
    now: () => 1700000000000,
    draftGenerator: async () => ({ manifest }),
    replay: replay || (async () => ({ ok: true, checks: ['ok'] })),
    ...(reviewer !== undefined ? { reviewer } : {}),
    ...(storageDir !== undefined ? { storageDir } : {}),
  });
}
