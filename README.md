# dnf-helper

用 QQ 扫码登录 DNF 助手，遍历全部大区与服务器，取回自己账号下的 DNF 角色信息。

依赖 Node.js 20+（用到内置 DecompressionStream 解 gzip）。

只做这一件事：登录 → 遍历 → 返回角色数据。不写任何表格，不依赖外部文档。

## 结构

    index.js            插件入口，注册 8 个工具
    lib/xxtea.js        XXTEA 加解密
    lib/client.js       请求封装：加密 / 解密 / gunzip / 退避重试
    lib/auth.js         QQ 扫码登录：授权页 URL + 粘贴回调换 token
    lib/store.js        登录态、断点、服务器缓存、角色快照
    lib/roles.js        arearoles 并发遍历 + 断点续传 + 去重
    lib/detail.js       roleinfo / rolecard / 跨服总览

## 工具

| 工具 | 作用 |
|---|---|
| dnf_login_start | 返回授权页 URL，用户扫码 |
| dnf_login_finish | 用粘贴的回调地址换助手 token 并保存 |
| dnf_accounts | 列出 / 删除已保存的登录态 |
| dnf_servers | 拉服务器清单（缓存 7 天） |
| dnf_sync_roles | 遍历服务器抓角色（断点续传，可多账号） |
| dnf_roles | 查询已抓到的角色，支持按账号/大区/服务器/等级/职业过滤 |
| dnf_role_detail | 单角色详情：战力、公会、觉醒阶段、游戏年龄、在线状态 |
| dnf_role_overview | 跨服主要角色总览（含战力），比全量遍历快但只覆盖部分服务器 |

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
servers.json / roles.json。

token 是敏感凭证，不要提交到版本库；accounts.json 由插件以 0600 写入
（Windows 上 POSIX mode 不生效，属平台限制）。

## 装备 / 资产接口（/play 命名空间）

装备数据在 **/play/** 命名空间下，不在 /game/ 下 —— 这是个很容易踩的坑：
/game/ 下确实没有装备接口（穷举 400+ 条路径全部 401），但 /play/ 下有。

从 DNF 助手 APK（4.15.0.1，classes3.dex）里提取到 45 条 /play 路径，实测可用的：

| 接口 | 返回 |
|---|---|
| /play/dnfrolewc | 已穿戴装备与装扮（武器/称号/防具/首饰/特殊装备/宠物/光环 + 18 件装扮），含品质、增幅、锻造 |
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

以上接口本插件暂未封装成工具（当前只用到 /game/ 下的角色级数据）。
