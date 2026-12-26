# dnf-helper

用 QQ 扫码登录 DNF 助手，遍历全部大区与服务器，取回自己账号下的 DNF 角色信息。

依赖 Node.js 20+（用到内置 DecompressionStream 解 gzip）。

只做这一件事：登录 → 遍历 → 返回角色数据。不写任何表格，不依赖外部文档。

## 结构

    index.js            插件入口，注册 16 个工具
    client.js           浏览器半边：插件页令牌卡片 + 设置页「DNF 助手」分区（配置 / 区服视图 / 工具测试 / 启动器四个页签）
    lib/constants.js    协议常量：游戏 ID、设备指纹、Gh-Header、兜底密钥
    lib/config.js       读写 <workDir>/config.json，并从 APK 提取密钥
    lib/configops.js    配置操作（工具与设置页共用同一份实现）
    lib/tokenops.js     令牌操作（工具与插件页共用同一份实现）
    lib/bridge.js       自建 POST 路由 api/dnf-helper-token，页面据此调 Host
    lib/apk.js          手写 zip 解析，从 APK 里取出 libapp.so / dex
    lib/provider.js     角色数据获取的抽象层（端游已实现，手游占位）
    lib/xxtea.js        XXTEA 加解密
    lib/client.js       请求封装：加密 / 解密 / gunzip / 退避重试 / 密钥验证
    lib/auth.js         QQ 扫码登录：授权页 URL + 粘贴回调换 token
    lib/store.js        本地状态文件：登录态、断点、服务器缓存、角色快照、数据目录指针
    lib/tokenstore.js   登录令牌统一存到 <workDir>/accounts.json（不再使用官方存储）
    lib/dataops.js      数据目录搬迁：把数据文件移到用户选择的空目录
    lib/zones.js        区服归属表：电信/网通大区划分、跨一~跨七逐服归属
    lib/roles.js        arearoles 并发遍历 + 断点续传 + 去重
    lib/detail.js       roleinfo / rolecard / 跨服总览
    lib/growth.js       /play 下的养成数据：装备、属性、金币、誓约、团本、冒险团
    lib/signin.js       签到与礼包领取（写操作）

### 自动化扩展骨架（lib/automation）

首期只提供通用接口契约、门禁与策略，不包含真实窗口驱动/截图实现，也不内置具体游戏配置，不注入或修改游戏：

- window-profile.js  通用 WindowProfile：区域与缩放坐标换算；具体窗口 profile 由调用方或任务包提供
- contracts.js       WindowDriver / PerceptionProvider / DecisionPolicy / Capability / TaskExecutor 接口
- registry.js        通用注册表与各类能力注册表
- model-provider.js  ModelProvider 抽象、OpenAI 兼容实现、DSH 宿主桥接
- decision.js        大技能优先策略（LargeSkillPolicy）与 AI 低置信/超时兜底仲裁；特殊技能标签由调用方传入
- packages.js        data/js 任务包校验、信任门禁与本地注册表
- experience.js      轨迹 → 自动重放 → AI 审查 → 自动/人工确认管线
- triggers.js        登录后 opt-in / 面板 / 工具三种触发统一入口
- index.js           通过 @local/dnf-helper/automation 统一导出

DNF 专用窗口 profile、操作名、特殊技能标签与提示词属于独立 AI 驱动包（本地 `ai-packages/`，被 `.gitignore` 排除），不随插件发布。

安全约束：导入 JS 必须人工标记为完全可信；AI 自动确认只能启用经验生成的技能，且高风险或要求人工确认的包必须由用户确认；大技能兜底默认开启，可关闭。运行 npm test 执行自动化测试。

## 工具

| 工具 | 作用 |
|---|---|
| dnf_login_start | 返回授权页 URL，用户扫码 |
| dnf_login_finish | 用粘贴的回调地址换助手 token 并保存 |
| dnf_accounts | 列出 / 删除本地 accounts.json 里的登录态 |
| dnf_config | 查看 / 修改配置：密钥、设备指纹、默认游戏；可从 APK 自动提取密钥 |
| dnf_servers | 拉服务器清单（缓存 7 天，按游戏隔离） |
| dnf_sync_roles | 遍历服务器抓角色（断点续传，可多账号） |
| dnf_roles | 查询已抓到的角色，支持按账号/跨区/大区/服务器/等级/职业过滤，limit+offset 分页（默认 200） |
| dnf_role_detail | 单角色详情：战力、公会、觉醒阶段、游戏年龄、在线状态 |
| dnf_role_overview | 跨服主要角色总览（含战力），比全量遍历快但只覆盖部分服务器 |
| dnf_role_equipment | 装备与装扮：14 件实装 + 19 件装扮（含幻化），含品质、增幅、锻造、徽章 |
| dnf_role_stats | 战力与名望：战力值、名望阶段、战力排名、名望阶梯表、成就、荣誉、誓约、徽章 |
| dnf_role_assets | 资产与进度：金币、点券、临期道具、团本记录、冒险团卡片 |
| dnf_account_info | 账号信息：登录设备记录、头像历史、助手侧角色列表 |
| dnf_sign_in | 当天签到（写操作，不可撤销；重复调用安全，已签返回 already:true） |
| dnf_claim_gift | 领周/月签到礼包（写操作，不可撤销；type 0 当日 / 1 周月礼包） |

