// 自动化层的公共契约。首期只定义边界，不绑定具体窗口实现；驱动/感知/决策可通过注册表替换。

/** 窗口操作接口：所有坐标均为当前 WindowProfile 的设计坐标。 */
export class WindowDriver {
  constructor({ id, name = id, capabilities = {} } = {}) {
    if (!id || typeof id !== 'string') throw new TypeError('WindowDriver 需要字符串 id');
    this.id = id;
    this.name = name;
    this.capabilities = Object.freeze({ ...capabilities });
  }

  /** 绑定窗口并确保客户区尺寸符合 profile。 */
  async attach(profile) { throw new Error('WindowDriver.attach 尚未实现：' + this.id + '/' + profile); }
  async getBounds() { throw new Error('WindowDriver.getBounds 尚未实现：' + this.id); }
  async capture() { throw new Error('WindowDriver.capture 尚未实现：' + this.id); }
  async click() { throw new Error('WindowDriver.click 尚未实现：' + this.id); }
  async key() { throw new Error('WindowDriver.key 尚未实现：' + this.id); }
  async typeText() { throw new Error('WindowDriver.typeText 尚未实现：' + this.id); }
  async focus() { throw new Error('WindowDriver.focus 尚未实现：' + this.id); }
  async close() {}
}

/** 感知接口：把一帧窗口画面解释成语义状态，供脚本/决策使用。 */
export class PerceptionProvider {
  constructor({ id, name = id, capabilities = {} } = {}) {
    if (!id || typeof id !== 'string') throw new TypeError('PerceptionProvider 需要字符串 id');
    this.id = id;
    this.name = name;
    this.capabilities = Object.freeze({ ...capabilities });
  }

  async observe() { throw new Error('PerceptionProvider.observe 尚未实现：' + this.id); }
}

/** 决策接口：同步或异步返回 { action, confidence, ... }。 */
export class DecisionPolicy {
  constructor({ id, name = id, kind = 'combat', priority = 0 } = {}) {
    if (!id || typeof id !== 'string') throw new TypeError('DecisionPolicy 需要字符串 id');
    this.id = id;
    this.name = name;
    this.kind = kind;
    this.priority = priority;
  }

  decide() { throw new Error('DecisionPolicy.decide 尚未实现：' + this.id); }
}

/** 语义能力接口：脚本与 AI 只调用已注册能力，不直接碰窗口坐标。 */
export class Capability {
  constructor({ id, name = id, description = '', risk = 'normal' } = {}) {
    if (!id || typeof id !== 'string') throw new TypeError('Capability 需要字符串 id');
    this.id = id;
    this.name = name;
    this.description = description;
    this.risk = risk;
  }

  async execute() { throw new Error('Capability.execute 尚未实现：' + this.id); }
}

/** 任务包执行接口：data 包由声明式解释器执行，js 包由受信执行器执行。 */
export class TaskExecutor {
  constructor({ id, name = id } = {}) {
    if (!id || typeof id !== 'string') throw new TypeError('TaskExecutor 需要字符串 id');
    this.id = id;
    this.name = name;
  }

  async run() { throw new Error('TaskExecutor.run 尚未实现：' + this.id); }
}
