// 协议常量集中定义。
// 这里都是从 DNF 助手客户端里逆出来的固定值：改动会导致接口失败，不推荐修改。

/**
 * 游戏 ID。
 * 来源：/game/commongames 的「端游」「手游」分组，实测两边都能拉到各自大区。
 *   端游 10014 → 30 个大区 / 116 个服务器
 *   手游 20014 → 5 个大区（全服 / 手Q-安卓 / 手Q-苹果 / 微信-安卓 / 微信-苹果）
 */
export const GAME = {
  PC: { id: '10014', name: 'DNF端游' },
  MOBILE: { id: '20014', name: 'DNF手游' },
};

/** 默认使用的游戏。当前只有端游侧有实现。 */
export const DEFAULT_GAME = GAME.PC;

/**
 * 设备指纹。服务端按这套参数识别客户端，任一项与真实客户端不符都可能被拒。
 *
 * ⚠️ 不推荐修改。这些值不是随便填的：
 *   - cGameId 与 cSystemVersionCode 会拼进 Gh-Header（见 ghHeader），改这里 header 会自动跟随；
 *   - cSystemVersionName / cSystemVersionCode 必须与 OAuth 授权页的 status_os / status_version 一致，
 *     否则会出现「授权成功但换 token 失败」；
 *   - cClientVersionName / cClientVersionCode 对应 APK 版本号，客户端升级后需要同步。
 *   - cDeviceId 只是兜底值：lib/config.js 会为没有登录态的安装生成独立随机 ID 并落盘。
 */
export const DEFAULT_DEVICE = {
  cDeviceId: 'a1b2c3d4e5f60718',
  cDevicePPI: '420',
  cDeviceScreenWidth: '1080',
  cDeviceScreenHeight: '2400',
  cDeviceModel: 'Android',
  cDeviceMem: '8589934592',
  cDeviceCPU: 'arm64-v8a$',
  cClientVersionName: '4.15.0',
  cClientVersionCode: '2104150001',
  cChannelId: '1000',
  cGameId: '1006',
  cSystem: 'android',
  cSystemVersionCode: '30',
  cSystemVersionName: '11',
  cGzip: '1',
  cDeviceNet: 'WIFI',
  cLoginType: 'qqConnect',
  lang: 'zh_CN',
  cEnableTeenMode: '0',
};

/**
 * Gh-Header 的格式是 2-1-<cGameId>-<cSystemVersionCode>-<userId>。
 * 之前这里手抄过 1006 和 30，改 COMMON 时容易漏 —— 现在统一从 device 拼。
 */
export function ghHeader(userId, device = DEFAULT_DEVICE) {
  return ['2', '1', device.cGameId, device.cSystemVersionCode, userId ?? ''].join('-');
}

/**
 * 兜底的 XXTEA 密钥。
 * 配置文件里的 xxteaKey 优先；配置缺失时才用这个。
 * 密钥会随客户端更新而变，变了以后所有请求都会报「响应无法解密」，
 * 此时用 dnf_config 的 grab-key 从 APK 重新提取。
 */
export const DEFAULT_XXTEA_KEY = '502ccc35a0e27a28';

/** 助手 App 标识：OAuth 的 client_id 与 /user/login 的 appId 必须是同一个值。 */
export const APP_ID = '1105742785';
