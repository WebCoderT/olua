/**
 * 把 prefab 里**裸 `cc.Label` 节点**就地换成 `TextLabel.prefab` 的嵌套实例（#1676）
 *
 * 新派生成器有 `PrefabBuilder.text()`，写出来直接就是实例；但仓库里还有一批
 *   - 手建（没有生成器）的 prefab：NpcDialog / ChatBox / RoleInfoBar / …
 *   - 自建 `PrefabBuilder` 的老生成器：gen-world-map / gen-role-info / gen-map-preview
 *   - 已经跑不动的老生成器（`BASE` 写死在 `~/worktrees/olua-1436`）：Badge / Card / ListRow
 * 它们的文字仍是实体节点。本模块做**运行时那件事**：删掉 `cc.Label`（连同 `cc.UITransform`），
 * 把节点改成实例占位（只留 `_name` / `_objFlags` / `_parent` / `_prefab`），
 * 文字值全部搬进 `CCPropertyOverrideInfo`。
 *
 * 三个非显然的点（踩过才知道）：
 * - 删对象必须**压缩数组 + 重映射所有 `__id__`**：Cocos 的 prefab 是扁平对象数组，
 *   留 `null` 洞没有任何先例（全仓 0 个），一旦落库就是编辑器打不开
 * - **别的组件还指着那条 `cc.Label`**（`Badge.label` / `ListRow.nameLabel` / …）：
 *   组件被删了这些引用就悬空。一并改成指向节点，并把键名补成 `<field>Node`
 *   —— 正是全仓 `@property({type: Node})` 改造后的命名，TS 那边已经对得上
 * - 节点上还挂着别的组件（`WardrobeFrame.CloseButton` = Button + Label）时不能整颗换：
 *   走 `nestAsChild` —— 保留按钮节点，把文案做成它的**子**实例（`_lpos` = 0，尺寸照抄），
 *   渲染位置一模一样
 *
 * 值一律**照抄原值**，不按「看起来应该是什么」猜：`_lineHeight` 比 `_fontSize` 小、
 * `_overflow` 是 3、文字默认换行 —— 这些都得原样带过去，否则首帧排版就变了。
 * 只有与 `TextLabel.prefab` 本体默认值不同的项才写 override（核心 5 项例外，每次必写）。
 *
 * ⚠️ 只在工具链用（生成器 / 迁移脚本）；运行时不需要。
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "../../assets");
const TEXT_LABEL_REL = "ui/features/base/TextLabel.prefab";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const randomFileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

let cache = null;

/** 读 `TextLabel.prefab` 本体：根 fileId / 两个组件的 fileId / 默认值（只读一次） */
function textLabelTarget() {
  if (cache) return cache;
  const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, TEXT_LABEL_REL), "utf8"));
  const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  const rootInfo = objs[root._prefab.__id__];
  const label = objs.find((o) => o && o.__type__ === "cc.Label");
  const ui = objs.find((o) => o && o.__type__ === "cc.UITransform");
  const fileIdOf = (comp) => objs[comp.__prefab.__id__].fileId;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  cache = {
    asset: JSON.parse(fs.readFileSync(path.join(ASSETS, `${TEXT_LABEL_REL}.meta`), "utf8")).uuid,
    rootFileId: rootInfo.fileId,
    compFiles: { label: fileIdOf(label), ui: fileIdOf(ui) },
    defaultSize: ui._contentSize,
    defaultAnchor: ui._anchorPoint,
    /** 与本体默认值相同就不写 override */
    isDefault(name, value) {
      // 宿主没序列化这个字段（旧 builder 只写给一部分字段）→ 无从比较，按默认处理。
      // 写成 override 会得到 `propertyPath` 有、`value` 没有的坏条目（运行时把属性设成 undefined）
      if (value === undefined) return true;
      if (name === "_spacingX") return !value;
      if (["_isBold", "_isItalic", "_isUnderline", "_enableWrapText", "_enableOutline", "_enableShadow"].includes(name)) return value !== true;
      return same(label[name], value);
    },
    same,
  };
  return cache;
}

/** 深度重写 `{ __id__ }` 引用（压缩数组后必须做，否则索引全错位） */
function remapRefs(value, map) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) value[i] = remapRefs(value[i], map);
    return value;
  }
  if (!value || typeof value !== "object") return value;
  if ("__id__" in value) {
    const next = map.get(value.__id__);
    if (next === undefined) throw new Error(`引用 #${value.__id__} 指向已删除对象（压缩映射漏了）`);
    value.__id__ = next;
    return value;
  }
  for (const k of Object.keys(value)) value[k] = remapRefs(value[k], map);
  return value;
}

