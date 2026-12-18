#!/usr/bin/env node
/**
 * prefab 生成器公共件（#1578 起；#1572 的 `gen-world-map-prefab.cjs` 内联版拆出来复用）
 *
 * 生成的是 Cocos Creator 3.8.7 的 `.prefab`（就是一份 `__type__` 数组的 JSON）。
 * 三条硬规则先写在这里，写生成器的人不用再各自踩一遍：
 * - `cc.Prefab.data` 与每个 `cc.PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id（#1426）
 * - 根节点**先建、排数组里第一个 cc.Node** —— 根排后面时编辑器会把第一个子节点改名成 prefab 名（#1494）
 * - 节点必有 `PrefabInfo`、组件必有 `CompPrefabInfo`，且每条 Info 恰好被一个宿主引用（#1391）
 *
 * 与 #1572 内联版的差别：父子关系（`_children`）与宿主关系（`_components`）在创建时**自动接线**，
 * 生成器只描述「谁挂在谁下面、尺寸多少」，不再手写 `b.objs[id]._children = [...]`（那一步最容易漏）。
 * UI 零件全部走**组件载体**（`FillRect` / `FillCircle` / `RoundRect` / `VectorPlate` / `ToneButton`），
 * 因为 Graphics 的绘制指令不进 prefab（#1572 教训）：`executeInEditMode` 的组件才让编辑器看得见。
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "../../assets");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Cocos 的「压缩 uuid」：前 5 位原样 + 每 3 个 hex 压成 2 个 base64（脚本组件的 __type__ 用它） */
function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
}

/** 读 assets 下某个文件的 .meta（相对 `client/assets` 的路径） */
function metaOf(rel) {
  return JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
}

/**
 * 嵌套资产里某组件的 compPrefab fileId（#1927）
 *
 * 打进「实例里的嵌套实例」的组件属性 override，两段 localID 的**第二段必须是
 * 嵌套资产内部那个组件自己的 compPrefab fileId**——文字在 `cc.Label` 组件上、
 * 不在节点上；拿占位节点在宿主里的 PrefabInfo.fileId（= 资产根节点）当第二段，
 * `getTarget` 逐段下标到的节点对象上没有那个属性 → 整条静默跳过。
 *
 * @param rel 嵌套 prefab（相对 `client/assets`，含 `.prefab`）
 * @param compType 组件 `__type__`（引擎类 `"cc.Label"`；TS 脚本用 `scriptType("xxx.ts.meta")`）
 */
function nestedCompFileId(rel, compType) {
  const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
  const comp = objs.find((o) => o && o.__type__ === compType);
  if (!comp) throw new Error(`${rel} 里找不到组件 ${compType}`);
  const info = comp.__prefab && objs[comp.__prefab.__id__];
  if (!info || !info.fileId) throw new Error(`${rel} 里 ${compType} 没有 compPrefab fileId`);
  return info.fileId;
}

/**
 * 目标 prefab 的 fileId 表（嵌套实例的 propertyOverride 靠它定位内部节点/组件）
 *
 * 返回 `{ uuid, nodes: { 节点名: fileId }, comps: { "节点名|组件类型": fileId } }`。
 * 覆盖值是「按目标 prefab 内部的 fileId 找 target」，所以改版式（加节点/改结构）会让
 * 存量 override 的 localID 失效 —— 这类孤儿 override 编辑器会静默忽略，只在预览里看出来。
 */
function prefabFileIds(rel) {
  const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
  const nodes = {};
  const comps = {};
  objs.forEach((o) => {
    if (!o || o.__type__ !== "cc.Node") return;
    const info = o._prefab && objs[o._prefab.__id__];
    if (info && info.fileId) nodes[o._name] = info.fileId;
  });
  objs.forEach((o) => {
    if (!o || !o.node) return;
    const host = objs[o.node.__id__];
    const info = o.__prefab && objs[o.__prefab.__id__];
    if (!host || !info || !info.fileId) return;
    comps[`${host._name}|${o.__type__}`] = info.fileId;
  });
  /**
   * 嵌套实例占位节点的定位键（#1795）：`cc.PrefabInstance.fileId`
   *
   * `nodes` 记的是 `PrefabInfo.fileId` —— 对占位节点来说那是**目标 prefab 根节点**的 fileId
   * （`appendPrefabInstance` 就是这么写的），不是它自己在宿主里的位子。要多段 `localID`
   * 打进实例内部时（宿主 → 实例根 → 实例里的某个子节点），第二段必须用这一份。
   * 引擎侧 `generateTargetMap()` 也按 `node.prefab.fileId ?? prefabInstance.fileId` 登记。
   */
  const slots = {};
  objs.forEach((o) => {
    if (!o || o.__type__ !== "cc.Node") return;
    const info = o._prefab && objs[o._prefab.__id__];
    const inst = info?.instance && objs[info.instance.__id__];
    if (!inst || !inst.fileId) return;
    slots[o._name] = inst.fileId;
  });
  return { uuid: metaOf(`${rel}.meta`).uuid, nodes, comps, slots };
}

/**
 * 往某个节点下挂一枚**嵌套 prefab 实例**（`cc.PrefabInstance`）
 *
 * 序列化形状照抄 Cocos Creator 3.8.7 自己写出来的样本（#1659 用编辑器实拖一份反推的），
 * 四条要点：
 * - 占位节点只留 `_parent` / `_prefab` / `_name` / `__editorExtras__`，**没有** `_children` /
 *   `_components` / `_lpos` —— 名字另写一条 `_name` override（运行时真名），摆位来自目标 prefab
 * - `cc.PrefabInfo.fileId` = **目标 prefab 根节点的 fileId**（不是随机值），
 *   override 的 `localID` 也用它那一套 fileId
 * - `cc.PrefabInstance.prefabRootNode` 指向**本 prefab 的根节点**
 * - 根 PrefabInfo 的 `nestedPrefabInstanceRoots` 要列出每个占位节点（否则编辑器不认这是实例）
 *
 * 做成独立函数（不是 `PrefabBuilder` 的方法）是为了给两个没复用本 builder 的老生成器用：
 * `gen-role-info-prefab.cjs` / `gen-world-map-prefab.cjs` 自带一份 PrefabBuilder，但
 * `add()` / `objs` / `name` 三个约定同名 —— 只要再给它们补一个 `nestedRoots = []` 就能直接调。
 *
 * @param b builder（需有 `add()` / `objs` / `name` / `nestedRoots`）
 * @param parentId 挂到哪个节点下
 * @param opt.rel 目标 prefab（相对 `client/assets`，含 `.prefab`）
 * @param opt.overrides `[{ node | comp, path, value }]`：`node` 按节点名找、`comp` 按
 *        `"节点名|组件类型"` 找，`path` 是属性路径（如 `["_lpos"]` / `["_string"]`）
 * @returns 占位节点 id
 */
