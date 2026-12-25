// DNF 助手的浏览器半边：插件页上的「登录令牌」卡片。
//
// 只做一件事——把令牌状态显示出来，并提供「更新令牌」按钮。
// 所有真实逻辑都在 Host 的 lib/tokenops.js，这里通过 POST 路由 api/dnf-helper-token
// 调过去，和 agent 工具 dnf_token 走的是同一份实现。
//
// 约束（见 skills/cordis-plugin-development/practices.md）：
// - 不 require 任何 Harness Client 包（版本会变、没有类型检查、抛错会让 slot 白屏）；
// - 样式只用 --dsw-alias-* 主题 token，明暗主题自动跟随；
// - factory 本身无副作用，资源在 apply 里用 ctx.effect 注册并返回清理函数。
window.__ModuleLoader__.load({
  id: '@local/dnf-helper',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    // 与 Host 侧 lib/bridge.js 的 BRIDGE_PREFIX 必须一致。
    const BRIDGE_PATH = 'api/dnf-helper-token';
    const bridgeUrl = (endpoint) => {
      try {
        return new URL(`${BRIDGE_PATH}/${endpoint}`, document.baseURI).toString();
      } catch {
        return `/${BRIDGE_PATH}/${endpoint}`;
      }
    };

    async function post(endpoint, body, timeoutMs) {
      const timeout = timeoutMs ?? 30000;
      let response;
      try {
        response = await fetch(bridgeUrl(endpoint), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body ?? {}),
          signal: AbortSignal.timeout(timeout),
        });
      } catch (error) {
        if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('请求超时（' + Math.round(timeout / 1000) + ' 秒），后台可能仍在执行，稍后刷新状态看看');
        }
        throw new Error('连不上宿主：' + (error && error.message ? error.message : String(error)));
      }
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error(`服务返回的不是 JSON（HTTP ${response.status}）`);
      }
      if (!payload || payload.ok !== true) {
        throw new Error(payload?.error ?? `请求失败（HTTP ${response.status}）`);
      }
      return payload.value;
    }

    //#region 样式
    const CSS = [
      '.dsh-dnf-card{display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;}',
      '.dsh-dnf-title{font-weight:600;font-size:14px;margin:0;}',
      '.dsh-dnf-hint{color:var(--dsw-alias-label-secondary);font-size:12px;margin:0;}',
      '.dsh-dnf-list{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;list-style:none;}',
      '.dsh-dnf-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);}',
      '.dsh-dnf-who{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 160px;}',
      '.dsh-dnf-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.dsh-dnf-meta{color:var(--dsw-alias-label-secondary);font-size:12px;}',
      '.dsh-dnf-tag{font-size:12px;padding:1px 6px;border-radius:4px;border:1px solid currentColor;}',
      '.dsh-dnf-tag[data-tone="ok"]{color:var(--dsw-alias-state-success-primary);}',
      '.dsh-dnf-tag[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary);}',
      '.dsh-dnf-tag[data-tone="bad"]{color:var(--dsw-alias-state-error-primary);}',
      '.dsh-dnf-actions{display:flex;gap:8px;flex-wrap:wrap;}',
      '.dsh-dnf-launchactions{align-items:center;}',
      '.dsh-dnf-launchactions .dsh-dnf-btn{flex:0 0 auto;width:auto;height:28px;min-width:0;box-sizing:border-box;padding:0 12px;line-height:1;white-space:nowrap;word-break:keep-all;}',
      '.dsh-dnf-btn{font:inherit;font-size:12px;padding:4px 10px;border-radius:6px;cursor:pointer;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);white-space:nowrap;}',
      '.dsh-dnf-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);}',
      '.dsh-dnf-btn:disabled{opacity:.5;cursor:default;}',
      '.dsh-dnf-btn[data-variant="primary"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);}',
      '.dsh-dnf-panel{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);}',
      '.dsh-dnf-steps{margin:0;padding-left:18px;color:var(--dsw-alias-label-secondary);font-size:12px;}',
      '.dsh-dnf-link{color:var(--dsw-alias-brand-primary);word-break:break-all;}',
      '.dsh-dnf-input{font:inherit;font-size:12px;width:100%;box-sizing:border-box;padding:6px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);resize:vertical;min-height:56px;}',
      '.dsh-dnf-error{color:var(--dsw-alias-state-error-primary);font-size:12px;margin:0;}',
      '.dsh-dnf-ok{color:var(--dsw-alias-state-success-primary);font-size:12px;margin:0;}',
      // 设置页分区：容器与行样式对齐宿主 GeneralSection 的节奏（行分隔线、16px 内边距）。
      '.dsh-dnf-section{display:flex;flex-direction:column;width:100%;box-sizing:border-box;padding:0;gap:0;}',
      '.dsh-dnf-sechead{display:flex;flex-direction:column;gap:4px;padding:16px 0 8px;}',
      '.dsh-dnf-divider{height:1px;background:var(--dsw-alias-border-l2);margin:20px 0 16px;}',
      '.dsh-dnf-srow{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);}',
      '.dsh-dnf-srow:last-child{border-bottom:none;}',
      '.dsh-dnf-srow-end{justify-content:flex-end;}',
      '.dsh-dnf-svalue .dsh-dnf-btn{flex:0 0 auto;white-space:nowrap;}',
      '.dsh-dnf-slabel{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 auto;}',
      '.dsh-dnf-stitle{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-sdesc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-dnf-svalue{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;flex:0 1 auto;max-width:58%;}',
      // 密钥行：右上角一行「当前 xxx」，下方控件横向靠右；手动态把控件换成输入框 + 保存/取消。
      '.dsh-dnf-srow-wide .dsh-dnf-slabel{flex:1 1 38%;}',
      '.dsh-dnf-srow-wide .dsh-dnf-svalue{max-width:100%;flex:1 1 62%;justify-content:flex-end;}',
      '.dsh-dnf-keycell{display:flex;flex-direction:column;align-items:flex-end;gap:8px;width:100%;}',
      '.dsh-dnf-keynow{font-family:var(--dsw-font-family-mono, ui-monospace, monospace);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.dsh-dnf-keyform{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;width:100%;}',
      '.dsh-dnf-input-wide{font:inherit;font-size:12px;box-sizing:border-box;flex:1 1 160px;min-width:140px;height:30px;padding:4px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-code{font-family:var(--dsw-font-family-mono, ui-monospace, monospace);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.dsh-dnf-select{font:inherit;font-size:12px;padding:4px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);}',
      // 页签条：与宿主设置页的 tab 观感对齐，靠底色与下划线区分选中项。
      '.dsh-dnf-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l2);margin:0 0 4px;}',
      '.dsh-dnf-tab{font:inherit;font-size:13px;padding:8px 12px;cursor:pointer;border:none;background:none;color:var(--dsw-alias-label-secondary);border-bottom:2px solid transparent;margin-bottom:-1px;}',
      '.dsh-dnf-tab:hover{color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-tab[data-active="true"]{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary);}',
      // 工具测试：左列工具清单，右列参数与结果。
      '.dsh-dnf-tools{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;container-type:inline-size;}',
      '.dsh-dnf-toolist{display:flex;flex-direction:column;gap:2px;flex:0 0 300px;min-width:240px;max-width:340px;max-height:220px;overflow:auto;padding-right:2px;}',
      '.dsh-dnf-toolitem{display:flex;flex-direction:column;gap:2px;font:inherit;font-size:13px;line-height:18px;text-align:left;padding:8px 10px;border-radius:6px;cursor:pointer;border:1px solid transparent;background:none;color:var(--dsw-alias-label-primary);white-space:normal;word-break:break-word;}',
      '.dsh-dnf-toolitem:hover{background:var(--dsw-alias-bg-layer-2);}',
      '.dsh-dnf-toolitem[data-active="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);}',
      '.dsh-dnf-toolitem[data-active="true"] .dsh-dnf-toolname{color:var(--dsw-alias-brand-primary);}',
      '.dsh-dnf-toolname{font-weight:600;color:inherit;}',
      '.dsh-dnf-toolsub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-dnf-toolpane{display:flex;flex-direction:column;gap:10px;flex:1 1 360px;min-width:260px;}',
      // 右栏被挤到下一行时，工具清单跟着铺满整行；高度保持 420px 不变。
      '@container (max-width: 680px){',
      '  .dsh-dnf-toolist{flex:1 1 100%;max-width:none;}',
      '  .dsh-dnf-toolpane{min-width:0;}',
      '}',
      '.dsh-dnf-toolhead{display:flex;flex-direction:column;gap:4px;}',
      '.dsh-dnf-tooltitle{font-size:14px;font-weight:600;margin:0;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-rawname{font-size:12px;color:var(--dsw-alias-label-secondary);margin:0;}',
      '.dsh-dnf-rawcode{font-family:var(--dsw-font-family-mono, ui-monospace, monospace);font-size:12px;padding:1px 6px;border-radius:4px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-guide{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);}',
      '.dsh-dnf-guidehead{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;font:inherit;padding:0;border:none;background:none;color:var(--dsw-alias-label-primary);cursor:pointer;}',
      '.dsh-dnf-guidetri{flex:0 0 auto;font-size:11px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-dnf-guidebody{display:flex;flex-direction:column;gap:8px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l2);}',
      '.dsh-dnf-sechead-row{flex-direction:row;align-items:flex-start;justify-content:space-between;gap:12px;}',
      '.dsh-dnf-sechead-text{display:flex;flex-direction:column;gap:4px;min-width:0;}',
      '.dsh-dnf-sechead-row .dsh-dnf-btn{flex:0 0 auto;}',
      '.dsh-dnf-req{color:var(--dsw-alias-state-error-primary);}',
      '.dsh-dnf-field{display:flex;flex-direction:column;gap:2px;}',
      '.dsh-dnf-flabel{font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-fdesc{font-size:11px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-dnf-pre{font-family:var(--dsw-font-family-mono, ui-monospace, monospace);font-size:12px;line-height:1.5;margin:0;padding:10px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);max-height:320px;overflow:auto;white-space:pre-wrap;word-break:break-word;}',
      '.dsh-dnf-devicegrid{display:flex;flex-direction:column;gap:10px;}',
      '.dsh-dnf-devicegrid .dsh-dnf-field{width:100%;}',
      '.dsh-dnf-devicegrid .dsh-dnf-input-wide{flex:0 0 auto;width:100%;min-width:0;height:34px;}',
      '.dsh-dnf-deviceid{display:flex;flex-direction:column;gap:6px;padding-top:2px;}',
      // 区服视图：三种排布共用一套行样式，右上角一个按钮循环切换。
      '.dsh-dnf-zones{display:flex;flex-direction:column;gap:10px;}',
      '.dsh-dnf-zbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
      '.dsh-dnf-zmeta{color:var(--dsw-alias-label-secondary);font-size:12px;flex:1 1 auto;min-width:0;}',
      '.dsh-dnf-zsearch{display:flex;align-items:center;gap:8px;flex:1 1 240px;min-width:180px;}',
      '.dsh-dnf-zinput{font:inherit;font-size:12px;box-sizing:border-box;flex:1 1 auto;min-width:120px;height:30px;padding:4px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-zgroup{display:flex;flex-direction:column;gap:4px;}',
      '.dsh-dnf-zgrouphead{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;}',
      '.dsh-dnf-zgrouptitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);margin:0;}',
      '.dsh-dnf-zarealist{display:flex;flex-direction:column;gap:2px;}',
      '.dsh-dnf-zarea{display:flex;flex-direction:column;gap:2px;border-radius:6px;}',
      '.dsh-dnf-zareabtn{display:flex;align-items:center;gap:8px;width:100%;font:inherit;font-size:13px;line-height:20px;text-align:left;padding:6px 8px;border-radius:6px;cursor:pointer;border:1px solid transparent;background:none;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-zareabtn:hover{background:var(--dsw-alias-bg-layer-2);}',
      '.dsh-dnf-zareabtn[data-open="true"]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2);}',
      '.dsh-dnf-zarrow{flex:0 0 12px;color:var(--dsw-alias-label-secondary);font-size:11px;}',
      '.dsh-dnf-zareaname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.dsh-dnf-zservers{display:flex;flex-wrap:wrap;gap:4px;padding:2px 0 6px 22px;}',
      '.dsh-dnf-zchip{font-size:12px;line-height:18px;padding:1px 6px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);white-space:nowrap;}',
      '.dsh-dnf-zchip[data-hit="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);}',
      '.dsh-dnf-zhit{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.dsh-dnf-ztag{flex:0 0 auto;font-size:11px;line-height:16px;padding:0 5px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);}',
      // 参数行：输入框右侧的「选择」按钮，与输入框同一行不换行。
      '.dsh-dnf-fieldrow{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:nowrap;}',
      '.dsh-dnf-fieldrow .dsh-dnf-input{flex:1 1 auto;min-width:0;}',
      '.dsh-dnf-fieldrow .dsh-dnf-btn{flex:0 0 auto;}',
      '.dsh-dnf-fieldrow .dsh-dnf-linput{flex:1 1 0;width:auto;min-width:0;}',
      '.dsh-dnf-srow-stack .dsh-dnf-fieldrow{width:100%;}',
      '.dsh-dnf-fieldrow-fill{width:100%;}',
      // QQ 号组合框：输入 + 下拉候选，手动输入永远保留。
      '.dsh-dnf-combo{position:relative;flex:1 1 auto;min-width:0;}',
      '.dsh-dnf-combomenu{position:absolute;left:0;right:0;top:100%;z-index:40;margin-top:2px;max-height:220px;overflow:auto;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);box-shadow:0 8px 24px rgba(0,0,0,.18);}',
      '.dsh-dnf-comboitem{display:flex;align-items:center;gap:6px;width:100%;font:inherit;font-size:12px;line-height:18px;text-align:left;padding:5px 8px;border:none;background:none;color:var(--dsw-alias-label-primary);cursor:pointer;}',
      '.dsh-dnf-comboitem:hover,.dsh-dnf-comboitem[data-active="true"]{background:var(--dsw-alias-bg-layer-2);}',
      '.dsh-dnf-combohint{font-size:11px;line-height:16px;padding:5px 8px;color:var(--dsw-alias-label-secondary);}',
      // 悬浮窗：区服选择器与角色选择器共用，嵌套时 layer=2 盖在上面。
      '.dsh-dnf-modal-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.45);}',
      '.dsh-dnf-modal{display:flex;flex-direction:column;gap:10px;width:min(760px,100%);max-height:80vh;overflow:auto;padding:16px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);box-shadow:0 12px 32px rgba(0,0,0,.28);}',
      '.dsh-dnf-modalhead{display:flex;align-items:center;justify-content:space-between;gap:10px;}',
      '.dsh-dnf-modaltitle{font-size:14px;font-weight:600;margin:0;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-modalclose{font-size:18px;line-height:20px;width:24px;height:24px;padding:0;border:none;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer;}',
      '.dsh-dnf-zarearow{display:flex;align-items:center;gap:6px;}',
      '.dsh-dnf-zarearow .dsh-dnf-zareabtn{flex:1 1 auto;min-width:0;}',
      '.dsh-dnf-zpickbtn{flex:0 0 auto;font:inherit;font-size:12px;padding:2px 8px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-brand-primary);cursor:pointer;}',
      '.dsh-dnf-zchipbtn{display:inline-flex;align-items:center;gap:5px;font:inherit;cursor:pointer;}',
      '.dsh-dnf-zpicktag{font-size:11px;color:var(--dsw-alias-brand-primary);}',
      // 角色选择器：筛选区 + 可滚动列表 + 加载更多。
      '.dsh-dnf-rolefilters{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;padding:10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);}',
      '.dsh-dnf-rolelist{display:flex;flex-direction:column;gap:4px;max-height:320px;overflow:auto;}',
      '.dsh-dnf-roleitem{display:flex;flex-direction:column;gap:2px;width:100%;font:inherit;font-size:12px;line-height:18px;text-align:left;padding:7px 9px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;}',
      '.dsh-dnf-roleitem:hover{border-color:var(--dsw-alias-brand-primary);}',
      '.dsh-dnf-rolemeta{font-size:11px;color:var(--dsw-alias-label-secondary);}',
      // 启动器页签：状态行、配置表单、步骤列表与区服标签。
      '.dsh-dnf-srow-stack{flex-direction:column;align-items:stretch;gap:8px;}',
      '.dsh-dnf-srow-stack .dsh-dnf-svalue{max-width:none;justify-content:flex-start;}',
      // 启动行：标题与按钮同一层，说明文字另起一层铺满整行，避免被窄列挤压/截断。
      '.dsh-dnf-srow-launch{flex-direction:column;align-items:stretch;gap:8px;}',
      '.dsh-dnf-srow-top{display:flex;align-items:center;justify-content:space-between;gap:24px;width:100%;}',
      '.dsh-dnf-srow-top .dsh-dnf-slabel{flex:1 1 auto;}',
      '.dsh-dnf-srow-top .dsh-dnf-svalue{flex:0 0 auto;max-width:none;justify-content:flex-end;}',
      '.dsh-dnf-sdesc-below{width:100%;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:break-word;word-break:normal;}',
      // OneUp 路径：输入框独占整行剩余宽度。
      '.dsh-dnf-oneup-row .dsh-dnf-svalue{width:100%;max-width:100%;flex:1 1 auto;justify-content:flex-start;}',
      '.dsh-dnf-oneup-row .dsh-dnf-fieldrow{width:100%;}',
      '.dsh-dnf-oneup-row .dsh-dnf-linput{flex:1 1 0;width:100%;}',
      '.dsh-dnf-grouptitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin:0;padding:16px 0 0;}',
      '.dsh-dnf-linput{font:inherit;font-size:13px;box-sizing:border-box;width:100%;height:32px;padding:0 10px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);outline:none;}',
      '.dsh-dnf-linput:focus{border-color:var(--dsw-alias-brand-primary);}',
      '.dsh-dnf-linput-narrow{width:150px;}',
      '.dsh-dnf-tag[data-tone="muted"]{color:var(--dsw-alias-label-tertiary);}',
      '.dsh-dnf-chips{display:flex;flex-wrap:wrap;gap:6px;}',
      '.dsh-dnf-chip{font-size:12px;line-height:18px;padding:2px 8px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);}',
      '.dsh-dnf-chip[data-checked="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:600;}',
      '.dsh-dnf-lsteps{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:18px;}',
      '.dsh-dnf-lstep{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;}',
      '.dsh-dnf-lstep-mark{flex:none;font-weight:600;}',
      '.dsh-dnf-lstep[data-ok="true"] .dsh-dnf-lstep-mark{color:var(--dsw-alias-state-success-primary);}',
      '.dsh-dnf-lstep[data-ok="false"] .dsh-dnf-lstep-mark{color:var(--dsw-alias-state-error-primary);}',
      '.dsh-dnf-lstep-time{color:var(--dsw-alias-label-tertiary);flex:none;}',
      '.dsh-dnf-lstep-detail{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;flex:1 1 200px;}',
    ].join('\n');

    // 样式表只挂一次。bundle 页和 row 页可能同时挂两个卡片，谁卸载谁删会
    // 把另一个还在用的样式一起抽走，所以按 id 去重、不在卸载时删除。
    const STYLE_ID = 'dsh-dnf-helper-css';
    function ensureCss() {
      if (typeof document === 'undefined') return;
      if (document.getElementById(STYLE_ID) !== null) return;
      const tag = document.createElement('style');
      tag.id = STYLE_ID;
      tag.dataset.pluginCss = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }
    //#endregion

    //#region 文案（跟随宿主语言）
    const DICT = {
      zh: {
        title: '登录令牌',
        loading: '正在读取令牌…',
        empty: '还没有登录任何账号。在对话里说「登录 DNF 助手」走一次扫码即可。',
        daysLeft: '还剩 {n} 天',
        expired: '已过期',
        noExpiry: '有效期未知',
        refresh: '更新令牌',
        remove: '删除',
        cancel: '取消',
        openAuth: '打开授权页',
        submit: '提交回调地址',
        callbackPlaceholder: '把扫码后跳转的整段地址粘到这里（auth://tauth.qq.com/#access_token=...）',
        savedAt: '保存于 {d}',
        removing: '正在删除…',
        submitting: '正在提交…',
        refreshing: '正在准备授权页…',
        done: '已更新。',
        removed: '已删除。',
        nav: 'DNF 助手',
        secConfigTitle: '插件配置',
        secWorkDir: '数据目录',
        secWorkDirDesc: '角色快照、服务器缓存与 config.json 都在这里。',
        secWorkDirPick: '选择目录',
        secMoveConfirm: '确定把数据移动到以下目录吗？目标目录必须是空目录：{dir}',
        secMoveDone: '数据已移动到 {dir}。',
        secMovePickFail: '浏览器没给出目录的本地路径（只有桌面端能给）。',
        secMoveBusy: '正在移动…',
        secKey: 'XXTEA 密钥',
        secKeyDesc: '客户端升级后会变，变了以后所有请求都会报「响应无法解密」。',
        secKeyCurrent: '当前 {key}',
        secKeyPlaceholder: '16 位十六进制',
        saving: '保存中…',
        secSet: '保存',
        secManual: '手动',
        secExtract: '从 APK 提取',
        secExtracting: '正在提取…',
        secExtractDone: '已从 APK 提取并验证，密钥已更新。',
        secKeyInvalid: '密钥需要是 16 位十六进制，例如 502ccc35a0e27a28。',
        secGame: '默认游戏',
        secGameDesc: '端游侧已实现；手游侧接口尚未验证，切过去后角色相关工具会明确报错。',
        secDevice: '设备指纹',
        secDeviceValue: '共 {n} 项，与真实客户端一致',
        secDeviceConfig: '配置',
        secDeviceTitle: '配置设备指纹',
        secDeviceDesc: '不推荐修改。改错会被服务端拒绝，且错误信息不会说明原因。cDeviceId 每台安装随机生成。',
        secDeviceSaved: '设备指纹已更新。',
        secDeviceRandom: '随机生成本机设备 ID',
        secDeviceRandomHint: '只改当前草稿，点「保存」后才写入；更换设备 ID 后可能需要重新登录账号。',
        secReset: '恢复默认',
        secResetDesc: '密钥回内置值、游戏回端游、设备指纹回内置指纹；设备 ID 会重新随机生成。',
        secSaved: '已保存。',
        secResetDone: '已恢复默认，设备 ID 已重新生成。',
        secApkPickFail: '浏览器没给出 APK 的本地路径（只有桌面端能给）。请确认 APK 在本机后重试，或点「手动」直接输入密钥。',
        tabConfig: '配置',
        tabTools: '工具测试',
        tabLauncher: '启动器',
        lchTitle: 'DNF 启动器',
        lchHint: '通过 CDP 驱动 OneUp 启动器完成「勾协议 → 选大区 → 选服务器 → 点开始游戏」，不经过 WeGame 界面。',
        lchRefresh: '刷新状态',
        lchRefreshing: '刷新中…',
        lchReading: '正在读取…',
        lchNotRead: '尚未读取',
        lchGroupStatus: '运行状态',
        lchOneup: 'OneUp 进程',
        lchOneupDesc: 'OneUp 启动器本体是否在运行。',
        lchRunning: '运行中',
        lchNotRunning: '未运行',
        lchProcCount: '共 {n} 个进程（PID {pids}）',
        lchCdpPort: '调试端口',
        lchCdpPortDesc: '启动时带的 --remote-debugging-port，本插件靠它驱动界面。',
        lchCdpOk: 'CDP 可达',
        lchCdpBad: 'CDP 不可达',
        lchProto: ' · 协议 {p}',
        lchPortOwner: '端口 {port} 被 PID {pid} 占用',
        lchPortFree: '端口 {port} 无监听',
        lchDnf: 'DNF',
        lchDnfDesc: '游戏本体是否已经起来。',
        lchUi: '启动器界面',
        lchUiDesc: '按钮文案、当前区服与协议勾选状态（读不到多半是 OneUp 没带调试端口）。',
        lchInGame: '游戏中',
        lchUnrecognized: '未识别',
        lchAgreed: '协议已勾选',
        lchNotAgreed: '协议未勾选',
        lchModal: '弹窗：{t}',
        lchModalUnknown: '未知',
        lchUiNoRead: 'CDP 已连上，但读不到主界面（界面可能还没渲染好）',
        lchUiHint: 'OneUp 没带调试端口在跑；需先关闭它，或把 killExisting 设为 true 再启动',
        lchCfgGroup: '启动器配置',
        lchUnsaved: '（有未保存的修改）',
        lchExe: 'OneUp 路径',
        lchExeDesc: 'OneUp 1.0.0.0 目录下 client.exe 的完整路径。OneUp 没在跑时冷启动必须填这项。',
        lchExePh: '例如 D:\\MyGame\\...\\OneUp\\1.0.0.0\\client.exe',
        lchExePick: '选择文件',
        lchExePickFail: '浏览器没给出文件的本地路径（只有桌面端能给）。请确认文件在本机后重试，或手动输入路径。',
        lchPort: '调试端口',
        lchPortDesc: 'OneUp 启动时带 --remote-debugging-port 的端口，默认 9222。',
        lchServer: '服务器',
        lchServerDesc: '可手填服务器；点「选择」挑服务器时会自动补全大区配置。留空表示不切区服。',
        lchServerPh: '如 华北1区',
        lchPick: '选择',
        lchPickServer: '选择服务器',
        lchSaving: '保存中…',
        lchSaveBtn: '保存配置',
        lchLaunch: '启动游戏',
        lchLaunchDesc: '默认快速启动：连上 OneUp 取登录态（OneUp 保持运行；OneUp 需要管理员权限，未启动时请先手动以管理员身份打开并登录），由插件自建 RPC 服务并直接拉起 DNF，等登录成功；fastLaunch=false 时走旧流程：勾协议、切区服、点「开始游戏」。会真的拉起 DNF，不可撤销。',
        lchLaunching: '启动中，请稍候…',
        lchLaunchBtn: '启动游戏',
        lchConfirm: '会真的启动 OneUp（必要时重启它）并拉起 DNF，确定继续？',
        lchLaunchDone: '启动流程完成',
        lchLaunchNotOk: '启动流程返回未成功，请看下方步骤',
        lchLaunchOkTitle: '启动流程：完成',
        lchLaunchFailTitle: '启动流程：未成功',
        lchLaunchMeta: '复用已有启动器：{reused} · 目标区服：{zone} / {server}',
        lchYes: '是',
        lchNo: '否',
        lchNoSteps: '没有步骤记录。',
        lchPortInvalid: '调试端口需要是正整数',
        lchConfigSaved: '配置已保存：{file}',
        lchTimeout: '请求超时（{s} 秒），后台可能仍在执行，稍后刷新状态看看',
        lchConnFail: '连不上宿主：{e}',
        toolsTitle: '工具测试',
        toolsDesc: '直接调用本插件注册的工具，与 agent 调用的是同一份实现。参数按工具的 schema 生成，可选参数留空不会发送（使用工具默认值）；roleId 为必填的工具可用选择器自动补齐隐藏的大区 / 服务器 / 账号。',
        toolsLoading: '正在读取工具列表…',
        toolsPick: '选一个工具',
        toolsParams: '参数',
        toolsNoParams: '这个工具没有参数，直接运行。',
        toolsRun: '运行',
        toolsRunning: '运行中…',
        toolsResult: '结果',
        toolsReload: '重新读取工具列表',
        toolsFailed: '运行失败',
        toolsRequired: '必填',
        toolsOptional: '可选',
        toolsType: '类型',
        toolsDefault: '默认',
        toolsRange: '范围',
        toolsTrue: '是',
        toolsFalse: '否',
        toolsGuideTitle: '如何调试',
        toolsGuide1: '在左侧清单（窄屏时在上方）选一个工具，右侧会显示它的用途、原始工具名、调试步骤与参数。',
        toolsGuide2: '带 * 的是必填项，留空会拦截运行；其余参数留空不会发送，工具会使用自己的默认值。',
        toolsGuide3: '需要角色的工具，在 roleId 输入框右侧点「选择角色」列出角色供选；有「填入最近角色」按钮时可快速回填，也可先运行 dnf_roles 再从结果里复制 ID。',
        toolsGuide4: '点「运行」调用的是宿主注册的同一份实现，结果显示在下方；带「含写操作」标记的工具包含会真实修改数据或启动游戏的动作，执行前请确认参数。',
        toolsSteps: '调试步骤',
        toolsRawName: '工具名',
        toolsWrite: '含写操作',
        toolsFillRole: '填入最近角色',
        toolsFillRoleFail: '本地还没有角色数据，先运行 dnf_sync_roles。',
        toolsFillExample: '填入示例参数',
        toolsClear: '清空参数',
        toolsRequiredMissing: '还缺必填参数：{names}',
        toolsBadJson: '参数 {name} 需要 JSON，实际：{value}',
        toolsBadNumber: '参数 {name} 需要数字，实际：{value}',
        // 参数辅助输入：区服选择器 / QQ 下拉 / 角色选择器。
        toolsSelect: '选择',
        toolsPickZone: '选择区服',
        toolsPickZoneTitle: '选择区服',
        toolsPickServerTitle: '选择服务器',
        toolsPickAreaTitle: '选择此大区',
        toolsPickClose: '关闭',
        toolsPickRole: '选择角色',
        toolsPickRoleTitle: '选择角色',
        toolsRoleAutoFill: '选择角色后，大区 / 服务器 / 账号会自动带入，不用单独填写。',
        toolsRoleFilter: '筛选条件',
        toolsRoleFetch: '获取角色',
        toolsRoleFetching: '获取中…',
        toolsRoleLoadMore: '加载更多',
        toolsRoleCount: '已显示 {shown} / 共 {total} 个角色',
        toolsRoleEmpty: '没有匹配的角色。',
        toolsRoleNoFilter: '当前没有可用的筛选条件，先填下面几项再点「获取角色」。',
        toolsAccountLoading: '读取已登录账号…',
        toolsAccountEmpty: '还没有登录任何账号，可手动输入 QQ 号。',
        toolsAccountNoMatch: '没有匹配的已登录 QQ，将按手输值使用。',
        toolsAccountExpired: '已过期',
        toolsAccountError: '读取账号失败：{msg}',
        // 区服视图：三个页签共用一套文案，视图名与按钮文案保持一致。
        tabZones: '区服视图',
        viewIsp: '电信 / 网通',
        viewAll: '全部大区',
        viewCross: '跨区',
        viewNext: '切到{name}',
        viewRefresh: '刷新清单',
        viewLoading: '正在读取区服清单…',
        viewEmpty: '本地还没有服务器清单。在对话里跑一次 dnf_servers，或点上面的「刷新清单」。',
        viewMeta: '{areas} 个大区 · {servers} 台服务器 · 缓存于 {at}',
        viewMetaNoDate: '{areas} 个大区 · {servers} 台服务器',
        viewCount: '{n} 台',
        viewSearch: '搜索大区或服务器，回车跳到第一条',
        viewSearchBtn: '跳转',
        viewRefreshing: '刷新中…',
        viewSearchEmpty: '没找到匹配「{q}」的大区或服务器。',
        viewSearchHit: '已跳到 {name}',
        viewUnknownIsp: '未分类',
        viewIspTelecom: '电信',
        viewIspUnicom: '网通',
        viewUncategorized: '未收录到跨区',
        viewWarn: '清单与本地归属表有出入：{list}',
      },
      en: {
        title: 'Login tokens',
        loading: 'Reading tokens…',
        empty: 'No account signed in yet. Ask the agent to sign in to the DNF helper to scan a QR code once.',
        daysLeft: '{n} days left',
        expired: 'Expired',
        noExpiry: 'Expiry unknown',
        refresh: 'Refresh token',
        remove: 'Remove',
        cancel: 'Cancel',
        openAuth: 'Open authorisation page',
        submit: 'Submit callback URL',
        callbackPlaceholder: 'Paste the whole redirected URL here (auth://tauth.qq.com/#access_token=...)',
        savedAt: 'Saved {d}',
        removing: 'Removing…',
        submitting: 'Submitting…',
        refreshing: 'Preparing the authorisation page…',
        done: 'Updated.',
        removed: 'Removed.',
        nav: 'DNF Helper',
        secConfigTitle: 'Plugin configuration',
        secWorkDir: 'Data directory',
        secWorkDirDesc: 'Role snapshots, the server cache and config.json live here.',
        secWorkDirPick: 'Choose directory',
        secMoveConfirm: 'Move the data to this directory? The target must be empty: {dir}',
        secMoveDone: 'Data moved to {dir}.',
        secMovePickFail: 'The browser did not expose the directory path (only the desktop app can).',
        secMoveBusy: 'Moving…',
        secKey: 'XXTEA key',
        secKeyDesc: 'Changes with client updates; once it does, every request reports an undecryptable response.',
        secKeyCurrent: 'current {key}',
        secKeyPlaceholder: '16 hex digits',
        saving: 'Saving…',
        secSet: 'Save',
        secManual: 'Manual',
        secExtract: 'Extract from APK',
        secExtracting: 'Extracting…',
        secExtractDone: 'Extracted from the APK and verified; the key is updated.',
        secKeyInvalid: 'The key must be 16 hex digits, e.g. 502ccc35a0e27a28.',
        secGame: 'Default game',
        secGameDesc: 'The PC client is implemented; the mobile API is unverified, so role tools report an explicit error after switching.',
        secDevice: 'Device fingerprint',
        secDeviceValue: '{n} fields, matching the real client',
        secDeviceConfig: 'Configure',
        secDeviceTitle: 'Configure device fingerprint',
        secDeviceDesc: 'Not recommended. A wrong value is rejected by the server without a clear error. cDeviceId is generated randomly for each installation.',
        secDeviceSaved: 'Device fingerprint updated.',
        secDeviceRandom: 'Generate a random device ID for this machine',
        secDeviceRandomHint: 'This only changes the draft; click Save to persist it. Changing the device ID may require signing in again.',
        secReset: 'Restore defaults',
        secResetDesc: 'Resets the key, the game and the device fingerprint to their built-in values; the device ID is regenerated randomly.',
        secSaved: 'Saved.',
        secResetDone: 'Defaults restored; the device ID was regenerated.',
        secApkPickFail: 'The browser did not expose the APK path (only the desktop app can). Make sure the APK is on this machine, or use Manual to type the key.',
        tabConfig: 'Configuration',
        tabTools: 'Tool tester',
        tabLauncher: 'Launcher',
        lchTitle: 'DNF Launcher',
        lchHint: 'Drives the OneUp launcher through CDP: accept the agreement, pick a zone and server, then click Start. WeGame UI is not used.',
        lchRefresh: 'Refresh status',
        lchRefreshing: 'Refreshing…',
        lchReading: 'Loading…',
        lchNotRead: 'Not loaded',
        lchGroupStatus: 'Status',
        lchOneup: 'OneUp process',
        lchOneupDesc: 'Whether the OneUp launcher itself is running.',
        lchRunning: 'Running',
        lchNotRunning: 'Not running',
        lchProcCount: '{n} process(es) (PID {pids})',
        lchCdpPort: 'Debug port',
        lchCdpPortDesc: 'The --remote-debugging-port OneUp starts with; the plugin drives the UI through it.',
        lchCdpOk: 'CDP reachable',
        lchCdpBad: 'CDP unreachable',
        lchProto: ' · protocol {p}',
        lchPortOwner: 'Port {port} is held by PID {pid}',
        lchPortFree: 'Port {port} is not listening',
        lchDnf: 'DNF',
        lchDnfDesc: 'Whether the game itself is up.',
        lchUi: 'Launcher UI',
        lchUiDesc: 'Button text, current server and agreement state (unreadable usually means OneUp runs without the debug port).',
        lchInGame: 'In game',
        lchUnrecognized: 'Unrecognized',
        lchAgreed: 'Agreement accepted',
        lchNotAgreed: 'Agreement not accepted',
        lchModal: 'Dialog: {t}',
        lchModalUnknown: 'unknown',
        lchUiNoRead: 'CDP is connected but the main UI cannot be read (it may still be rendering)',
        lchUiHint: 'OneUp is running without the debug port; close it first or set killExisting to true before launching',
        lchCfgGroup: 'Launcher config',
        lchUnsaved: ' (unsaved changes)',
        lchExe: 'OneUp path',
        lchExeDesc: 'Full path to client.exe under the OneUp 1.0.0.0 directory. Required for a cold start when OneUp is not running.',
        lchExePh: 'e.g. D:\\MyGame\\...\\OneUp\\1.0.0.0\\client.exe',
        lchExePick: 'Choose file',
        lchExePickFail: 'The browser did not expose the local file path (only the desktop app can). Make sure the file is on this machine, or type the path manually.',
        lchPort: 'Debug port',
        lchPortDesc: 'Port for --remote-debugging-port when OneUp starts, default 9222.',
        lchServer: 'Server',
        lchServerDesc: 'Type a server, or use Select to pick one and also fill the zone setting. Leave empty to keep the current selection.',
        lchServerPh: 'e.g. 华北1区',
        lchPick: 'Select',
        lchPickServer: 'Choose server',
        lchSaving: 'Saving…',
        lchSaveBtn: 'Save config',
        lchLaunch: 'Launch game',
        lchLaunchDesc: 'Fast launch by default: connect to OneUp for the login state (OneUp stays running; OneUp needs administrator rights, so start and sign in to it manually if it is not running), start a plugin-owned RPC server and launch DNF directly, then wait for login success. With fastLaunch=false the legacy flow clicks the agreement, switches server and clicks Start. This really launches DNF and cannot be undone.',
        lchLaunching: 'Launching, please wait…',
        lchLaunchBtn: 'Launch game',
        lchConfirm: 'This really starts OneUp (restarting it if needed) and launches DNF. Continue?',
        lchLaunchDone: 'Launch flow finished',
        lchLaunchNotOk: 'Launch flow reported failure; see the steps below',
        lchLaunchOkTitle: 'Launch flow: done',
        lchLaunchFailTitle: 'Launch flow: failed',
        lchLaunchMeta: 'Reused existing launcher: {reused} · Target zone: {zone} / {server}',
        lchYes: 'yes',
        lchNo: 'no',
        lchNoSteps: 'No step records.',
        lchPortInvalid: 'Debug port must be a positive integer',
        lchConfigSaved: 'Config saved: {file}',
        lchTimeout: 'Request timed out after {s}s; it may still be running in the background, refresh status later',
        lchConnFail: 'Cannot reach host: {e}',
        toolsTitle: 'Tool tester',
        toolsDesc: 'Calls the tools this plugin registered, the same implementation the agent uses. Fields come from each tool schema; empty optional fields are not sent (the tool uses its default), and tools requiring roleId use pickers to fill hidden area / server / account fields.',
        toolsLoading: 'Reading the tool list…',
        toolsPick: 'Pick a tool',
        toolsParams: 'Parameters',
        toolsNoParams: 'This tool takes no parameters; just run it.',
        toolsRun: 'Run',
        toolsRunning: 'Running…',
        toolsResult: 'Result',
        toolsReload: 'Reload the tool list',
        toolsFailed: 'Run failed',
        toolsRequired: 'required',
        toolsOptional: 'optional',
        toolsType: 'type',
        toolsDefault: 'default',
        toolsRange: 'range',
        toolsTrue: 'Yes',
        toolsFalse: 'No',
        toolsGuideTitle: 'How to debug',
        toolsGuide1: 'Pick a tool from the list on the left (above on narrow screens); the right pane shows its purpose, raw tool name, steps and parameters.',
        toolsGuide2: 'Fields marked * are required and block the run if empty; other empty fields are not sent, so the tool uses its own default.',
        toolsGuide3: 'For role tools, click “Pick role” next to the roleId field to choose a role; when “Fill latest role” appears you can use it for a quick fill, or run dnf_roles and copy the IDs from the result.',
        toolsGuide4: 'Run calls the same implementation the host registered and shows the result below; tools marked “may write” include actions that really change data or launch the game — check the parameters first.',
        toolsSteps: 'Steps',
        toolsRawName: 'Tool name',
        toolsWrite: 'may write',
        toolsFillRole: 'Fill latest role',
        toolsFillRoleFail: 'No role snapshot yet; run dnf_sync_roles first.',
        toolsFillExample: 'Fill example',
        toolsClear: 'Clear',
        toolsRequiredMissing: 'Missing required parameters: {names}',
        toolsBadJson: 'Parameter {name} needs JSON, got: {value}',
        toolsBadNumber: 'Parameter {name} needs a number, got: {value}',
        toolsSelect: 'Select',
        toolsPickZone: 'Pick zone / server',
        toolsPickZoneTitle: 'Pick zone / server',
        toolsPickServerTitle: 'Pick a server',
        toolsPickAreaTitle: 'Select this area',
        toolsPickClose: 'Close',
        toolsPickRole: 'Pick role',
        toolsPickRoleTitle: 'Pick a role',
        toolsRoleAutoFill: 'After picking a role, area / server / account are filled in automatically.',
        toolsRoleFilter: 'Filters',
        toolsRoleFetch: 'Load roles',
        toolsRoleFetching: 'Loading…',
        toolsRoleLoadMore: 'Load more',
        toolsRoleCount: 'Showing {shown} / {total} roles',
        toolsRoleEmpty: 'No matching roles.',
        toolsRoleNoFilter: 'No filter yet; fill the fields below and click “Load roles”.',
        toolsAccountLoading: 'Reading signed-in accounts…',
        toolsAccountEmpty: 'No account signed in; you can still type a QQ number.',
        toolsAccountNoMatch: 'No signed-in account matches; the typed value will be used.',
        toolsAccountExpired: 'Expired',
        toolsAccountError: 'Failed to read accounts: {msg}',
        tabZones: 'Servers',
        viewIsp: 'Telecom / Unicom',
        viewAll: 'All areas',
        viewCross: 'Cross-server',
        viewNext: 'Switch to {name}',
        viewRefresh: 'Refresh list',
        viewLoading: 'Reading the server list…',
        viewEmpty: 'No server list cached yet. Run dnf_servers once in the chat, or click “Refresh list”.',
        viewMeta: '{areas} areas · {servers} servers · cached {at}',
        viewMetaNoDate: '{areas} areas · {servers} servers',
        viewCount: '{n} servers',
        viewSearch: 'Search an area or server, Enter jumps to the first hit',
        viewSearchBtn: 'Jump',
        viewRefreshing: 'Refreshing…',
        viewSearchEmpty: 'Nothing matches “{q}”.',
        viewSearchHit: 'Jumped to {name}',
        viewUnknownIsp: 'Unclassified',
        viewIspTelecom: 'Telecom',
        viewIspUnicom: 'Unicom',
        viewUncategorized: 'Not in the cross-server table',
        viewWarn: 'The list disagrees with the local mapping: {list}',
      },
    };

    // 语言来自宿主 locale 服务；拿不到时退回浏览器语言。
    //
    // locale 服务是在 apply 之后才可能拿到的（ctx.inject 回调时机不定），
    // 而卡片可能在它之前就挂载了，所以用一个订阅集合把「语言变了」广播出去，
    // 而不是让每个卡片自己去轮询。
    let localeFace = null;
    const langListeners = new Set();
    const notifyLang = () => {
      for (const listener of langListeners) {
        try {
          listener();
        } catch {}
      }
    };
    const localeId = (value) => String(value ?? '').trim().toLowerCase().split(/[-_]/)[0];
    function currentLang() {
      try {
        const snapshot = localeFace?.getSnapshot?.();
        const active = localeId(snapshot?.active);
        if (active === 'zh' || active === 'en') return active;
      } catch {}
      try {
        return localeId(navigator.language) === 'zh' ? 'zh' : 'en';
      } catch {
        return 'en';
      }
    }
    function translate(lang, key, params) {
      const table = DICT[lang] ?? DICT.en;
      const template = table[key] ?? DICT.en[key] ?? key;
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
    }
    // 语言变化时重渲染。订阅的是本模块的广播集合，所以晚到的 locale 服务也能生效。
    function useLang() {
      const [lang, setLang] = useState(currentLang);
      useEffect(() => {
        const sync = () => setLang(currentLang());
        langListeners.add(sync);
        sync();
        return () => { langListeners.delete(sync); };
      }, []);
      return lang;
    }
    //#endregion

    const formatDate = (value) => {
      // Date.parse 失败会给 NaN，typeof 仍是 number，所以要显式挡掉非有限值。
      if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) return '';
      try {
        return new Date(value).toLocaleString();
      } catch {
        return '';
      }
    };

    /** 一张账号行。 */
    function AccountRow({ account, lang, busy, onRefresh, onRemove }) {
      const t = (key, params) => translate(lang, key, params);
      const daysLeft = account.daysLeft;
      const tone = account.expired ? 'bad' : account.needsRefresh ? 'warn' : 'ok';
      const label = account.expired
        ? t('expired')
        : daysLeft === null
          ? t('noExpiry')
          : t('daysLeft', { n: daysLeft });
      const saved = formatDate(account.savedAt);
      return h('li', { className: 'dsh-dnf-row' },
        h('div', { className: 'dsh-dnf-who' },
          h('span', { className: 'dsh-dnf-name' }, account.nickname || account.uin || '?'),
          h('span', { className: 'dsh-dnf-meta' },
            [account.uin ? 'QQ ' + account.uin : null, saved ? t('savedAt', { d: saved }) : null]
              .filter(Boolean).join(' · '))),
        h('span', { className: 'dsh-dnf-tag', 'data-tone': tone }, label),
        h('div', { className: 'dsh-dnf-actions' },
          h('button', {
            type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
            disabled: busy, onClick: () => onRefresh(account),
          }, t('refresh')),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            disabled: busy, onClick: () => onRemove(account),
          }, t('remove'))));
    }

    /** 更新令牌的引导面板：先给授权页，再收回调地址。 */
    function RefreshPanel({ lang, pending, busy, onCancel, onSubmit }) {
      const t = (key) => translate(lang, key);
      const [callback, setCallback] = useState('');
      const textareaRef = useRef(null);
      useEffect(() => {
        if (textareaRef.current !== null) textareaRef.current.focus();
      }, []);
      return h('div', { className: 'dsh-dnf-panel' },
        h('ol', { className: 'dsh-dnf-steps' },
          h('li', null, h('a', {
            className: 'dsh-dnf-link', href: pending.url, target: '_blank', rel: 'noreferrer noopener',
          }, t('openAuth'))),
          pending.steps.map((step, index) => h('li', { key: index }, step))),
        h('textarea', {
          ref: textareaRef,
          className: 'dsh-dnf-input',
          placeholder: t('callbackPlaceholder'),
          value: callback,
          onChange: (event) => setCallback(event.target.value),
        }),
        h('div', { className: 'dsh-dnf-actions' },
          h('button', {
            type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
            disabled: busy || callback.trim() === '',
            onClick: () => onSubmit(callback.trim()),
          }, busy ? t('submitting') : t('submit')),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn', disabled: busy, onClick: onCancel,
          }, t('cancel'))));
    }

    /** 整张卡片。插件页的 bundle 位与 row 位都用它，只是 summary 视图换成一行摘要。 */
    function TokenCard({ page }) {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      useEffect(() => { ensureCss(); }, []);
      const [status, setStatus] = useState(null);
      const [pending, setPending] = useState(null);
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const [busy, setBusy] = useState('');
      const alive = useRef(true);

      useEffect(() => () => { alive.current = false; }, []);

      const load = useCallback(async () => {
        try {
          const value = await post('status');
          if (alive.current) {
            setStatus(value);
            setError('');
          }
        } catch (failure) {
          if (alive.current) setError(failure?.message ?? String(failure));
        }
      }, []);

      useEffect(() => { load(); }, [load]);

      const run = async (tag, work) => {
        setBusy(tag);
        setError('');
        setNotice('');
        try {
          await work();
        } catch (failure) {
          if (alive.current) setError(failure?.message ?? String(failure));
        } finally {
          if (alive.current) setBusy('');
        }
      };

      const onRefresh = (account) => run('refresh', async () => {
        const value = await post('refresh', { uin: account.uin });
        if (!alive.current) return;
        setPending({ url: value.url, steps: value.steps ?? [], uin: account.uin });
      });

      const onSubmit = (callback) => run('finish', async () => {
        await post('finish', { callback });
        if (!alive.current) return;
        setPending(null);
        setNotice(t('done'));
        await load();
      });

      const onRemove = (account) => run('remove', async () => {
        await post('remove', { uin: account.uin });
        if (!alive.current) return;
        setNotice(t('removed'));
        await load();
      });

      if (status === null) {
        return h('div', { className: 'dsh-dnf-card' },
          h('p', { className: 'dsh-dnf-hint' }, error || t('loading')));
      }

      const accounts = Array.isArray(status.accounts) ? status.accounts : [];
      // summary 视图只占一行：宿主用它填 row 的描述位。
      if (page !== true) {
        return h('span', { className: 'dsh-dnf-hint' },
          accounts.length === 0
            ? t('empty')
            : accounts.map((account) => account.nickname || account.uin).join('、'));
      }

      return h('div', { className: 'dsh-dnf-card' },
        h('div', { className: 'dsh-dnf-head' },
          h('h3', { className: 'dsh-dnf-title' }, t('title')),
        ),
        accounts.length === 0
          ? h('p', { className: 'dsh-dnf-hint' }, t('empty'))
          : h('ul', { className: 'dsh-dnf-list' },
            accounts.map((account) => h(AccountRow, {
              key: account.uin || account.userId,
              account,
              lang,
              busy: busy !== '',
              onRefresh,
              onRemove,
            }))),
        pending === null
          ? null
          : h(RefreshPanel, {
            lang,
            pending,
            busy: busy === 'finish',
            onCancel: () => setPending(null),
            onSubmit,
          }),
        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        notice === '' ? null : h('p', { className: 'dsh-dnf-ok' }, notice));
    }

    /**
     * 一行「标题 + 说明 + 右侧控件」。设置页分区用它铺所有配置项。
     * wide 为 true 时右侧控件区不再限宽，可以撑满剩余宽度（密钥行用）。
     */
    function SectionRow({ title, desc, children, wide, stack, descBelow, rowClass }) {
      const cls = 'dsh-dnf-srow' + (wide ? ' dsh-dnf-srow-wide' : '') + (stack ? ' dsh-dnf-srow-stack' : '')
        + (descBelow ? ' dsh-dnf-srow-launch' : '') + (rowClass ? ' ' + rowClass : '');
      if (descBelow) {
        return h('div', { className: cls },
          h('div', { className: 'dsh-dnf-srow-top' },
            h('div', { className: 'dsh-dnf-slabel' }, h('span', { className: 'dsh-dnf-stitle' }, title)),
            h('div', { className: 'dsh-dnf-svalue' }, children)),
          desc === undefined || desc === '' ? null : h('div', { className: 'dsh-dnf-sdesc dsh-dnf-sdesc-below' }, desc));
      }
      return h('div', { className: cls },
        h('div', { className: 'dsh-dnf-slabel' },
          h('span', { className: 'dsh-dnf-stitle' }, title),
          desc === undefined || desc === '' ? null : h('span', { className: 'dsh-dnf-sdesc' }, desc)),
        h('div', { className: 'dsh-dnf-svalue' }, children));
    }

    /**
     * 选一个本地文件，拿到它的绝对路径。
     *
     * 浏览器出于安全不给 file 控件的真实路径，只有桌面端 preload 暴露的
     * __DSH_HOST_PATHS__.pathFor 能换出来。拿不到就返回空串，调用方提示用户手填。
     */
    function pickLocalPath(file) {
      try {
        const bridge = typeof window === 'undefined' ? undefined : window.__DSH_HOST_PATHS__;
        const value = bridge?.pathFor?.(file);
        return typeof value === 'string' ? value : '';
      } catch {
        return '';
      }
    }

    /** 把助手接口的大区名（如「华北」）转成 OneUp 启动器配置使用的写法（如「华北区」）。 */
    function launcherZoneName(areaName) {
      const text = String(areaName ?? '').trim();
      if (text === '') return '';
      return text.endsWith('区') ? text : text + '区';
    }

    /** 把助手接口的服务器名（如「华北一区」）转成启动器配置使用的阿拉伯数字写法（如「华北1区」）。 */
    function launcherServerName(serverName) {
      const text = String(serverName ?? '').trim();
      if (text === '') return '';
      const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
      const toArabic = (run) => {
        let current = 0;
        let number = 0;
        for (const ch of run) {
          if (Object.prototype.hasOwnProperty.call(digits, ch)) {
            number = digits[ch];
          } else if (ch === '十') {
            current += (number === 0 ? 1 : number) * 10;
            number = 0;
          } else if (ch === '百') {
            current += (number === 0 ? 1 : number) * 100;
            number = 0;
          }
        }
        return String(current + number);
      };
      return text.replace(/[零〇一二两三四五六七八九十百]+(?=区$)/, toArabic);
    }

    /** 生成 16 位十六进制设备 ID（与内置格式一致），只用于弹窗草稿，保存后才落盘。 */
    function randomDeviceId() {
      const bytes = new Uint8Array(8);
      try {
        const source = globalThis.crypto;
        if (source && typeof source.getRandomValues === 'function') {
          source.getRandomValues(bytes);
        } else {
          for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
        }
      } catch {
        for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
      }
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }

    /**
     * 选目录：借用 webkitdirectory 拿到目录里第一个文件的路径，再剥掉相对路径得到目录本身。
     */
    function pickLocalDir(file) {
      const full = pickLocalPath(file);
      if (full === '') return '';
      const rel = String(file?.webkitRelativePath ?? '');
      if (rel !== '' && full.endsWith(rel)) {
        return full.slice(0, -rel.length).replace(/[\\/]+$/, '');
      }
      return full.replace(/[\\/][^\\/]*$/, '');
    }

    // 工具在界面上的本地化名称、说明与调试引导；Host 侧 description 是给模型看的，
    // 这里只影响设置页的展示。未收录的工具退回显示原始名与 Host 描述。
    const TOOL_I18N = {
      dnf_login_start: {
        zh: {
          title: '开始扫码登录',
          desc: '生成 QQ 扫码授权页链接，配合 dnf_login_finish 完成登录。',
          steps: [
            '直接点击「运行」，结果里会返回 url。',
            '在浏览器打开 url，用要登录的 QQ 扫码并确认授权。',
            '复制跳转后的整段地址（auth://tauth.qq.com/#access_token=...），填到 dnf_login_finish 的 callback。',
          ],
        },
        en: {
          title: 'Start QR login',
          desc: 'Creates the QQ authorisation URL used by dnf_login_finish.',
          steps: [
            'Click Run; the result contains url.',
            'Open url in a browser and scan with QQ.',
            'Copy the whole redirected URL (auth://tauth.qq.com/#access_token=...) into dnf_login_finish callback.',
          ],
        },
        example: {},
      },
      dnf_login_finish: {
        zh: {
          title: '完成扫码登录',
          desc: '用扫码回调地址里的票据换取并保存登录态。',
          steps: [
            '先在 dnf_login_start 拿到 url 并完成扫码。',
            '把跳转后的整段地址粘到 callback。',
            '点击运行，成功后账号会出现在 dnf_accounts。',
          ],
        },
        en: {
          title: 'Finish QR login',
          desc: 'Exchanges the QR callback ticket for a saved login.',
          steps: [
            'Get url from dnf_login_start and scan the QR code first.',
            'Paste the whole redirected URL into callback.',
            'Run; the account then shows up in dnf_accounts.',
          ],
        },
        example: { callback: 'auth://tauth.qq.com/#access_token=...' },
        write: true,
      },
      dnf_accounts: {
        zh: {
          title: '账号列表 / 删除账号',
          desc: '列出已保存的登录态；action=remove 时删除指定账号。',
          steps: [
            'action 选 list 或留空，直接运行即可看到所有账号。',
            '要删除账号：action 选 remove，uin 填对应 QQ 号或 userId。',
          ],
        },
        en: {
          title: 'List / remove accounts',
          desc: 'Lists saved logins; action=remove deletes one account.',
          steps: [
            'Choose action=list (or leave it empty) and run to see every account.',
            'To delete one: action=remove and fill uin with its QQ number or userId.',
          ],
        },
        example: { action: 'list' },
        write: true,
      },
      dnf_token: {
        zh: {
          title: '登录令牌管理',
          desc: '查看有效期、刷新授权地址、提交回调。',
          steps: [
            '先选 action=status 看每个账号的令牌状态。',
            '需要换令牌：action=refresh 拿授权页，扫码后用 action=finish 填 callback。',
          ],
        },
        en: {
          title: 'Token management',
          desc: 'Check expiry, refresh the auth URL, or submit a callback.',
          steps: [
            'Start with action=status to see every account token.',
            'To refresh: action=refresh gives the auth page, then action=finish with callback after scanning.',
          ],
        },
        example: { action: 'status' },
        write: true,
      },
      dnf_config: {
        zh: {
          title: '插件配置',
          desc: '查看或修改 XXTEA 密钥、设备指纹、默认游戏。',
          steps: [
            '先用 action=get 查看当前配置。',
            '换密钥用 action=set-key（16 位十六进制）或 grab-key（填 apkPath）。',
            'set-game 的 gameId：10014 端游、20014 手游；reset 恢复默认。',
          ],
        },
        en: {
          title: 'Plugin configuration',
          desc: 'View or change the XXTEA key, device fingerprint and default game.',
          steps: [
            'Start with action=get to view the current configuration.',
            'Use action=set-key (16 hex digits) or grab-key (fill apkPath) to change the key.',
            'set-game gameId: 10014 PC client, 20014 mobile; reset restores defaults.',
          ],
        },
        example: { action: 'get' },
        write: true,
      },
      dnf_servers: {
        zh: {
          title: '服务器清单',
          desc: '拉取全部大区与服务器清单，默认缓存 7 天。',
          steps: [
            '需要先登录至少一个账号。',
            '直接运行即可（默认用缓存）；refresh 选 true 强制重新拉取。',
          ],
        },
        en: {
          title: 'Server list',
          desc: 'Fetches every area and server; cached for 7 days.',
          steps: [
            'Requires at least one signed-in account.',
            'Just run (cache is used by default); set refresh=true to fetch again.',
          ],
        },
        example: {},
      },
      dnf_sync_roles: {
        zh: {
          title: '同步角色列表',
          desc: '遍历服务器拉取角色并落盘，供 dnf_roles 查询。',
          steps: [
            '需要先登录账号并拿到服务器清单。',
            '一般直接运行即可，可设 concurrency（1-12，默认 6）。',
            '中途中断后再次运行会续跑；reset 选 true 才从头开始。',
          ],
        },
        en: {
          title: 'Sync roles',
          desc: 'Walks servers, fetches roles and saves them for dnf_roles.',
          steps: [
            'Requires a signed-in account and the server list.',
            'Usually just run; concurrency ranges 1-12 and defaults to 6.',
            'An interrupted run resumes next time; set reset=true to start over.',
          ],
        },
        example: { concurrency: 6 },
        write: true,
      },
      dnf_roles: {
        zh: {
          title: '查询角色',
          desc: '从已抓到的角色快照里按条件筛选。',
          steps: [
            '先运行一次 dnf_sync_roles 才会有数据。',
            '所有条件都可留空；limit 控制返回条数（默认 200）。',
            '返回里的 roleId / areaId / serverId 可直接用于后续角色工具。',
          ],
        },
        en: {
          title: 'Query roles',
          desc: 'Filters the saved role snapshot.',
          steps: [
            'Run dnf_sync_roles once first, otherwise there is no data.',
            'Every filter is optional; limit controls the row count (default 200).',
            'roleId / areaId / serverId in the result feed the other role tools.',
          ],
        },
        example: { limit: 20 },
      },
      dnf_role_detail: {
        zh: {
          title: '角色详情',
          desc: '查单个角色的完整信息：战力、公会、觉醒、游戏年龄、在线状态等。',
          steps: [
            '在 roleId 右侧点「选择角色」挑角色，或点「填入最近角色」自动填 roleId / areaId / serverId / uin；也可从 dnf_roles 的返回里复制。',
            'includeCard 选 true 可附带角色卡。',
            '角色与区服信息必须配套，否则会报查不到角色。',
          ],
        },
        en: {
          title: 'Role detail',
          desc: 'Full info for one role: power, guild, awakening, age, online state, etc.',
          steps: [
            'Click “Pick role” next to roleId, or “Fill latest role” to fill roleId / areaId / serverId / uin; you can also copy them from a dnf_roles result.',
            'Set includeCard=true to also return the role card.',
            'The role and its area / server must match, otherwise the role is not found.',
          ],
        },
        example: {},
        roleFill: true,
      },
      dnf_role_overview: {
        zh: {
          title: '角色总览',
          desc: '一次取回账号下的主要角色总览（跨服），含战力；比全量遍历快，但只覆盖部分服务器。',
          steps: [
            '需要先登录账号。',
            '可直接运行；sort 可选 level / fight / name，limit 默认 100。',
          ],
        },
        en: {
          title: 'Role overview',
          desc: 'One call returns the main roles across servers with power; faster than a full sync but covers only some servers.',
          steps: [
            'Requires a signed-in account.',
            'Just run; sort accepts level / fight / name, limit defaults to 100.',
          ],
        },
        example: { limit: 20 },
      },
      dnf_role_equipment: {
        zh: {
          title: '装备与装扮',
          desc: '查角色的 14 件实装与 19 件装扮，含品质、增幅、锻造、徽章。',
          steps: [
            '在 roleId 右侧点「选择角色」挑角色，或点「填入最近角色」自动填 roleId / areaId / serverId / uin；也可从 dnf_roles 的返回里复制。',
            'includeDress 选 true 可同时返回 19 件装扮。',
          ],
        },
        en: {
          title: 'Equipment & costume',
          desc: '14 equipped items and 19 costume pieces, with quality, amplification, refinement and emblems.',
          steps: [
            'Click “Pick role” next to roleId, or “Fill latest role” to fill roleId / areaId / serverId / uin; you can also copy them from a dnf_roles result.',
            'Set includeDress=true to also return the 19 costume pieces.',
          ],
        },
        example: {},
        roleFill: true,
      },
      dnf_role_stats: {
        zh: {
          title: '战力与名望',
          desc: '查战力值、名望阶段与差距、排名、名望阶梯，以及成就、荣誉、誓约、徽章。',
          steps: [
            '在 roleId 右侧点「选择角色」挑角色，或点「填入最近角色」自动填 roleId / areaId / serverId / uin；也可从 dnf_roles 的返回里复制。',
            'only 可选 core / simple / oath 只看一块，留空返回全部。',
          ],
        },
        en: {
          title: 'Power & renown',
          desc: 'Power, renown stage and gap, ranking, stage table, plus achievements, honours, oath and badges.',
          steps: [
            'Click “Pick role” next to roleId, or “Fill latest role” to fill roleId / areaId / serverId / uin; you can also copy them from a dnf_roles result.',
            'only accepts core / simple / oath; leave it empty for everything.',
          ],
        },
        example: {},
        roleFill: true,
      },
      dnf_role_assets: {
        zh: {
          title: '资产与进度',
          desc: '查金币、点券、临期道具、团本通关记录与冒险团卡片。',
          steps: [
            '在 roleId 右侧点「选择角色」挑角色，或点「填入最近角色」自动填 roleId / areaId / serverId / uin；也可从 dnf_roles 的返回里复制。',
            'only 可选 money / raid / team 只看一块，留空返回全部。',
          ],
        },
        en: {
          title: 'Assets & progress',
          desc: 'Gold, coupons, expiring items, raid clears and adventure-team cards.',
          steps: [
            'Click “Pick role” next to roleId, or “Fill latest role” to fill roleId / areaId / serverId / uin; you can also copy them from a dnf_roles result.',
            'only accepts money / raid / team; leave it empty for everything.',
          ],
        },
        example: {},
        roleFill: true,
      },
      dnf_account_info: {
        zh: {
          title: '账号信息',
          desc: '查登录设备记录、头像历史，以及助手侧登记的角色列表。',
          steps: [
            '需要先登录账号。',
            'only 可选 devices / avatars / roles；roles 需要本地已有角色快照。',
          ],
        },
        en: {
          title: 'Account info',
          desc: 'Login devices, avatar history and the role list registered on the helper side.',
          steps: [
            'Requires a signed-in account.',
            'only accepts devices / avatars / roles; roles needs a local role snapshot.',
          ],
        },
        example: { only: 'devices' },
      },
      dnf_sign_in: {
        zh: {
          title: '当天签到',
          desc: '对指定角色执行当天签到（真实操作，不可撤销）。',
          steps: [
            '在 roleId 右侧点「选择角色」挑角色，或点「填入最近角色」自动填 roleId / areaId / serverId / uin；也可从 dnf_roles 的返回里复制。',
            '直接运行即可；已签过会返回 already:true，重复调用安全。',
          ],
        },
        en: {
          title: 'Sign in today',
          desc: 'Signs the given role in for today (real, irreversible).',
          steps: [
            'Click “Pick role” next to roleId, or “Fill latest role” to fill roleId / areaId / serverId / uin; you can also copy them from a dnf_roles result.',
            'Just run; an existing sign-in returns already:true, so repeats are safe.',
          ],
        },
        example: {},
        roleFill: true,
        write: true,
      },
      dnf_claim_gift: {
        zh: {
          title: '领取礼包',
          desc: '领周/月签到礼包（真实操作，不可撤销）。',
          steps: [
            '在 roleId 右侧点「选择角色」挑角色，或点「填入最近角色」自动填 roleId / areaId / serverId / uin；也可从 dnf_roles 的返回里复制。',
            'type 选 0 当日签到型、1 周/月礼包型（默认 1）。',
            '提示操作太频繁时等 60~90 秒再试。',
          ],
        },
        en: {
          title: 'Claim gift',
          desc: 'Claims the weekly/monthly sign-in gift (real, irreversible).',
          steps: [
            'Click “Pick role” next to roleId, or “Fill latest role” to fill roleId / areaId / serverId / uin; you can also copy them from a dnf_roles result.',
            'type 0 = daily sign-in, 1 = weekly/monthly gift (default 1).',
            'If it reports “too frequent”, wait 60-90 seconds and try again.',
          ],
        },
        example: { type: 1 },
        roleFill: true,
        write: true,
      },
    };

    const PARAM_LABELS = {
      action: { zh: '动作', en: 'Action' },
      uin: { zh: '账号（QQ 号）', en: 'Account (QQ)' },
      callback: { zh: '回调地址', en: 'Callback URL' },
      key: { zh: 'XXTEA 密钥', en: 'XXTEA key' },
      apkPath: { zh: 'APK 路径', en: 'APK path' },
      device: { zh: '设备指纹', en: 'Device fingerprint' },
      gameId: { zh: '默认游戏', en: 'Default game' },
      refresh: { zh: '强制刷新', en: 'Force refresh' },
      reset: { zh: '重置断点', en: 'Reset checkpoint' },
      concurrency: { zh: '并发数', en: 'Concurrency' },
      area: { zh: '大区名', en: 'Area name' },
      server: { zh: '服务器名', en: 'Server name' },
      minLevel: { zh: '最低等级', en: 'Min level' },
      maxLevel: { zh: '最高等级', en: 'Max level' },
      job: { zh: '职业关键字', en: 'Job keyword' },
      limit: { zh: '返回条数上限', en: 'Result limit' },
      sort: { zh: '排序方式', en: 'Sort by' },
      summary: { zh: '只看统计', en: 'Summary only' },
      cross: { zh: '跨区', en: 'Cross-server' },
      offset: { zh: '偏移量', en: 'Offset' },
      roleId: { zh: '角色 ID', en: 'Role ID' },
      areaId: { zh: '大区 ID', en: 'Area ID' },
      serverId: { zh: '服务器 ID', en: 'Server ID' },
      includeCard: { zh: '附带角色卡', en: 'Include role card' },
      includeDress: { zh: '附带装扮', en: 'Include costume' },
      only: { zh: '只看哪一块', en: 'Section' },
      type: { zh: '礼包类型', en: 'Gift type' },
    };

    // 英文界面下的参数说明；中文直接使用 Host 注册时给的 description。
    const PARAM_EN_DESC = {
      action: 'What to do; choose one of the options below.',
      uin: 'QQ number; leave empty to use the first signed-in account.',
      callback: 'The full redirected URL (including #access_token=...), or just the hash part.',
      key: '16 hex digits.',
      apkPath: 'Full path to the DNF helper APK.',
      device: 'Fields to override, as a JSON object; only include the keys you want to change.',
      gameId: '10014 = PC client, 20014 = mobile.',
      refresh: 'true ignores the cache and fetches again.',
      reset: 'true clears the checkpoint and starts over.',
      concurrency: 'Number of parallel requests, 1-12; default 6.',
      area: 'Fuzzy match on the area name, e.g. 广东.',
      server: 'Fuzzy match on the server name, e.g. 广东一区.',
      minLevel: 'Only roles at or above this level.',
      maxLevel: 'Only roles at or below this level.',
      job: 'Substring match on the job name, e.g. 剑魂.',
      limit: 'Maximum number of rows to return.',
      sort: 'How to order the result.',
      summary: 'true returns only the counts, not the rows.',
      cross: 'Cross-server group, e.g. 跨一 or 跨三A; see lib/zones.js.',
      offset: 'Skip this many rows before returning; use with limit to page.',
      roleId: 'Role ID; pick one with “Pick role”, copy from dnf_roles, or use “Fill latest role”.',
      areaId: 'Area ID matching roleId.',
      serverId: 'Server ID matching roleId.',
      includeCard: 'true also returns the role card (icon and tabs).',
      includeDress: 'true also returns the 19 costume pieces.',
      only: 'Limit the result to one section; leave empty for everything.',
      type: '0 = daily sign-in, 1 = weekly/monthly gift; default 1.',
    };

    // 枚举值的本地化显示；未收录的枚举值原样显示。
    const ENUM_LABELS = {
      dnf_accounts: {
        action: {
          list: { zh: '查看列表', en: 'List accounts' },
          remove: { zh: '删除账号', en: 'Remove account' },
        },
      },
      dnf_token: {
        action: {
          status: { zh: '查看令牌状态', en: 'Token status' },
          refresh: { zh: '获取授权地址', en: 'Get auth URL' },
          finish: { zh: '提交回调', en: 'Submit callback' },
        },
      },
      dnf_config: {
        action: {
          get: { zh: '查看配置', en: 'View config' },
          'set-key': { zh: '手动设密钥', en: 'Set key' },
          'grab-key': { zh: '从 APK 提取密钥', en: 'Extract key from APK' },
          'set-device': { zh: '改设备指纹', en: 'Set device fingerprint' },
          'set-game': { zh: '切换游戏', en: 'Set game' },
          reset: { zh: '恢复默认', en: 'Reset defaults' },
        },
        gameId: {
          '10014': { zh: '端游', en: 'PC client' },
          '20014': { zh: '手游', en: 'Mobile' },
        },
      },
      dnf_roles: {
        sort: {
          level: { zh: '等级', en: 'Level' },
          area: { zh: '大区', en: 'Area' },
          name: { zh: '名称', en: 'Name' },
        },
      },
      dnf_role_overview: {
        sort: {
          level: { zh: '等级', en: 'Level' },
          fight: { zh: '战力', en: 'Power' },
          name: { zh: '名称', en: 'Name' },
        },
      },
      dnf_role_stats: {
        only: {
          core: { zh: '战力名望', en: 'Power & renown' },
          simple: { zh: '成就荣誉', en: 'Achievements' },
          oath: { zh: '誓约徽章', en: 'Oath & badges' },
        },
      },
      dnf_role_assets: {
        only: {
          money: { zh: '金币点券', en: 'Money' },
          raid: { zh: '团本', en: 'Raids' },
          team: { zh: '冒险团', en: 'Adventure team' },
        },
      },
      dnf_account_info: {
        only: {
          devices: { zh: '登录设备', en: 'Devices' },
          avatars: { zh: '头像历史', en: 'Avatars' },
          roles: { zh: '角色列表', en: 'Roles' },
        },
      },
      dnf_claim_gift: {
        type: {
          '0': { zh: '当日签到型', en: 'Daily sign-in' },
          '1': { zh: '周/月礼包型', en: 'Weekly/monthly gift' },
        },
      },
    };

    /** 一个参数输入框。类型、必填、默认值与范围都来自工具注册时的 parameters。 */
    function ParamField({ name, schema, value, onChange, required, t, lang, toolName, onPickZone, onPickRole, autoFilled }) {
      const labelInfo = PARAM_LABELS[name];
      const labelText = labelInfo ? (labelInfo[lang] ?? labelInfo.zh) : name;
      const label = h('span', { className: 'dsh-dnf-flabel' },
        labelText,
        labelText === name ? null : h('span', { className: 'dsh-dnf-fdesc' }, ' (' + name + ')'),
        required ? h('span', { className: 'dsh-dnf-req' }, ' *') : null);
      const type = schema?.type;
      const metaBits = [required ? t('toolsRequired') : t('toolsOptional')];
      if (type) metaBits.push(t('toolsType') + ' ' + type);
      if (schema?.default !== undefined) metaBits.push(t('toolsDefault') + ' ' + String(schema.default));
      if (schema?.minimum !== undefined || schema?.maximum !== undefined) {
        metaBits.push(t('toolsRange') + ' ' + String(schema.minimum ?? '-∞') + '~' + String(schema.maximum ?? '+∞'));
      }
      const meta = h('span', { className: 'dsh-dnf-fdesc' }, metaBits.join(' · '));
      const rawDesc = lang === 'en'
        ? (PARAM_EN_DESC[name] ?? schema?.description ?? '')
        : (schema?.description ?? '');
      const desc = rawDesc === '' ? null : h('span', { className: 'dsh-dnf-fdesc' }, String(rawDesc));
      const options = Array.isArray(schema?.enum) ? schema.enum : null;
      const enumLabels = ENUM_LABELS[toolName]?.[name];
      let control;
      if (options !== null) {
        control = h('select', {
          className: 'dsh-dnf-select',
          value,
          onChange: (event) => onChange(event.target.value),
        },
          h('option', { value: '' }, '—'),
          options.map((option) => {
            const entry = enumLabels?.[String(option)];
            const text = entry ? (entry[lang] ?? entry.zh) : String(option);
            return h('option', { key: String(option), value: String(option) },
              text === String(option) ? text : text + ' (' + String(option) + ')');
          }));
      } else if (type === 'boolean') {
        control = h('select', {
          className: 'dsh-dnf-select',
          value,
          onChange: (event) => onChange(event.target.value),
        },
          h('option', { value: '' }, '—'),
          h('option', { value: 'true' }, t('toolsTrue')),
          h('option', { value: 'false' }, t('toolsFalse')));
      } else if (type === 'object') {
        control = h('textarea', {
          className: 'dsh-dnf-input',
          placeholder: lang === 'zh' ? 'JSON，例如 {"k":"v"}' : 'JSON, e.g. {"k":"v"}',
          value,
          onChange: (event) => onChange(event.target.value),
        });
      } else {
        control = h('input', {
          className: 'dsh-dnf-input',
          style: { minHeight: '0' },
          inputMode: type === 'integer' || type === 'number' ? 'numeric' : undefined,
          placeholder: schema?.default === undefined ? '' : String(schema.default),
          value,
          onChange: (event) => onChange(event.target.value),
        });
      }
      // uin 用组合框（下拉选已登录 QQ，手输也保留）；区服字段在输入框右侧放【选择】。
      if (name === 'uin') {
        control = h(AccountCombo, { value, onChange, t });
      } else if (name === 'roleId' && typeof onPickRole === 'function') {
        control = h('div', { className: 'dsh-dnf-fieldrow' }, control,
          h('button', { type: 'button', className: 'dsh-dnf-btn', onClick: onPickRole }, t('toolsPickRole')));
      } else if (['areaId', 'serverId', 'area', 'server'].includes(name)) {
        control = h('div', { className: 'dsh-dnf-fieldrow' }, control,
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            onClick: () => { if (typeof onPickZone === 'function') onPickZone(); },
          }, t('toolsSelect')));
      }
      return h('div', { className: 'dsh-dnf-field' }, label, meta, desc, control,
        autoFilled ? h('span', { className: 'dsh-dnf-fdesc' }, t('toolsRoleAutoFill')) : null);
    }

    /**
     * 设置页第二个页签：把注册过的工具挨个跑一遍。
     *
     * 走的是 /tools 与 /tools-run 两条自建路由，Host 侧再落到注册表里同一个
     * definition.execute —— 和 agent 调用没有第二条实现，所以这里测通就等于
     * agent 那边通。
     */
    function ToolTester() {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      useEffect(() => { ensureCss(); }, []);
      const [tools, setTools] = useState(null);
      const [selected, setSelected] = useState('');
      const [values, setValues] = useState({});
      const [result, setResult] = useState('');
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      // 两个悬浮窗：区服选择器与角色选择器（角色选择器的筛选里还会再套区服选择器）。
      const [zoneOpen, setZoneOpen] = useState(false);
      const [roleOpen, setRoleOpen] = useState(false);
      // 「如何调试」默认收起，点标题右侧三角形展开。
      const [guideOpen, setGuideOpen] = useState(false);
      const alive = useRef(true);
      useEffect(() => () => { alive.current = false; }, []);

      const load = useCallback(async () => {
        try {
          const value = await post('tools');
          if (!alive.current) return;
          const list = Array.isArray(value?.tools) ? value.tools : [];
          setTools(list);
          setError('');
          setSelected((current) => (list.some((item) => item.name === current)
            ? current
            : (list[0]?.name ?? '')));
        } catch (failure) {
          if (alive.current) {
            setTools([]);
            setError(failure?.message ?? String(failure));
          }
        }
      }, []);
      useEffect(() => { load(); }, [load]);

      const current = Array.isArray(tools) ? tools.find((item) => item.name === selected) : undefined;
      const properties = current?.parameters?.properties ?? {};
      const requiredList = Array.isArray(current?.parameters?.required) ? current.parameters.required : [];
      const fieldNames = Object.keys(properties);
      // roleId 必填的工具：areaId / serverId / uin 由角色选择器自动带入，表单里不显示。
      const roleIdRequired = requiredList.includes('roleId');
      const visibleFields = roleIdRequired
        ? fieldNames.filter((name) => !['areaId', 'serverId', 'uin'].includes(name))
        : fieldNames;
      const meta = current === undefined ? undefined : TOOL_I18N[current.name];
      const metaText = meta ? (meta[lang] ?? meta.zh) : undefined;
      const write = meta?.write === true;
      const roleFill = meta?.roleFill === true;
      const example = meta?.example ?? null;
      const hasExample = example !== null && Object.keys(example).length > 0;

      // 换工具就清空上一次的输入与结果，避免把 A 的参数发给 B。
      const select = (name) => {
        setSelected(name);
        setValues({});
        setResult('');
        setError('');
      };

      const run = async () => {
        if (current === undefined) return;
        const missing = requiredList.filter((name) => values[name] === undefined || String(values[name]).trim() === '');
        if (missing.length > 0) {
          setError(t('toolsRequiredMissing', { names: missing.join(', ') }));
          return;
        }
        setBusy(true);
        setError('');
        setResult('');
        try {
          // 只发有值的字段：留空表示「用默认值」，不能发空串冒充。
          const args = {};
          for (const name of fieldNames) {
            const raw = values[name];
            if (raw === undefined || String(raw).trim() === '') continue;
            const type = properties[name]?.type;
            if (type === 'integer' || type === 'number') {
              const num = Number(raw);
              if (!Number.isFinite(num)) throw new Error(t('toolsBadNumber', { name, value: raw }));
              args[name] = num;
            } else if (type === 'boolean') {
              args[name] = String(raw) === 'true';
            } else if (type === 'object') {
              try {
                args[name] = JSON.parse(String(raw));
              } catch {
                throw new Error(t('toolsBadJson', { name, value: raw }));
              }
            } else {
              args[name] = String(raw);
            }
          }
          const value = await post('tools-run', { name: current.name, args });
          if (alive.current) setResult(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
        } catch (failure) {
          if (alive.current) setError(failure?.message ?? String(failure));
        } finally {
          if (alive.current) setBusy(false);
        }
      };

      const fillExample = () => {
        if (example === null) return;
        const next = { ...values };
        for (const key of Object.keys(example)) next[key] = String(example[key]);
        setValues(next);
        setError('');
        setResult('');
      };

      const clearValues = () => {
        setValues({});
        setError('');
        setResult('');
      };

      // 角色类工具的三个 ID 不用手抄：先跑一次 dnf_roles 取最近一个角色，
      // 把返回里的 roleId / areaId / serverId（以及 uin）填进当前表单。
      const fillRole = async () => {
        setBusy(true);
        setError('');
        setResult('');
        try {
          const value = await post('tools-run', { name: 'dnf_roles', args: { limit: 1 } });
          const parsed = typeof value === 'string' ? JSON.parse(value) : value;
          const role = Array.isArray(parsed?.roles) ? parsed.roles[0] : undefined;
          if (role === undefined) throw new Error(t('toolsFillRoleFail'));
          const next = { ...values };
          for (const key of ['roleId', 'areaId', 'serverId', 'uin']) {
            if (!Object.prototype.hasOwnProperty.call(properties, key)) continue;
            if (role[key] !== undefined && role[key] !== null) next[key] = String(role[key]);
          }
          if (alive.current) setValues(next);
        } catch (failure) {
          const message = failure?.message ?? String(failure);
          if (alive.current) setError(message.includes('还没有角色数据') ? t('toolsFillRoleFail') : message);
        } finally {
          if (alive.current) setBusy(false);
        }
      };

      // 在区服弹窗里选中服务器/大区：只填当前工具真正声明的字段。
      const applyZonePick = (pick) => {
        setValues((prev) => {
          const next = { ...prev };
          const has = (name) => Object.prototype.hasOwnProperty.call(properties, name);
          if (has('areaId') && pick.areaId !== undefined) next.areaId = String(pick.areaId);
          if (has('area') && pick.areaName !== undefined) next.area = String(pick.areaName);
          if (has('serverId')) next.serverId = pick.serverId === undefined ? '' : String(pick.serverId);
          if (has('server')) next.server = pick.serverName === undefined ? '' : String(pick.serverName);
          if (has('cross')) next.cross = String(pick.crossId ?? '');
          return next;
        });
        setError('');
        setResult('');
      };

      // 选中角色：角色参数 + 获取角色时用的筛选参数，凡当前表单有就填。
      const applyRolePick = (role, filter) => {
        setValues((prev) => {
          const next = { ...prev };
          const has = (name) => Object.prototype.hasOwnProperty.call(properties, name);
          if (has('roleId')) next.roleId = String(role.roleId ?? '');
          if (has('areaId') && role.areaId !== undefined) next.areaId = String(role.areaId);
          if (has('serverId') && role.serverId !== undefined) next.serverId = String(role.serverId);
          if (has('uin')) next.uin = String(role.uin ?? filter.uin ?? '');
          if (has('area')) next.area = String(role.area ?? filter.area ?? '');
          if (has('server')) next.server = String(role.server ?? filter.server ?? '');
          if (has('cross')) next.cross = String(role.cross ?? filter.cross ?? '');
          for (const name of ['minLevel', 'maxLevel', 'job']) {
            if (has(name) && String(filter[name] ?? '').trim() !== '') next[name] = String(filter[name]);
          }
          return next;
        });
        setError('');
        setResult('');
        setRoleOpen(false);
      };

      if (tools === null) {
        return h('div', { className: 'dsh-dnf-section' },
          h('p', { className: 'dsh-dnf-hint' }, error || t('toolsLoading')));
      }

      const guide = [
        t('toolsGuide1'), t('toolsGuide2'), t('toolsGuide3'), t('toolsGuide4'),
      ];

      return h('div', { className: 'dsh-dnf-section' },
        h('div', { className: 'dsh-dnf-sechead dsh-dnf-sechead-row' },
          h('div', { className: 'dsh-dnf-sechead-text' },
            h('h3', { className: 'dsh-dnf-title' }, t('toolsTitle')),
            h('p', { className: 'dsh-dnf-hint' }, t('toolsDesc'))),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn', disabled: busy, onClick: load,
          }, t('toolsReload'))),

        // 如何调试：标题右侧三角形展开/收起，默认收起；选中工具的详情与步骤也放进来。
        h('div', { className: 'dsh-dnf-guide' },
          h('button', {
            type: 'button', className: 'dsh-dnf-guidehead',
            'aria-expanded': guideOpen ? 'true' : 'false',
            onClick: () => setGuideOpen(!guideOpen),
          },
          h('span', { className: 'dsh-dnf-stitle' }, t('toolsGuideTitle')),
          h('span', { className: 'dsh-dnf-guidetri' }, guideOpen ? '▾' : '▸')),
          guideOpen
            ? h('div', { className: 'dsh-dnf-guidebody' },
              h('ol', { className: 'dsh-dnf-steps' }, guide.map((line, index) => h('li', { key: index }, line))))
            : null),

        tools.length === 0
          ? h('p', { className: 'dsh-dnf-hint' }, error || t('toolsPick'))
          : h('div', { className: 'dsh-dnf-tools' },
            h('div', { className: 'dsh-dnf-toolist', role: 'listbox' },
              tools.map((item) => {
                const info = TOOL_I18N[item.name]?.[lang] ?? TOOL_I18N[item.name]?.zh;
                const label = info?.title ?? item.name;
                const summary = info?.desc ?? item.description ?? '';
                return h('button', {
                  key: item.name,
                  type: 'button',
                  role: 'option',
                  className: 'dsh-dnf-toolitem',
                  'data-active': item.name === selected ? 'true' : 'false',
                  'aria-selected': item.name === selected ? 'true' : 'false',
                  title: summary,
                  onClick: () => select(item.name),
                },
                  h('span', { className: 'dsh-dnf-toolname' }, label),
                  summary === '' ? null : h('span', { className: 'dsh-dnf-toolsub' }, summary));
              })),

            h('div', { className: 'dsh-dnf-toolpane' },
              current === undefined
                ? h('p', { className: 'dsh-dnf-hint' }, t('toolsPick'))
                : h('div', { className: 'dsh-dnf-toolhead' },
                  h('h4', { className: 'dsh-dnf-tooltitle' },
                    metaText?.title ?? current.name,
                    write ? h('span', { className: 'dsh-dnf-tag', 'data-tone': 'warn', style: { marginLeft: '8px' } }, t('toolsWrite')) : null),
                  h('p', { className: 'dsh-dnf-rawname' },
                    t('toolsRawName') + (lang === 'zh' ? '：' : ': '),
                    h('code', { className: 'dsh-dnf-rawcode' }, current.name)),
                  metaText?.desc !== undefined
                    ? h('p', { className: 'dsh-dnf-hint' }, metaText.desc)
                    : (current.description ? h('p', { className: 'dsh-dnf-hint' }, current.description) : null)),

              current !== undefined && Array.isArray(metaText?.steps) && metaText.steps.length > 0
                ? h('div', { className: 'dsh-dnf-guide' },
                  h('span', { className: 'dsh-dnf-stitle' }, t('toolsSteps')),
                  h('ol', { className: 'dsh-dnf-steps' }, metaText.steps.map((line, index) => h('li', { key: index }, line))))
                : null,

              current === undefined
                ? null
                : (visibleFields.length === 0
                  ? h('p', { className: 'dsh-dnf-hint' }, t('toolsNoParams'))
                  : h('div', { className: 'dsh-dnf-field' },
                    h('span', { className: 'dsh-dnf-stitle' }, t('toolsParams')),
                    visibleFields.map((name) => h(ParamField, {
                      key: name,
                      name,
                      toolName: current.name,
                      schema: properties[name],
                      value: values[name] ?? '',
                      required: requiredList.includes(name),
                      t,
                      lang,
                      onChange: (next) => setValues((prev) => ({ ...prev, [name]: next })),
                      onPickZone: () => setZoneOpen(true),
                      onPickRole: () => setRoleOpen(true),
                      autoFilled: roleIdRequired && name === 'roleId',
                    })))),

              h('div', { className: 'dsh-dnf-actions' },
                h('button', {
                  type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
                  disabled: busy || current === undefined,
                  onClick: run,
                }, busy ? t('toolsRunning') : t('toolsRun')),
                // 「填入最近角色」保留；「选择角色」已移到 roleId 输入框右侧。
                roleFill
                  ? h('button', { type: 'button', className: 'dsh-dnf-btn', disabled: busy, onClick: fillRole }, t('toolsFillRole'))
                  : null,
                hasExample
                  ? h('button', { type: 'button', className: 'dsh-dnf-btn', disabled: busy, onClick: fillExample }, t('toolsFillExample'))
                  : null,
                current === undefined
                  ? null
                  : h('button', { type: 'button', className: 'dsh-dnf-btn', disabled: busy, onClick: clearValues }, t('toolsClear'))),

              error === '' ? null : h('p', { className: 'dsh-dnf-error' }, t('toolsFailed') + (lang === 'zh' ? '：' : ': ') + error),
              result === '' ? null : h('div', { className: 'dsh-dnf-field' },
                h('span', { className: 'dsh-dnf-stitle' }, t('toolsResult')),
                h('pre', { className: 'dsh-dnf-pre' }, result)),
              zoneOpen
                ? h(ZonePicker, { t, onClose: () => setZoneOpen(false), onPick: applyZonePick })
                : null,
              roleOpen
                ? h(RolePicker, {
                  t, lang, values, properties,
                  onClose: () => setRoleOpen(false), onPick: applyRolePick,
                })
                : null)));
    }

    /**
     * 设置页的「DNF 助手」分区。
     *
     * 配置项一律走自建 POST 路由，和 agent 工具 dnf_config 共用 lib/configops.js；
     * 令牌卡片复用插件页那张，用户在一个地方就能把登录和配置都处理完。
     */
    function ConfigPane() {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      useEffect(() => { ensureCss(); }, []);
      const [cfg, setCfg] = useState(null);
      const [key, setKey] = useState('');
      // 手动输入态：默认收起，点「手动」才把输入框与保存/取消露出来。
      const [manual, setManual] = useState(false);
      const [deviceDraft, setDeviceDraft] = useState(null);
      const [deviceOpen, setDeviceOpen] = useState(false);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      const alive = useRef(true);
      useEffect(() => () => { alive.current = false; }, []);

      const load = useCallback(async () => {
        try {
          const value = await post('config');
          if (alive.current) { setCfg(value); setError(''); }
        } catch (failure) {
          if (alive.current) setError(failure?.message ?? String(failure));
        }
      }, []);
      useEffect(() => { load(); }, [load]);

      const run = async (tag, work) => {
        setBusy(tag);
        setError('');
        setNotice('');
        try {
          await work();
        } catch (failure) {
          if (alive.current) setError(failure?.message ?? String(failure));
        } finally {
          if (alive.current) setBusy('');
        }
      };

      const onSaveKey = () => run('key', async () => {
        const value = key.trim();
        if (!/^[0-9a-fA-F]{16}$/.test(value)) {
          setError(t('secKeyInvalid'));
          return;
        }
        await post('config-key', { key: value });
        if (!alive.current) return;
        setKey('');
        setManual(false);
        setNotice(t('secSaved'));
        await load();
      });

      const onGrab = (apkPath) => run('grab', async () => {
        await post('config-grab', { apkPath });
        if (!alive.current) return;
        setManual(false);
        setKey('');
        setNotice(t('secExtractDone'));
        await load();
      });

      // 点「从 APK 提取」直接弹文件选择器：拿到路径就立刻提取，拿不到就提示手填。
      // 提取成功时 Host 已经把验证过的密钥写进 config.json，这里只需回读展示。
      const onPickApk = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.apk,application/vnd.android.package-archive';
        input.addEventListener('change', () => {
          const file = input.files && input.files[0];
          if (file === undefined || file === null) return;
          const path = pickLocalPath(file);
          if (path === '') {
            setManual(true);
            setError(t('secApkPickFail'));
            return;
          }
          onGrab(path);
        });
        input.click();
      };

      const onGame = (gameId) => run('game', async () => {
        await post('config-game', { gameId });
        if (!alive.current) return;
        setNotice(t('secSaved'));
        await load();
      });

      const onReset = () => run('reset', async () => {
        await post('config-reset');
        if (!alive.current) return;
        setNotice(t('secResetDone'));
        await load();
      });

      const onDeviceOpen = () => {
        setDeviceDraft({ ...(cfg?.device ?? {}) });
        setDeviceOpen(true);
        setError('');
        setNotice('');
      };

      const onRandomDeviceId = () => {
        setDeviceDraft((prev) => ({ ...(prev ?? cfg?.device ?? {}), cDeviceId: randomDeviceId() }));
      };

      const onDeviceSave = () => run('device', async () => {
        await post('config-device', { device: deviceDraft ?? {} });
        if (!alive.current) return;
        setDeviceOpen(false);
        setNotice(t('secDeviceSaved'));
        await load();
      });

      // 选一个空目录并把所有数据文件移过去；非空目录由 Host 侧拒绝。
      const onPickDir = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.setAttribute('webkitdirectory', '');
        input.multiple = true;
        input.addEventListener('change', () => {
          const file = input.files && input.files[0];
          if (file === undefined || file === null) return;
          const target = pickLocalDir(file);
          if (target === '') { setError(t('secMovePickFail')); return; }
          if (typeof window !== 'undefined' && !window.confirm(t('secMoveConfirm', { dir: target }))) return;
          run('move', async () => {
            const value = await post('data-move', { target });
            if (!alive.current) return;
            setNotice(t('secMoveDone', { dir: value?.workDir ?? target }));
            await load();
          });
        });
        input.click();
      };

      if (cfg === null) {
        return h('div', { className: 'dsh-dnf-section' },
          h('p', { className: 'dsh-dnf-hint' }, error || t('loading')));
      }

      const games = Array.isArray(cfg.games) ? cfg.games : [];
      const deviceCount = cfg.device ? Object.keys(cfg.device).length : 0;

      return h('div', { className: 'dsh-dnf-section' },
        h('div', { className: 'dsh-dnf-sechead' },
          h('h3', { className: 'dsh-dnf-title' }, t('secConfigTitle'))),

        h(SectionRow, { title: t('secWorkDir'), desc: t('secWorkDirDesc') },
          h('span', { className: 'dsh-dnf-meta dsh-dnf-code', title: cfg.workDir }, cfg.workDir),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            disabled: busy !== '', onClick: onPickDir,
          }, busy === 'move' ? t('secMoveBusy') : t('secWorkDirPick'))),

        // 密钥行：右上角一行「当前 xxx」，下方控件横向靠右。
        // 常规态是两个按钮；点「手动」换成整行长输入框 + 保存/取消。
        // 「从 APK 提取」直接弹文件选择器，成功后 Host 已验证并覆盖密钥，这里只回读。
        h(SectionRow, { title: t('secKey'), desc: t('secKeyDesc'), wide: true },
          h('div', { className: 'dsh-dnf-keycell' },
            h('span', { className: 'dsh-dnf-keynow', title: cfg.xxteaKeyMasked },
              t('secKeyCurrent', { key: cfg.xxteaKeyMasked })),
            manual
              ? h('div', { className: 'dsh-dnf-keyform' },
                h('input', {
                  className: 'dsh-dnf-input-wide',
                  placeholder: t('secKeyPlaceholder'),
                  value: key,
                  disabled: busy !== '',
                  spellCheck: false,
                  autoFocus: true,
                  onChange: (event) => setKey(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' && key.trim() !== '' && busy === '') onSaveKey();
                  },
                }),
                h('button', {
                  type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
                  disabled: busy !== '' || key.trim() === '',
                  onClick: onSaveKey,
                }, busy === 'key' ? t('saving') : t('secSet')),
                h('button', {
                  type: 'button', className: 'dsh-dnf-btn',
                  disabled: busy !== '',
                  onClick: () => { setKey(''); setManual(false); setError(''); },
                }, t('cancel')))
              : h('div', { className: 'dsh-dnf-actions' },
                h('button', {
                  type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
                  disabled: busy !== '',
                  onClick: onPickApk,
                }, busy === 'grab' ? t('secExtracting') : t('secExtract')),
                h('button', {
                  type: 'button', className: 'dsh-dnf-btn',
                  disabled: busy !== '',
                  onClick: () => { setError(''); setNotice(''); setManual(true); },
                }, t('secManual'))))),

        h(SectionRow, { title: t('secGame'), desc: t('secGameDesc') },
          h('select', {
            className: 'dsh-dnf-select',
            value: cfg.gameId,
            disabled: busy !== '',
            onChange: (event) => onGame(event.target.value),
          }, games.map((game) => h('option', { key: game.gameId, value: game.gameId }, game.label)))),

        h(SectionRow, { title: t('secDevice'), desc: cfg.deviceNote },
          h('span', { className: 'dsh-dnf-meta' }, t('secDeviceValue', { n: deviceCount })),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            onClick: onDeviceOpen,
          }, t('secDeviceConfig'))),

        h(SectionRow, { title: t('secReset'), desc: t('secResetDesc') },
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            disabled: busy !== '',
            onClick: onReset,
          }, t('secReset'))),

        deviceOpen
          ? h(Modal, {
            title: t('secDeviceTitle'),
            onClose: () => setDeviceOpen(false),
            t,
          },
            h('p', { className: 'dsh-dnf-hint' }, t('secDeviceDesc')),
            h('div', { className: 'dsh-dnf-devicegrid' },
              Object.keys(deviceDraft ?? {}).map((name) => h('div', { className: 'dsh-dnf-field', key: name },
                h('span', { className: 'dsh-dnf-flabel' }, name),
                h('input', {
                  className: 'dsh-dnf-input-wide',
                  value: deviceDraft[name] ?? '',
                  disabled: busy === 'device',
                  spellCheck: false,
                  onChange: (event) => setDeviceDraft((prev) => ({ ...prev, [name]: event.target.value })),
                })))),
            h('div', { className: 'dsh-dnf-deviceid' },
              h('div', { className: 'dsh-dnf-actions' },
                h('button', {
                  type: 'button', className: 'dsh-dnf-btn',
                  disabled: busy === 'device', onClick: onRandomDeviceId,
                }, t('secDeviceRandom'))),
              h('p', { className: 'dsh-dnf-hint' }, t('secDeviceRandomHint'))),
            h('div', { className: 'dsh-dnf-actions' },
              h('button', {
                type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
                disabled: busy === 'device', onClick: onDeviceSave,
              }, busy === 'device' ? t('saving') : t('secSet')),
              h('button', {
                type: 'button', className: 'dsh-dnf-btn',
                disabled: busy === 'device', onClick: () => setDeviceOpen(false),
              }, t('cancel'))))
          : null,

        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        notice === '' ? null : h('p', { className: 'dsh-dnf-ok' }, notice));
    }

    /**
     * 页面与弹窗共用的服务器清单：只读本地缓存，点刷新才真跑 dnf_servers。
     */
    function useServersData() {
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const alive = useRef(true);
      useEffect(() => () => { alive.current = false; }, []);
      const load = useCallback(async (refresh) => {
        setBusy(true);
        setError('');
        // 刷新失败不把已有清单清空：记下原因后照常读缓存。
        let refreshError = '';
        if (refresh) {
          try {
            await post('tools-run', { name: 'dnf_servers', args: { refresh: true } });
          } catch (failure) {
            refreshError = failure?.message ?? String(failure);
          }
        }
        try {
          const value = await post('servers');
          if (!alive.current) return;
          setData(value);
          if (refreshError !== '') setError(refreshError);
        } catch (failure) {
          if (alive.current) setError(refreshError !== '' ? refreshError : (failure?.message ?? String(failure)));
        } finally {
          if (alive.current) setBusy(false);
        }
      }, []);
      useEffect(() => { load(false); }, [load]);
      return { data, busy, error, load };
    }

    // 弹窗栈：Esc 只关最上层。区服选择器可能套在角色选择器里，两个会同时存在。
    const modalStack = [];
    function Modal({ title, onClose, children, t, layer }) {
      const token = useRef(null);
      if (token.current === null) token.current = {};
      const closeRef = useRef(onClose);
      closeRef.current = onClose;
      useEffect(() => {
        const mine = token.current;
        modalStack.push(mine);
        const onKey = (event) => {
          if (event.key !== 'Escape') return;
          if (modalStack[modalStack.length - 1] !== mine) return;
          event.preventDefault();
          closeRef.current();
        };
        window.addEventListener('keydown', onKey);
        return () => {
          window.removeEventListener('keydown', onKey);
          const at = modalStack.indexOf(mine);
          if (at >= 0) modalStack.splice(at, 1);
        };
      }, []);
      return h('div', {
        className: 'dsh-dnf-modal-backdrop',
        style: { zIndex: layer === 2 ? 1100 : 1000 },
        onMouseDown: (event) => { if (event.target === event.currentTarget) closeRef.current(); },
      },
      h('div', { className: 'dsh-dnf-modal', role: 'dialog', 'aria-modal': 'true' },
        h('div', { className: 'dsh-dnf-modalhead' },
          h('h4', { className: 'dsh-dnf-modaltitle' }, title),
          h('button', {
            type: 'button', className: 'dsh-dnf-modalclose',
            'aria-label': t('toolsPickClose'), title: t('toolsPickClose'),
            onClick: () => closeRef.current(),
          }, '×')),
        children));
    }

    // 逐字符子序列：'13' 能命中 '123456'；昵称、userId 同样适用。
    function isSubsequence(needle, haystack) {
      const q = Array.from(String(needle ?? '').toLowerCase());
      if (q.length === 0) return true;
      let at = 0;
      for (const ch of Array.from(String(haystack ?? '').toLowerCase())) {
        if (ch === q[at]) {
          at += 1;
          if (at === q.length) return true;
        }
      }
      return false;
    }

    /** uin 字段的组合框：下拉选已登录 QQ，手输不匹配的也照常用。 */
    function AccountCombo({ value, onChange, t }) {
      const [accounts, setAccounts] = useState(null);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState('');
      const [open, setOpen] = useState(false);
      const [active, setActive] = useState(-1);
      const wrap = useRef(null);
      const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
          const result = await post('status');
          setAccounts(Array.isArray(result?.accounts) ? result.accounts : []);
        } catch (failure) {
          setError(failure?.message ?? String(failure));
          setAccounts([]);
        } finally {
          setLoading(false);
        }
      }, []);
      useEffect(() => { if (open) load(); }, [open, load]);
      useEffect(() => {
        if (!open) return undefined;
        const onDown = (event) => {
          if (wrap.current !== null && !wrap.current.contains(event.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
      }, [open]);

      const q = String(value ?? '').trim().toLowerCase();
      const list = (accounts ?? []).filter((account) =>
        [account.uin, account.nickname, account.userId]
          .filter((item) => item !== undefined && item !== null)
          .some((item) => {
            const text = String(item).toLowerCase();
            return text.includes(q) || isSubsequence(q, text);
          }));
      const pick = (account) => {
        onChange(String(account.uin));
        setOpen(false);
        setActive(-1);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') { setOpen(false); return; }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setOpen(true);
          setActive((current) => (current + 1) % Math.max(list.length, 1));
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActive((current) => (current <= 0 ? list.length - 1 : current - 1));
        } else if (event.key === 'Enter' && open && active >= 0 && list[active] !== undefined) {
          event.preventDefault();
          pick(list[active]);
        }
      };
      const menu = !open ? null : h('div', { className: 'dsh-dnf-combomenu' },
        loading
          ? h('div', { className: 'dsh-dnf-combohint' }, t('toolsAccountLoading'))
          : error !== ''
            ? h('div', { className: 'dsh-dnf-combohint' }, t('toolsAccountError', { msg: error }))
            : (accounts ?? []).length === 0
              ? h('div', { className: 'dsh-dnf-combohint' }, t('toolsAccountEmpty'))
              : list.length === 0
                ? h('div', { className: 'dsh-dnf-combohint' }, t('toolsAccountNoMatch'))
                : list.map((account, index) => h('button', {
                  key: String(account.uin) + '|' + index,
                  type: 'button',
                  className: 'dsh-dnf-comboitem',
                  'data-active': index === active ? 'true' : 'false',
                  onMouseDown: (event) => event.preventDefault(),
                  onClick: () => pick(account),
                },
                  h('span', null, String(account.uin)),
                  account.nickname ? h('span', { className: 'dsh-dnf-rolemeta' }, String(account.nickname)) : null,
                  account.expired ? h('span', { className: 'dsh-dnf-rolemeta' }, t('toolsAccountExpired')) : null)));
      return h('div', { className: 'dsh-dnf-combo', ref: wrap },
        h('input', {
          className: 'dsh-dnf-input',
          style: { minHeight: '0' },
          value,
          onChange: (event) => { onChange(event.target.value); setActive(-1); setOpen(true); },
          onFocus: () => setOpen(true),
          onClick: () => setOpen(true),
          onKeyDown: onKey,
        }),
        menu);
    }
    /**
     * 设置页「DNF 助手」分区的容器：四个页签。
     *
     * 第一个页签放配置（密钥、APK、游戏、设备、恢复默认）与登录令牌，
     * 第二个放区服视图，第三个放工具测试，第四个放启动器。
     * 页签状态只在本组件里，切走再回来会重置成配置页 —— 这符合「进来先看配置」的预期。
     */
    /**
     * 区服清单的三种排布。设置页页签和「选择区服」弹窗共用同一份渲染。
     * picker=true 时大区行与服务器都带【选择】按钮，点选后回调 onPick。
     */
    function ZoneBrowser({ data, busy, error, onRefresh, t, picker, onPick, serverOnly }) {
      const [view, setView] = useState(1);
      const [query, setQuery] = useState('');
      const [open, setOpen] = useState({ 1: {}, 2: {}, 3: {} });
      const [hit, setHit] = useState('');
      const [searchError, setSearchError] = useState('');

      const toggle = (id) => setOpen((prev) => ({ ...prev, [view]: { ...prev[view], [id]: !prev[view][id] } }));

      const onSearch = () => {
        const q = query.trim().toLowerCase();
        if (q === '') return;
        const areas = Array.isArray(data?.areas) ? data.areas : [];
        const found = areas.find((area) => String(area.areaName).toLowerCase().includes(q))
          ?? areas.find((area) => (area.servers || []).some((server) => String(server.serverName).toLowerCase().includes(q)));
        if (found === undefined) { setHit(''); setSearchError(t('viewSearchEmpty', { q: query.trim() })); return; }
        setSearchError('');
        const target = String(found.areaName);
        setHit(target);
        setOpen((prev) => {
          const next = { ...prev[view] };
          if (view === 3) {
            for (const group of Array.isArray(data?.cross) ? data.cross : []) {
              for (const bucket of group.groups || []) {
                if (String(bucket.areaName) === target) next[group.id + '|' + target] = true;
              }
            }
            for (const bucket of data?.uncategorized?.groups || []) {
              if (String(bucket.areaName) === target) next['loose|' + target] = true;
            }
          } else {
            next[target] = true;
          }
          return { ...prev, [view]: next };
        });
      };

      const nameOf = (id) => (id === 1 ? t('viewIsp') : (id === 2 ? t('viewAll') : t('viewCross')));
      const viewName = nameOf(view);
      const nextName = nameOf(view === 3 ? 1 : view + 1);

      const canPick = picker === true && typeof onPick === 'function';
      const pickArea = (area, crossId) => {
        if (!canPick) return;
        onPick({ areaId: area.areaId, areaName: String(area.areaName ?? ''), crossId: crossId ?? '' });
      };
      const pickServer = (area, server, crossId) => {
        if (!canPick) return;
        onPick({
          areaId: area.areaId,
          areaName: String(area.areaName ?? ''),
          serverId: server?.serverId,
          serverName: String(server?.serverName ?? ''),
          crossId: String(server?.cross ?? crossId ?? ''),
        });
      };

      const areaRow = (area, servers, keyId, showIsp, crossId) => {
        const name = String(area.areaName ?? '');
        const id = keyId ?? name;
        const isOpen = open[view][id] === true;
        const list = Array.isArray(servers) ? servers : (Array.isArray(area.servers) ? area.servers : []);
        const ispKey = area.isp ?? 'unknown';
        const main = h('button', {
          type: 'button',
          className: 'dsh-dnf-zareabtn' + (hit !== '' && hit === name ? ' dsh-dnf-zhit' : ''),
          'data-open': isOpen ? 'true' : 'false',
          'aria-expanded': isOpen ? 'true' : 'false',
          onClick: () => toggle(id),
        },
        h('span', { className: 'dsh-dnf-zarrow' }, isOpen ? '▾' : '▸'),
        h('span', { className: 'dsh-dnf-zareaname' }, name === '' ? t('viewUnknownIsp') : name),
        showIsp ? h('span', { className: 'dsh-dnf-ztag' }, t(ispKey === 'unicom' ? 'viewIspUnicom' : (ispKey === 'telecom' ? 'viewIspTelecom' : 'viewUnknownIsp'))) : null,
        h('span', { className: 'dsh-dnf-meta' }, t('viewCount', { n: list.length })));
        const pickBtn = canPick && !serverOnly
          ? h('button', {
            type: 'button', className: 'dsh-dnf-zpickbtn',
            title: t('toolsPickAreaTitle'), onClick: () => pickArea(area, crossId),
          }, t('toolsSelect'))
          : null;
        const serverNode = isOpen
          ? h('div', { className: 'dsh-dnf-zservers' },
            list.length === 0
              ? h('span', { className: 'dsh-dnf-hint' }, '—')
              : list.map((server) => {
                const chipClass = 'dsh-dnf-zchip' + (canPick ? ' dsh-dnf-zchipbtn' : '');
                const label = String(server.serverName ?? server.serverId);
                return canPick
                  ? h('button', {
                    key: String(server.serverId), type: 'button', className: chipClass,
                    title: label, onClick: () => pickServer(area, server, crossId),
                  }, h('span', null, label), h('span', { className: 'dsh-dnf-zpicktag' }, t('toolsSelect')))
                  : h('span', { key: String(server.serverId), className: chipClass, title: label }, label);
              }))
          : null;
        return h('div', { key: id, className: 'dsh-dnf-zarea' },
          canPick ? h('div', { className: 'dsh-dnf-zarearow' }, main, pickBtn) : main,
          serverNode);
      };

      const areaList = (areas, showIsp, crossId) => h('div', { className: 'dsh-dnf-zarealist' },
        (Array.isArray(areas) ? areas : []).map((area) => areaRow(area, area.servers, undefined, showIsp, crossId)));

      const warnings = Array.isArray(data?.warnings) ? data.warnings : [];

      const body = (() => {
        if (data === null) return h('p', { className: 'dsh-dnf-hint' }, error || t('viewLoading'));
        const areas = Array.isArray(data.areas) ? data.areas : [];
        if (areas.length === 0) return h('p', { className: 'dsh-dnf-hint' }, error || t('viewEmpty'));

        if (view === 1) {
          const groups = Array.isArray(data.isp) ? data.isp : [];
          return h('div', { className: 'dsh-dnf-zones' },
            groups.map((group) => h('div', { key: group.id, className: 'dsh-dnf-zgroup' },
              h('div', { className: 'dsh-dnf-zgrouphead' },
                h('h4', { className: 'dsh-dnf-zgrouptitle' }, group.label),
                h('span', { className: 'dsh-dnf-meta' }, t('viewCount', { n: group.serverCount }))),
              areaList(Array.isArray(group.areas) ? group.areas : []))),
            Array.isArray(data.unknownIsp) && data.unknownIsp.length > 0
              ? h('div', { className: 'dsh-dnf-zgroup' },
                h('div', { className: 'dsh-dnf-zgrouphead' },
                  h('h4', { className: 'dsh-dnf-zgrouptitle' }, t('viewUnknownIsp'))),
                areaList(data.unknownIsp))
              : null);
        }

        if (view === 2) return h('div', { className: 'dsh-dnf-zones' }, areaList(areas, true));

        const cross = Array.isArray(data.cross) ? data.cross : [];
        const loose = data.uncategorized && Array.isArray(data.uncategorized.groups) ? data.uncategorized : { groups: [], serverCount: 0 };
        return h('div', { className: 'dsh-dnf-zones' },
          cross.map((group) => h('div', { key: group.id, className: 'dsh-dnf-zgroup' },
            h('div', { className: 'dsh-dnf-zgrouphead' },
              h('h4', { className: 'dsh-dnf-zgrouptitle' }, group.id),
              h('span', { className: 'dsh-dnf-meta' }, t('viewCount', { n: group.serverCount }))),
            h('div', { className: 'dsh-dnf-zarealist' },
              (group.groups || []).map((bucket) => areaRow(
                { areaId: bucket.areaId, areaName: bucket.areaName, servers: bucket.servers },
                bucket.servers, group.id + '|' + bucket.areaName, false, group.id))))),
          loose.serverCount === 0
            ? null
            : h('div', { className: 'dsh-dnf-zgroup' },
              h('div', { className: 'dsh-dnf-zgrouphead' },
                h('h4', { className: 'dsh-dnf-zgrouptitle' }, t('viewUncategorized')),
                h('span', { className: 'dsh-dnf-meta' }, t('viewCount', { n: loose.serverCount }))),
              h('div', { className: 'dsh-dnf-zarealist' },
                loose.groups.map((bucket) => areaRow(
                  { areaId: bucket.areaId, areaName: bucket.areaName, servers: bucket.servers },
                  bucket.servers, 'loose|' + bucket.areaName, false, '')))));
      })();

      return h('div', { className: 'dsh-dnf-zones' },
        h('div', { className: 'dsh-dnf-zbar' },
          h('span', { className: 'dsh-dnf-zmeta' }, viewName),
          view === 3
            ? h('div', { className: 'dsh-dnf-zsearch' },
              h('input', {
                className: 'dsh-dnf-zinput', placeholder: t('viewSearch'), value: query, spellCheck: false,
                onChange: (event) => setQuery(event.target.value),
                onKeyDown: (event) => { if (event.key === 'Enter') onSearch(); },
              }),
              h('button', { type: 'button', className: 'dsh-dnf-btn', onClick: onSearch }, t('viewSearchBtn')))
            : null,
          h('button', { type: 'button', className: 'dsh-dnf-btn', disabled: busy,
            onClick: () => setView(view === 3 ? 1 : view + 1), }, t('viewNext', { name: nextName })),
          h('button', { type: 'button', className: 'dsh-dnf-btn', disabled: busy,
            onClick: () => onRefresh(true), }, busy ? t('viewRefreshing') : t('viewRefresh'))),

        hit === '' ? null : h('p', { className: 'dsh-dnf-ok' }, t('viewSearchHit', { name: hit })),
        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        searchError === '' ? null : h('p', { className: 'dsh-dnf-error' }, searchError),
        warnings.length === 0 ? null : h('p', { className: 'dsh-dnf-hint' },
          t('viewWarn', { list: warnings.join('；') })),
        body);
    }
    /** 悬浮窗里的区服选择器：三种视图与设置页一致，只是每行多了【选择】。 */
    function ZonePicker({ onPick, onClose, t, layer, serverOnly }) {
      const servers = useServersData();
      return h(Modal, { title: t(serverOnly === true ? 'toolsPickServerTitle' : 'toolsPickZoneTitle'), onClose, t, layer },
        h(ZoneBrowser, {
          data: servers.data, busy: servers.busy, error: servers.error,
          onRefresh: servers.load, t, picker: true, serverOnly: serverOnly === true,
          onPick: (pick) => { onPick(pick); onClose(); },
        }));
    }

    /** 设置页「区服视图」页签。 */
    function ZonePane() {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      useEffect(() => { ensureCss(); }, []);
      const servers = useServersData();
      const data = servers.data;
      const meta = (() => {
        if (data === null) return t('viewLoading');
        const areas = Array.isArray(data.areas) ? data.areas : [];
        const count = areas.reduce((sum, area) => sum + (Array.isArray(area.servers) ? area.servers.length : 0), 0);
        const at = typeof data.fetchedAt === 'string' && data.fetchedAt !== '' ? formatDate(Date.parse(data.fetchedAt)) : '';
        return at === ''
          ? t('viewMetaNoDate', { areas: areas.length, servers: count })
          : t('viewMeta', { areas: areas.length, servers: count, at });
      })();
      return h('div', { className: 'dsh-dnf-section' },
        h('div', { className: 'dsh-dnf-sechead' },
          h('h3', { className: 'dsh-dnf-title' }, t('tabZones')),
          h('p', { className: 'dsh-dnf-hint' }, meta)),
        h(ZoneBrowser, { data, busy: servers.busy, error: servers.error, onRefresh: servers.load, t }));
    }
    /** 把当前表单里已填的 ID 换成 dnf_roles 能用的筛选条件。 */
    function initialRoleFilter(values, properties, serversData) {
      const props = properties ?? {};
      const pick = (name) => (Object.prototype.hasOwnProperty.call(props, name) ? String(values[name] ?? '') : '');
      const f = {
        uin: pick('uin'),
        cross: pick('cross'),
        area: pick('area'),
        server: pick('server'),
        minLevel: pick('minLevel'),
        maxLevel: pick('maxLevel'),
        job: pick('job'),
      };
      if (serversData && Array.isArray(serversData.areas)) {
        const areaId = String(values.areaId ?? '');
        const serverId = String(values.serverId ?? '');
        if (serverId !== '') {
          for (const area of serversData.areas) {
            const found = (area.servers || []).find((server) => String(server.serverId) === serverId);
            if (found) {
              if (f.server === '') f.server = String(found.serverName ?? '');
              if (f.area === '') f.area = String(area.areaName ?? '');
              if (f.cross === '') f.cross = String(found.cross ?? '');
              break;
            }
          }
        } else if (areaId !== '' && f.area === '') {
          const area = serversData.areas.find((item) => String(item.areaId) === areaId);
          if (area) f.area = String(area.areaName ?? '');
        }
      }
      return f;
    }

    function hasRoleFilter(f) {
      return ['uin', 'cross', 'area', 'server', 'minLevel', 'maxLevel', 'job']
        .some((name) => String(f[name] ?? '').trim() !== '');
    }

    /** 角色选择弹窗：筛选 → 列出角色 → 选中后把筛选参数与角色参数一起回填。 */
    function RolePicker({ values, properties, onPick, onClose, t, lang }) {
      const servers = useServersData();
      const [filter, setFilter] = useState(() => initialRoleFilter(values, properties, servers.data));
      const [roles, setRoles] = useState([]);
      const [matched, setMatched] = useState(0);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState('');
      const [fetched, setFetched] = useState(false);
      const [zoneOpen, setZoneOpen] = useState(false);
      const initRef = useRef(false);
      const busyRef = useRef(false);
      const highlight = String(values.roleId ?? '');
      const setField = (name, value) => setFilter((prev) => ({ ...prev, [name]: value }));

      const fetchRoles = useCallback(async (f, offset) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setLoading(true);
        setError('');
        try {
          const args = { limit: 200, offset };
          if (String(f.uin ?? '').trim() !== '') args.uin = String(f.uin).trim();
          if (String(f.cross ?? '').trim() !== '') args.cross = String(f.cross).trim();
          if (String(f.area ?? '').trim() !== '') args.area = String(f.area).trim();
          if (String(f.server ?? '').trim() !== '') args.server = String(f.server).trim();
          if (String(f.minLevel ?? '').trim() !== '') {
            const n = Number(f.minLevel);
            if (Number.isFinite(n)) args.minLevel = n;
          }
          if (String(f.maxLevel ?? '').trim() !== '') {
            const n = Number(f.maxLevel);
            if (Number.isFinite(n)) args.maxLevel = n;
          }
          if (String(f.job ?? '').trim() !== '') args.job = String(f.job).trim();
          const value = await post('tools-run', { name: 'dnf_roles', args });
          const parsed = typeof value === 'string' ? JSON.parse(value) : value;
          const list = Array.isArray(parsed?.roles) ? parsed.roles : [];
          setRoles((prev) => (offset === 0 ? list : prev.concat(list)));
          setMatched(Number(parsed?.matched ?? list.length));
          setFetched(true);
        } catch (failure) {
          setError(failure?.message ?? String(failure));
        } finally {
          busyRef.current = false;
          setLoading(false);
        }
      }, []);

      // 服务器缓存可能比弹窗晚到：等它到了再把 areaId/serverId 换成名字，然后自动取一次。
      const serversReady = servers.data !== null || servers.error !== '';
      useEffect(() => {
        if (!serversReady || initRef.current) return;
        initRef.current = true;
        const initial = initialRoleFilter(values, properties, servers.data);
        setFilter(initial);
        if (hasRoleFilter(initial) || String(values.roleId ?? '') !== '') fetchRoles(initial, 0);
      }, [serversReady, servers.data, servers.error, values, properties, fetchRoles]);

      const applyZonePick = (pick) => {
        setFilter((prev) => ({
          ...prev,
          area: String(pick.areaName ?? ''),
          server: String(pick.serverName ?? ''),
          cross: String(pick.crossId ?? ''),
        }));
      };

      const labelOf = (name) => {
        const info = PARAM_LABELS[name];
        return info ? (info[lang] ?? info.zh) : name;
      };
      const field = (name, control) => h('label', { className: 'dsh-dnf-field', key: name },
        h('span', { className: 'dsh-dnf-flabel' }, labelOf(name)), control);
      const plainField = (name) => field(name, h('input', {
        className: 'dsh-dnf-input', style: { minHeight: '0' },
        value: filter[name] ?? '',
        onChange: (event) => setField(name, event.target.value),
      }));
      const zoneField = (name) => field(name, h('div', { className: 'dsh-dnf-fieldrow' },
        h('input', {
          className: 'dsh-dnf-input', style: { minHeight: '0' },
          value: filter[name] ?? '',
          onChange: (event) => setField(name, event.target.value),
        }),
        h('button', { type: 'button', className: 'dsh-dnf-btn', onClick: () => setZoneOpen(true) }, t('toolsSelect')),
      ));
      const crossOptions = Array.isArray(servers.data?.cross) ? servers.data.cross.map((group) => group.id) : [];
      const crossField = field('cross', h('select', {
        className: 'dsh-dnf-select', value: filter.cross ?? '',
        onChange: (event) => setField('cross', event.target.value),
      },
      h('option', { value: '' }, '—'),
      crossOptions.map((id) => h('option', { key: id, value: id }, id))));

      const filters = h('div', { className: 'dsh-dnf-rolefilters' },
        h('span', { className: 'dsh-dnf-stitle' }, t('toolsRoleFilter')),
        field('uin', h(AccountCombo, {
          value: filter.uin ?? '', t, onChange: (value) => setField('uin', value),
        })),
        crossField,
        zoneField('area'),
        zoneField('server'),
        plainField('minLevel'),
        plainField('maxLevel'),
        plainField('job'),
        h('div', { className: 'dsh-dnf-actions' },
          h('button', {
            type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
            disabled: loading, onClick: () => fetchRoles(filter, 0),
          }, loading ? t('toolsRoleFetching') : t('toolsRoleFetch')),
          fetched && roles.length < matched && !loading
            ? h('button', { type: 'button', className: 'dsh-dnf-btn', onClick: () => fetchRoles(filter, roles.length) }, t('toolsRoleLoadMore'))
            : null));

      const list = h('div', { className: 'dsh-dnf-rolelist' },
        roles.map((role, index) => h('button', {
          key: String(role.roleId ?? index),
          type: 'button',
          className: 'dsh-dnf-roleitem' + (String(role.roleId ?? '') === highlight ? ' dsh-dnf-zhit' : ''),
          onClick: () => onPick(role, filter),
        },
        h('span', null,
          String(role.name ?? role.roleName ?? role.roleId ?? '')
          + '  Lv.' + String(role.level ?? '') + '  ' + String(role.job ?? '')),
        h('span', { className: 'dsh-dnf-rolemeta' },
          [role.cross, role.area, role.server].filter(Boolean).join(' / ')
          + ' · QQ ' + String(role.uin ?? '') + ' · ID ' + String(role.roleId ?? '')))));

      return h(Modal, { title: t('toolsPickRoleTitle'), onClose, t },
        filters,
        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        !fetched && !hasRoleFilter(filter)
          ? h('p', { className: 'dsh-dnf-hint' }, t('toolsRoleNoFilter'))
          : null,
        fetched && roles.length === 0
          ? h('p', { className: 'dsh-dnf-hint' }, t('toolsRoleEmpty'))
          : null,
        fetched && roles.length > 0
          ? h('p', { className: 'dsh-dnf-hint' }, t('toolsRoleCount', { shown: roles.length, total: matched }))
          : null,
        fetched && roles.length > 0 ? list : null,
        zoneOpen
          ? h(ZonePicker, {
            t, layer: 2,
            onClose: () => setZoneOpen(false),
            onPick: applyZonePick,
          })
          : null);
    }
    function LauncherPane() {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      const [status, setStatus] = useState(null);
      const [form, setForm] = useState({ oneupExe: '', port: '9222', zone: '', server: '' });
      const [dirty, setDirty] = useState(false);
      const dirtyRef = useRef(false);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const [notice, setNotice] = useState('');
      // 已停用（原 dnf-launcher「读取区服」功能）：设置页入口已移除，状态保留在注释里不再使用。
      // const [zones, setZones] = useState(null);
      const [launch, setLaunch] = useState(null);
      // 区服选择弹窗的打开方式：'config' 只回填草稿，'save' 选完立即只保存大区/服务器。
      const [pickMode, setPickMode] = useState('');
      const aliveRef = useRef(true);

      const formFromStatus = (s) => {
        const c = (s && s.config && s.config.config) || {};
        return {
          oneupExe: typeof c.oneupExe === 'string' ? c.oneupExe : '',
          port: String(c.port ?? 9222),
          zone: typeof c.zone === 'string' ? c.zone : '',
          server: typeof c.server === 'string' ? c.server : '',
        };
      };

      const markDirty = (next) => {
        setForm(next);
        dirtyRef.current = true;
        setDirty(true);
      };

      const refresh = useCallback(async () => {
        setBusy('status');
        setError('');
        try {
          const s = await post('launcher-status', {}, 30000);
          if (!aliveRef.current) return;
          setStatus(s);
          if (!dirtyRef.current) setForm(formFromStatus(s));
        } catch (e) {
          if (aliveRef.current) setError(String((e && e.message) || e));
        } finally {
          if (aliveRef.current) setBusy('');
        }
      }, []);

      useEffect(() => {
        aliveRef.current = true;
        ensureCss();
        refresh();
        return () => { aliveRef.current = false; };
      }, [refresh]);

      // 「OneUp 路径」右侧的【选择文件】按钮：选 OneUp 客户端可执行文件并填入路径草稿。
      const onPickOneup = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.exe,application/x-msdownload,application/vnd.microsoft.portable-executable';
        input.addEventListener('change', () => {
          const file = input.files && input.files[0];
          if (file === undefined || file === null) return;
          const path = pickLocalPath(file);
          if (path === '') {
            setError(t('lchExePickFail'));
            return;
          }
          setError('');
          setNotice('');
          markDirty({ ...form, oneupExe: path });
        });
        input.click();
      };

      const saveConfig = async () => {
        const port = Number(form.port);
        if (!Number.isFinite(port) || port <= 0) {
          setError(t('lchPortInvalid'));
          return;
        }
        setBusy('save');
        setError('');
        setNotice('');
        try {
          const result = await post('launcher-config-set', {
            set: {
              oneupExe: form.oneupExe.trim(),
              port,
              zone: form.zone.trim(),
              server: form.server.trim(),
            },
          }, 30000);
          dirtyRef.current = false;
          setDirty(false);
          if (result && result.status) setForm(formFromStatus({ config: result.status }));
          setNotice(t('lchConfigSaved', { file: (result && result.status && result.status.configFile) || 'config.json' }));
          await refresh();
        } catch (e) {
          setError(String((e && e.message) || e));
        } finally {
          if (aliveRef.current) setBusy('');
        }
      };

      const openPicker = (mode) => {
        setError('');
        setNotice('');
        setPickMode(mode);
      };

      // 从区服选择器回填大区与已从界面移除的服务器；saveNow=true 时只把这两项直接写进配置。
      const applyZonePick = async (pick, saveNow) => {
        const zone = launcherZoneName(pick && pick.areaName);
        const server = launcherServerName(pick && pick.serverName);
        setError('');
        setNotice('');
        if (!saveNow) {
          markDirty({ ...form, zone, server });
          return;
        }
        setBusy('save');
        try {
          const result = await post('launcher-config-set', { set: { zone, server } }, 30000);
          if (!aliveRef.current) return;
          setForm((prev) => ({ ...prev, zone, server }));
          setNotice(t('lchConfigSaved', { file: (result && result.status && result.status.configFile) || 'config.json' }));
          await refresh();
        } catch (e) {
          if (aliveRef.current) setError(String((e && e.message) || e));
        } finally {
          if (aliveRef.current) setBusy('');
        }
      };

      // 已停用（原 dnf-launcher「读取区服」功能）：设置页按钮已移除，以下实现仅留作参考，不再使用。
      /*
      const loadZones = async () => {
        setBusy('zones');
        setError('');
        setNotice('');
        try {
          const z = await post('launcher-zones', { zone: form.zone.trim() || undefined }, 60000);
          if (!aliveRef.current) return;
          setZones(z);
        } catch (e) {
          if (aliveRef.current) setError(String((e && e.message) || e));
        } finally {
          if (aliveRef.current) setBusy('');
        }
      };
      */

      const doLaunch = async () => {
        const ok = typeof window.confirm === 'function' ? window.confirm(t('lchConfirm')) : true;
        if (!ok) return;
        setBusy('launch');
        setError('');
        setNotice('');
        setLaunch(null);
        try {
          const out = await post('launcher-start', {
            zone: form.zone.trim() || undefined,
            server: form.server.trim() || undefined,
          }, 180000);
          if (!aliveRef.current) return;
          setLaunch(out);
          setNotice(out && out.ok ? t('lchLaunchDone') : t('lchLaunchNotOk'));
          await refresh();
        } catch (e) {
          if (aliveRef.current) setError(String((e && e.message) || e));
        } finally {
          if (aliveRef.current) setBusy('');
        }
      };

      const working = busy !== '';
      const cfg = (status && status.config && status.config.config) || {};
      const procs = (status && status.processes) || {};
      const clientList = Array.isArray(procs.client) ? procs.client : [];
      const cdp = (status && status.cdp) || {};
      const ui = status && status.ui;

      const tag = (tone, children, key) => h('span', { key, className: 'dsh-dnf-tag', 'data-tone': tone }, children);

      const field = (label, desc, value, onChange, placeholder) => h(SectionRow, { title: label, desc: desc },
        h('input', {
          className: 'dsh-dnf-linput dsh-dnf-linput-narrow',
          type: 'text',
          value: value,
          placeholder: placeholder || '',
          disabled: working,
          spellCheck: false,
          onChange: (event) => onChange(event.target.value),
        }));

      return h('div', { className: 'dsh-dnf-section' },
        h('div', { className: 'dsh-dnf-sechead dsh-dnf-sechead-row' },
          h('div', { className: 'dsh-dnf-sechead-text' },
            h('h3', { className: 'dsh-dnf-title' }, t('lchTitle')),
            h('p', { className: 'dsh-dnf-hint' }, t('lchHint'))),
          h('div', { className: 'dsh-dnf-actions' },
            h('button', {
              type: 'button', className: 'dsh-dnf-btn', disabled: working,
              onClick: () => { setNotice(''); refresh(); },
            }, busy === 'status' ? t('lchRefreshing') : t('lchRefresh')))),

        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        notice === '' ? null : h('p', { className: 'dsh-dnf-ok' }, notice),
        // 启动游戏移到最顶部（原 dnf-launcher「启动与区服」分组仅保留启动按钮与步骤结果）。
        h('div', { className: 'dsh-dnf-group' },
          h(SectionRow, { title: t('lchLaunch'), desc: t('lchLaunchDesc'), descBelow: true },
            h('div', { className: 'dsh-dnf-actions dsh-dnf-launchactions' },
              h('button', {
                type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
                disabled: working, onClick: doLaunch,
              }, busy === 'launch' ? t('lchLaunching') : t('lchLaunchBtn')),
              h('button', {
                type: 'button', className: 'dsh-dnf-btn',
                disabled: working, onClick: () => openPicker('save'),
              }, t('lchPickServer')))),

          launch
            ? h(SectionRow, {
              title: launch.ok ? t('lchLaunchOkTitle') : t('lchLaunchFailTitle'),
              desc: t('lchLaunchMeta', {
                reused: launch.reusedExistingLauncher ? t('lchYes') : t('lchNo'),
                zone: launch.zone,
                server: launch.server,
              }),
              stack: true,
            },
              Array.isArray(launch.steps) && launch.steps.length > 0
                ? h('ul', { className: 'dsh-dnf-lsteps' },
                  launch.steps.map((step, index) => h('li', {
                    key: index, className: 'dsh-dnf-lstep', 'data-ok': step.ok ? 'true' : 'false',
                  },
                  h('span', { className: 'dsh-dnf-lstep-mark' }, step.ok ? '✓' : '✗'),
                  h('span', null, step.name),
                  h('span', { className: 'dsh-dnf-lstep-time' }, step.atMs + 'ms'),
                  h('span', { className: 'dsh-dnf-lstep-detail' },
                    step.ok ? JSON.stringify(step.detail) : (step.error ?? '')))))
                : h('span', { className: 'dsh-dnf-hint' }, t('lchNoSteps')))
            : null),


        h('div', { className: 'dsh-dnf-group' },
          h('h4', { className: 'dsh-dnf-grouptitle' }, t('lchGroupStatus')),

          h(SectionRow, { title: t('lchOneup'), desc: t('lchOneupDesc') },
            status === null
              ? h('span', { className: 'dsh-dnf-hint' }, busy === 'status' ? t('lchReading') : t('lchNotRead'))
              : (clientList.length > 0
                ? [tag('ok', t('lchRunning'), 't'), h('span', { key: 'c', className: 'dsh-dnf-hint' }, t('lchProcCount', { n: clientList.length, pids: clientList.join(', ') }))]
                : tag('muted', t('lchNotRunning')))),

          h(SectionRow, { title: t('lchCdpPort'), desc: t('lchCdpPortDesc') },
            status === null
              ? h('span', { className: 'dsh-dnf-hint' }, '—')
              : (cdp.reachable
                ? [tag('ok', t('lchCdpOk'), 't'),
                  h('span', { key: 'v', className: 'dsh-dnf-hint' }, (cdp.browser || '—') + (cdp.protocol ? t('lchProto', { p: cdp.protocol }) : ''))]
                : [tag('warn', t('lchCdpBad'), 't'),
                  h('span', { key: 'v', className: 'dsh-dnf-hint' }, procs.portOwner
                    ? t('lchPortOwner', { port: cfg.port ?? 9222, pid: procs.portOwner })
                    : t('lchPortFree', { port: cfg.port ?? 9222 }))])),

          h(SectionRow, { title: t('lchDnf'), desc: t('lchDnfDesc') },
            status === null
              ? h('span', { className: 'dsh-dnf-hint' }, '—')
              : (procs.dnf ? tag('ok', t('lchRunning')) : tag('muted', t('lchNotRunning')))),

          h(SectionRow, { title: t('lchUi'), desc: t('lchUiDesc') },
            status === null
              ? h('span', { className: 'dsh-dnf-hint' }, '—')
              : (ui
                ? [
                  tag(ui.playing || ui.canStart ? 'ok' : 'warn', ui.playing ? t('lchInGame') : (ui.mainButtonText ?? t('lchUnrecognized')), 'btn'),
                  tag(ui.agreed ? 'ok' : 'warn', ui.agreed ? t('lchAgreed') : t('lchNotAgreed'), 'ag'),
                  ui.hasModal ? tag('warn', t('lchModal', { t: ui.modalTitle ?? t('lchModalUnknown') }), 'md') : null,
                  ui.serverText ? h('span', { key: 'sv', className: 'dsh-dnf-code' }, String(ui.serverText).replace(/\s+/g, ' ')) : null,
                ]
                : h('span', { className: 'dsh-dnf-hint' }, cdp.reachable
                  ? t('lchUiNoRead') + (cdp.error ? '：' + cdp.error : '')
                  : (cdp.hint || t('lchUiHint')))))),

        h('div', { className: 'dsh-dnf-group' },
          h('h4', { className: 'dsh-dnf-grouptitle' }, t('lchCfgGroup') + (dirty ? t('lchUnsaved') : '')),

          h(SectionRow, { title: t('lchExe'), desc: t('lchExeDesc'), stack: true, rowClass: 'dsh-dnf-oneup-row' },
            h('div', { className: 'dsh-dnf-fieldrow dsh-dnf-fieldrow-fill' },
              h('input', {
                className: 'dsh-dnf-linput',
                type: 'text',
                value: form.oneupExe,
                placeholder: t('lchExePh'),
                disabled: working,
                spellCheck: false,
                onChange: (event) => markDirty({ ...form, oneupExe: event.target.value }),
              }),
              h('button', {
                type: 'button', className: 'dsh-dnf-btn', disabled: working, onClick: onPickOneup,
              }, t('lchExePick')))),

          field(t('lchPort'), t('lchPortDesc'), form.port, (value) => markDirty({ ...form, port: value }), ''),
          h(SectionRow, { title: t('lchServer'), desc: t('lchServerDesc'), wide: true },
            h('div', { className: 'dsh-dnf-fieldrow dsh-dnf-fieldrow-fill' },
              h('input', {
                className: 'dsh-dnf-linput',
                type: 'text',
                value: form.server,
                placeholder: t('lchServerPh'),
                disabled: working,
                spellCheck: false,
                onChange: (event) => markDirty({ ...form, server: event.target.value, zone: '' }),
              }),
              h('button', {
                type: 'button', className: 'dsh-dnf-btn', disabled: working, onClick: () => openPicker('config'),
              }, t('lchPick')))),

          h('div', { className: 'dsh-dnf-srow dsh-dnf-srow-end' },
            h('button', {
              type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
              disabled: working || !dirty,
              onClick: saveConfig,
            }, busy === 'save' ? t('lchSaving') : t('lchSaveBtn')))),

        pickMode === ''
          ? null
          : h(ZonePicker, {
            t,
            serverOnly: true,
            onClose: () => setPickMode(''),
            onPick: (pick) => applyZonePick(pick, pickMode === 'save'),
          }),
        );
    }

    function SettingsSection() {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      useEffect(() => { ensureCss(); }, []);
      const [activeTab, setActiveTab] = useState('config');

      const tabs = [
        { id: 'config', label: t('tabConfig') },
        { id: 'zones', label: t('tabZones') },
        { id: 'tools', label: t('tabTools') },
        { id: 'launcher', label: t('tabLauncher') },
      ];

      return h('div', { className: 'dsh-dnf-section' },
        h('div', { className: 'dsh-dnf-tabs', role: 'tablist' },
          tabs.map((tab) => h('button', {
            key: tab.id,
            type: 'button',
            role: 'tab',
            className: 'dsh-dnf-tab',
            'data-active': tab.id === activeTab ? 'true' : 'false',
            'aria-selected': tab.id === activeTab ? 'true' : 'false',
            onClick: () => setActiveTab(tab.id),
          }, tab.label))),

        activeTab === 'zones'
          ? h(ZonePane)
          : activeTab === 'launcher'
          ? h(LauncherPane)
          : activeTab === 'tools'
          ? h(ToolTester)
          : h('div', { className: 'dsh-dnf-section' },
            h(ConfigPane),
            // 登录令牌也放在配置页：用户在一个页面里就能把「配置」和「登录」都处理完。
            h('div', { className: 'dsh-dnf-divider' }),
            h(TokenCard, { page: true })));
    }

    const PageCard = () => h(TokenCard, { page: true });
    const SummaryCard = () => h(TokenCard, { page: false });

    // patch 里的行 id 是 dnf-helper，所以 row 位的 key 是「包名#行 id」。
    const BUNDLE_KEY = '@local/dnf-helper';
    const ROW_KEY = '@local/dnf-helper#dnf-helper';

    // 设置页分区的 id 与排序位。id 必须自有（复用别人的 id 会替换那一项）。
    const SECTION_ID = 'dnf-helper';
    const SECTION_ORDER = 12;

    const slotView = (slotProps) => (slotProps && slotProps.view === 'summary' ? SummaryCard : PageCard);

    return {
      inject: ['slots'],
      apply(ctx) {
        // 拿宿主语言；locale 服务不存在也不影响卡片本身。
        try {
          ctx.inject(['locale'], (sctx) => {
            sctx.effect(() => {
              const face = sctx.get('locale');
              localeFace = face;
              const unsubscribe = typeof face?.subscribe === 'function'
                ? face.subscribe(notifyLang)
                : undefined;
              notifyLang();
              return () => {
                unsubscribe?.();
                if (localeFace === face) localeFace = null;
                notifyLang();
              };
            }, 'dnf-helper: locale');
          });
        } catch {}

        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
          { name: 'plugins.bundle.config', key: BUNDLE_KEY },
          slotView,
        ));
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register(
          { name: 'plugins.row.config', key: ROW_KEY },
          slotView,
        ));

        // 设置页左侧导航的「DNF 助手」分区。
        //
        // order 取 12：排在通用(0)/模型(10)之后、插件(15)之前——配置插件本身，
        // 但不像「插件」那样是管理入口，夹在中间最顺手。
        // id 必须自有：复用已发布的 id 会替换掉那一项。
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: SECTION_ORDER,
          label: () => translate(currentLang(), 'nav'),
        }, SettingsSection));
      },
    };
  },
});