## 配置

配置写在 <DSH_HOME>/dnf-helper/config.json，不传该文件时按内置默认值工作。
三项内容：

| 字段 | 说明 |
|---|---|
| xxteaKey | 协议密钥，随客户端版本会变。变了以后所有请求报「响应无法解密」 |
| device | 设备指纹（19 项）。**不推荐修改**：改错会被服务端拒绝，且错误信息不说明原因。cDeviceId 首次使用时按安装随机生成并落盘 |
| gameId | 默认游戏，10014 端游 / 20014 手游 |

**自动获取密钥**（推荐）：把 DNF 助手 APK 放到本机任意位置，然后

    dnf_config { action: "grab-key", apkPath: "D:\path\to\dnf.apk" }

它会解包 APK 里的 libapp.so 与 classes*.dex，把每个 16 位十六进制串都当成候选密钥，
再用候选密钥真发一次 /game/server —— 能解出合法响应的才是真密钥。这样能排除掉
Dart 字符串池里的 "0123456789abcdef" 这类误报。实测 169MB 的 APK 约 0.5 秒。

也可以手动设置：dnf_config { action: "set-key", key: "…" }，会先验证再保存，解不开就不写入。
恢复默认用 dnf_config { action: "reset" }；设备 ID 会重新随机生成，已登录账号可能需要重新登录。

**设备 ID**：内置的 cDeviceId 是所有安装共用的公开值，公开发布后固定不变容易触发风控。
没有登录态的安装首次加载配置时会随机生成一个 16 位十六进制 cDeviceId 并写回 config.json；
已有登录态的安装保留旧值，避免升级后现有令牌失效。手动保存过设备指纹后该 ID 视为手工值，不再自动替换。

### 可视化配置

设置页左侧导航的 **DNF 助手** 分区提供同样的能力，不需要手改 JSON。
分区顶部有四个页签：**配置**、**区服视图**、**工具测试** 与 **启动器**。

**配置** 页签：

| 项 | 可做什么 |
|---|---|
| 数据目录 | 显示当前目录，点「选择目录」挑一个空目录，确认后把所有数据文件搬过去并立即生效 |
| XXTEA 密钥 | 显示打码后的当前值（头尾各四位）+ 直接粘贴新密钥保存 |
| 从 APK 提取 | 点「选择文件」挑 APK，或直接填完整路径，用已登录账号验证候选密钥 |
| 默认游戏 | 端游 / 手游下拉切换 |
| 设备指纹 | 显示项数，点「配置」打开弹窗逐项修改（与 dnf_config set-device 等价，不推荐乱改）；弹窗内有「随机生成本机设备 ID」按钮，只改草稿，保存后生效 |
| 恢复默认 | 密钥、游戏、设备指纹一起回内置值；设备 ID 重新随机生成（可能需要重新登录） |

配置下方就是插件页那张登录令牌卡片（账号、剩余天数、更新令牌、删除）。
登录令牌只保存在本地 accounts.json，没有「官方存储」也没有迁移按钮；
所以登录和配置都在同一个页面里。

**区服视图** 页签：把 dnf_servers 的缓存按三种排布展示，右上角按钮循环切换（默认第 1 种）。

| 视图 | 排布 |
|---|---|
| 电信 / 网通 | 先按运营商分两组，组内列出该运营商的大区；点大区展开它的服务器 |
| 全部大区 | 30 个大区平铺，每行带运营商标签；点大区展开服务器 |
| 跨区 | 按跨一 ~ 跨七铺开，每个跨区下再按大区分桶；顶部搜索框输大区名或服务器名，回车跳到并展开对应条目 |