function appendPrefabInstance(b, parentId, opt) {
  const target = prefabFileIds(opt.rel);
  const rootIdx = b.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 1) throw new Error(`${b.name}: 挂嵌套实例前必须先建根节点`);
  const rootName = path.basename(opt.rel, ".prefab");
  // `_name` 写两份：stub 字段（静态工具 / 编辑器节点树可读）+ override（运行时真名）。
  // 只写 override 的话，prefab 文件里这个节点的 `_name` 是空串，单测与审计按名字根本找不到它。
  const stub = b.add({ __type__: "cc.Node", _name: opt.name ?? "", _objFlags: 0, _parent: { __id__: parentId }, __editorExtras__: {} });
  // #1965：占位节点也登记路径（mountChildren 往实例里挂子节点要取父路径推 fileId 键）。
  // 老生成器自带的 builder 没有 nodePaths（约定只有 add/objs/name/nestedRoots）—— 跳过登记，
  // 它们的节点本就走自己的 node()/finish()（随机 fileId），不受本机制约束。
  if (b.nodePaths) {
    const parentPath = b.nodePaths.get(parentId);
    if (parentPath === undefined) {
      throw new Error(`${b.name}: 实例的宿主节点 #${parentId} 没登记路径（不是 b.node 建的？）`);
    }
    b.nodePaths.set(stub, `${parentPath}/${opt.name ?? rootName}`);
  }
  const inst = b.add({
    __type__: "cc.PrefabInstance",
    // #1965：fileId 由身份键派生 —— 同构重烘不变（编辑器拿它当实例的稳定 id，slots 表也用它）。
    // 同名同目标挂两枚：第二枚加 `#2` 消歧（首次挂载的 id 不动）
    fileId: fileId((() => {
      const instKey = `${opt.name ?? rootName}:${opt.rel}`;
      const dup = b.instanceCounts ? (b.instanceCounts.get(instKey) ?? 0) + 1 : 1;
      if (b.instanceCounts) b.instanceCounts.set(instKey, dup);
      return `instance:${b.name}:${opt.name ?? rootName}${dup === 1 ? "" : `#${dup}`}:${opt.rel}`;
    })()),
    prefabRootNode: { __id__: rootIdx },
    mountedChildren: [],
    mountedComponents: [],
    propertyOverrides: [],
    removedComponents: [],
  });
  const infoId = b.add({
    __type__: "cc.PrefabInfo",
    root: { __id__: stub },
    asset: { __uuid__: target.uuid, __expectedType__: "cc.Prefab" },
    fileId: target.nodes[rootName],
    instance: { __id__: inst },
    targetOverrides: null,
  });
  if (!b.objs[infoId].fileId) throw new Error(`${b.name}: ${opt.rel} 里找不到根节点 fileId（文件名与根节点名不一致？）`);
  b.objs[stub]._prefab = { __id__: infoId };
  // `_name` 写两份：stub 字段（静态工具 / 编辑器节点树可读）+ override（运行时真名）。
  // 只写 stub 的话 prefab 文件里名字是对的，但展开后 `node.name` 会退回**目标 prefab 的根名**
  // （ScrollArea / GuildPanel / SocialSection…）—— 真机断点、日志、`node.getChildByName`
  // 全按名字找，名字对不上就是「明明有这一块却找不到」。
  const overrides = [...(opt.overrides ?? [])];
  if (opt.name && opt.name !== rootName && !overrides.some((ov) => (ov.path ?? []).join(".") === "_name")) {
    overrides.push({ node: rootName, path: ["_name"], value: opt.name });
  }
  for (const ov of overrides) {
    const localID = ov.localID ?? (ov.comp ? target.comps[ov.comp] : target.nodes[ov.node]);
    if (!localID) {
      throw new Error(`${b.name}: ${opt.rel} 里找不到 override 目标 ${ov.comp ?? ov.node}（节点名/组件类型写错了？）`);
    }
    // `localID` 可以是多段（#1795：宿主 → 实例 → 实例里的子节点），单值包成一段
    const ti = b.add({ __type__: "cc.TargetInfo", localID: Array.isArray(localID) ? localID : [localID] });
    const oi = b.add({ __type__: "CCPropertyOverrideInfo", targetInfo: { __id__: ti }, propertyPath: ov.path, value: ov.value });
    b.objs[inst].propertyOverrides.push({ __id__: oi });
  }
  // #1793：挂到**另一个嵌套实例里**（`mountedChildren`）时，这个节点不在宿主的 `_children`
  // 里 —— 引擎展开宿主时按 `cc.PrefabInstance.mountedChildren` 把它 addChild 回去
  // （`cocos/scene-graph/prefab/utils.ts` 的 `applyMountedChildren`）。写进 `_children` 会被
  // `createNodeWithPrefab()` 覆盖掉（那里用目标 prefab 的子树重建宿主的孩子）。
  if (b.mounting && b.mounting.host === parentId) {
    b.mounting.nodes.push(stub);
    return stub;
  }
  const parent = b.objs[parentId];
  if (!Array.isArray(parent._children)) parent._children = [];
  // #1676：插入位置要能指定 —— 文字换成嵌套实例后，`_children` 顺序 = 渲染顺序，
  // 一律 append 会让「文字被后画的底板盖住」这类视觉回归无声发生
  if (typeof opt.index === "number") parent._children.splice(opt.index, 0, { __id__: stub });
  else parent._children.push({ __id__: stub });
  if (!Array.isArray(b.nestedRoots)) b.nestedRoots = [];
  b.nestedRoots.push(stub);
  return stub;
}

/**
 * 往一枚嵌套实例里挂子节点（`mountedChildren`，#1793）
 *
 * 实例不能当容器（占位节点没有 `_children`），但引擎的 `cc.PrefabInstance` 本来就带
 * `mountedChildren`："record children nodes that exist in this prefabInstance but not in
 * prefab asset"（`cocos/scene-graph/prefab-info.ts`）。展开时
 * `applyMountedChildren()` 先 `getTarget(targetInfo.localID)` 找到宿主，再把 `nodes`
 * 逐个 `addChild` 回去 —— 所以：
 *
 * - `targetInfo.localID` = **宿主实例的 PrefabInfo.fileId**，也就是目标 prefab 根节点的
 *   fileId（展开后 `generateTargetMap()` 用这个键登记实例根本体）；
 * - 挂上去的节点**不登记**根 PrefabInfo 的 `nestedPrefabInstanceRoots`（它们由宿主的展开
 *   连锁展开，`applyMountedChildren` 里就调了 `expandPrefabInstanceNode(childNode, true)`）；
 * - 节点的 `_parent` 仍写宿主占位节点，但宿主 `_children` 里不出现它 —— 两份都写 = 展开时
 *   重复挂一遍。
 *
 * @param b builder
 * @param hostId 宿主实例的占位节点 id（`b.instance()` 的返回值）
 * @param build 在回调里照常 `b.instance(hostId, …)` / `b.group(hostId, …)` 建子节点
 * @returns 挂上去的节点 id 列表
 */
function appendMountedChildren(b, hostId, build, opt = {}) {
  const host = b.objs[hostId];
  const info = host?._prefab && b.objs[host._prefab.__id__];
  const inst = info?.instance && b.objs[info.instance.__id__];
  if (!inst) throw new Error(`${b.name}: #${hostId} 不是嵌套实例的占位节点，挂不了 mountedChildren`);
  const prev = b.mounting;
  const nodes = [];
  b.mounting = { host: hostId, nodes };
  try {
    build(hostId);
  } finally {
    b.mounting = prev;
  }
  if (!nodes.length) return nodes;
  // #1795：挂载节点**同时**登记到根 `nestedPrefabInstanceRoots` —— 编辑器保存后就是这个形态
  // （实测：Cocos 3.8.7 打开含 `mountedChildren` 的 prefab 再保存，会把它们补进根登记表）。
  // 不登记的话，生成器产物与「用户手动保存一次」的产物必然差一批 `__id__`，每次保存都产生
  // 无意义的大 diff；引擎侧两者都按已展开实例处理，不会重复挂载。
  if (!Array.isArray(b.nestedRoots)) b.nestedRoots = [];
  b.nestedRoots.push(...nodes);
  // #1795：挂到**实例内部的某个节点**上（`into`）时，localID 是**一段** —— 内部节点的 fileId。
  //
  // 为什么不是「实例根 fileId + 内部节点 fileId」两段：引擎 `expandPrefabInstanceNode()` 建表时
  // 是 `generateTargetMap(node, targetMap, /* isRoot */ true)` —— 宿主自己直接登记成
  // `targetMap[根 fileId] = 宿主节点`，它的子节点（`ScrollAreaContent` 这类）**平铺在同一层**。
  // 而 `getTarget(localID, map)` 是逐段下标：两段会先取到宿主**节点**、再拿 fileId 去下标节点，
  // 结果 undefined → 挂载整条静默跳过（运行时表现就是「滚动区永远空的」，且不报错）。
  // 只有「实例里还套着实例」时才会多出子表，那时才需要多段。
  const localID = opt.into
    ? [(() => {
        const inner = prefabFileIds(opt.rel)?.nodes?.[opt.into];
        if (!inner) throw new Error(`${b.name}: ${opt.rel} 里找不到内部节点 ${opt.into}，挂不进去`);
        return inner;
      })()]
    : [info.fileId];
  const ti = b.add({ __type__: "cc.TargetInfo", localID });
  const mounted = b.add({ __type__: "cc.MountedChildrenInfo", targetInfo: { __id__: ti }, nodes: nodes.map((id) => ({ __id__: id })) });
  inst.mountedChildren.push({ __id__: mounted });
  return nodes;
}

