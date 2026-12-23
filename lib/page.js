// 页面侧原语：读状态、点元素。
//
// 所有脚本都是在 OneUp 渲染进程里跑的字符串，由 cdp.Session.evaluate 执行。
// 复杂结构一律 JSON.stringify 成字符串返回，避免 CDP returnByValue 的序列化坑。
//
// ★ 这个文件里最重要的是 CLICK 的四步校验。踩过的坑：
//   区服弹窗的 body（modalContent__KFqd6）是滚动容器（scrollHeight 905 / clientHeight 475），
//   「华北区」的 getBoundingClientRect 给出 top=723 bottom=783，但容器可见底边只到 687。
//   直接按 rect 中心点击，事件落到 footerDefault__NjtTK（底部确定/取消栏），点空。
//   所以必须：scrollIntoView → 重新量 rect → elementFromPoint 校验命中 → 失败重试。
//
// ★ 第二个坑：弹窗里的 .ant-radio-group 不是两个，是三个 ——
//   「上次登录」（只有一条，就是最近登录过的服）、「选择大区」、「选择服务器」。
//   按索引 0/1 取会把「上次登录」当成大区组。所以一律按分组标题定位。

/** 把参数安全嵌进脚本。 */
export function withArgs(script, args) {
  return '(async () => { const __A = ' + JSON.stringify(args) + ';\n' + script + '\n})()';
}

/** 页面里共用的辅助函数，拼在每个脚本前面。 */
export const HELPERS = String.raw`
  const pick = (selector, text, root) => {
    const scope = root || document;
    const list = [...scope.querySelectorAll(selector)];
    if (!text) return list[0] || null;
    const exact = list.find((el) => (el.innerText || '').trim() === text);
    if (exact) return exact;
    return list.find((el) => (el.innerText || '').includes(text)) || null;
  };
  const centerOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const hits = (el, hit) => !!hit && (el === hit || el.contains(hit) || hit.contains(el));
  const visibleIn = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    let anc = el.parentElement;
    while (anc && anc !== document.body) {
      const style = getComputedStyle(anc);
      if (/(auto|scroll)/.test(style.overflowY)) {
        const box = anc.getBoundingClientRect();
        if (r.top < box.top - 1 || r.bottom > box.bottom + 1) return false;
      }
      anc = anc.parentElement;
    }
    return true;
  };
  const reactOnClick = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
    const handler = key ? el[key] && el[key].onClick : undefined;
    if (typeof handler !== 'function') return false;
    handler({ preventDefault() {}, stopPropagation() {}, nativeEvent: {}, currentTarget: el, target: el });
    return true;
  };
  // 把弹窗里的单选组连同标题一起读出来。标题靠向上找祖先的首行文字，
  // 并跳过「首行就是某个选项文字」的祖先（那种祖先没带标题）。
  const labeledGroups = (box) => {
    const groups = [...box.querySelectorAll('.ant-radio-group')];
    return groups.map((group, index) => {
      const items = [...group.querySelectorAll('.ant-radio-wrapper')];
      const itemTexts = items.map((el) => (el.innerText || '').trim());
      let label = '';
      let anc = group.parentElement;
      for (let up = 0; up < 5 && anc && anc !== document.body; up += 1) {
        const line = (((anc.innerText || '').trim().split('\n')[0]) || '').trim();
        if (line && !itemTexts.includes(line) && line.length <= 16) { label = line; break; }
        anc = anc.parentElement;
      }
      return { index, label, items, itemTexts };
    });
  };
  // role: 'zone' | 'server'。优先按标题匹配，拿不到标题时按分组数量推断，
  // 绝不硬编码索引（「上次登录」组会让索引整体后移一位）。
  const resolveGroup = (groups, role) => {
    const wantZone = role === 'zone';
    const byLabel = groups.find((g) => (wantZone ? /大区/.test(g.label) : /服务器/.test(g.label)));
    if (byLabel) return byLabel;
    if (groups.length >= 3) return groups[wantZone ? 1 : 2];
    if (groups.length === 2) return groups[wantZone ? 0 : 1];
    return null;
  };
  const readItems = (group) => group.items.map((el) => ({
    text: (el.innerText || '').trim(),
    checked: el.classList.contains('ant-radio-wrapper-checked'),
  }));
  // 四步点击：滚动 → 重测 → elementFromPoint 校验 → 点。四轮都不过才退回 React 直调。
  const doClick = async (el) => {
    const trace = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const pos = centerOf(el);
      const hit = document.elementFromPoint(pos.x, pos.y);
      const ok = hits(el, hit) && visibleIn(el);
      trace.push({
        attempt,
        center: [Math.round(pos.x), Math.round(pos.y)],
        hitClass: hit ? String(hit.className).slice(0, 60) : null,
        ok,
      });
      if (ok) {
        el.click();
        return { ok: true, text: (el.innerText || '').trim(), center: [Math.round(pos.x), Math.round(pos.y)], trace };
      }
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 120)));
    }
    const viaReact = reactOnClick(el);
    return {
      ok: viaReact,
      viaReact,
      text: (el.innerText || '').trim(),
      trace,
      warning: viaReact
        ? '点击位置校验四轮均未通过，已改用 React onClick 直调'
        : '点击位置校验未通过，且拿不到 React onClick',
    };
  };
`;

