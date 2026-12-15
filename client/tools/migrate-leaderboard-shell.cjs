#!/usr/bin/env node
/**
 * 给 LeaderboardFrame.prefab 补一枚真的 DialogFrame 实例（#2202 统一内嵌壳）
 *
 * 其它标准弹窗本体 prefab 都自带 DialogFrame，只有排行榜当初把 DialogFrame 留在
 * BaseDialog.openFrame 的运行时外壳里。运行时外壳统一换成空宿主后，这里把那枚壳
 * 烘进本体 prefab：编辑器打开即完整弹窗，运行时走同一条 bindNestedShell。
 *
 * 幂等：已有 DialogFrame 实例就直接退出。
 */
const fs = require("fs");
const path = require("path");
const { appendPrefabInstance, shellOverrides } = require("./lib/prefab-builder.cjs");

const REL = "assets/ui/prefabs/dialogs/LeaderboardFrame.prefab";
const FRAME_REL = "ui/prefabs/dialogs/DialogFrame.prefab";
const FRAME_UUID = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../assets/ui/prefabs/dialogs/DialogFrame.prefab.meta"))).uuid;

const file = path.resolve(__dirname, "../", REL);
const objs = JSON.parse(fs.readFileSync(file, "utf8"));
if (objs.some((o) => o && o.__type__ === "cc.PrefabInfo" && o.asset && o.asset.__uuid__ === FRAME_UUID)) {
  console.log("LeaderboardFrame.prefab 已内嵌 DialogFrame，跳过");
  process.exit(0);
}

const rootId = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
if (rootId < 0) throw new Error("LeaderboardFrame.prefab 找不到根节点");

const fake = {
  objs,
  name: "LeaderboardFrame",
  nestedRoots: [],
  add(obj) {
    objs.push(obj);
    return objs.length - 1;
  },
};
const stub = appendPrefabInstance(fake, rootId, {
  rel: FRAME_REL,
  name: "dialog_frame",
  index: 0,
  overrides: shellOverrides(600, 460, "排 行 榜"),
});

const rootPrefabInfo = objs[objs[rootId]._prefab.__id__];
const roots = new Set((rootPrefabInfo.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));
roots.add(stub);
rootPrefabInfo.nestedPrefabInstanceRoots = [...roots].sort((a, b) => a - b).map((id) => ({ __id__: id }));

fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
console.log("LeaderboardFrame.prefab 已补内嵌 DialogFrame（600×460，标题「排 行 榜」）");