/**
 * 文字实例（#1676）—— `PrefabBuilder.text()` 的实现，抽成独立函数让**自建 builder 的老生成器**也能调
 *
 * 与 `appendPrefabInstance` 同一套路：只依赖 `b.add()` / `b.objs` / `b.name`。
 * 老 builder 调它之前要把 `nestedRoots` 和 `finish()` 里的 `nestedPrefabInstanceRoots` 补齐，
 * 否则编辑器按普通空节点处理（#1659 的坑）。
 *
 * @param b builder
 * @param parentId 挂到哪个节点下
 * @param name 节点名（写两份：stub 的 `_name` 供静态工具读，override 供运行时）
 * @param opt 见 `PrefabBuilder.text()`
 * @returns stub 节点 id
 */
function appendTextInstance(b, parentId, name, opt = {}) {
  const parent = b.objs[parentId];
  if (!parent) throw new Error(`${b.name}: text() 的父节点 #${parentId} 不存在`);
  // #1795：挂到实例里（`mountChildren`）时宿主没有 `_children`，顺序由挂载表决定
  const mounting = b.mounting && b.mounting.host === parentId;
  const index = typeof opt.index === "number" ? opt.index : mounting ? 0 : parent._children.length;
  const fontSize = opt.fontSize ?? 14;
  const overflow = opt.overflow ?? 1;
  const lineHeight = opt.lineHeight ?? (overflow === 0 ? fontSize : opt.h || fontSize);
  const LABEL = `${TEXT_LABEL_ROOT}|cc.Label`;
  const UI = `${TEXT_LABEL_ROOT}|cc.UITransform`;

  const overrides = [
    { node: TEXT_LABEL_ROOT, path: ["_name"], value: name },
    { node: TEXT_LABEL_ROOT, path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0) },
    { comp: UI, path: ["_contentSize"], value: size(opt.w ?? 0, opt.h ?? 0) },
    { comp: LABEL, path: ["_string"], value: opt.text ?? "" },
    // `_actualFontSize` 是 Label 渲染时的实际字号，只改 `_fontSize` 会让首帧按本体 14 号排版
    { comp: LABEL, path: ["_fontSize"], value: fontSize },
    { comp: LABEL, path: ["_actualFontSize"], value: fontSize },
    { comp: LABEL, path: ["_lineHeight"], value: lineHeight },
    { comp: LABEL, path: ["_color"], value: opt.color ?? color(255, 255, 255) },
  ];
  if (opt.anchor && (opt.anchor[0] !== 0.5 || opt.anchor[1] !== 0.5)) {
    overrides.push({ comp: UI, path: ["_anchorPoint"], value: vec2(opt.anchor[0], opt.anchor[1]) });
  }
  if (opt.hAlign != null && opt.hAlign !== 1) overrides.push({ comp: LABEL, path: ["_horizontalAlign"], value: opt.hAlign });
  if (opt.vAlign != null && opt.vAlign !== 1) overrides.push({ comp: LABEL, path: ["_verticalAlign"], value: opt.vAlign });
  if (overflow !== 1) overrides.push({ comp: LABEL, path: ["_overflow"], value: overflow });
  if (opt.wrap === true) overrides.push({ comp: LABEL, path: ["_enableWrapText"], value: true });
  if (opt.bold === true) overrides.push({ comp: LABEL, path: ["_isBold"], value: true });
  // 字距 / 描边这些「`label()` 时代建完再改组件字段」的项：实例化后组件不在宿主 prefab 里，
  // 只能走 override —— 所以收成 text() 的选项，别在调用点直接改 Label
  if (opt.spacingX) overrides.push({ comp: LABEL, path: ["_spacingX"], value: opt.spacingX });
  if (opt.outline === true) {
    overrides.push({ comp: LABEL, path: ["_enableOutline"], value: true });
    overrides.push({ comp: LABEL, path: ["_outlineWidth"], value: opt.outlineWidth ?? 2 });
    overrides.push({ comp: LABEL, path: ["_outlineColor"], value: opt.outlineColor ?? color(0, 0, 0) });
  }
  if (opt.active === false) overrides.push({ node: TEXT_LABEL_ROOT, path: ["_active"], value: false });

  return appendPrefabInstance(b, parentId, { rel: TEXT_LABEL_REL, name, overrides, index });
}

/** 脚本组件的序列化类型名 = 它 .meta 里 uuid 的压缩形式（传相对 assets 的 .ts.meta 路径） */
function scriptType(rel) {
  return compressUuid(metaOf(rel).uuid);
}

/**
 * 把 prefab 写成**资源引用**（`{__uuid__, __expectedType__}`，#1655）
 *
 * 编辑器属性面板只有拿到这种形状才显示成「一个能点开 / 跳转的 prefab」；写字符串路径
 * 只是一个空槽。uuid 从目标 `.prefab.meta` **现读** —— 手抄一份迟早和 meta 漂开，
 * 而错 uuid 在编辑器里看不出来、运行时才变成空字段。
 *
 * @param rel 相对 `client/assets` 的 prefab 路径（含 `.prefab`）
 */
function prefabRef(rel) {
  const uuid = metaOf(`${rel}.meta`).uuid;
  if (!uuid) throw new Error(`${rel}.meta 里没有 uuid —— prefab 的 meta 丢了？`);
  return { __uuid__: uuid, __expectedType__: "cc.Prefab" };
}

const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });

/**
 * 设计令牌快照（`configs/tokens.ts` 的镜像，#1909 迁入；只抄生成器会用到的档位）
 *
 * 每份生成器各抄一遍配色会漂：改令牌时漏改一处，两批弹窗就不是同一套色了。
 * 缺的档位往这里补（抄 `tokens.ts` 的值与注释，别按稿子重新调）。
 */
const TOKENS = {
  surface: {
    0: color(14, 9, 5),
    1: color(18, 12, 7),
    2: color(25, 18, 9),
    3: color(34, 26, 17),
    4: color(44, 33, 22),
    5: color(55, 42, 28),
    scrim: color(0, 0, 0, 158),
    panelDeep: color(21, 15, 8),
    glass: color(25, 18, 9, 219),
    input: color(0, 0, 0, 87),
    sunken: color(14, 9, 5, 140),
    /** 头像块底（稿 `.avt` 的 `#3A2C1A → #1A1209` 渐变，平涂取亮端） */
    avatarPlate: color(58, 44, 26),
  },
  line: {
    1: color(194, 146, 69, 36),
    2: color(194, 146, 69, 66),
    3: color(194, 146, 69, 122),
    4: color(232, 200, 135, 199),
  },
  gold: {
    1: color(110, 82, 40),
    2: color(140, 106, 51),
    3: color(194, 146, 69),
    4: color(232, 200, 135),
    5: color(247, 233, 198),
  },
  ember: {
    1: color(126, 33, 16),
    2: color(198, 58, 32),
    3: color(224, 86, 47),
    4: color(255, 138, 98),
  },
  text: {
    1: color(237, 226, 204),
    2: color(237, 226, 204, 204),
    3: color(237, 226, 204, 148),
    4: color(237, 226, 204, 87),
    onGold: color(26, 18, 6),
  },
  overlay: {
    /** rgba(0,0,0,.2)：弹窗页脚带底（ui.css `.panel-foot`），与 configs/tokens.ts 同值 */
    footBand: color(0, 0, 0, 51),
    /** rgba(0,0,0,.24)：列表行底（ui.css `.row`） */
    rowFill: color(0, 0, 0, 61),
    /** 全透明（只描边不填充的板子用） */
    transparent: color(0, 0, 0, 0),
  },
  /** 胶囊角标三档（稿 `.badge` / `.badge--gold` / `.tag--jade`） */
  badge: {
    gold: { fill: color(194, 146, 69), border: color(232, 200, 135), text: color(26, 18, 6) },
    jade: { fill: color(111, 191, 142, 51), border: color(111, 191, 142, 153), text: color(111, 191, 142) },
    muted: { fill: color(0, 0, 0, 102), border: color(194, 146, 69, 36), text: color(237, 226, 204, 87) },
  },
  amber: color(217, 162, 39),
  radius: { r1: 2, r2: 4, r3: 6 },
  /** 字号档（`configs/tokens.ts` 的 fontSize，#1909 迁入；只抄生成器用到的） */
  fontSize: { f10: 10, f11: 11, f12: 12, f13: 13, f14: 14, f16: 16, f18: 18, f20: 20, f24: 24, f40: 40 },
  /** 间距档（`tokens.ts` 的 spacing；单位 px，与设计稿 `--sp-n` 同义） */
  spacing: { sp1: 2, sp2: 4, sp3: 6, sp4: 8, sp5: 10, sp6: 12, sp7: 14 },
};
const vec3 = (x, y, z = 0) => ({ __type__: "cc.Vec3", x, y, z });
const vec2 = (x, y) => ({ __type__: "cc.Vec2", x, y });
const QUAT = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const SCALE = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const EULER = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const crypto = require("node:crypto");