/** 该节点是不是一枚现成的 `TextLabel` 实例（幂等：已经是实例就跳过） */
function isTextInstance(objs, node) {
  const info = node && node._prefab ? objs[node._prefab.__id__] : null;
  return !!info && !!info.instance && (info.asset || {}).__uuid__ === textLabelTarget().asset;
}

/**
 * 把「指向被删 Label 组件」的引用改成「指向节点」，键名补 `Node` 后缀
 *
 * `Badge.label → {__id__: <cc.Label>}` 变成 `Badge.labelNode → {__id__: <节点>}`。
 * 已经是 `xxxNode` 的不重复加后缀；`_components` / `node` / `_prefab` 这类结构键不动。
 */
function redirectCompRefs(objs, fromIdx, nodeIdx) {
  const STRUCT_KEYS = new Set(["_components", "_children", "node", "_prefab", "__prefab", "_parent", "_target", "_content"]);
  const fix = (holder, key) => {
    if (key == null || STRUCT_KEYS.has(key) || /Node$/.test(key)) {
      holder[key] = { __id__: nodeIdx };
      return;
    }
    delete holder[key];
    holder[`${key}Node`] = { __id__: nodeIdx };
  };
  const visit = (container) => {
    if (!container || typeof container !== "object") return;
    for (const key of Object.keys(container)) {
      const v = container[key];
      if (Array.isArray(v)) {
        // `_components` / `_children` 里的引用是**结构**（组件当组件、节点当子节点），
        // 不能因为「指向被删的 Label」就改成指节点 —— 那会让节点自己出现在自己的组件表里
        const structural = STRUCT_KEYS.has(key);
        for (let i = 0; i < v.length; i += 1) {
          const el = v[i];
          if (!el || typeof el !== "object") continue;
          if (!structural && el.__id__ === fromIdx) v[i] = { __id__: nodeIdx };
          else visit(el);
        }
        continue;
      }
      if (!v || typeof v !== "object") continue;
      if (v.__id__ === fromIdx) {
        fix(container, key);
        continue;
      }
      visit(v);
    }
  };
  for (const o of objs) if (o && typeof o === "object") visit(o);
}

/**
 * 压缩对象数组：删掉 `drop` 里的下标，重映射所有 `__id__`
 *
 * prefab 是扁平数组 + 下标引用，留 `null` 洞没有先例（全仓 0 个）—— 必须真删 + 重映射。
 */
function compactObjs(objs, drop) {
  if (!drop.size) return objs;
  const map = new Map();
  const kept = [];
  for (let i = 0; i < objs.length; i += 1) {
    if (drop.has(i)) continue;
    map.set(i, kept.length);
    kept.push(objs[i]);
  }
  for (const o of kept) if (o) remapRefs(o, map);
  objs.length = 0;
  for (const o of kept) objs.push(o);
  return objs;
}

/**
 * 就地转换
 *
 * @param objs prefab 对象数组（原地改写，返回同一个数组）
 * @param opts.skip 节点名数组：保持裸 Label（调用方给理由）
 * @param opts.nestAsChild 节点名数组：节点上还有别的组件，文案改成它的子实例
 * @param opts.label 报错里用的标题
 * @returns `{ objs, converted: [{ name, index, mode, overrides }] }`
 */
