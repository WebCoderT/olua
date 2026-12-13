/**
 * 「节点是别的 prefab 的实例」的单测读法（#1795 收尾）
 *
 * 嵌套实例的**占位节点**只有 `__type__ / _name / _parent / _prefab`，没有 `_components` /
 * `_lpos` / `_contentSize` —— 几何与组件字段全在 `cc.PrefabInstance.propertyOverrides` 里。
 * 单测里若还用 `sizeOf(node)` / `compsOf(node)` 去读，换实例后一律拿不到东西。
 *
 * 这一份只做「把实例展开成可读值」，不做断言；每个守点自己写 check。
 * 与 `prefab-text-assert.cjs` 的 `flattenText()` 同一取向：单测读的是盘上 override，
 * 也就是运行时引擎展开后真正生效的那份值。
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "..", "..", "assets");

/** 节点指向的 PrefabInfo（没有 `_prefab` 或不是实例时返回 null） */
function infoOf(objs, nodeId) {
  const node = typeof nodeId === "number" ? objs[nodeId] : nodeId;
  if (!node || !node._prefab) return null;
  return objs[node._prefab.__id__] ?? null;
}

/** 是否嵌套 prefab 实例（区别于普通节点 / 挂载节点） */
function isInstance(objs, nodeId) {
  const info = infoOf(objs, nodeId);
  return !!(info && info.instance && objs[info.instance.__id__]);
}

/** 实例指向的 prefab 资源 uuid（`meta` 里的那个），用来核「引用的是哪一枚库件」 */
function assetUuid(objs, nodeId) {
  return infoOf(objs, nodeId)?.asset?.__uuid__ ?? null;
}

/** 某枚 lib 件 `.prefab.meta` 的 uuid（现读，不抄第二份） */
function libUuid(name) {
  const meta = path.join(ASSETS, "ui/prefabs/lib", `${name}.prefab.meta`);
  return JSON.parse(fs.readFileSync(meta, "utf8")).uuid;
}

/** `assetUuid === lib/<name>.prefab.meta.uuid` */
function isInstanceOf(objs, nodeId, name) {
  return isInstance(objs, nodeId) && assetUuid(objs, nodeId) === libUuid(name);
}

/** 唯一按钮 prefab（其余 9 枚档位按钮已删除，全部统一到 PrimaryButton） */
const TONE_BUTTON_NAMES = ["PrimaryButton"];
/** 实例指向的是否为按钮（统一 PrimaryButton） */
function isToneButtonInstance(objs, nodeId) {
  if (!isInstance(objs, nodeId)) return false;
  const uuid = assetUuid(objs, nodeId);
  return TONE_BUTTON_NAMES.some((name) => libUuid(name) === uuid);
}

/**
 * 读一条 override 的 value。
 *
 * @param pathKey 属性路径数组或字符串（多段用 `.` 连接），如 `["_contentSize"]` / `"fillColor"`
 * @param target  可选：`"node"` 按节点名、`"comp"` 按 `"节点名|组件类型"` 过滤目标
 */
function overrideValue(objs, nodeId, pathKey, target) {
  const info = infoOf(objs, nodeId);
  const inst = info?.instance && objs[info.instance.__id__];
  if (!inst) return undefined;
  const wanted = Array.isArray(pathKey) ? pathKey.join(".") : pathKey;
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = objs[ref.__id__];
    if (!ov) continue;
    const key = (ov.propertyPath ?? []).join(".");
    if (key !== wanted) continue;
    if (target) {
      const ti = ov.targetInfo && objs[ov.targetInfo.__id__];
      const localID = ti?.localID ?? [];
      // node 目标 = 一段、comp 目标 = 两段（节点 fileId + 组件 fileId）
      if (target === "node" && localID.length !== 1) continue;
      if (target === "comp" && localID.length < 2) continue;
    }
    return ov.value;
  }
  return undefined;
}