/**
 * fileId 生成（#1965）：
 *
 * - `fileId(key)` —— **稳定 fileId**：由身份键 sha256 派生（base64 取 22 字符，与引擎
 *   `cc.PrefabInfo.fileId` 同字母表）。重烘同构 prefab 得到同一批 fileId，跨 prefab 的
 *   嵌套 override（弹窗按 fileId 定位子件内部节点/组件）不再被随机 id 打断。
 * - `fileId()` —— 无键随机（老生成器自带 builder 的原行为，保持兼容）。
 *
 * 键必须是「身份」不是「序号」：中途插入节点/组件不影响其它件的 id
 * （`prefab-builder` 内部键组装见 `PrefabBuilder.node/component` 与 `appendPrefabInstance`）。
 */
function stableFileId(key) {
  return crypto.createHash("sha256").update(`olua-prefab-fileid:${key}`).digest("base64").slice(0, 22);
}
function fileId(key) {
  if (key === undefined) {
    return Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");
  }
  return stableFileId(key);
}

/**
 * 文字基础 prefab（#1676）：UI 里每一处文字都是它的嵌套实例
 *
 * 根节点名必须等于文件名 —— `appendPrefabInstance` 按 `path.basename(rel, ".prefab")`
 * 去目标 prefab 里找根 fileId，改名会让它抛「找不到根节点 fileId」。
 */
const TEXT_LABEL_REL = "ui/prefabs/lib/TextLabel.prefab";
const TEXT_LABEL_ROOT = "TextLabel";

/** 按钮的唯一来源：全项目统一 PrimaryButton（tone 写死在组件上，不再按档位分流） */
const TONE_BUTTON_REL = "ui/prefabs/lib/PrimaryButton.prefab";
/** PrimaryButton 内嵌 TextLabel 实例的 Label 组件（静态字 override 的多段 localID） */
const TONE_BUTTON_LABEL_TARGET = ["Fvdst4X2cDv0rjLF52esUS", "E62v5OrrFj1hln+43HCFhk"];

/** 会用到 `ToneButton` 组件类型名的只有生成器，lazy 一次即可（`scriptType` 要读 meta） */
let toneButtonCompCache = null;
const toneButtonComp = () => {
  if (!toneButtonCompCache) toneButtonCompCache = scriptType("ui/components/common/ToneButton.ts.meta");
  return toneButtonCompCache;
};

