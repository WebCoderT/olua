#!/usr/bin/env node
/**
 * 全量 prefab override 静默失效守点（#1929，#1927 判据推广到全仓）
 *
 * ## 背景
 *
 * #1925/#1927 实锤：打进「实例里的嵌套实例」的 override，localID 逐段下标错一个对象
 * 就**整条静默跳过**——单测绿、编辑器绿、运行时才露出兜底文案。#1927 只修了
 * BottomBar / MapTeleportDialog 两个家族，本守点把同一套判据铺到**全部 prefab + scene**。
 *
 * ## 语义（对齐引擎 applyPropertyOverrides / applyMountedChildren）
 *
 * 一条 override 的 `targetInfo.localID` 是对「**该实例目标资产的展开表**」逐段下标：
 *
 * - 表的键 = 目标资产内**每个节点**的 PrefabInfo.fileId、**每个组件**的 compPrefab fileId；
 * - 目标资产里的**嵌套实例占位**按它的 `PrefabInstance.fileId` 开子图，子图 = 嵌套资产自己的展开表；
 * - 占位节点自身同时以「资产根 fileId」登记（= 目标根节点，改 `_lpos` / `_name` 走这里）；
 * - 实体的属性只有一份：节点属性（`_lpos` / `_name` / `_active` …）在节点上，
 *   组件属性（`_string` / 脚本 `@property`）在组件上——下标到节点却写组件属性 = #1925/#1927 的错法；
 * - 每段都必须命中，停在子图上 / 多走一段 / 缺键，整条静默跳过。
 *
 * ## 查什么
 *
 * 1. **缺键 / 停在子图 / 多走一段** —— 孤儿 override，运行时整条忽略；
 * 2. **打到节点上的组件属性**（不以 `_` 开头的脚本属性）—— #1927 错法形态；
 * 3. **组件上没有的属性键** —— 目标改版式后 override 陈旧（引擎只是赋值不报错，照样静默）；
 * 4. mountedChildren 的 TargetInfo 同一套下标，目标必须是节点。
 *
 * 用法：node tools/audit-prefab-overrides.cjs
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "..", "client", "assets");

/** 节点白名单属性：override 打到节点上时只许这些（其余视为组件属性错打到节点） */
const NODE_PROPS = new Set([
  "_name", "_active", "_children", "_components", "_prefab", "_lpos", "_lrot",
  "_lscale", "_layer", "_euler", "_mobility", "_contentSize", "_anchorPoint",
  "_id", "_objFlags", "__editorExtras__", "_sceneGetter", "_parent",
]);

/** uuid → 资产相对路径（.prefab） */
const uuid2rel = {};
/** 脚本 uuid → ts 相对路径（脚本组件的 @property 校验用） */
const script2ts = {};
function indexPrefabs(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) indexPrefabs(p);
    else if (e.name.endsWith(".prefab.meta")) {
      const meta = JSON.parse(fs.readFileSync(p, "utf8"));
      uuid2rel[meta.uuid] = path.relative(ASSETS, p.slice(0, -".meta".length));
    } else if (e.name.endsWith(".ts.meta")) {
      const meta = JSON.parse(fs.readFileSync(p, "utf8"));
      // prefab 里脚本组件的 `__type__` 是压缩 uuid（引擎 compressUuid：前 5 位十六进制原样，
      // 其余 27 位 hex 按 3 hex→2 base64 压成 18 位），必须压完再当键
      script2ts[compressUuid(meta.uuid)] = path.relative(ASSETS, p.slice(0, -".meta".length));
    }
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** 引擎 compressUuid 的等价实现（对照 lib/Panel.prefab 的脚本组件 `__type__` 校准过） */
function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i + 3 <= hex.length; i += 3) {
    out += B64[Number.parseInt(hex.slice(i, i + 3), 16) >> 6] + B64[Number.parseInt(hex.slice(i, i + 3), 16) & 63];
  }
  return out;
}