/** 实例的几何：`_contentSize` + `_lpos` 两条 override（没有就给 null 字段） */
function geometry(objs, nodeId) {
  const size = overrideValue(objs, nodeId, ["_contentSize"]);
  const pos = overrideValue(objs, nodeId, ["_lpos"]);
  return {
    width: size?.width ?? null,
    height: size?.height ?? null,
    x: pos?.x ?? null,
    y: pos?.y ?? null,
  };
}

/**
 * 把 prefab 里的**嵌套 lib 实例**展开成实体节点 + 组件（单测 / 审计专用）。
 *
 * `flattenText()` 只展开 `TextLabel` 实例；其它实例（SpriteSlot / RoundPlate /
 * GlassPanel / SpriteButton / Panel …）的 stub 仍没有 `_components` / `_lpos` /
 * `_children`，老单测里「按名找节点 → 读组件 / 摆位 / 逐段走子树」会全线崩。
 * 这里做运行时那件事：读目标 lib prefab 的本体，把 override 的值盖上去，stub 原地换成
 * 实体节点，组件追加到数组末尾（索引不变，所有 `byName` / `compOf` / `sizeOf` 照旧）。
 *
 * 与 `flattenText()` 串联用：`expandInstances(flattenText(src))`（文字实例先展开，
 * 剩下的实例再展开）。展开产物带 `__instanceOf`（目标 uuid），结构类断言可据此确认来源。
 *
 * ⚠️ 只用于单测 / 审计；展开后 stub 的 `_prefab` 没了，不能再拿它做实例结构断言
 * （要查结构就用原始数组 + `isInstance` / `isInstanceOf`）。
 */