class PrefabBuilder {
  /**
   * @param {string} name prefab 名（= 根节点名 = 落盘文件名）
   */
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodeSlots = [];
    this.compSlots = [];
    // #1965 稳定 fileId：节点 id → 从根起的路径（根 = prefab 名；子 = 父路径/名字，
    // 同父重名加 `#2` 序号消歧）。实例占位节点也登记（mountChildren 往实例里挂节点要取父路径）。
    this.nodePaths = new Map();
    // #1965 实例键消歧：同 prefab 挂两枚同名同目标实例时第二枚加 `#2`（第一次挂载的 id 稳定）
    this.instanceCounts = new Map();
    // 嵌套 prefab 实例的占位节点（finish 时写进根 PrefabInfo 的 nestedPrefabInstanceRoots）
    this.nestedRoots = [];
    /** 正在往某枚实例里挂子节点时的上下文（`{ host, nodes }`，见 `mountChildren()`） */
    this.mounting = null;
  }

  add(obj) {
    this.objs.push(obj);
    return this.objs.length - 1;
  }

  /** 裸节点（不带 UITransform）；父子关系自动接线 */
  node(name, parentId, opt = {}) {
    const id = this.add({
      __type__: "cc.Node",
      _name: name,
      _objFlags: 0,
      _parent: parentId === null ? null : { __id__: parentId },
      _children: [],
      _active: opt.active !== false,
      _components: [],
      _lpos: vec3(opt.x ?? 0, opt.y ?? 0),
      _lrot: QUAT,
      _lscale: SCALE,
      _layer: 33554432,
      _euler: EULER,
      _id: "",
      _prefab: null,
    });
    // #1965 稳定 fileId 键：路径由父子链推出（不是序号），中途插节点不影响别的 id。
    // 同父重名（生成器少见但合法）用出现序号消歧 —— 同一次构建里序号是确定的。
    const parentPath = parentId === null ? this.name : this.nodePaths.get(parentId);
    if (parentPath === undefined) {
      throw new Error(`${this.name}: 节点「${name}」的父节点 #${parentId} 没登记路径（不是 b.node 建的？）`);
    }
    const dup = (this.nodeSlots.filter((s) => s.path === parentPath && s.name === name).length + 1);
    const nodePath = dup === 1 ? `${parentPath}/${name}` : `${parentPath}/${name}#${dup}`;
    this.nodePaths.set(id, nodePath);
    this.nodeSlots.push({ id, name, path: nodePath, key: `node:${this.name}:${nodePath}` });
    if (parentId !== null) {
      // #1793：往**嵌套实例**里挂普通节点（`mountChildren` 的宿主）时，节点不进宿主的
      // `_children` —— 占位节点根本没有那个字段，实例展开由 `mountedChildren` 负责。
      // 与 `appendPrefabInstance` 的同一分支保持一套口径（#1853：段落容器要能挂进滚动区）。
      if (this.mounting && this.mounting.host === parentId) {
        this.mounting.nodes.push(id);
      } else {
        this.objs[parentId]._children.push({ __id__: id });
      }
    }
    return id;
  }

  /** 组件挂到节点上（`_components` 自动接线） */
  component(type, nodeId, extra = {}) {
    const id = this.add({
      __type__: type,
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeId },
      _enabled: true,
      _id: "",
      ...extra,
      __prefab: null,
    });
    // #1965 稳定 fileId 键：`节点路径|组件类型` —— 同一节点同类型组件天然唯一
    this.compSlots.push({
      id,
      key: `comp:${this.name}:${this.nodePaths.get(nodeId)}|${type}`,
    });
    this.objs[nodeId]._components.push({ __id__: id });
    return id;
  }

  /** 尺寸组件（anchor 默认 0.5/0.5，与 `UiHelper.createNode` 一致） */
  ui(nodeId, w, h, anchor = [0.5, 0.5]) {
    return this.component("cc.UITransform", nodeId, {
      _priority: 0,
      _contentSize: size(w, h),
      _anchorPoint: vec2(anchor[0], anchor[1]),
    });
  }

  /** 带 UITransform 的节点（容器 / 文本 / 色块的骨架） */
  group(name, parentId, opt = {}) {
    const id = this.node(name, parentId, opt);
    this.ui(id, opt.w ?? 0, opt.h ?? 0, opt.anchor);
    return id;
  }

  /** Graphics 壳（任何自绘组件都要它：FillRect / RoundRect / VectorPlate / ToneButton 都往这里画） */
  graphics(nodeId) {
    return this.component("cc.Graphics", nodeId, {
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: color(255, 255, 255),
      _lineWidth: 1,
      _strokeColor: color(0, 0, 0),
      _lineJoin: 2,
      _lineCap: 0,
      _fillColor: color(255, 255, 255),
      _miterLimit: 10,
    });
  }

  /**
   * 文本节点（对齐/溢出口径与 `UiHelper.createLabel` 一致：默认 CLAMP + 不换行 + 行高 = 框高）
   *
   * ⚠️ 本项目 UI prefab 里的文字**一律走 `text()`**（`TextLabel.prefab` 的嵌套实例，字体烘在
   * 本体里）；这个方法只给 `TextLabel.prefab` 本体自己用（还有 `lib/` 里那些「整块被实例化」
   * 的零件，它们的 Label 会被上层连根实例化，不需要再套一层）。
   * `tools/audit-text-label.cjs` 会把「UI prefab 里裸 `cc.Label` 节点」全挡下来。
   *
   * @param opt.overflow 0=NONE 1=CLAMP 2=SHRINK 3=RESIZE_HEIGHT
   * @param opt.wrap 是否换行（RESIZE_HEIGHT 的段落必须 true）
   * @param opt.font 字体资源 uuid；给了就写 `_font` 且关掉系统字体（#1676 起 `TextLabel` 本体用）
   * @param opt.outline 飘字描边 `{color, width}`（#2287 起烘进 prefab；缺省不描边）
   */
  label(name, parentId, opt = {}) {
    const id = this.group(name, parentId, { x: opt.x, y: opt.y, w: opt.w ?? 0, h: opt.h ?? 0, anchor: opt.anchor, active: opt.active });
    const fontSize = opt.fontSize ?? 14;
    const overflow = opt.overflow ?? 1;
    // 行高口径跟 `UiHelper.createLabel` 一致（行高 = 框高）；按钮那种 overflow NONE 的
    // 自适应文字没有框，退回字号（否则单行文字会按框高撑出一个空的上下留白）
    const lineHeight = opt.lineHeight ?? (overflow === 0 ? fontSize : opt.h || fontSize);
    this.component("cc.Label", id, {
      // 字段名对齐 Cocos 3.8.7 的真实落盘（`_customMaterial` 是 3.0 时代的旧字段，写了也被忽略）
      _sharedMaterial: null,
      _useOriginalSize: true,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: opt.color ?? color(255, 255, 255),
      _string: opt.text ?? "",
      _horizontalAlign: opt.hAlign ?? 1,
      _verticalAlign: opt.vAlign ?? 1,
      _actualFontSize: fontSize,
      _fontSize: fontSize,
      _fontFamily: "Arial",
      _lineHeight: lineHeight,
      _overflow: overflow,
      _enableWrapText: opt.wrap === true,
      // #1676：给了 font 就把字体烘进本体 —— 实例天然继承，不需要任何 `_font` override
      // （现存 0 条资源引用 override 先例，不赌那条路径）
      _font: opt.font ? { __uuid__: opt.font, __expectedType__: "cc.TTFFont" } : null,
      _isSystemFontUsed: !opt.font,
      _spacingX: 0,
      _isItalic: false,
      _isBold: opt.bold === true,
      _isUnderline: false,
      _underlineHeight: 2,
      _cacheMode: 0,
      // #2287：飘字描边也烘进 prefab —— opt.outline={color,width} 时打开，缺省与旧行为一致（关）
      _enableOutline: opt.outline ? true : false,
      _outlineColor: opt.outline?.color ?? color(0, 0, 0),
      _outlineWidth: opt.outline?.width ?? 2,
      _enableShadow: false,
      _shadowColor: color(0, 0, 0),
      _shadowOffset: vec2(2, 2),
      _shadowBlur: 2,
    });
    return id;
  }

  /** 满色矩形（`FillRect` 组件载体：1px 分隔线 / 短金线 / 全屏遮罩都用它） */
  fillRect(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/FillRect.ts.meta"), id, { fillColor: opt.fill });
    return id;
  }

  /** 圆点（`FillCircle` 组件载体） */
  fillCircle(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/FillCircle.ts.meta"), id, { fillColor: opt.fill });
    return id;
  }

  /**
   * 圆角矩形（`RoundRect` 组件载体）
   *
   * `lineWidth: 0` = 只填充（死亡面板的底块 / 亮带）；`fill` 全透明 + `lineWidth > 0` = 只描边。
   * 组件的缺省 radius 是 6，这里显式写，免得与 `T.radius.r3` 脱钩。
   */
  roundRect(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/RoundRect.ts.meta"), id, {
      fillColor: opt.fill,
      strokeColor: opt.stroke ?? color(0, 0, 0, 0),
      lineWidth: opt.lineWidth ?? 0,
      radius: opt.radius ?? 6,
    });
    return id;
  }

  /** 弹窗矢量底板（`VectorPlate` 组件载体；配色缺省取 configs 的 dialogFrame.panel） */
  vectorPlate(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/VectorPlate.ts.meta"), id, {});
    return id;
  }

  /**
   * 玻璃底板（`GlassPanel` 组件载体，= 旧工厂 `createGlassPlate` / `createRoundedPanel`）
   *
   * 组件自带「先填边框色、再内缩 1px 填主体色」的画法（1px 描边在实机不渲染，见组件注释），
   * 所以只要给 fill / border / radius 三个值就能复刻旧工厂，不必在生成器里画 Graphics。
   *
   * @param opt.radius 圆角（旧工厂 `createGlassPlate(name, size, radius)` 传 0 就是直角）
   * @param opt.swallowClick 运行时是否拦截鼠标穿透（缺省 false，与旧工厂一致）
   */
  glassPanel(name, parentId, opt = {}) {
    const id = this.group(name, parentId, opt);
    this.graphics(id);
    this.component(scriptType("ui/components/common/GlassPanel.ts.meta"), id, {
      fill: opt.fill ?? TOKENS.surface.glass,
      border: opt.border ?? TOKENS.line[2],
      radius: opt.radius ?? TOKENS.radius.r2,
      swallowClick: opt.swallowClick === true,
    });
    return id;
  }

  /**
   * 竖向滚动区（`cc.Mask` + `cc.ScrollView`，口径对齐 `UiHelper.createScrollView`）
   *
   * 序列化字段取自引擎实际落盘样本（`library/**` 里导入过的 prefab，别按 .d.ts 猜）：
   * ScrollView 写 `_content` / `_horizontalScrollBar` / `_verticalScrollBar` + 五个行为开关，
   * Mask 写 `_type: 0`（矩形）/ `_inverted` / `_segments`。
   * 滚动区**只裁剪不拦截点击**——拦穿透在 Body.onLoad 里做（`blockClickThrough`），
   * 与旧工厂 `createScrollView` 同款（组件里调不到那个工具函数）。
   *
   * @param contentId 内容容器节点（顶对齐、`Layout` CONTAINER 自适应高度）
   */
  scrollView(nodeId, contentId, opt = {}) {
    this.component("cc.Mask", nodeId, {
      _materials: [],
      _visFlags: 0,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: color(255, 255, 255),
      _type: 0,
      _inverted: false,
      _segments: 64,
    });
    this.component("cc.ScrollView", nodeId, {
      bounceDuration: 0.23,
      brake: 0.75,
      elastic: false,
      inertia: false,
      horizontal: false,
      vertical: true,
      cancelInnerEvents: true,
      scrollEvents: [],
      _content: { __id__: contentId },
      _horizontalScrollBar: null,
      _verticalScrollBar: null,
    });
    return opt;
  }

  /**
   * 排列容器（`cc.Layout`；纵向/横向口径对齐 `UiHelper.applyFlexColStyle` / `applyFlexRowStyle`，
   * 网格口径对齐 `UiHelper.applyGridStyle`）
   *
   * `type`: `"vertical"`（缺省）| `"horizontal"` | `"grid"`。
   * 网格的「高度 0 = 按内容自适应 + 锚点顶对齐」是**节点自己的事**（`applyGridStyle` 在高度为 0 时
   * 把锚点改成 (0.5,1)），生成器里把 `h: 0` 与 `anchor: [0.5, 1]` 一起给。
   */
  layout(nodeId, opt = {}) {
    const type = opt.type ?? "vertical";
    if (type === "grid") {
      // 网格逐行铺（_startAxis 0 = HORIZONTAL）：行内方向由 _horizontalDirection 决定，
      // 换行方向由 _verticalDirection 决定。引擎枚举（3.8.7 cc-engine.d.ts）：
      // HorizontalDirection.LEFT_TO_RIGHT = 0 / RIGHT_TO_LEFT = 1 —— 必须从左往右，
      // 写 1 第一格贴右缘往左倒序（#1853 横向分支同坑，#1962 网格分支补修）；
      // VerticalDirection.TOP_TO_BOTTOM = 1 —— 换行往下叠，1 是对的。
      return this.component("cc.Layout", nodeId, {
        _resizeMode: opt.resizeMode ?? 1,
        _layoutType: 3,
        _cellSize: size(opt.cellWidth ?? 40, opt.cellHeight ?? 40),
        _startAxis: 0,
        _paddingLeft: 0,
        _paddingRight: 0,
        _paddingTop: 0,
        _paddingBottom: 0,
        _spacingX: opt.spacingX ?? 0,
        _spacingY: opt.spacingY ?? 0,
        _verticalDirection: 1,
        _horizontalDirection: opt.horizontalDirection ?? 0,
        _constraint: 0,
        _constraintNum: 2,
        _affectedByScale: false,
        _isAlign: false,
      });
    }
    const vertical = type !== "horizontal";
    return this.component("cc.Layout", nodeId, {
      _resizeMode: opt.resizeMode ?? 1,
      _layoutType: vertical ? 2 : 1,
      _cellSize: size(opt.cellWidth ?? 40, opt.cellHeight ?? 40),
      _startAxis: 0,
      _paddingLeft: opt.paddingLeft ?? 0,
      _paddingRight: opt.paddingRight ?? 0,
      _paddingTop: opt.paddingTop ?? 0,
      _paddingBottom: opt.paddingBottom ?? 0,
      _spacingX: opt.spacingX ?? 0,
      _spacingY: opt.spacingY ?? 0,
      _verticalDirection: 1,
      // 横向排布必须是**从左往右**（`LayoutHorizontalDirection.LEFT_TO_RIGHT = 0`）。
      // 写 1 是 RIGHT_TO_LEFT：第一颗子件贴右边缘、其余往左倒序 —— 段落头「标题 计数 ——」
      // 就变成「—— 计数 标题」贴右边（#1853 客户端截图看出来的）。
      _horizontalDirection: 0,
      _constraint: 0,
      _constraintNum: 2,
      _affectedByScale: false,
      // 3.8.7 存的是布尔（不是位掩码）：纵向容器不需要横向对齐（子件本来就在 x=0）
      _isAlign: opt.align === true,
    });
  }

  /**
   * 矢量底板按钮 = **`ui/prefabs/lib/ToneButton.prefab` 的嵌套实例**（#1689）
   *
   * 以前这里照着「按钮长什么样」现场搭一份（节点 + cc.Button + Graphics + Label 子件）——
   * 那就是第二份定义：改 `ToneButton.prefab` 的圆角或边框，弹窗里那 39 颗不会跟着变，
   * 编辑器里也看不出来。现在只传 props，外形归 lib。
   *
   * 只 override 每颗按钮**自己的差异**：
   * - `_name` / `_lpos` / `_contentSize` 打在根节点与根 UITransform 上
   * - `tone` / `fontSize` / `text` 打在 `ToneButton` 组件上 —— 内部 `TextLabel` 子件是
   *   第二层嵌套，碰不到，由组件的 `onLoad` 把后两个落到 Label（见 ToneButton.ts）
   *
   * 圆角 / 线宽 / 渐变 / 配色一律不传（= lib 缺省，改一处全变）。
   *
   * @returns `{ node }` —— 实例**占位节点** id；Body 上按 `@property({type: Node})` 引它，
   *          组件用 getter 现取（`ToneButton.prefab` 内部的组件不能被宿主 @property 引）
   */
  toneButton(name, parentId, opt = {}) {
    const w = opt.w ?? 123;
    const h = opt.h ?? 36;
    const rel = TONE_BUTTON_REL;
    // PrimaryButton 的根节点名就是文件名 —— override 的寻址键要跟着换。
    const root = path.basename(rel, ".prefab");
    const comp = toneButtonComp();
    const overrides = [
      { node: root, path: ["_name"], value: name },
      { node: root, path: ["_lpos"], value: vec3(opt.x ?? 0, opt.y ?? 0) },
      { comp: `${root}|cc.UITransform`, path: ["_contentSize"], value: size(w, h) },
      // 不再写 tone override：所有按钮统一用 prefab 源写死的 primary 档。
      // opt.tone 仅作为「调用方原本要的档位」被忽略（外观统一是产品决定）。
      { comp: `${root}|${comp}`, path: ["fontSize"], value: opt.fontSize ?? 14 },
      { comp: `${root}|${comp}`, path: ["text"], value: opt.text ?? "" },
      // 编辑器里看到的静态字与运行时组件 text 必须是同一份（test-tone-button-variants D）
      { localID: TONE_BUTTON_LABEL_TARGET, path: ["_string"], value: opt.text ?? "" },
    ];
    // 预置的第二种状态（#1788：地图格「正常 / 锁定」两枚按钮同处一格，运行时只切 active）
    if (opt.active === false) overrides.push({ node: root, path: ["_active"], value: false });
    const node = this.instance(parentId, { rel, name, overrides, index: opt.index });
    return { node };
  }

  /**
   * 页签 / 分类按钮（`TabItem` 组件载体，#1586 举报弹窗的类别按钮）
   *
   * 组件自带「选中金底深字 / 未选中暗底 + 内缩 1px 边框」两态画法与 `setActive()` ——
   * 旧代码手画 Graphics 的 `paintCategories` 正是这两态，换成它就不必在运行时重画。
   * 结构与旧 `ui/prefabs/lib/TabItem.prefab` 一致（该库件已删）：root（UITransform + Graphics + 本组件）+ `TabLabel`。
   *
   * 配色缺省取 token（与 lib 版缺省同源），调用方按 layout 覆盖。
   *
   * @returns `{ node, item, label }` —— `node` 节点 id、`item` 组件 id（Body 的 @property 引用它）、
   *          `label` 文案子件的**实例根节点** id（#1676）
   */
  tabItem(name, parentId, opt = {}) {
    const w = opt.w ?? 105;
    const h = opt.h ?? 24;
    const fontSize = opt.fontSize ?? 11;
    const node = this.group(name, parentId, { x: opt.x, y: opt.y, w, h });
    this.graphics(node);
    // #1676：页签文字也是 TextLabel 实例，组件按**节点**引用
    const labelNode = this.text("TabLabel", node, {
      text: opt.text ?? "",
      fontSize,
      w,
      h,
      overflow: 0,
      color: opt.idleText ?? TOKENS.text[3],
    });
    const item = this.component(scriptType("ui/components/dialogs/TabItem.ts.meta"), node, {
      activeFill: opt.activeFill ?? TOKENS.gold[3],
      activeText: opt.activeText ?? TOKENS.text.onGold,
      idleFill: opt.idleFill ?? TOKENS.surface.input,
      idleText: opt.idleText ?? TOKENS.text[3],
      idleBorder: opt.idleBorder ?? TOKENS.line[1],
      radius: opt.radius ?? TOKENS.radius.r2,
      fontSize,
      labelNode: { __id__: labelNode },
    });
    return { node, item, label: labelNode };
  }

  /** 任意自定义组件（Body 组件 / 将来其它载体）；组件引用用 `{ __id__ }` 直接给 */
  custom(type, nodeId, extra = {}) {
    return this.component(type, nodeId, extra);
  }

  /**
   * 在 `parentId` 下挂一个**嵌套 prefab 实例**（`cc.PrefabInstance`）
   *
   * 与 `@property({type: Prefab})` 的字段引用是两件事：字段引用只是「一个能点开的资源槽」，
   * 编辑器里**不会**把目标画出来；嵌套实例是「真的把目标 prefab 放进来 + 只存差异」，
   * 编辑器里渲染的就是目标本体，改标题/尺寸只落一条 `propertyOverride`（Web 组件库手感）。
   *
   * 序列化形状照抄 Cocos 3.8.7 编辑器自己写出来的那份（#1659 的 `SkillListDialog.prefab` 样本）：
   * - 占位节点只留 `_parent` / `_prefab` / `__editorExtras__`，**没有** `_name` / `_children` /
   *   `_components` / `_lpos` —— 名字与摆位都来自目标 prefab（要改就写 override）
   * - `cc.PrefabInfo.fileId` = **目标 prefab 根节点的 fileId**（不是随机值），
   *   override 的 `localID` 也用它那一套 fileId
   * - `cc.PrefabInstance.prefabRootNode` 指向**本 prefab 的根节点**
   * - 根 PrefabInfo 的 `nestedPrefabInstanceRoots` 要列出每个占位节点（否则编辑器不认这是实例）
   *
   * @param parentId 挂到哪个节点下
   * @param opt.rel 目标 prefab（相对 `client/assets`，含 `.prefab`）
   * @param opt.overrides `[{ node | comp, path, value }]`：`node` 按节点名找、`comp` 按
   *        `"节点名|组件类型"` 找，`path` 是属性路径（如 `["_lpos"]` / `["_string"]`）
   * @returns 占位节点 id
   */
  instance(parentId, opt) {
    return appendPrefabInstance(this, parentId, opt);
  }

  /**
   * 往刚挂好的实例里放子节点（`mountedChildren`，#1793）
   *
   * 「实例不能当容器」只是序列化层的限制（占位节点没有 `_children`），引擎本身支持把
   * 子节点挂在实例上并只存差异 —— 网格这类「prefab 定版式、宿主填内容」的容器必须走它，
   * 否则同一块布局会退化成「prefab 一份 + 每个宿主再手写一份」，改一次不会同时生效。
   *
   * @param hostId `instance()` 返回的占位节点 id
   * @param build 回调里照常调 `this.instance(hostId, …)` 建子节点
   * @returns 挂上去的节点 id 列表
   */
  mountChildren(hostId, build, opt = {}) {
    return appendMountedChildren(this, hostId, build, opt);
  }

  /**
   * 文字节点 = `TextLabel.prefab` 的嵌套实例（#1676，全项目 UI 文字的**唯一**来源）
   *
   * 字体不在 override 里：`TextLabel.prefab` 本体就带 `font/global`，实例天然继承 ——
   * 换字体只改那一份 prefab。这里只传每处文字自己的差异。
   *
   * 只 override **与本体缺省不同**的项（本体：14 号 / 行高 = 框高 / 白 / 居中 / CLAMP / 不换行）：
   * 全量写会多出近一倍对象（575 个文字 × 每条 override 2 个对象），prefab 体积和编辑器加载都会疼。
   *
   * @param opt.text 文案（缺省 ""）
   * @param opt.w / opt.h 框尺寸（Label 的 contentSize）
   * @param opt.x / opt.y 位置
   * @param opt.fontSize 缺省 14（tokens.fontSize.f14）
   * @param opt.lineHeight 缺省 = 框高（与 `UiHelper.createLabel` 同口径）；overflow NONE 时退回字号
   * @param opt.color 缺省白
   * @param opt.hAlign 0=LEFT 1=CENTER 2=RIGHT（缺省 1）
   * @param opt.vAlign 0=TOP 1=CENTER 2=BOTTOM（缺省 1）
   * @param opt.overflow 0=NONE 1=CLAMP 2=SHRINK 3=RESIZE_HEIGHT（缺省 1）
   * @param opt.wrap 换行（缺省 false；RESIZE_HEIGHT 的段落必须 true）
   * @param opt.bold 粗体（缺省 false）
   * @param opt.spacingX 字距（缺省 0）
   * @param opt.outline 描边开关；配 `outlineWidth` / `outlineColor`
   * @param opt.active false 时首帧隐藏
   * @param opt.index 在父节点 `_children` 里的插入位置（缺省末尾）；渲染顺序敏感时必须给
   * @returns 占位节点 id（stub —— 要绑 `@property({type: Node})` 就用它）
   */
  text(name, parentId, opt = {}) {
    return appendTextInstance(this, parentId, name, opt);
  }

  /**
   * 取节点上某个组件的 id（回填 `@property({type: Label})` 这类**组件**引用）
   *
   * `label()` / `glassPanel()` 返回的是**节点** id，而 Body 组件上的 `@property({type: Label})`
   * 要的是 Label 组件 id —— 类型对不上时编辑器里会显示 "Type Error"，守点也会抓到。
   */
  compIdOf(nodeId, type) {
    const node = this.objs[nodeId];
    const ref = (node?._components ?? []).find((r) => this.objs[r.__id__]?.__type__ === type);
    if (!ref) throw new Error(`${this.name}: 节点 #${nodeId}(${node?._name}) 没有 ${type} 组件`);
    return ref.__id__;
  }
  /** 收起：补 PrefabInfo / CompPrefabInfo、自检、落盘 */
  finish(outDir) {
    // #1426：data / PrefabInfo.root 必须指向无父 cc.Node，不能按 index 写死
    const rootIdx = this.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    if (rootIdx < 1) throw new Error(`${this.name}: 找不到无父根节点`);
    // #1494：Cocos 编辑器按「数组里第一个 cc.Node」当根 —— 根必须排在最前
    const firstNode = this.objs.findIndex((o) => o && o.__type__ === "cc.Node");
    if (firstNode !== rootIdx) throw new Error(`${this.name}: 根节点不是第一个 cc.Node（首个 ${firstNode} / 根 ${rootIdx}）`);

    for (const slot of this.nodeSlots) {
      // #1965：fileId 由身份键派生 —— 重烘同构 prefab 得到同一批 fileId，
      // 弹窗等宿主按 fileId 定位子件内部的 override 不会失效
      const pid = this.add({ __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: fileId(slot.key), instance: null, targetOverrides: null });
      this.objs[slot.id]._prefab = { __id__: pid };
    }
    // 嵌套实例的占位节点必须登记在根 PrefabInfo 上，否则编辑器按普通空节点处理（#1659）
    if (this.nestedRoots.length) {
      const rootInfo = this.objs[this.objs[rootIdx]._prefab.__id__];
      rootInfo.nestedPrefabInstanceRoots = this.nestedRoots.map((id) => ({ __id__: id }));
    }
    for (const slot of this.compSlots) {
      const pid = this.add({ __type__: "cc.CompPrefabInfo", fileId: fileId(slot.key) });
      this.objs[slot.id].__prefab = { __id__: pid };
    }
    this.objs[0] = {
      __type__: "cc.Prefab",
      _name: this.name,
      _objFlags: 0,
      _native: "",
      data: { __id__: rootIdx },
      optimizationPolicy: 0,
      asyncLoadAssets: false,
      persistent: false,
      __editorExtras__: {},
    };

    const objs = this.objs;
    const errs = [];
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of Object.keys(o)) {
        if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
      }
      for (const k of ["_children", "_components"]) {
        if (Array.isArray(o[k])) o[k].forEach((r, j) => { if (!valid(r)) errs.push(`${this.name} #${i}.${k}[${j}] dangling`); });
      }
    });
    const nInfo = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
    const cInfo = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
    const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
    // 「组件」= 挂在节点上的对象（有 `node` 字段）。不能按 __type__ 排除：嵌套 prefab 的
    // `cc.PrefabInstance` / `CCPropertyOverrideInfo` / `cc.TargetInfo` 不挂节点，按类型排除会漏。
    const comps = objs.filter((o) => o && o.node).length;
    if (nInfo !== nodes) errs.push(`${this.name}: PrefabInfo ${nInfo} != nodes ${nodes}`);
    if (cInfo !== comps) errs.push(`${this.name}: CompPrefabInfo ${cInfo} != comps ${comps}`);
    objs.forEach((o, i) => {
      if (o && o.__type__ !== "cc.Node" && o.node && objs[o.node.__id__] && !objs[o.node.__id__]._components.some((r) => r.__id__ === i)) {
        errs.push(`${this.name} #${i}(${o.__type__}) 未被宿主节点引用`);
      }
    });
    // 每条 Info 恰好一个宿主（#1391）
    const indegree = new Map();
    objs.forEach((o) => {
      if (!o) return;
      for (const k of ["_prefab", "__prefab"]) {
        if (o[k] && typeof o[k] === "object" && "__id__" in o[k]) indegree.set(o[k].__id__, (indegree.get(o[k].__id__) ?? 0) + 1);
      }
    });
    objs.forEach((o, i) => {
      if (o && (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") && indegree.get(i) !== 1) {
        errs.push(`${this.name} #${i}(${o.__type__}) 宿主数 ${indegree.get(i) ?? 0} != 1`);
      }
    });
    // #1965 稳定 fileId 唯一性：同 prefab 内重复 = 键组装有洞。实例占位节点的
    // PrefabInfo.fileId 是**目标 prefab 根**的 fileId（同目标挂两枚会相同，合法），排除。
    const seenFileIds = new Map();
    objs.forEach((o, i) => {
      if (!o || !o.fileId) return;
      if (o.__type__ === "cc.PrefabInfo" && o.instance) return;
      if (seenFileIds.has(o.fileId)) errs.push(`${this.name} #${i} fileId 重复（${o.fileId}，与 #${seenFileIds.get(o.fileId)}）`);
      seenFileIds.set(o.fileId, i);
    });
    if (errs.length) throw new Error(errs.join("\n"));

    const out = path.join(ASSETS, outDir ?? "ui/prefabs/dialogs", `${this.name}.prefab`);
    fs.writeFileSync(out, JSON.stringify(objs, null, 2) + "\n");
    return { path: out, objects: objs.length, root: rootIdx, nodes, components: comps };
  }
}