分组规则在 lib/zones.js：运营商归属按官方公告的大区名整块划分（北京、山东、华北、东北、河南、辽宁、山西、河北、黑龙江、吉林、天津、内蒙共 12 个大区属网通，其余 18 个属电信），
跨区归属按服务器 id 逐台收录（共 116 台）。表里查不到的服务器不会被丢掉，会落到「未收录到跨区」分组并在页面顶部提示，
运营商归属对不上时也会提示，方便清单变化后第一时间发现。

数据只读本地缓存（api/dnf-helper-token 的 servers 路由），打开页面不发网络请求；
点「刷新清单」才会真跑一次 dnf_servers 再重新读。

**工具测试** 页签：左列按界面语言列出本插件注册的全部工具（窄屏时上下排列，显示本地化名称与一句话说明），
选中后右列显示该工具的详情、调试步骤和参数表单。表单标签与枚举值都是本地化文案，
并标出必填项、类型、默认值与取值范围；原工具名和原参数名会显示在详情与标签旁，方便对照文档。
uin 字段是组合框：聚焦列出已登录 QQ，输入时按 QQ / 昵称 / userId 做逐字符子序列匹配，点选即填入，手输不匹配的也照常用。
大区 / 服务器字段右侧有「选择」按钮，点开悬浮窗按电信网通 / 全部大区 / 跨区三种视图浏览；可只选大区，也可选到服务器，选中后自动补齐当前工具声明的 areaId / serverId / area / server / cross 字段。
roleId 为必填的工具（角色详情、装备、战力、资产、签到、领礼包）不再单独显示 areaId / serverId / uin：这三个字段由「选择角色」或「填入最近角色」自动带入，roleId 输入框下方会给出提示。
带 roleId 的工具（含 dnf_account_info）还有「选择角色」按钮：按当前已填参数自动筛选 dnf_roles，列表默认 200 条可「加载更多」，筛选区的大区 / 服务器也接区服选择器（弹窗套弹窗），选中后把筛选参数与角色参数一并回填；原来的「填入最近角色」保留。
表单下方有「填入最近角色」（先用 dnf_roles 取一条角色，回填 roleId / areaId / serverId / uin，其中后三项虽不在表单显示但仍会随参数一起提交）、
「填入示例参数」和「清空参数」三个快捷按钮，减少手填量。
点「运行」真跑一次并把返回结果显示在下面。它走 api/dnf-helper-token 的 tools / tools-run
两条路由，Host 侧落到注册表里同一个 definition.execute —— 与 agent 调用是同一份实现。
含写操作的工具（如账号删除、令牌刷新 / 提交、配置修改、角色同步、签到、领礼包等）在这里同样是真调用，不可撤销；
同一工具的其他 action 可能是只读的，界面上带「含写操作」标记提醒执行前确认参数。

所有按钮都走 api/dnf-helper-token 的 POST 路由，
与 agent 工具共用 lib/configops.js / lib/tokenops.js —— 两边不会走偏。

## 游戏 ID

| 游戏 | gameId | 大区 |
|---|---|---|
| DNF 端游 | 10014 | 30 个大区 / 116 个服务器 |
| DNF 手游 | 20014 | 5 个大区（全服 / 手Q-安卓 / 手Q-苹果 / 微信-安卓 / 微信-苹果） |

两个值都来自 /game/commongames 的「端游」「手游」分组，不是猜的。

**手游侧尚未实现**：gameId 与服务器清单能拉到，但角色相关接口的形态还没验证，
所以 lib/provider.js 里手游的五个方法都直接抛错。切到 20014 后角色工具会明确报
「DNF手游侧尚未实现」，而不是返回看起来成功但内容是空的结果。

## 登录

1. dnf_login_start 拿到 URL，浏览器打开；
2. 手机 QQ 扫码确认；
3. 浏览器跳到 auth://tauth.qq.com/#access_token=...，打不开是正常的；
4. 把地址栏整段内容交给 dnf_login_finish。

用粘贴回调而不是本地回调服务，是为了让凭证不经过一个临时 HTTP 端点。

## 角色字段

每条角色包含 uin / roleId / areaId / areaName / serverId / serverName / roleName / roleJob / level。

dnf_roles 默认按等级从高到低返回，可用 summary: true 只看统计数字。
返回里的 roleId + areaId + serverId 可以直接喂给 dnf_role_detail。

## 数据落点

<DSH_HOME>/dnf-helper/（默认 ~/.dsh/dnf-helper），含 accounts.json / checkpoint.json /
servers.json / roles.json / config.json。

token 是敏感凭证，不要提交到版本库；accounts.json 与 config.json 由插件以 0600 写入
（Windows 上 POSIX mode 不生效，属平台限制）。

## 装备 / 资产接口（/play 命名空间）

