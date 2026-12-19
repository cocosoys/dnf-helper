/**
 * XXTEA —— DNF 助手接口使用的 TEA 变体。
 *
 * 两处容易写错：
 *   1. 明文按 4 字节小端打包成 uint32，长度不是 4 的倍数时多带一个长度尾字（includeLength）；密文侧不带。
 *   2. sum 与 delta 必须保持 uint32（>>> 0），否则 JS 浮点会把结果算错。
 */
const DELTA = 0x9e3779b9;

function toUint32Array(data, includeLength) {
  const length = data.length;
  let n = length >> 2;
  if ((length & 3) !== 0) n += 1;
  const result = includeLength ? new Uint32Array(n + 1) : new Uint32Array(n);
  if (includeLength) result[n] = length;
  for (let i = 0; i < length; i += 1) result[i >> 2] |= data[i] << ((i & 3) << 3);
  return result;
}

function toBytes(data, includeLength) {
  let n = data.length << 2;
  if (includeLength) {
    const m = data[data.length - 1];
    n -= 4;
    if (m < n - 3 || m > n) return null;
    n = m;
  }
  const result = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) result[i] = data[i >> 2] >>> ((i & 3) << 3);
  return result;
}

function toKey(key) {
  const k = new Uint32Array(4);
  for (let i = 0; i < key.length; i += 1) k[i >> 2] |= key[i] << ((i & 3) << 3);
  return k;
}

function mix(sum, y, z, k, p, e) {
  return ((((z >>> 5) ^ (y << 2)) + ((y >>> 3) ^ (z << 4))) ^ ((sum ^ y) + (k[(p & 3) ^ e] ^ z)));
}

function encryptWords(v, k) {
  const n = v.length - 1;
  let y;
  let z = v[n];
  let sum = 0;
  let e;
  let p;
  let q = Math.floor(6 + 52 / v.length);
  while (q > 0) {
    q -= 1;
    sum = (sum + DELTA) >>> 0;
    e = (sum >>> 2) & 3;
    for (p = 0; p < n; p += 1) {
      y = v[p + 1];
      z = v[p] = (v[p] + mix(sum, y, z, k, p, e)) >>> 0;
    }
    y = v[0];
    z = v[n] = (v[n] + mix(sum, y, z, k, p, e)) >>> 0;
  }
  return v;
}

function decryptWords(v, k) {
  const n = v.length - 1;
  let y = v[0];
  let z;
  let e;
  let p;
  let sum = (Math.floor(6 + 52 / v.length) * DELTA) >>> 0;
  while (sum !== 0) {
    e = (sum >>> 2) & 3;
    for (p = n; p > 0; p -= 1) {
      z = v[p - 1];
      y = v[p] = (v[p] - mix(sum, y, z, k, p, e)) >>> 0;
    }
    z = v[n];
    y = v[0] = (v[0] - mix(sum, y, z, k, p, e)) >>> 0;
    sum = (sum - DELTA) >>> 0;
  }
  return v;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 把明文字符串加密成密文字节。 */
export function encrypt(plain, key) {
  const words = encryptWords(toUint32Array(encoder.encode(plain), true), toKey(key));
  return toBytes(words, false);
}

/**
 * 解密成原始字节。
 *
 * 响应可能是 gzip 数据，必须先拿到字节再判断 1f 8b，
 * 所以这里不能走 TextDecoder —— 那会把二进制破坏掉。
 */
export function decryptBytes(bytes, key) {
  return toBytes(decryptWords(toUint32Array(bytes, false), toKey(key)), true);
}

/** 把密文字节解密成字符串；结构不合法时返回 null。 */
export function decrypt(bytes, key) {
  const out = decryptBytes(bytes, key);
  return out === null ? null : decoder.decode(out);
}

// 密钥不再写在这里：它随客户端版本会变，现在由 lib/constants.js 提供兜底值、
// lib/config.js 从 <workDir>/config.json 读取，并可用 dnf_config 的 grab-key 从 APK 重新提取。