/**
 * DialogFrame 头部四件的静态几何（原 `DialogFrameBase.relayout` 的公式）
 *
 * #2263 起 prefab（含各本体 prefab 的壳实例 override）是唯一真相；生成器、一次性迁移
 * 脚本和守点共用这一份公式，避免三处各抄一份导致视觉漂移。坐标以弹窗中心为原点。
 */
const DIALOG_FRAME_HEAD = Object.freeze({
  titleInsetTop: 25,
  titleHeight: 24,
  titleWidthPadding: 60,
  ruleWidth: 44,
  ruleHeight: 1,
  ruleGap: 7,
  headDragHeight: 56,
  closeButtonInsetX: 27,
  closeButtonInsetY: 25,
});
/** `DialogFrame.prefab` 烘死的缺省尺寸；与缺省一致的几何不写 override */
const DIALOG_FRAME_DEFAULT_SIZE = Object.freeze({ width: 600, height: 500 });

function dialogFrameHeadGeometry(width, height) {
  if (!(width > 0 && height > 0)) throw new Error(`DialogFrame 头部几何需要正尺寸，收到 ${width}×${height}`);
  const halfW = width / 2;
  const halfH = height / 2;
  const titleY = halfH - DIALOG_FRAME_HEAD.titleInsetTop;
  return {
    headDrag: {
      pos: vec3(0, halfH - DIALOG_FRAME_HEAD.headDragHeight / 2),
      size: size(width, DIALOG_FRAME_HEAD.headDragHeight),
    },
    closeButton: {
      pos: vec3(halfW - DIALOG_FRAME_HEAD.closeButtonInsetX, halfH - DIALOG_FRAME_HEAD.closeButtonInsetY),
    },
    title: {
      pos: vec3(0, titleY),
      size: size(width - DIALOG_FRAME_HEAD.titleWidthPadding, DIALOG_FRAME_HEAD.titleHeight),
    },
    titleRule: {
      pos: vec3(0, titleY - DIALOG_FRAME_HEAD.titleHeight / 2 - DIALOG_FRAME_HEAD.ruleGap),
      size: size(DIALOG_FRAME_HEAD.ruleWidth, DIALOG_FRAME_HEAD.ruleHeight),
    },
  };
}