function convertTextNodes(objs, opts = {}) {
  const t = textLabelTarget();
  // 幂等 + 自愈：先把历史遗留的坏 override 清掉（`value` 缺失 = 运行时会把属性设成 undefined）
  pruneBrokenOverrides(objs);
  const skip = new Set(opts.skip ?? []);
  const asChild = new Set(opts.nestAsChild ?? []);
  const where = opts.label ?? "prefab";
  if (objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null) < 1) {
    throw new Error(`${where}: 找不到无父根节点`);
  }

  // ── ① 找出要转换的节点，标出待删对象 ──
  const jobs = [];
  const drop = new Set();
  for (const node of objs) {
    if (!node || node.__type__ !== "cc.Node") continue;
    if (isTextInstance(objs, node)) continue;
    const comps = (node._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
    const label = comps.find((c) => c.__type__ === "cc.Label");
    if (!label) continue;
    if (skip.has(node._name)) continue;
    const extra = comps.filter((c) => c.__type__ !== "cc.Label" && c.__type__ !== "cc.UITransform");
    const mode = extra.length ? (asChild.has(node._name) ? "child" : null) : "node";
    if (!mode) {
      throw new Error(
        `${where}: 节点 ${node._name} 上还挂着 ${extra.map((c) => c.__type__).join(" / ")} —— ` +
          `实例占位节点不能带组件，把它写进 nestAsChild（文案改成子实例）或 skip`,
      );
    }
    const ui = comps.find((c) => c.__type__ === "cc.UITransform");
    drop.add(objs.indexOf(label));
    if (label.__prefab) drop.add(label.__prefab.__id__);
    if (mode === "node" && ui) {
      drop.add(objs.indexOf(ui));
      if (ui.__prefab) drop.add(ui.__prefab.__id__);
    }
    jobs.push({ node, label, ui, mode, srcIndex: objs.indexOf(node) });
  }
  if (!jobs.length) return { objs, converted: [] };

  // ── ② 读值（压缩之后就没了）──
  const CORE = new Set(["_string", "_fontSize", "_actualFontSize", "_lineHeight", "_color"]);
  const plan = jobs.map(({ node, label, ui, mode, srcIndex }) => {
    const pairs = [
      ["_string", label._string],
      ["_fontSize", label._fontSize],
      ["_actualFontSize", label._fontSize],
      ["_lineHeight", label._lineHeight],
      ["_color", label._color],
      ["_horizontalAlign", label._horizontalAlign],
      ["_verticalAlign", label._verticalAlign],
      ["_overflow", label._overflow],
      ["_enableWrapText", label._enableWrapText],
      ["_isBold", label._isBold],
      ["_isItalic", label._isItalic],
      ["_isUnderline", label._isUnderline],
      ["_spacingX", label._spacingX],
      ["_enableOutline", label._enableOutline],
      ["_outlineWidth", label._outlineWidth],
      ["_outlineColor", label._outlineColor],
      ["_enableShadow", label._enableShadow],
      ["_shadowColor", label._shadowColor],
      ["_shadowOffset", label._shadowOffset],
      ["_shadowBlur", label._shadowBlur],
    ].filter(([k, v]) => CORE.has(k) || !t.isDefault(k, v));
    const uiOverrides = [["_contentSize", ui?._contentSize ?? t.defaultSize]];
    if (ui && !t.same(ui._anchorPoint ?? t.defaultAnchor, t.defaultAnchor)) uiOverrides.push(["_anchorPoint", ui._anchorPoint]);
    // 子实例挂在原节点下，位置归 0（原来文案就在节点上，共享同一套变换）
    const lpos = mode === "child" ? { __type__: "cc.Vec3", x: 0, y: 0, z: 0 } : node._lpos;
    const nodeOverrides = [
      ["_name", node._name],
      ["_lpos", lpos],
    ];
    if (node._active === false) nodeOverrides.push(["_active", false]);
    return { node, label, ui, mode, srcIndex, name: node._name, labelOverrides: pairs, uiOverrides, nodeOverrides };
  });

  // ── ③ 别的组件指着这些 Label：改指节点 + 键名补 Node ──
  for (const item of plan) {
    redirectCompRefs(objs, objs.indexOf(item.label), objs.indexOf(item.node));
  }

  // ── ④ 压缩数组 + 重映射 ──
  for (const item of plan) {
    if (item.mode !== "node") {
      // 子实例模式：节点本身留着（还挂着 Button 等组件），只摘掉已删的 Label
      const labelIdx = objs.indexOf(item.label);
      if (Array.isArray(item.node._components)) item.node._components = item.node._components.filter((r) => r.__id__ !== labelIdx);
      continue;
    }
    const children = item.node._children;
    if (Array.isArray(children) && children.length) {
      throw new Error(`${where}: 文字节点 ${item.node._name} 带子节点，暂不支持直接换实例`);
    }
    delete item.node._components;
    delete item.node._children;
  }
  const map = new Map();
  const kept = [];
  for (let i = 0; i < objs.length; i += 1) {
    if (drop.has(i)) continue;
    map.set(i, kept.length);
    kept.push(objs[i]);
  }
  for (const o of kept) if (o) remapRefs(o, map);
  objs.length = 0;
  for (const o of kept) objs.push(o);

  // ── ⑤ 写实例：node 模式 = 原地变占位；child 模式 = 新挂一颗子占位 ──
  const add = (o) => {
    objs.push(o);
    return objs.length - 1;
  };
  // #1686：只认「根节点 `_prefab` 指向的那一份」—— 引擎 expandNestedPrefabInstanceNode 只读它
  // (`node.prefab.nestedPrefabInstanceRoots`)。旧判据「root 指向无父节点 + 没有 instance」对每个
  // 普通节点的 PrefabInfo 都成立、循环又没 break，于是落到**最后一个**（往往正是某个文字节点，
  // 转换后它自己变成实例的 info）→ 列表写错对象，整份 prefab 的嵌套实例运行时根本不展开。
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) throw new Error(`${where}: 找不到无父根节点`);
  const rootInfoIdx = objs[rootIdx]._prefab?.__id__;
  const rootInfo = rootInfoIdx == null ? null : objs[rootInfoIdx];
  if (!rootInfo || rootInfo.__type__ !== "cc.PrefabInfo") throw new Error(`${where}: 根节点没有 PrefabInfo`);
  if (rootInfo.root?.__id__ !== rootIdx) {
    throw new Error(`${where}: 根的 PrefabInfo.root 不指向根（${rootInfo.root?.__id__} != ${rootIdx}）`);
  }
  const newRootIdx = rootIdx;
  if (!Array.isArray(rootInfo.nestedPrefabInstanceRoots)) rootInfo.nestedPrefabInstanceRoots = [];

  const converted = [];
  for (const item of plan) {
    let stubIdx;
    let stubInfo;
    if (item.mode === "node") {
      stubIdx = objs.indexOf(item.node);
      stubInfo = objs[item.node._prefab.__id__];
    } else {
      stubIdx = add({ __type__: "cc.Node", _name: item.name, _objFlags: 0, _parent: { __id__: objs.indexOf(item.node) }, __editorExtras__: {} });
      const infoIdx = add({ __type__: "cc.PrefabInfo", root: { __id__: stubIdx }, asset: null, fileId: null, instance: null, targetOverrides: null });
      stubInfo = objs[infoIdx];
      objs[stubIdx]._prefab = { __id__: infoIdx };
      if (!Array.isArray(item.node._children)) item.node._children = [];
      item.node._children.unshift({ __id__: stubIdx });
    }
    const inst = add({
      __type__: "cc.PrefabInstance",
      fileId: randomFileId(),
      prefabRootNode: { __id__: newRootIdx },
      mountedChildren: [],
      mountedComponents: [],
      propertyOverrides: [],
      removedComponents: [],
    });
    stubInfo.asset = { __uuid__: t.asset, __expectedType__: "cc.Prefab" };
    stubInfo.fileId = t.rootFileId;
    stampInstance(stubInfo, inst);

    const written = [];
    const push = (localID, propPath, value) => {
      const ti = add({ __type__: "cc.TargetInfo", localID: [localID] });
      const oi = add({ __type__: "CCPropertyOverrideInfo", targetInfo: { __id__: ti }, propertyPath: propPath, value });
      objs[inst].propertyOverrides.push({ __id__: oi });
      written.push(propPath[0]);
    };
    for (const [k, v] of item.nodeOverrides) push(t.rootFileId, [k], v);
    for (const [k, v] of item.uiOverrides) push(t.compFiles.ui, [k], v);
    for (const [k, v] of item.labelOverrides) push(t.compFiles.label, [k], v);

    if (item.mode === "node") {
      // 占位节点只剩引用：`_name` 写一份供静态工具读（运行时真名走 override）
      const stub = objs[stubIdx];
      for (const k of Object.keys(stub)) {
        if (!["__type__", "_name", "_objFlags", "_parent", "_prefab", "__editorExtras__"].includes(k)) delete stub[k];
      }
      stub.__editorExtras__ = {};
    }
    rootInfo.nestedPrefabInstanceRoots.push({ __id__: stubIdx });
    converted.push({ name: item.name, index: stubIdx, srcIndex: item.srcIndex, mode: item.mode, overrides: written });
  }

  return { objs, converted };
}

