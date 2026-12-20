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

    async function post(endpoint, body) {
      const response = await fetch(bridgeUrl(endpoint), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(30000),
      });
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
      '.dsh-dnf-btn{font:inherit;font-size:12px;padding:4px 10px;border-radius:6px;cursor:pointer;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);}',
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
      '.dsh-dnf-slabel{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 auto;}',
      '.dsh-dnf-stitle{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary);}',
      '.dsh-dnf-sdesc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);}',
      '.dsh-dnf-svalue{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;flex:0 1 auto;max-width:58%;}',
      '.dsh-dnf-code{font-family:var(--dsw-font-family-mono, ui-monospace, monospace);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.dsh-dnf-select{font:inherit;font-size:12px;padding:4px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);}',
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
        migrate: '迁移到官方存储',
        cancel: '取消',
        openAuth: '打开授权页',
        submit: '提交回调地址',
        callbackPlaceholder: '把扫码后跳转的整段地址粘到这里（auth://tauth.qq.com/#access_token=...）',
        savedAt: '保存于 {d}',
        migrating: '正在迁移…',
        removing: '正在删除…',
        submitting: '正在提交…',
        refreshing: '正在准备授权页…',
        done: '已更新。',
        removed: '已删除。',
        nav: 'DNF 助手',
        secConfigTitle: '插件配置',
        secConfigDesc: '改完立即生效，不需要重启插件。',
        secWorkDir: '数据目录',
        secWorkDirDesc: '角色快照、服务器缓存与 config.json 都在这里。',
        secKey: 'XXTEA 密钥',
        secKeyDesc: '客户端升级后会变，变了以后所有请求都会报「响应无法解密」。',
        secKeyDefault: '内置默认值',
        secKeyCustom: '已自定义',
        secKeyPlaceholder: '16 位十六进制',
        secSet: '保存',
        secExtract: '从 APK 提取',
        secExtracting: '正在提取…',
        secExtractDesc: '选一个已登录账号验证候选密钥，第一个能解开响应的就是真密钥。',
        secApkPlaceholder: 'DNF 助手 APK 的完整路径',
        secGame: '默认游戏',
        secGameDesc: '端游侧已实现；手游侧接口尚未验证，切过去后角色相关工具会明确报错。',
        secDevice: '设备指纹',
        secDeviceValue: '共 {n} 项，与真实客户端一致',
        secReset: '恢复默认',
        secResetDesc: '密钥回内置值、游戏回端游、设备指纹回内置指纹。',
        secSaved: '已保存。',
        secResetDone: '已恢复默认。',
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
        migrate: 'Migrate to host storage',
        cancel: 'Cancel',
        openAuth: 'Open authorisation page',
        submit: 'Submit callback URL',
        callbackPlaceholder: 'Paste the whole redirected URL here (auth://tauth.qq.com/#access_token=...)',
        savedAt: 'Saved {d}',
        migrating: 'Migrating…',
        removing: 'Removing…',
        submitting: 'Submitting…',
        refreshing: 'Preparing the authorisation page…',
        done: 'Updated.',
        removed: 'Removed.',
        nav: 'DNF Helper',
        secConfigTitle: 'Plugin configuration',
        secConfigDesc: 'Changes apply immediately; no plugin restart needed.',
        secWorkDir: 'Data directory',
        secWorkDirDesc: 'Role snapshots, the server cache and config.json live here.',
        secKey: 'XXTEA key',
        secKeyDesc: 'Changes with client updates; once it does, every request reports an undecryptable response.',
        secKeyDefault: 'Built-in default',
        secKeyCustom: 'Customised',
        secKeyPlaceholder: '16 hex digits',
        secSet: 'Save',
        secExtract: 'Extract from APK',
        secExtracting: 'Extracting…',
        secExtractDesc: 'Uses a signed-in account to verify candidates; the first that decrypts a response is the real key.',
        secApkPlaceholder: 'Full path to the DNF helper APK',
        secGame: 'Default game',
        secGameDesc: 'The PC client is implemented; the mobile API is unverified, so role tools report an explicit error after switching.',
        secDevice: 'Device fingerprint',
        secDeviceValue: '{n} fields, matching the real client',
        secReset: 'Restore defaults',
        secResetDesc: 'Resets the key, the game and the device fingerprint to their built-in values.',
        secSaved: 'Saved.',
        secResetDone: 'Defaults restored.',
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
      if (typeof value !== 'number' || value === 0) return '';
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

      const onMigrate = () => run('migrate', async () => {
        await post('migrate');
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
          h('p', { className: 'dsh-dnf-hint' }, status.backendHint ?? '')),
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
        status.backend === 'file'
          ? h('div', { className: 'dsh-dnf-actions' },
            h('button', {
              type: 'button', className: 'dsh-dnf-btn',
              disabled: busy !== '', onClick: onMigrate,
            }, busy === 'migrate' ? t('migrating') : t('migrate')))
          : null,
        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        notice === '' ? null : h('p', { className: 'dsh-dnf-ok' }, notice));
    }

    /** 一行「标题 + 说明 + 右侧控件」。设置页分区用它铺所有配置项。 */
    function SectionRow({ title, desc, children }) {
      return h('div', { className: 'dsh-dnf-srow' },
        h('div', { className: 'dsh-dnf-slabel' },
          h('span', { className: 'dsh-dnf-stitle' }, title),
          desc === undefined || desc === '' ? null : h('span', { className: 'dsh-dnf-sdesc' }, desc)),
        h('div', { className: 'dsh-dnf-svalue' }, children));
    }

    /**
     * 设置页的「DNF 助手」分区。
     *
     * 配置项一律走自建 POST 路由，和 agent 工具 dnf_config 共用 lib/configops.js；
     * 令牌卡片复用插件页那张，用户在一个地方就能把登录和配置都处理完。
     */
    function SettingsSection() {
      const lang = useLang();
      const t = (key, params) => translate(lang, key, params);
      useEffect(() => { ensureCss(); }, []);
      const [cfg, setCfg] = useState(null);
      const [key, setKey] = useState('');
      const [apk, setApk] = useState('');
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
        await post('config-key', { key: key.trim() });
        if (!alive.current) return;
        setKey('');
        setNotice(t('secSaved'));
        await load();
      });

      const onGrab = () => run('grab', async () => {
        await post('config-grab', { apkPath: apk.trim() });
        if (!alive.current) return;
        setNotice(t('secSaved'));
        await load();
      });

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

      if (cfg === null) {
        return h('div', { className: 'dsh-dnf-section' },
          h('p', { className: 'dsh-dnf-hint' }, error || t('loading')));
      }

      const games = Array.isArray(cfg.games) ? cfg.games : [];
      const deviceCount = cfg.device ? Object.keys(cfg.device).length : 0;

      return h('div', { className: 'dsh-dnf-section' },
        h('div', { className: 'dsh-dnf-sechead' },
          h('h3', { className: 'dsh-dnf-title' }, t('secConfigTitle')),
          h('p', { className: 'dsh-dnf-hint' }, t('secConfigDesc'))),

        h(SectionRow, { title: t('secWorkDir'), desc: t('secWorkDirDesc') },
          h('span', { className: 'dsh-dnf-meta dsh-dnf-code', title: cfg.workDir }, cfg.workDir)),

        h(SectionRow, {
          title: t('secKey'),
          desc: t('secKeyDesc') + ' ' + (cfg.xxteaKeyIsDefault ? t('secKeyDefault') : t('secKeyCustom')),
        },
          h('span', { className: 'dsh-dnf-meta dsh-dnf-code' }, cfg.xxteaKeyMasked),
          h('input', {
            className: 'dsh-dnf-input',
            style: { minHeight: '0', width: '160px' },
            placeholder: t('secKeyPlaceholder'),
            value: key,
            onChange: (event) => setKey(event.target.value),
          }),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn', 'data-variant': 'primary',
            disabled: busy !== '' || key.trim() === '',
            onClick: onSaveKey,
          }, t('secSet'))),

        h(SectionRow, { title: t('secExtract'), desc: t('secExtractDesc') },
          h('input', {
            className: 'dsh-dnf-input',
            style: { minHeight: '0', width: '240px' },
            placeholder: t('secApkPlaceholder'),
            value: apk,
            onChange: (event) => setApk(event.target.value),
          }),
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            disabled: busy !== '' || apk.trim() === '',
            onClick: onGrab,
          }, busy === 'grab' ? t('secExtracting') : t('secExtract'))),

        h(SectionRow, { title: t('secGame'), desc: t('secGameDesc') },
          h('select', {
            className: 'dsh-dnf-select',
            value: cfg.gameId,
            disabled: busy !== '',
            onChange: (event) => onGame(event.target.value),
          }, games.map((game) => h('option', { key: game.gameId, value: game.gameId }, game.label)))),

        h(SectionRow, { title: t('secDevice'), desc: cfg.deviceNote },
          h('span', { className: 'dsh-dnf-meta' }, t('secDeviceValue', { n: deviceCount }))),

        h(SectionRow, { title: t('secReset'), desc: t('secResetDesc') },
          h('button', {
            type: 'button', className: 'dsh-dnf-btn',
            disabled: busy !== '',
            onClick: onReset,
          }, t('secReset'))),

        error === '' ? null : h('p', { className: 'dsh-dnf-error' }, error),
        notice === '' ? null : h('p', { className: 'dsh-dnf-ok' }, notice),

        // 登录令牌也放在这里：用户在一个页面里就能把「配置」和「登录」都处理完。
        h('div', { className: 'dsh-dnf-divider' }),
        h(TokenCard, { page: true }));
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