/**
 * 壳实例的头部几何 override：**四件的摆位/尺寸逐扇窗显式烘死**
 *
 * 即便某扇窗尺寸恰好等于 `DialogFrame.prefab` 缺省，也写全 7 条 override —— 每份
 * 本体 prefab 自己就是完整真相，不依赖「缺省 + 差异」的隐含推导；生成器与迁移脚本
 * 共用同一份清单，二次运行幂等。
 */
function dialogFrameHeadOverrides(width, height) {
  const g = dialogFrameHeadGeometry(width, height);
  return [
    { node: "HeadDrag", path: ["_lpos"], value: g.headDrag.pos },
    { comp: "HeadDrag|cc.UITransform", path: ["_contentSize"], value: g.headDrag.size },
    { node: "CloseButton", path: ["_lpos"], value: g.closeButton.pos },
    { node: "Title", path: ["_lpos"], value: g.title.pos },
    { comp: "Title|cc.UITransform", path: ["_contentSize"], value: g.title.size },
    { node: "TitleRule", path: ["_lpos"], value: g.titleRule.pos },
    { comp: "TitleRule|cc.UITransform", path: ["_contentSize"], value: g.titleRule.size },
  ];
}

/**
 * 外壳实例的 override 清单：**只给每窗不同的那几个值**
 *
 * 底板 / 关闭键 / 金线 / 摆位烘进 `DialogFrame.prefab`，这里补尺寸、标题与
 * 「尺寸不等于缺省」时的头部几何 override（#2263）。标题走 `Label._string`（属性传递）；
 * #2263 后不再有渲染期 geometry @property 覆写。
 */
