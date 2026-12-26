// 模型 Provider 抽象：独立接口（OpenAI 兼容）与 DSH 宿主桥接分离，调用方只依赖 complete()。
// 凭据只保存在实例内，不写入日志、不进入返回值。

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function snippet(value, max = 400) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? text.slice(0, max) + '…' : text;
}

/** 从模型文本中解析 JSON：兼容 Markdown 代码围栏与前后说明文字。 */
export function parseModelJson(text) {
  if (typeof text !== 'string') throw new TypeError('模型返回的 JSON 文本必须是字符串');
  const raw = text.replace(/^\uFEFF/, '').trim();
  if (raw === '') throw new Error('模型返回了空内容，无法解析 JSON');
  const candidates = [raw];
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) candidates.push(fenced[1].trim());
  const firstBrace = raw.indexOf('{');
  const firstBracket = raw.indexOf('[');
  let start = -1;
  if (firstBrace >= 0 && (firstBracket < 0 || firstBrace < firstBracket)) start = firstBrace;
  else if (firstBracket >= 0) start = firstBracket;
  if (start >= 0) {
    const end = raw[start] === '{' ? raw.lastIndexOf('}') : raw.lastIndexOf(']');
    if (end > start) candidates.push(raw.slice(start, end + 1));
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // 继续尝试下一种候选
    }
  }
  throw new Error('模型返回的 JSON 无法解析：' + snippet(raw));
}

export class ModelProvider {
  constructor({ id, name = id, capabilities = {} } = {}) {
    if (!id || typeof id !== 'string') throw new TypeError('ModelProvider 需要字符串 id');
    this.id = id;
    this.name = name;
    this.capabilities = Object.freeze({ text: true, json: true, vision: false, streaming: false, ...capabilities });
  }

  /** 请求：{ messages, model?, temperature?, maxTokens?, responseFormat?, timeoutMs?, signal? }。 */
  async complete() { throw new Error('ModelProvider.complete 尚未实现：' + this.id); }

  describe() {
    return { id: this.id, name: this.name, capabilities: { ...this.capabilities } };
  }
}

/** 独立接口：任意 OpenAI Chat Completions 兼容服务（baseUrl 一般以 /v1 结尾）。 */
export class OpenAICompatibleProvider extends ModelProvider {
  constructor({
    id = 'openai-compatible',
    name = id,
    baseUrl = '',
    endpoint = '',
    apiKey = '',
    model = '',
    headers = {},
    fetchImpl = globalThis.fetch,
    timeoutMs = 60000,
    temperature,
    maxTokens,
    extraBody = {},
    capabilities = {},
  } = {}) {
    super({ id, name, capabilities });
    if (typeof fetchImpl !== 'function') throw new TypeError('OpenAICompatibleProvider 需要可用的 fetch');
    const base = String(baseUrl || '').replace(/\/+$/, '');
    this.endpoint = String(endpoint || (base ? base + '/chat/completions' : '')).trim();
    if (!this.endpoint) throw new Error('OpenAICompatibleProvider 需要 baseUrl 或 endpoint');
    if (!model || typeof model !== 'string') throw new TypeError('OpenAICompatibleProvider 需要 model');
    this.apiKey = apiKey || '';
    this.model = model;
    this.headers = { ...headers };
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    this.extraBody = { ...extraBody };
  }

  async complete(request = {}) {
    const {
      messages,
      model = this.model,
      temperature = this.temperature,
      maxTokens = this.maxTokens,
      responseFormat = 'text',
      timeoutMs = this.timeoutMs,
      signal,
      extraBody = {},
      headers = {},
    } = request;
    if (!Array.isArray(messages) || messages.length === 0) throw new TypeError('模型请求需要非空 messages 数组');
    const body = { model, messages, ...this.extraBody, ...extraBody };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
    if (responseFormat === 'json') body.response_format = { type: 'json_object' };
    else if (responseFormat !== 'text') throw new Error('不支持的 responseFormat：' + String(responseFormat));

    const requestHeaders = { 'Content-Type': 'application/json', ...this.headers, ...headers };
    if (this.apiKey && !hasHeader(requestHeaders, 'authorization')) {
      requestHeaders.Authorization = 'Bearer ' + this.apiKey;
    }

    const controller = new AbortController();
    let timedOut = false;
    const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 0;
    const timer = budget > 0
      ? setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')); }, budget)
      : null;
    const onAbort = () => controller.abort(signal.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const started = Date.now();
    let responseText = '';
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      responseText = await response.text();
      if (!response.ok) {
        throw new Error('模型请求失败：HTTP ' + response.status + ' ' + snippet(responseText));
      }
    } catch (error) {
      if (timedOut) throw new Error('模型请求超时（' + String(Math.round(budget)) + 'ms）');
      if (signal && signal.aborted) throw new Error('模型请求已取消');
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }

    let data;
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error('模型服务返回了非 JSON 响应：' + snippet(responseText));
    }
    const message = data && data.choices && data.choices[0] && data.choices[0].message;
    let text = message && message.content;
    if (Array.isArray(text)) {
      text = text.map((part) => (typeof part === 'string' ? part : (part && typeof part.text === 'string' ? part.text : ''))).join('');
    }
    if (typeof text !== 'string') {
      throw new Error('模型响应缺少 choices[0].message.content：' + snippet(data));
    }
    let json;
    if (responseFormat === 'json') json = parseModelJson(text);
    return {
      text,
      ...(json !== undefined ? { json } : {}),
      usage: data.usage,
      model: data.model || model,
      provider: this.id,
      latencyMs: Date.now() - started,
    };
  }
}

/** DSH 宿主桥接：由插件宿主注入 invoke(request)，底层调用哪个模型由宿主决定。 */
export class HostModelProvider extends ModelProvider {
  constructor({
    id = 'dsh-host',
    name = 'DSH 宿主模型',
    invoke,
    capabilities = {},
  } = {}) {
    super({ id, name, capabilities });
    if (typeof invoke !== 'function') throw new TypeError('HostModelProvider 需要宿主注入的 invoke 函数');
    this.invoke = invoke;
  }

  async complete(request = {}) {
    if (!Array.isArray(request.messages) || request.messages.length === 0) {
      throw new TypeError('模型请求需要非空 messages 数组');
    }
    const started = Date.now();
    const response = await this.invoke({ ...request, provider: this.id });
    let normalized;
    if (typeof response === 'string') {
      normalized = { text: response };
    } else if (response && typeof response === 'object') {
      normalized = { ...response };
      if (typeof normalized.text !== 'string' && normalized.json !== undefined) {
        normalized.text = JSON.stringify(normalized.json);
      }
      if (normalized.json === undefined && typeof normalized.text === 'string' && request.responseFormat === 'json') {
        normalized.json = parseModelJson(normalized.text);
      }
    } else {
      throw new Error('DSH 宿主模型返回格式无法识别');
    }
    if (typeof normalized.text !== 'string') throw new Error('DSH 宿主模型返回缺少文本');
    return {
      text: normalized.text,
      ...(normalized.json !== undefined ? { json: normalized.json } : {}),
      usage: normalized.usage,
      model: normalized.model || request.model,
      provider: normalized.provider || this.id,
      latencyMs: normalized.latencyMs ?? (Date.now() - started),
    };
  }
}