/** 读主界面 + 弹窗状态。 */
export const STATE = String.raw`(async () => {
  const q = (sel) => document.querySelector(sel);
  const mainBtn = q('[class*=mainButton]');
  const serverBtn = q('[class*=btnSltServerWrapper]');
  const checkbox = q('.ant-checkbox-input');
  const box = q('.ant-modal-content');
  const title = box ? box.querySelector('[class*=modalTitleBox]') : null;
  const body = document.body.innerText || '';
  const icons = [...document.querySelectorAll('img')]
    .map((img) => img.src || '')
    .filter((src) => src.includes('320817738-'));
  const channels = [...new Set(
    icons.map((src) => (src.match(/320817738-(\d+)/) || [])[1]).filter(Boolean),
  )];
  return JSON.stringify({
    visibility: document.visibilityState,
    mainButtonText: mainBtn ? (mainBtn.innerText || '').trim() : null,
    serverText: serverBtn ? (serverBtn.innerText || '').trim() : null,
    agreed: checkbox ? !!checkbox.checked : null,
    hasModal: !!box,
    modalTitle: title ? (title.innerText || '').trim() : null,
    channelIds: channels,
    canStart: body.includes('开始游戏'),
    playing: body.includes('游戏中'),
  });
})()`;

/**
 * 点一个元素：滚动 → 重测 → 命中校验 → 点击。
 * 参数 { selector, selector2, text, scope, group }；
 * scope 为 'modal' 时只在弹窗内找，group 为 'zone'/'server' 时收窄到对应单选组。
 */
export function clickScript(args) {
  return withArgs(HELPERS + String.raw`
  let scope = document;
  if (__A.scope === 'modal') {
    scope = document.querySelector('.ant-modal-content') || document;
  }
  let candidates = null;
  if (__A.scope === 'modal' && __A.group) {
    const groups = labeledGroups(scope);
    const target = resolveGroup(groups, __A.group);
    if (!target) {
      return JSON.stringify({
        ok: false,
        error: '弹窗里找不到「' + (__A.group === 'zone' ? '大区' : '服务器') + '」分组',
        groupCount: groups.length,
        labels: groups.map((g) => g.label),
      });
    }
    candidates = target.items;
  }
  let el = null;
  if (candidates) {
    if (!__A.text) {
      el = candidates[0] || null;
    } else {
      el = candidates.find((n) => (n.innerText || '').trim() === __A.text)
        || candidates.find((n) => (n.innerText || '').includes(__A.text))
        || null;
    }
  } else {
    el = pick(__A.selector, __A.text, scope);
    if (!el && __A.selector2) el = pick(__A.selector2, __A.text, scope);
  }
  if (!el) {
    const pool = candidates || [...scope.querySelectorAll(__A.selector)];
    const sample = pool.slice(0, 12).map((n) => (n.innerText || '').trim().split('\n')[0]);
    return JSON.stringify({ ok: false, error: '找不到元素', selector: __A.selector, text: __A.text, sample });
  }
  return JSON.stringify(await doClick(el));
`, args);
}

