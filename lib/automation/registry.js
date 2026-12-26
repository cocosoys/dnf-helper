// 执行层注册表：驱动、感知、决策、能力与模型 Provider 都按 id 注册，流程不依赖具体实现。
export class Registry {
  #items = new Map();

  constructor(kind, requiredMethods = []) {
    this.kind = kind;
    this.requiredMethods = Object.freeze([...requiredMethods]);
  }

  register(item, { replace = false } = {}) {
    if (!item || typeof item !== 'object') throw new TypeError(this.kind + ' 必须是对象');
    const id = item.id;
    if (typeof id !== 'string' || id.trim() === '' || id !== id.trim()) {
      throw new TypeError(this.kind + ' 需要非空且无首尾空白的字符串 id');
    }
    for (const method of this.requiredMethods) {
      if (typeof item[method] !== 'function') {
        throw new TypeError(this.kind + ' ' + id + ' 缺少方法：' + method);
      }
    }
    if (!replace && this.#items.has(id)) throw new Error(this.kind + ' 已注册：' + id);
    this.#items.set(id, item);
    return item;
  }

  unregister(id) {
    return this.#items.delete(id);
  }

  has(id) {
    return this.#items.has(id);
  }

  get(id) {
    return this.#items.get(id);
  }

  /** 取必须存在的组件；缺失时抛出带 kind/id 的错误。 */
  require(id) {
    const item = this.#items.get(id);
    if (!item) throw new Error(this.kind + ' 未注册：' + String(id));
    return item;
  }

  list() {
    return [...this.#items.values()];
  }

  ids() {
    return [...this.#items.keys()];
  }

  clear() {
    this.#items.clear();
  }
}

export class CapabilityRegistry extends Registry {
  constructor() { super('能力', ['execute']); }
}

export class DriverRegistry extends Registry {
  constructor() { super('窗口驱动', ['attach', 'capture', 'click', 'key', 'typeText']); }
}

export class PerceptionRegistry extends Registry {
  constructor() { super('感知器', ['observe']); }
}

export class DecisionRegistry extends Registry {
  constructor() { super('决策策略', ['decide']); }
}

export class ModelProviderRegistry extends Registry {
  constructor() { super('模型 Provider', ['complete']); }
}

/** 创建一组空注册表；插件启动时按配置注册实现。 */
export function createAutomationRegistries() {
  return {
    capabilities: new CapabilityRegistry(),
    drivers: new DriverRegistry(),
    perception: new PerceptionRegistry(),
    decision: new DecisionRegistry(),
    models: new ModelProviderRegistry(),
  };
}
