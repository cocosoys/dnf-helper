import { readFileSync, readdirSync } from 'node:fs';
import {
  CapabilityRegistry,
  LargeSkillPolicy,
  OpenAICompatibleProvider,
  WindowProfile,
  createAutomationRegistries,
  effectiveSkillArea,
  isSpecialSkill,
  parseModelJson,
  rankOutputSkills,
  selectLargeSkill,
  selectSpecialSkill,
} from '../lib/automation/index.js';
import { deepEqual, equal, ok, throws } from './assert-lite.mjs';
import { sampleSkills } from './automation-helpers.mjs';

export default [
  {
    name: 'WindowProfile 支持区域与坐标缩放',
    fn() {
      const profile = new WindowProfile({
        id: 'sample',
        name: '示例窗口',
        width: 1280,
        height: 720,
        regions: { hud: { x: 10, y: 20, width: 100, height: 50 } },
      });
      equal(profile.width, 1280);
      equal(profile.height, 720);
      equal(profile.coordinateSpace, 'client');
      deepEqual(profile.region('full'), { x: 0, y: 0, width: 1280, height: 720 });
      deepEqual(profile.region('hud'), { x: 10, y: 20, width: 100, height: 50 });
      deepEqual(profile.scaleRect({ x: 100, y: 50, width: 200, height: 100 }, 640, 360), { x: 50, y: 25, width: 100, height: 50 });
      throws(() => profile.region('missing'), '不存在区域');
      throws(() => new WindowProfile({ id: 'x', width: 0, height: 720 }), '正整数');
    },
  },
  {
    name: '注册表校验必需方法、重复注册与清空',
    fn() {
      const registries = createAutomationRegistries();
      ok(registries.capabilities instanceof CapabilityRegistry);
      ok(registries.drivers && registries.perception && registries.decision && registries.models);
      const capability = { id: 'cap1', async execute() { return true; } };
      equal(registries.capabilities.register(capability), capability);
      throws(() => registries.capabilities.register({ id: 'cap1', execute() {} }), '已注册');
      throws(() => registries.capabilities.register({ id: 'cap2' }), '缺少方法：execute');
      throws(() => registries.drivers.register({ id: 'd1', attach() {}, capture() {}, click() {}, key() {} }), '缺少方法：typeText');
      throws(() => registries.capabilities.register({ id: ' bad ', execute() {} }), '无首尾空白');
      equal(registries.capabilities.has('cap1'), true);
      registries.capabilities.clear();
      equal(registries.capabilities.list().length, 0);
    },
  },
  {
    name: 'parseModelJson 兼容前后说明文字并拒绝非法内容',
    fn() {
      deepEqual(parseModelJson('结果如下：{"action":"noop"} 请执行'), { action: 'noop' });
      throws(() => parseModelJson('不是 JSON'), '无法解析');
    },
  },
  {
    name: 'OpenAICompatibleProvider 请求兼容接口并解析 JSON',
    async fn() {
      let captured;
      const fetchImpl = async (url, init) => {
        captured = { url, init };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            choices: [{ message: { content: '{"action":"cast-skill","confidence":0.9}' } }],
            usage: { total_tokens: 20 },
            model: 'fake-model',
          }),
        };
      };
      const provider = new OpenAICompatibleProvider({ baseUrl: 'https://model.test/v1', apiKey: 'secret', model: 'test-model', fetchImpl });
      const result = await provider.complete({ messages: [{ role: 'user', content: 'hello' }], responseFormat: 'json', temperature: 0.1 });
      equal(captured.url, 'https://model.test/v1/chat/completions');
      equal(captured.init.method, 'POST');
      equal(captured.init.headers.Authorization, 'Bearer secret');
      const body = JSON.parse(captured.init.body);
      equal(body.model, 'test-model');
      equal(body.temperature, 0.1);
      equal(body.response_format.type, 'json_object');
      deepEqual(result.json, { action: 'cast-skill', confidence: 0.9 });
      equal(result.model, 'fake-model');
      equal(result.provider, 'openai-compatible');
      equal(result.usage.total_tokens, 20);
    },
  },
  {
    name: 'OpenAICompatibleProvider 失败时抛出 HTTP 错误',
    async fn() {
      const provider = new OpenAICompatibleProvider({
        endpoint: 'https://model.test/custom',
        model: 'm',
        fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'upstream down' }),
      });
      const error = await provider.complete({ messages: [{ role: 'user', content: 'hi' }] }).then(
        () => null,
        (caught) => caught,
      );
      ok(error, '应抛出错误');
      ok(String(error.message).includes('HTTP 500'), '应包含 HTTP 500');
    },
  },
  {
    name: '大技能策略按有效范围/AOE 排序并隔离特殊技能标签',
    fn() {
      const specialTags = ['support', 'burst'];
      const skills = sampleSkills();
      ok(Math.abs(effectiveSkillArea({ aoeRadius: 10, range: 20 }) - Math.PI * 400) < 1e-9);
      equal(effectiveSkillArea({ area: 123 }), 123);
      equal(isSpecialSkill({ category: 'SUPPORT' }, specialTags), true);
      const ranked = rankOutputSkills(skills, { specialTags });
      deepEqual(ranked.output.map((entry) => entry.skill.id), ['big', 'mid', 'small']);
      deepEqual(ranked.special.map((entry) => entry.skill.id), ['support', 'burst']);
      const selected = selectLargeSkill(skills, { specialTags });
      equal(selected.skill.id, 'big');
      equal(selected.entry.effectiveArea, Math.PI * 10000);
      const onlySpecial = selectLargeSkill([skills[0], skills[1]], { specialTags });
      equal(onlySpecial.skill, null);
      equal(onlySpecial.reason, 'only-special-skills');
      const specialPick = selectSpecialSkill(skills, { specialTags: new Set(['burst']) });
      equal(specialPick.skill.id, 'burst');
      const policy = new LargeSkillPolicy({ specialTags });
      const decision = policy.decide({ skills });
      equal(decision.action, 'cast-skill');
      equal(decision.skillId, 'big');
      equal(decision.source, 'local');
      equal(decision.confidence, 1);
      deepEqual(decision.specialSkills, ['support', 'burst']);
      equal(policy.decideSpecial({ skills }).skillId, 'support');
    },
  },
  {
    name: '自动化骨架不内置具体游戏配置',
    fn() {
      const dir = new URL('../lib/automation/', import.meta.url);
      const banned = ['DNF_WINDOW', '地下城', 'select-character', 'create-character', 'enter-dungeon', 'run-policy', 'run-combat-policy', '觉醒', '增益', 'DNF 自动化'];
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.js')) continue;
        const text = readFileSync(new URL(name, dir), 'utf8');
        for (const word of banned) {
          if (text.includes(word)) throw new Error(name + ' 含具体游戏内容：' + word);
        }
      }
    },
  },
];
