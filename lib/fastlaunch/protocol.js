// OneUp 启动器与 DNF 之间的 RPC 协议编解码。
//
// 这些命令号与字段号来自 OneUp 客户端本身，属于两边约定的协议常量；
// 具体账号、游戏、区服、票据等内容一律由运行时从 OneUp 登录态读取，不写死在这里。

export const RPC_MASTER_NAME = 'launcher_ui';

export const CMD_LOGIN_STR = 10105;
export const CMD_CHECK_UPGRADE = 115;
export const CMD_LAUNCHER_EVENT_NOTIFY = 105;
export const CMD_GAME_EVENT_NOTIFY = 106;

export const EVENT_GAME_HWND = 17;
export const EVENT_MSDK_LOGIN_RESULT = 23;

export function encodeVarint(val) {
  let v = BigInt(val);
  if (v < 0n) v = BigInt.asUintN(64, v);
  const out = [];
  while (v > 127n) {
    out.push(Number((v & 127n) | 128n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

export function decodeVarint(buf, state) {
  let result = 0n;
  let shift = 0n;
  while (state.pos < buf.length) {
    const b = buf[state.pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return result;
    shift += 7n;
  }
  throw new Error('varint truncated');
}

function tag(field, wire) {
  return encodeVarint((field << 3) | wire);
}

/** 只解析当前会用到的 wire type（0/1/2/5），未知类型直接报错而不是静默跳过。 */
export function decodeFields(buf) {
  const state = { pos: 0 };
  const fields = {};
  while (state.pos < buf.length) {
    const key = Number(decodeVarint(buf, state));
    const field = key >>> 3;
    const wire = key & 7;
    if (wire === 0) {
      fields[field] = decodeVarint(buf, state);
    } else if (wire === 2) {
      const len = Number(decodeVarint(buf, state));
      fields[field] = buf.subarray(state.pos, state.pos + len);
      state.pos += len;
    } else if (wire === 5) {
      fields[field] = buf.subarray(state.pos, state.pos + 4);
      state.pos += 4;
    } else if (wire === 1) {
      fields[field] = buf.subarray(state.pos, state.pos + 8);
      state.pos += 8;
    } else {
      throw new Error('unsupported wire type ' + wire + ' field ' + field);
    }
  }
  return fields;
}

/** GetGameAccountLoginStrRsp：f1 sequence、f2 code、f5 登录票据 JSON。 */
export function encodeLoginStrRsp(sequence, code, rawInfoJson) {
  const parts = [];
  if (sequence !== undefined && sequence !== null) parts.push(tag(1, 0), encodeVarint(sequence));
  if (code !== undefined && code !== null) parts.push(tag(2, 0), encodeVarint(code));
  if (rawInfoJson) {
    const b = Buffer.from(String(rawInfoJson), 'utf8');
    parts.push(tag(5, 2), encodeVarint(b.length), b);
  }
  return Buffer.concat(parts);
}

/** CheckGameUpgradeRsp：f1 sequence、f2 code、f6 needUpgrade。 */
export function encodeCheckUpgradeRsp(sequence, code, needUpgrade) {
  const parts = [];
  parts.push(tag(1, 0), encodeVarint(sequence || 0));
  parts.push(tag(2, 0), encodeVarint(code || 0));
  parts.push(tag(6, 0), encodeVarint(needUpgrade || 0));
  return Buffer.concat(parts);
}

export function decodeRpcFrame(buf) {
  if (!buf || buf.length < 12) return null;
  const type = buf.readUInt32BE(4);
  const cmd = buf.readUInt32BE(8);
  let seq = 0;
  let offset = 12;
  if (type === 2) {
    seq = buf.readUInt32BE(12);
    offset = 16;
  }
  return { type, cmd, seq, payload: buf.subarray(offset) };
}

export function encodeRpcFrame(cmd, payload, type = 1, seq = 0) {
  const headerLen = type === 2 ? 16 : 12;
  const total = headerLen + (payload ? payload.length : 0);
  const buf = Buffer.alloc(total);
  buf.writeUInt32BE(total, 0);
  buf.writeUInt32BE(type, 4);
  buf.writeUInt32BE(cmd, 8);
  if (type === 2) buf.writeUInt32BE(seq, 12);
  if (payload && payload.length > 0) payload.copy(buf, headerLen);
  return buf;
}

/** 登录渠道名称 → 启动器协议里的数字渠道号。 */
export function loginChannelToNumber(channel) {
  if (channel === 'WeChat') return 1;
  if (channel === 'QQ') return 2;
  if (channel === 'Steam') return 3;
  if (channel === 'ITOP') return 4;
  return 0;
}
