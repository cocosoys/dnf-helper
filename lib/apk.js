// 从 DNF 助手 APK 里读文件。
//
// 为什么不能直接 Buffer.indexOf：APK 是 zip，libapp.so 是 deflate 压缩的
// （method=8），明文密钥不在压缩数据里。必须先按 zip 结构定位再 inflate。
import { openSync, readSync, fstatSync, closeSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

/** 在尾部 64KB 里倒着找 EOCD（zip 结尾可能有注释，所以要倒扫）。 */
function findEocd(fd, size) {
  const tailLen = Math.min(65557, size);
  const tail = Buffer.alloc(tailLen);
  readSync(fd, tail, 0, tailLen, size - tailLen);
  for (let i = tailLen - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === SIG_EOCD) return { offset: size - tailLen + i, tail, base: size - tailLen };
  }
  throw new Error('不是有效的 zip / APK：找不到中央目录结尾');
}

/** 列出 zip 里的条目（只读中央目录，不解压）。 */
export function listEntries(apkPath) {
  const fd = openSync(apkPath, 'r');
  try {
    const size = fstatSync(fd).size;
    const { tail, base } = findEocd(fd, size);
    const eocdAt = tail.readUInt32LE(0) === SIG_EOCD ? 0 : -1;
    // findEocd 返回的 tail 是整段尾部缓冲，偏移要换算回 tail 内下标
    let eocdInTail = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === SIG_EOCD) { eocdInTail = i; break; }
    }
    if (eocdInTail < 0) throw new Error('找不到中央目录结尾');
    const count = tail.readUInt16LE(eocdInTail + 10);
    const cdSize = tail.readUInt32LE(eocdInTail + 12);
    const cdOff = tail.readUInt32LE(eocdInTail + 16);

    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOff);
    const out = [];
    let p = 0;
    while (p + 46 <= cdSize && cd.readUInt32LE(p) === SIG_CENTRAL) {
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      out.push({
        name: cd.toString('latin1', p + 46, p + 46 + nameLen),
        method: cd.readUInt16LE(p + 10),
        compSize: cd.readUInt32LE(p + 20),
        size: cd.readUInt32LE(p + 24),
        localOffset: cd.readUInt32LE(p + 42),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    if (out.length === 0) throw new Error('中央目录为空');
    void count;
    void base;
    void eocdAt;
    return out;
  } finally {
    closeSync(fd);
  }
}

/** 读一个条目并解压成 Buffer。method 0 是 stored，8 是 deflate。 */
export function readEntry(apkPath, entry) {
  const fd = openSync(apkPath, 'r');
  try {
    const lh = Buffer.alloc(30);
    readSync(fd, lh, 0, 30, entry.localOffset);
    if (lh.readUInt32LE(0) !== SIG_LOCAL) throw new Error('本地文件头损坏：' + entry.name);
    const nameLen = lh.readUInt16LE(26);
    const extraLen = lh.readUInt16LE(28);
    const dataOff = entry.localOffset + 30 + nameLen + extraLen;

    const comp = Buffer.alloc(entry.compSize);
    readSync(fd, comp, 0, entry.compSize, dataOff);
    if (entry.method === 0) return comp;
    if (entry.method === 8) return inflateRawSync(comp);
    throw new Error('不支持的压缩方式 ' + entry.method + '：' + entry.name);
  } finally {
    closeSync(fd);
  }
}

/**
 * 从 APK 里取所有可能承载密钥的原生库 / dex。
 * 优先 arm64-v8a 的 libapp.so（Dart 字符串池在这里），其次是各 dex。
 */
export function candidateBinaries(apkPath) {
  const entries = listEntries(apkPath);
  const so = entries.filter((e) => /^lib\/arm64-v8a\/libapp\.so$/.test(e.name));
  const dex = entries.filter((e) => /^classes\d*\.dex$/.test(e.name));
  const picked = [...so, ...dex];
  if (picked.length === 0) throw new Error('APK 里没有 libapp.so 或 classes*.dex，可能不是 DNF 助手安装包');
  return picked;
}
