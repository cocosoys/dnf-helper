// 大区的「电信 / 网通」归属，以及服务器的「跨区」归属。
//
// 这两份表都不是接口返回的字段，只能靠官方公告人工整理：
//
//   电信/网通：2017-10-31 网通运营商故障公告
//     https://dnf.qq.com/webplat/info/news_version3/119/7160/7162/m5595/201710/651398.shtml
//     公告逐条列出了当时受影响（= 网通线路）的大区，共 12 个大区、38 个服务器。
//     其余大区全部走电信线路。整块大区归属，没有跨 ISP 混合的大区。
//
//   跨区：按服务器逐台归属整理（跨一 ~ 跨七，共 116 台，与端游服务器清单一致）。
//     跨六 + 跨七 恰好等于网通的 38 台，其余 6 个跨区恰好等于电信的 78 台 ——
//     两条线互相印证，任一边算错都会在这里对不上（见 describeAreas 的 warnings）。
//
// 服务器会合并、会改名，所以这里只做「已知就标注、未知就留空」的处理：
// 表里没有的服务器不会被丢掉，只是在按 ISP / 跨区分组时归到「未分类」。

/** 走网通线路的大区。其余大区一律电信。 */
const UNICOM_AREAS = new Set([
  '北京', '山东', '华北', '东北', '河南', '辽宁',
  '山西', '河北', '黑龙江', '吉林', '天津', '内蒙',
]);

/** 跨区 → 该跨区下的大区 → 服务器 id。 */
const CROSS_GROUPS = {
  '跨一': [
    ['广东', [1, 15, 22, 45, 52, 65, 71, 81, 89, 98, 105, 126, 134]],
    ['广西', [28, 64, 88, 133]],
    ['广州', [34]],
  ],
  '跨二': [
    ['湖北', [9, 24, 48, 68, 76, 94, 115, 127]],
    ['湖南', [5, 25, 50, 66, 74, 85, 117]],
  ],
  '跨三A': [
    ['四川', [4, 26, 56, 70, 82, 107]],
    ['西北', [12, 46]],
    ['新疆', [123]],
  ],
  '跨三B': [
    ['西南', [17, 49, 92]],
    ['陕西', [33, 63]],
    ['重庆', [39, 73]],
    ['云贵', [120, 122, 124]],
  ],
  '跨四': [
    ['江苏', [79, 90, 109]],
    ['浙江', [84, 116, 129]],
    ['上海', [93]],
    ['福建', [80]],
    ['江西', [96]],
    ['安徽', [104]],
  ],
  '跨五': [
    ['江苏', [7, 20, 41, 53]],
    ['浙江', [11, 21, 55]],
    ['上海', [3, 16, 36]],
    ['福建', [14, 44]],
    ['江西', [29, 62]],
    ['安徽', [30, 58]],
  ],
  '跨六': [
    ['北京', [2, 35]],
    ['山东', [6, 37, 59]],
    ['河北', [38]],
    ['东北', [13, 18, 23]],
    ['河南', [27, 43]],
    ['辽宁', [31]],
    ['山西', [32]],
    ['黑龙江', [40]],
    ['华北', [10, 19, 54]],
    ['吉林', [42]],
  ],
  '跨七': [
    ['北京', [72]],
    ['山东', [75, 78, 106]],
    ['河北', [67, 118, 132]],
    ['东北', [83]],
    ['河南', [57, 69, 77, 103, 135]],
    ['辽宁', [47, 61]],
    ['山西', [95]],
    ['黑龙江', [51]],
    ['华北', [87]],
    ['天津', [121]],
    ['内蒙', [125]],
  ],
};

/** 跨区的展示顺序。 */
export const CROSS_ORDER = ['跨一', '跨二', '跨三A', '跨三B', '跨四', '跨五', '跨六', '跨七'];

/** ISP 的展示顺序与文案。 */
export const ISP_ORDER = ['telecom', 'unicom'];
export const ISP_LABEL = { telecom: '电信', unicom: '网通', unknown: '未分类' };

// 服务器 id → 跨区。构建时顺便记下重复归属，describeAreas 会报出来。
const CROSS_BY_SERVER = new Map();
const DUPLICATE_SERVERS = [];
for (const [crossId, groups] of Object.entries(CROSS_GROUPS)) {
  for (const [, ids] of groups) {
    for (const id of ids) {
      const key = String(id);
      if (CROSS_BY_SERVER.has(key)) DUPLICATE_SERVERS.push(key);
      else CROSS_BY_SERVER.set(key, crossId);
    }
  }
}

/** 大区名归到 'telecom' / 'unicom'。 */
export function ispOfArea(areaName) {
  const name = String(areaName ?? '').trim();
  if (name === '') return 'unknown';
  return UNICOM_AREAS.has(name) ? 'unicom' : 'telecom';
}