const tsCache = new Map();
function tsSource(rel) {
  if (!tsCache.has(rel)) tsCache.set(rel, fs.readFileSync(path.join(ASSETS, rel), "utf8"));
  return tsCache.get(rel);
}

/** 脚本组件上这条属性真的存在吗（序列化省略默认值，必须看 TS 源码） */
function scriptDeclaresProp(type, prop) {
  const rel = script2ts[type];
  if (!rel) return true; // 脚本不在 assets（内置/未知）→ 不判死
  return new RegExp(`(^|[^\\w$])${prop.replace(/\$/g, "\\$")}([^\\w$]|$)`).test(tsSource(rel));
}

const prefabCache = new Map();
function loadPrefab(rel) {
  if (!prefabCache.has(rel)) {
    prefabCache.set(rel, JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8")));
  }
  return prefabCache.get(rel);
}

/**
 * 目标资产的展开表：键 = 资产内 fileId，值 = 实体（node/comp）或子图（嵌套实例占位）
 *
 * `__kind` 标记实体，区分「还能继续下标的子图」和「到此为止的对象」。
 */
function flattenTarget(rel, seen = new Set()) {
  if (seen.has(rel)) return { __cycle: rel };
  seen.add(rel);
  const objs = loadPrefab(rel);
  const map = {};
  for (const o of objs) {
    if (!o) continue;
    if (o.__type__ === "cc.Node") {
      const info = o._prefab && objs[o._prefab.__id__];
      if (info?.fileId) map[info.fileId] = { kind: "node", name: o._name, rel };
      // 嵌套实例占位：按 PrefabInstance.fileId 开子图，子图 = 嵌套资产的展开表
      if (info?.instance) {
        const inst = objs[info.instance.__id__];
        const assetUuid = info.asset?.__uuid__;
        const sub = assetUuid && uuid2rel[assetUuid] ? flattenTarget(uuid2rel[assetUuid], new Set(seen)) : null;
        if (inst?.fileId && sub) map[inst.fileId] = sub;
      }
    } else if (o.node && o.__prefab) {
      // 组件：compPrefab fileId
      const cinfo = objs[o.__prefab.__id__];
      if (cinfo?.fileId) map[cinfo.fileId] = { kind: "comp", type: o.__type__, rel, obj: o };
    }
  }
  return map;
}

/** 逐段下标；返回 { ok, kind, ... } 或 { ok: false, reason, depth } */
function resolve(map, localID) {
  let cur = map;
  for (let d = 0; d < localID.length; d += 1) {
    const seg = localID[d];
    if (cur.kind || cur.__cycle) return { ok: false, reason: "dead-end", depth: d };
    if (!(seg in cur)) return { ok: false, reason: "missing-key", depth: d };
    cur = cur[seg];
  }
  if (!cur.kind) return { ok: false, reason: "is-map", depth: localID.length };
  return { ok: true, ...cur };
}

/** 扫一个已解析的对象数组（单测直接喂改过的 JSON 用） */
function scanObjs(objs) {
  const problems = [];
  const add = (sev, what, detail) => problems.push({ sev, what, detail });

  for (let i = 0; i < objs.length; i += 1) {
    const inst = objs[i];
    if (!inst || inst.__type__ !== "cc.PrefabInstance") continue;
    // 占位节点 = PrefabInfo.instance 指向本实例的那个节点
    let hostName = `#${i}`;
    let targetRel = null;
    let hasPlaceholder = false;
    for (const o of objs) {
      if (!o || o.__type__ !== "cc.Node" || !o._prefab) continue;
      const info = objs[o._prefab.__id__];
      if (info?.instance?.__id__ === i) {
        hasPlaceholder = true;
        hostName = o._name || hostName;
        targetRel = info.asset?.__uuid__ ? uuid2rel[info.asset.__uuid__] : null;
        break;
      }
    }
    if (!hasPlaceholder) {
      add("error", "悬挂的 PrefabInstance", `#${i}（fileId ${inst.fileId}）没有任何占位节点引用，引擎永远不展开它`);
      continue;
    }
    if (!targetRel) {
      add("error", "目标资产缺失", `实例 ${hostName} 引用的 prefab uuid 不在 assets 里`);
      continue;
    }
    const map = flattenTarget(targetRel);

    for (const ref of inst.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      if (!ov) continue;
      const ti = ov.targetInfo && objs[ov.targetInfo.__id__];
      const localID = (ti && ti.localID) || [];
      const prop = (ov.propertyPath ?? []).join(".");
      const head = ov.propertyPath?.[0] ?? "";
      const r = resolve(map, localID);
      if (!r.ok) {
        add("error", `override 静默失效（${r.reason}）`,
          `${hostName} → ${prop} localID=[${localID.join(", ")}] 走到第 ${r.depth} 段落空（目标 ${targetRel}）`);
        continue;
      }
      if (r.kind === "node") {
        if (!NODE_PROPS.has(head)) {
          // 节点只有 _lpos/_name/_active 这类自身属性；_string / 脚本属性都要打组件 fileId
          //（#1925/#1927 错法：整条静默跳过）
          add("error", "属性打到了节点上",
            `${hostName} → ${prop} 落在节点（目标 ${targetRel} 的「${r.name}」）——节点只有 _lpos/_name/_active 等，文字/脚本属性要打组件 fileId（#1927）`);
        }
      } else if (r.kind === "comp") {
        if (head in r.obj) continue;
        if (r.type.startsWith("cc.")) continue; // 引擎组件序列化同样省略默认值，无法核，不判死
        if (!scriptDeclaresProp(r.type, head)) {
          add("error", "组件上没有这个属性",
            `${hostName} → ${prop} 在 ${targetRel} 的 ${r.type} 上不存在且 TS 源码也没声明（目标改版式后 override 陈旧？）`);
        }
      }
    }

    // 挂载目标：必须是节点
    for (const ref of inst.mountedChildren ?? []) {
      const mc = objs[ref.__id__];
      if (!mc) continue;
      const mcti = mc.targetInfo && objs[mc.targetInfo.__id__];
      const localID = (mcti && mcti.localID) || [];
      const r = resolve(map, localID);
      if (!r.ok) {
        add("error", `mountedChildren 目标失效（${r.reason}）`,
          `${hostName} 挂载点 localID=[${localID.join(", ")}] 走到第 ${r.depth} 段落空（目标 ${targetRel}）`);
      } else if (r.kind !== "node") {
        add("error", "mountedChildren 目标不是节点",
          `${hostName} 挂载点 localID=[${localID.join(", ")}] 落在组件 ${r.type} 上（目标 ${targetRel}）`);
      }
    }
  }
  return problems;
}

function scanFile(file, rel) {
  return { problems: scanObjs(JSON.parse(fs.readFileSync(file, "utf8"))), rel };
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".prefab") || e.name.endsWith(".scene")) out.push(p);
  }
  return out;
}

if (require.main === module) {
  indexPrefabs(ASSETS);
  const files = walk(ASSETS).sort();
  const bad = [];
  let scanned = 0;
  for (const f of files) {
    const { problems, rel } = scanFile(f, path.relative(ASSETS, f));
    scanned += 1;
    if (problems.length) bad.push({ rel, problems });
  }

  const errors = bad.flatMap((b) => b.problems.filter((p) => p.sev === "error").map((p) => `[${b.rel}] ${p.what}: ${p.detail}`));
  const warns = bad.flatMap((b) => b.problems.filter((p) => p.sev === "warn").map((p) => `[${b.rel}] ${p.what}: ${p.detail}`));

  for (const e of errors) console.log(`✗ ${e}`);
  for (const w of warns) console.log(`? ${w}`);
  console.log(`\n扫描 ${scanned} 份 prefab/scene：error ${errors.length}，warn ${warns.length}`);
  if (errors.length) {
    console.log("静默失效的 override 运行时整条跳过 —— 必须修");
    process.exit(1);
  }
}

module.exports = { flattenTarget, resolve, scanObjs, indexPrefabs, uuid2rel, script2ts, NODE_PROPS };