装备数据在 **/play/** 命名空间下，不在 /game/ 下 —— 这是个很容易踩的坑：
/game/ 下确实没有装备接口（穷举 400+ 条路径全部 401），但 /play/ 下有。

从 DNF 助手 APK（4.15.0.1，classes3.dex）里提取到 45 条 /play 路径，实测可用的：

| 接口 | 返回 |
|---|---|
| /play/dnfrolewc | 已穿戴装备与装扮（14 件实装 + 19 件装扮，光环归装扮栏），含品质、增幅、锻造 |
| /play/dnfrolemoneyinfo | 金币、点券、临期道具数 |
| /play/dnfrolecoreattrs | 核心属性、战力、名望值、名望历史、职业排名 |
| /play/getdnfsimpleattrs | 成就数、荣誉截图数、战斗力 |
| /play/getdnfmraiddata | 团本记录（副本名、累计通关、最佳时间、首通时间） |
| /play/dnfrolewcother | 誓约等级、徽章 |
| /play/getuserserverrolelist | 角色列表（字段比 /game/arearoles 更全，含 originalRoleId / onlineTime / isMainRole） |

装备项字段：name / posName / posType / id / icon / colorName / colorType /
attr1（增幅）/ attr2（锻造）/ attr3 / growAttr / emblemInfos。

已知限制：

- **装备详情页的逐件明细拿不到**。游戏内 tooltip 里的「冒险家名望 / 打造冒险家名望 /
  基础属性 / 附魔」不在任何 /play 接口的返回里，装备项只有品质与增幅锻造等级。
- **/play/dnfrolewearequiplist 恒返回空数组**。试过 type / bagType / page / pageSize /
  posType / originalRoleId / userId / cRoleId 等 20 多种参数组合，同一账号 5 个 115 级
  角色结果一致。注意 dnfrolemoneyinfo 的 equipTotalNum 也是 0，所以这可能就是「背包为空」
  的正常表现，而非参数问题。
- **仓库没有对应接口**。/play 的 45 条路径里没有仓库语义的。

除 /play/dnfrolewearequiplist 外，其余 7 条都已封装：dnf_role_equipment（dnfrolewc）、
dnf_role_stats（dnfrolecoreattrs + getdnfsimpleattrs + dnfrolewcother）、
dnf_role_assets（dnfrolemoneyinfo + getdnfmraiddata + getteamdata）、
dnf_account_info（getuserserverrolelist + /user 下的设备与头像）。

注意 /play/ 与 /game/ 用的是同一套加密与登录态，gameId 参数也共用同一份配置，
所以将来要加装备类工具时不需要再动协议层。
## 签到与礼包（/game/signin、/game/gamesignin）

两个工具都是**写操作**，服务端不可撤销：补签次数、礼包次数用掉就没了。
按用户确认的口径，这里不加 confirm 参数，调用即生效。

| 工具 | 接口 | 参数 | 语义 |
|---|---|---|---|
| dnf_sign_in | /game/signin | roleId, year, month, day, date | 签「当天」一天 |
| dnf_claim_gift | /game/gamesignin | roleId, type, date, gameId | type=0 当日签到型，type=1 周/月礼包型 |

踩过的坑：

- **date 必须是 YYYY-MM-DD 带横线**。写成 YYYYMMDD 返回「参数异常，请稍后重试」，
  看起来像缺参数，其实只是格式不对。
- **/game/signin 只能签当天**。传历史日期一样返回「今天已经补签过了，请明天再试吧」，
  所以它做不了补签历史 —— 接口名里的「补签」指的是补今天。
- **查不到签到状态**。/game/getsigninstatus 与 /game/getsignin 被网关挡在 401
  （路径不在白名单，不是鉴权问题，任何参数都绕不过），所以拿不到「本月还能补几次」。
  只能从调用结果反推：成功 = `data:true`，已签 = 「今天已经补签过了」。
- **/game/gamesignin 的 type 只接受 0 和 1**。dex 里 SignInForGiftActivity 传的是 2，
  但实测 2 返回「签到类型不合法」。0 和 1 的区别：0 当日签到型，1 周/月礼包型。
- **限流按账号 + 接口算**。连续探测会返回 -30107「您操作太频繁，请稍后重试」，
  dnf_claim_gift 会把这种情况标成 `retryable:true`，等 60~90 秒再试即可。
- **礼包失败不抛错**。不满足条件（如 -30154「当前日期不可签到」）是正常业务状态，
  工具返回 `ok:false` 加原因；只有传输层错误（无法解密、网络）才抛。

时间用本地时间算天，不用 UTC —— 否则每天 0~8 点之间会签错日期。