/** 勾上协议复选框。 */
export const AGREE = String.raw`(async () => {
  const input = document.querySelector('.ant-checkbox-input');
  if (!input) return JSON.stringify({ ok: false, error: '找不到协议复选框' });
  if (input.checked) return JSON.stringify({ ok: true, already: true });
  input.click();
  return JSON.stringify({ ok: true, already: false });
})()`;

/** 勾选后复核。 */
export const AGREE_CHECK = String.raw`(async () => {
  const input = document.querySelector('.ant-checkbox-input');
  return JSON.stringify({ agreed: input ? !!input.checked : null });
})()`;

/**
 * 区服弹窗里可选项清单，用于诊断与选择。
 * 返回 { ok, title, groups:[{index,label,items}], zones:[{text,checked}], servers:[...] }。
 * zones / servers 已按标题解析好，调用方不必关心分组顺序。
 */
export const MODAL_ITEMS = withArgs(HELPERS + String.raw`
  const box = document.querySelector('.ant-modal-content');
  if (!box) return JSON.stringify({ ok: false, error: '区服弹窗没打开' });
  const groups = labeledGroups(box);
  const zone = resolveGroup(groups, 'zone');
  const server = resolveGroup(groups, 'server');
  const title = box.querySelector('[class*=modalTitleBox]');
  return JSON.stringify({
    ok: true,
    title: title ? (title.innerText || '').trim() : null,
    groups: groups.map((g) => ({ index: g.index, label: g.label, items: readItems(g) })),
    zones: zone ? readItems(zone) : [],
    servers: server ? readItems(server) : [],
    zoneLabel: zone ? zone.label : null,
    serverLabel: server ? server.label : null,
  });
`, {});

/**
 * 点弹窗底部的「确定」。
 *
 * ★ 这里没有 <button>：底部栏是 <div class="buttonSimple__lEeDq isPrimary__QKm-6">
 *   里面套 <span class="buttonText__ViAAb">确定</span>，footer 里 querySelectorAll('button')
 *   返回 0 个。所以必须按文字找元素，而且优先点最内层的 span（外层 div 的 click
 *   也能冒泡到 React 的 onClick，但点内层更贴近真实用户操作）。
 */
export const CONFIRM_MODAL = withArgs(HELPERS + String.raw`
  const box = document.querySelector('.ant-modal-content');
  if (!box) return JSON.stringify({ ok: false, error: '区服弹窗没打开' });
  const footer = box.querySelector('[class*=footerDefault]');
  if (!footer) return JSON.stringify({ ok: false, error: '找不到弹窗底部栏' });
  // 先试原生 button，再退回按文字找可点元素。
  const native = [...footer.querySelectorAll('button')];
  let target = native.find((b) => /确定|确认/.test(b.innerText || '')) || native[0] || null;
  if (!target) {
    const leaves = [...footer.querySelectorAll('*')].filter((el) => {
      const own = (el.innerText || '').trim();
      return /^(确定|确认)$/.test(own) && el.children.length === 0;
    });
    target = leaves[0] || null;
    if (!target) {
      const anyEl = [...footer.querySelectorAll('*')].filter((el) => /确定|确认/.test((el.innerText || '').trim()));
      target = anyEl[anyEl.length - 1] || null;
    }
  }
  if (!target) {
    return JSON.stringify({
      ok: false,
      error: '底部栏里找不到「确定」',
      footerText: (footer.innerText || '').trim(),
    });
  }
  const result = await doClick(target);
  return JSON.stringify({
    ok: result.ok,
    label: result.text,
    via: native.length > 0 ? 'native-button' : 'div-button',
    warning: result.warning || null,
  });
`, {});

/** 关掉当前弹窗（点右上角 X），失败就按 ESC。 */
export const CLOSE_MODAL = String.raw`(async () => {
  const close = document.querySelector('.ant-modal-close');
  if (close) { close.click(); return JSON.stringify({ ok: true, via: 'close-button' }); }
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
  return JSON.stringify({ ok: true, via: 'escape' });
})()`;