/** 把 `instance` 挂到 PrefabInfo 上（写成函数是因为要保证字段顺序与编辑器一致） */
function stampInstance(info, instIdx) {
  info.instance = { __id__: instIdx };
}

/**
 * 清掉 `CCPropertyOverrideInfo.value` 缺失的条目
 *
 * 一种坏法特别隐蔽：`propertyPath` 在、`value` 没了 —— prefab 里看着像正常的 override，
 * 运行时却把 `_outlineWidth` 之类设成 `undefined`。起因是拿宿主的 `undefined`（旧 builder 没序列化
 * 该字段）去和本体默认值比较，判定「不同」于是写了一条空值 override。
 */
function pruneBrokenOverrides(objs) {
  const uuid = textLabelTarget().asset;
  const drop = new Set();
  for (const info of objs) {
    if (!info || info.__type__ !== "cc.PrefabInfo" || !info.instance) continue;
    if ((info.asset || {}).__uuid__ !== uuid) continue;
    const inst = objs[info.instance.__id__];
    const kept = [];
    for (const ref of inst.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      if (!ov || !("value" in ov) || ov.value === undefined) {
        drop.add(ref.__id__);
        if (ov && ov.targetInfo) drop.add(ov.targetInfo.__id__);
        continue;
      }
      kept.push(ref);
    }
    inst.propertyOverrides = kept;
  }
  if (drop.size) compactObjs(objs, drop);
  return drop.size;
}

module.exports = { convertTextNodes, pruneBrokenOverrides, compactObjs, TEXT_LABEL_REL, textLabelTarget };