/** 服务器 id 归到跨区；表里没有就返回 ''。 */
export function crossOfServer(serverId) {
  return CROSS_BY_SERVER.get(String(serverId)) ?? '';
}

/**
 * 把 /game/server 的 areas 原样输入，输出三份分组视图。
 *
 * 不改变服务器顺序与字段，只加 isp / cross 两个标注，另给一份分组索引。
 * warnings 非空表示本地表和接口返回的清单对不上（大区改名、新增大区等），
 * 界面照样能渲染，只是未分类的会落到「未分类」分组里。
 */
export function describeAreas(areas) {
  const list = Array.isArray(areas) ? areas : [];
  const isp = { telecom: [], unicom: [], unknown: [] };
  const cross = new Map(CROSS_ORDER.map((id) => [id, []]));
  // 跨区表里查不到的服务器单独收一桶：视图 3 要把它们显式列出来，
  // 否则这些服务器会从跨区视图里静默消失。
  const loose = [];
  const warnings = [];
  let serverCount = 0;
  const areasOut = [];

  for (const area of list) {
    const areaId = area?.areaId;
    const areaName = String(area?.areaName ?? '');
    const servers = Array.isArray(area?.servers) ? area.servers : [];
    // 给每台服务器标上跨区，界面上的「选择区服」直接拿它回填 cross 参数，
    // 不必在页面里再维护一份归属表。
    const annotated = servers.map((server) => ({ ...server, cross: crossOfServer(server?.serverId) }));
    const ispKey = ispOfArea(areaName);
    if (ispKey === 'unknown') warnings.push('大区名称为空：areaId ' + String(areaId));
    isp[ispKey].push({ areaId, areaName, isp: ispKey, servers: annotated });
    areasOut.push({ ...area, isp: ispKey, servers: annotated });

    for (const server of annotated) {
      serverCount += 1;
      const crossId = crossOfServer(server?.serverId);
      if (crossId === '') {
        warnings.push('未收录的服务器：' + String(server?.serverName ?? server?.serverId) + '（大区 ' + areaName + '）');
        loose.push({ areaId, areaName, isp: ispKey, serverId: server?.serverId, serverName: server?.serverName, serverStatus: server?.serverStatus });
        continue;
      }
      cross.get(crossId).push({
        areaId,
        areaName,
        isp: ispKey,
        cross: crossId,
        serverId: server?.serverId,
        serverName: server?.serverName,
        serverStatus: server?.serverStatus,
      });
    }
  }

  const crossList = CROSS_ORDER.map((id) => ({
    id,
    // 跨区里的服务器按大区分组展示，组内保持接口返回的顺序。
    groups: groupByArea(cross.get(id)),
    serverCount: cross.get(id).length,
  }));

  if (DUPLICATE_SERVERS.length > 0) {
    warnings.push('跨区表里有重复收录的服务器 id：' + DUPLICATE_SERVERS.join(', '));
  }

  // 自校验：网通 = 跨六 + 跨七，电信 = 其余六个跨区。对不上就说明某张表写错了。
  const crossSixSeven = cross.get('跨六').length + cross.get('跨七').length;
  if (serverCount > 0 && crossSixSeven !== isp.unicom.reduce((sum, area) => sum + area.servers.length, 0)) {
    warnings.push('网通服务器数（' + isp.unicom.reduce((sum, area) => sum + area.servers.length, 0)
      + '）与跨六+跨七（' + crossSixSeven + '）不一致，本地归属表需要核对');
  }

  return {
    areas: areasOut,
    isp: ISP_ORDER.map((id) => ({
      id,
      label: ISP_LABEL[id],
      areas: isp[id],
      serverCount: isp[id].reduce((sum, area) => sum + area.servers.length, 0),
    })),
    unknownIsp: isp.unknown,
    cross: crossList,
    uncategorized: { groups: groupByArea(loose), serverCount: loose.length },
    totals: {
      areas: list.length,
      servers: serverCount,
      telecom: isp.telecom.reduce((sum, area) => sum + area.servers.length, 0),
      unicom: isp.unicom.reduce((sum, area) => sum + area.servers.length, 0),
    },
    warnings,
  };
}

/** 把服务器按大区分组，保持首次出现的顺序。 */
function groupByArea(servers) {
  const order = [];
  const buckets = new Map();
  for (const server of servers) {
    const key = String(server.areaName);
    if (!buckets.has(key)) {
      buckets.set(key, []);
      order.push(key);
    }
    buckets.get(key).push(server);
  }
  return order.map((areaName) => ({
    areaName,
    areaId: buckets.get(areaName)[0].areaId,
    servers: buckets.get(areaName),
  }));
}
