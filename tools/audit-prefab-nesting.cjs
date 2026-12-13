#!/usr/bin/env node
/**
 * 守点（#1686）：prefab 的嵌套实例登记是否落在「引擎会读的那一份」上
 *
 * 引擎展开嵌套 prefab 只有一条路（`cocos/scene-graph/prefab/utils.ts`）：
 *
 *     expandNestedPrefabInstanceNode(node)  // node = prefab.data，即根节点
 *       → node.prefab.nestedPrefabInstanceRoots.forEach(expandPrefabInstanceNode)
 *
 * `node.prefab` 就是**根节点 `_prefab` 指向的那份 PrefabInfo**。列表写到别的 PrefabInfo 上，
 * 引擎当「这份 prefab 没有嵌套实例」，`instantiate()` 之后占位节点只剩 `_name/_parent/_prefab`：
 * `getComponent(Label)` 全是 null —— HUD 文字整片消失、`MessageLog.render()` 直接抛异常打断
 * `Game.start`（#1686 的现网表现）。
 *
 * 为什么单测没抓到：断言写的是 `some(o => o.nestedPrefabInstanceRoots.length === n)`，
 * 「**某一份**有」就过 —— 恰好放过了写错位置这一种。#1676 的迁移脚本正是这样把 12 份写坏的。
 *
 * 三条判据：
 *   1. 根节点必须有 `_prefab`，且它指向的 PrefabInfo 的 `root` 要指回根节点；
 *   2. 根那份的 `nestedPrefabInstanceRoots` 必须**恰好**等于文件里的**全部**占位节点
 *      （不多不少；挂载到别人实例里的见第 5 条 —— 它们**也要**登记，编辑器就是这样存的）；
 *   3. 其它 PrefabInfo 不许带非空 `nestedPrefabInstanceRoots`（那是子 prefab 自己的事）；
 *   4. 占位节点不许带 `_children` / `_components`（带了说明它已经被展开成复制节点，
 *      不再是引用 —— 编辑器里改子 prefab 也不会同步过来）；
 *   5. `mountedChildren` 里的节点（#1793：挂在实例里的子 prefab）必须
 *      ① 是嵌套实例的占位节点、② `_parent` 是宿主实例**或其子树内的节点**
 *      （编辑器展开 `ScrollArea` 后会把挂载点塞进 `ScrollAreaContent`，不再直接挂实例根）、
 *      ③ 宿主的 `targetInfo.localID` 是 1~2 段（1 = 实例根；2 = 实例内部的节点）、
 *      ④ **也登记在根**（#1795：Cocos 3.8.7 保存含挂载子节点的 prefab 时就是这个形态，
 *      生成器必须同构，否则用户每存一次盘就多一批无意义 diff）。
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "client", "assets");
/** 素材树不入库，也不该被审 */
const SKIP = [path.join(ASSETS, "resources")];

const errors = [];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (SKIP.some((p) => full === p || full.startsWith(`${p}${path.sep}`))) continue;
    if (ent.isDirectory()) walk(full, out);
    else if (ent.name.endsWith(".prefab")) out.push(full);
  }
  return out;
}

let withInstances = 0;