function shellOverrides(width, height, title) {
  return [
    { comp: "DialogFrame|cc.UITransform", path: ["_contentSize"], value: size(width, height) },
    { comp: "Title|cc.Label", path: ["_string"], value: title },
    ...dialogFrameHeadOverrides(width, height),
  ];
}

/**
 * 「壳内本体」弹窗的根下嵌套真壳实例（#1717，取代 #1689 退役的 editor_preview）
 *
 * 编辑器里打开这类 prefab 时，若只有内容层会浮在空白上看不出「这窗长什么样」——
 * #1717 起在 root 下摆**一枚真的 DialogFrame 实例**（第一个子节点，底板垫在最下）：
 * 编辑器所见即运行时所得。运行时由 `bindNestedShell` 把这枚壳的整窗行为（关闭 / 拖拽 / 置顶）
 * 绑到空宿主根 —— 它不再是"整块隐藏的示意"，而是唯一在用的一层。
 *
 * 一律实例：外壳 = 1 枚 `DialogFrame.prefab`，覆盖尺寸 / 标题（眉题按 design 铁律 2 已删）。页脚已在 #1673 退役。
 * 只有一份定义（改 `DialogFrame.prefab` 全窗跟着变），文案只在 `propertyOverrides` 里。
 * 守点 `tools/audit-dialog-shell.cjs` 按 NESTED_SHELL_PREFABS 清单判「恰好一枚 + 首位」。
 *
 * @returns 壳实例占位节点 id
 */
function addNestedShell(b, root, opt) {
  return b.instance(root, {
    rel: "ui/prefabs/dialogs/DialogFrame.prefab",
    name: opt.name ?? "dialog_frame",
    index: 0,
    overrides: shellOverrides(opt.width, opt.height, opt.title),
  });
}

/**
 * @deprecated #1689 的 editor_preview 已整体退役；保留此名仅为旧脚本兼容，新生成器用 addNestedShell。
 */
function shellPreview(b, root, opt) {
  return addNestedShell(b, root, opt);
}

module.exports = {
  PrefabBuilder,
  stableFileId,
  compressUuid,
  metaOf,
  nestedCompFileId,
  prefabFileIds,
  appendPrefabInstance,
  appendTextInstance,
  appendMountedChildren,
  scriptType,
  prefabRef,
  color,
  vec2,
  vec3,
  size,
  TOKENS,
  TEXT_LABEL_REL,
  TEXT_LABEL_ROOT,
  DIALOG_FRAME_HEAD,
  DIALOG_FRAME_DEFAULT_SIZE,
  dialogFrameHeadGeometry,
  dialogFrameHeadOverrides,
  shellOverrides,
  addNestedShell,
  shellPreview,
};