function expandInstances(input) {
  const objs = typeof input === "string" ? JSON.parse(input) : input.slice();
  const libDir = path.join(ASSETS, "ui/prefabs/lib");
  const uuid2file = {};
  for (const f of fs.readdirSync(libDir)) {
    if (!f.endsWith(".prefab.meta")) continue;
    const meta = JSON.parse(fs.readFileSync(path.join(libDir, f), "utf8"));
    uuid2file[meta.uuid] = path.join(libDir, f.slice(0, -".meta".length));
  }
  // 非 lib 实例的 uuid → 文件（惰性全量扫 assets/ui，只有真遇到非 lib 实例名回落时才建）
  let uiUuid2file = null;
  const uiMap = () => {
    if (uiUuid2file) return uiUuid2file;
    uiUuid2file = {};
    const walk = (dir) => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) walk(p);
        else if (f.name.endsWith(".prefab.meta")) {
          const meta = JSON.parse(fs.readFileSync(p, "utf8"));
          uiUuid2file[meta.uuid] = p.slice(0, -".meta".length);
        }
      }
    };
    walk(path.join(ASSETS, "ui"));
    return uiUuid2file;
  };
  for (let i = 0; i < objs.length; i += 1) {
    const node = objs[i];
    if (!node || node.__type__ !== "cc.Node" || !node._prefab) continue;
    const info = objs[node._prefab.__id__];
    if (!info || !info.instance) continue;
    const uuid = (info.asset || {}).__uuid__;
    if (!uuid2file[uuid]) {
      // 非 lib 实例（如 DialogFrame 实例）不展开，但运行时名要对齐引擎语义：
      // 展开（实例化）后的节点名 = `_name` override ?? 目标 prefab 根名
      //（#1927：编辑器保存会清 stub 的 `_name` 字段，名字只活在 override 里）
      const instObj = objs[info.instance.__id__];
      let nameOv = null;
      for (const ref of instObj?.propertyOverrides ?? []) {
        const ovName = objs[ref.__id__];
        if (ovName?.propertyPath?.[0] === "_name" && typeof ovName.value === "string") nameOv = ovName.value;
      }
      if (!nameOv && !node._name) {
        const targetFile = uiMap()[uuid];
        if (targetFile) {
          const target = JSON.parse(fs.readFileSync(targetFile, "utf8"));
          const rootNode = target.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
          if (rootNode?._name) node._name = rootNode._name;
        }
      }
      if (nameOv) node._name = nameOv;
      continue;
    }
    const target = JSON.parse(fs.readFileSync(uuid2file[uuid], "utf8"));
    const rootIdx = target.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const rootNode = target[rootIdx];
    const inst = objs[info.instance.__id__];
    /**
     * 只收「目标 = 实例根（根节点或根上的组件）」的覆盖
     *
     * `propertyPath` 不带目标身份，一个实例里可以对同一路径写多条（输入框：根 / 底板 /
     * 编辑区 / 两枚 label 全是 `_contentSize`）。旧写法只按路径归档 → 后一条顶掉前一条，
     * 展开出来的根尺寸变成**内部节点**的尺寸，读起来不报错但值是错的。
     */
    const rootFileIds = new Set();
    const rootInfo = rootNode._prefab && target[rootNode._prefab.__id__];
    if (rootInfo?.fileId) rootFileIds.add(rootInfo.fileId);
    for (const r of rootNode._components ?? []) {
      const c = target[r.__id__];
      const ci = c?.__prefab && target[c.__prefab.__id__];
      if (ci?.fileId) rootFileIds.add(ci.fileId);
    }
    const ovMap = new Map();
    for (const ref of inst?.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      if (!ov) continue;
      const ti = ov.targetInfo && objs[ov.targetInfo.__id__];
      const localID = ti?.localID ?? [];
      if (localID.length && !rootFileIds.has(localID[0])) continue; // 内部节点 / 组件的覆盖不归根
      ovMap.set(JSON.stringify(ov.propertyPath), ov.value);
    }
    const ov = (k, fallback) => (ovMap.has(JSON.stringify([k])) ? ovMap.get(JSON.stringify([k])) : fallback);

    const compIds = [];
    for (const r of rootNode._components ?? []) {
      const c = target[r.__id__];
      if (!c) continue;
      const copy = JSON.parse(JSON.stringify(c));
      for (const key of Object.keys(copy)) {
        if (ovMap.has(JSON.stringify([key]))) copy[key] = ovMap.get(JSON.stringify([key]));
      }
      copy.node = { __id__: i };
      copy.__prefab = null;
      // 标记「这是展开出来的运行时组件，不是盘上真实组件」：结构类守点据此排除，
      // 否则 CompPrefabInfo 数 == 组件数 会被这些运行时才挂上的组件顶虚高。
      copy.__instanceOf = uuid;
      compIds.push({ __id__: objs.push(copy) - 1 });
    }
    const kids = [];
    for (const ref of inst?.mountedChildren ?? []) {
      const mc = objs[ref.__id__];
      for (const r of mc?.nodes ?? []) kids.push({ __id__: r.__id__ });
    }
    objs[i] = {
      __type__: "cc.Node",
      // 运行时名 = `_name` override（#1927：编辑器保存会清 stub 的 `_name` 字段，
      // 名字只活在 override 里 —— 展开视图必须跟运行时一致，按名查找才找得到）
      _name: ov("_name", node._name),
      _objFlags: 0,
      _parent: node._parent,
      _children: kids,
      _active: ov("_active", rootNode._active),
      _components: compIds,
      _lpos: ov("_lpos", rootNode._lpos),
      _lrot: ov("_lrot", rootNode._lrot),
      _lscale: ov("_lscale", rootNode._lscale),
      _layer: ov("_layer", rootNode._layer),
      _euler: ov("_euler", rootNode._euler),
      _id: "",
      __instanceOf: uuid,
    };
  }
  return objs;
}

module.exports = {
  infoOf,
  isInstance,
  assetUuid,
  libUuid,
  isInstanceOf,
  isToneButtonInstance,
  overrideValue,
  geometry,
  expandInstances,
};