for (const file of walk(ASSETS)) {
  const rel = path.relative(ASSETS, file);
  let objs;
  try {
    objs = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    errors.push(`${rel}: 不是合法 JSON（${e.message}）`);
    continue;
  }

  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) {
    errors.push(`${rel}: 找不到无父根节点`);
    continue;
  }

  // 本文件里的全部占位节点（自己的 PrefabInfo 带 instance）
  const stubs = [];
  objs.forEach((o, i) => {
    if (!o || o.__type__ !== "cc.Node") return;
    const pid = o._prefab?.__id__;
    if (pid == null) return;
    if (!objs[pid]?.instance) return;
    stubs.push(i);
    for (const key of ["_children", "_components"]) {
      if (key in o) errors.push(`${rel}: 占位节点 #${i}(${o._name}) 带了 "${key}" —— 它已经被展开成复制节点了`);
    }
  });
  if (!stubs.length) continue;
  withInstances += 1;

  const infoIdx = objs[rootIdx]._prefab?.__id__;
  const rootInfo = infoIdx == null ? null : objs[infoIdx];
  if (!rootInfo) {
    errors.push(`${rel}: 根节点没有 PrefabInfo —— 嵌套实例无处登记`);
    continue;
  }
  if (rootInfo.root?.__id__ !== rootIdx) {
    errors.push(`${rel}: 根 PrefabInfo 的 root 指向 #${rootInfo.root?.__id__}，不是根节点 #${rootIdx}`);
  }
  if (rootInfo.instance) {
    errors.push(`${rel}: 根 PrefabInfo 自己带了 instance —— 根不该是某个实例的占位节点`);
  }

  const registered = (rootInfo.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__);

  // #1793 → #1795：挂在别人实例里的子节点（`cc.PrefabInstance.mountedChildren`）**照样**
  // 登记在根 —— 编辑器的产物就是这样（实测用户手动保存后根表多出 7 项），引擎侧都按
  // 「已展开实例」处理。生成器与编辑器必须同构，判据只核 `_parent` / `localID` / 是否实例。
  const mountedAt = new Map();
  /** PrefabInstance 下标 → 它的占用节点（`prefabRootNode` 指向的是**本文件根**，不是实例自己） */
  const ownerOf = new Map();
  objs.forEach((o) => {
    const id = o?._prefab?.__id__;
    if (!o || o.__type__ !== "cc.Node" || id == null) return;
    const inst = objs[id]?.instance?.__id__;
    if (inst != null) ownerOf.set(inst, objs.indexOf(o));
  });
  objs.forEach((o, i) => {
    if (!o || o.__type__ !== "cc.PrefabInstance") return;
    const host = ownerOf.get(i);
    for (const info of o.mountedChildren ?? []) {
      const entry = objs[info?.__id__];
      if (!entry) continue;
      const target = objs[entry.targetInfo?.__id__];
      // #1795：一段 = 挂到实例根；两段 = 挂到实例内部的某个节点（`ScrollArea` 的内容容器）。
      // 三段以上没有用例，出现了就是路径写错了。
      if (!target || !Array.isArray(target.localID) || target.localID.length < 1 || target.localID.length > 2) {
        errors.push(`${rel}: 实例 #${i} 的 mountedChildren 的 targetInfo.localID 段数不对（1 = 实例根，2 = 实例内节点）`);
      }
      for (const ref of entry.nodes ?? []) {
        const id = ref?.__id__;
        if (!objs[id] || objs[id].__type__ !== "cc.Node") {
          errors.push(`${rel}: 实例 #${i} 的 mountedChildren 里 #${id} 不是 cc.Node`);
          continue;
        }
        mountedAt.set(id, host);
        if (!stubs.includes(id)) {
          errors.push(`${rel}: 挂载节点 #${id}(${objs[id]._name}) 不是嵌套实例 —— mountedChildren 只登记子 prefab 的占位节点`);
        }
        // 编辑器保存后挂载点可能是实例根，也可能是它展开出来的子节点（如 ScrollAreaContent）。
        // 只要沿 _parent 链能回到宿主实例，就仍在正确子树里；挂到别处才报错。
        let parentId = objs[id]._parent?.__id__;
        const seenParents = new Set();
        let withinHost = false;
        while (parentId != null && !seenParents.has(parentId)) {
          if (parentId === host) {
            withinHost = true;
            break;
          }
          seenParents.add(parentId);
          parentId = objs[parentId]?._parent?.__id__;
        }
        if (!withinHost) {
          errors.push(`${rel}: 挂载节点 #${id}(${objs[id]._name}) 的 _parent 不在宿主实例 #${host} 子树内 —— 展开时会被挂到别处`);
        }
      }
    }
  });

  const missing = stubs.filter((id) => !registered.includes(id));
  const extra = registered.filter((id) => !stubs.includes(id));
  if (missing.length) {
    errors.push(
      `${rel}: 根 PrefabInfo 少登记了 ${missing.length} 枚占位节点（#${missing.join(", #")}）—— ` +
        `引擎读不到，这些实例在运行时根本不展开`,
    );
  }
  if (extra.length) {
    errors.push(`${rel}: 根 PrefabInfo 多登记了 #${extra.join(", #")}（不是本文件里的顶层占位节点）`);
  }

  objs.forEach((o, i) => {
    if (!o || o.__type__ !== "cc.PrefabInfo" || i === infoIdx) return;
    const v = o.nestedPrefabInstanceRoots;
    if (Array.isArray(v) && v.length) {
      errors.push(
        `${rel}: PrefabInfo #${i} 带了 ${v.length} 项 nestedPrefabInstanceRoots —— ` +
          `只有根那份会被引擎读到，写在这里 = 白写（#1686 的错位形态）`,
      );
    }
  });
}

if (errors.length) {
  for (const e of errors) console.error(`  ✗ ${e}`);
  console.error(`\n[audit-prefab-nesting] ${errors.length} 处问题（${withInstances} 份 prefab 含嵌套实例）`);
  process.exit(1);
}
console.log(`[audit-prefab-nesting] ${withInstances} 份含嵌套实例的 prefab 登记位置全部正确`);
