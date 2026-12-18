#!/usr/bin/env node
/**
 * 列表空态 prefab 化的逻辑守点（#2213 收尾）
 *
 * 只校验源码行为与 prefab 结构接线，不读 meta / 外观素材：
 * 两枚空态灰字烘进本体 prefab（与内容容器同级，不会被 clearChildren 清掉），
 * 组件只写 string / 切 active；dialog-kit 不再有 createListEmpty 运行时拼 UI。
 */
const fs = require("node:fs");
const path = require("node:path");
const { scriptType } = require("./lib/prefab-builder.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8").replace(/\r\n/g, "\n");
/** 剥注释：历史说明里提到旧写法不算命中 */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

/** prefab 实例节点的 propertyOverrides（用于验 active / string / size 烘值） */
function overridesOf(prefab, nodeId) {
  const stub = prefab[nodeId];
  const info = stub && stub._prefab && prefab[stub._prefab.__id__];
  const instance = info && info.instance && prefab[info.instance.__id__];
  if (!instance || !Array.isArray(instance.propertyOverrides)) return [];
  return instance.propertyOverrides
    .map((r) => prefab[r.__id__])
    .filter((o) => o && Array.isArray(o.propertyPath))
    .map((o) => ({ path: o.propertyPath.join("."), value: o.value }));
}

try {
  const kit = code(read("assets/ui/components/dialogs/dialog-kit.ts"));
  const boardDialog = code(read("assets/ui/components/dialogs/LeaderboardDialog.ts"));
  const boardFrame = code(read("assets/ui/components/dialogs/LeaderboardFrame.ts"));
  const partyDialog = code(read("assets/ui/components/dialogs/PartyDialog.ts"));
  const partyBody = code(read("assets/ui/components/dialogs/PartyBody.ts"));
  const generator = read("tools/gen-list-empty-prefab.cjs");

  // 1. 共享工厂的运行时拼 UI 已删除
  check(!/createListEmpty|ListEmptyStyle/.test(kit), "dialog-kit 不再导出 createListEmpty / ListEmptyStyle");
  check(!/UiHelper\.createLabel/.test(kit), "dialog-kit 不再运行时造 Label");
  check(!/createListEmpty/.test(boardDialog) && !/createListEmpty/.test(partyDialog), "两个调用方都移除 createListEmpty 引用");
  check(!/createEmpty\s*\(/.test(partyDialog) && !/emptyStyle/.test(partyDialog), "PartyDialog 旧空态私有工厂已删除");
  check(!/createLabel\(|addChild\(this\.setEmpty|addChild\(this\.createEmpty/.test(boardDialog + partyDialog), "空态不再 addChild 手拼节点");

  // 2. 组件只写 string / 切 active，且缺件纳入 isComplete
  for (const [name, src] of [["LeaderboardFrame", boardFrame], ["PartyBody", partyBody]]) {
    check(/@property\(\{ type: Node \}\)\s*public emptyNode: Node \| null = null/.test(src), `${name} 声明 emptyNode @property`);
    check(/public get emptyLabel\(\): Label \| null/.test(src), `${name} 现取 Label 组件（不把 Node 当 Label）`);
    check(/public setEmpty\(text: string, visible: boolean\)/.test(src), `${name} 只有 setEmpty 数据接口`);
    check(/this\.emptyNode\.active = visible/.test(src) && /this\.emptyLabel\.string = text/.test(src), `${name} 只切 active / 写 string`);
    check(!/setContentSize\(|fontSize\s*=|\.color\s*=/.test(src.split("setEmpty")[1] ?? ""), `${name}.setEmpty 无静态样式写入`);
    check(/isComplete\(\): boolean \{[\s\S]{0,320}this\.emptyNode[\s\S]{0,120}this\.emptyLabel/.test(src), `${name}.isComplete 覆盖空态引用`);
  }
  check(/this\.frame\?\.setEmpty\(text, true\)/.test(boardDialog) && /this\.frame\?\.setEmpty\("", false\)/.test(boardDialog), "LeaderboardDialog 按数据切空态显隐");
  check(/view\.setEmpty\("", false\)/.test(partyDialog) && /this\.view\?\.setEmpty\(texts\./.test(partyDialog), "PartyDialog 三页签共用同一枚空态");

  // 3. prefab 结构：空态节点挂在视口下（与 content 同级），引用接线正确
  const specs = [
    {
      rel: "assets/ui/prefabs/dialogs/LeaderboardFrame.prefab",
      comp: "ui/components/dialogs/LeaderboardFrame.ts.meta",
      viewport: "list_slot",
      content: "leaderboard_list_content",
      name: "leaderboard_empty",
    },
    {
      rel: "assets/ui/prefabs/dialogs/PartyDialog.prefab",
      comp: "ui/components/dialogs/PartyBody.ts.meta",
      viewport: "party_member_list",
      content: "party_member_list_content",
      name: "party_empty",
    },
  ];
  for (const s of specs) {
    const prefab = JSON.parse(read(s.rel));
    const id = prefab.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === s.name);
    check(id >= 0, `${s.name} 烘进 ${path.basename(s.rel)}`);
    if (id < 0) continue;

    const parent = prefab[id]._parent && prefab[id]._parent.__id__;
    const parentNode = parent != null ? prefab[parent] : null;
    check(parentNode && parentNode._name === s.viewport, `${s.name} 挂在视口 ${s.viewport} 下`);
    const contentId = prefab.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === s.content);
    check(contentId >= 0 && parent !== contentId, `${s.name} 与内容容器同级，clearChildren 不会销毁它`);

    const ov = overridesOf(prefab, id);
    check(ov.some((o) => o.path === "_active" && o.value === false), `${s.name} 首帧隐藏`);
    check(ov.some((o) => o.path === "_string" && typeof o.value === "string" && o.value.length > 0), `${s.name} 烘了示例文案`);
    check(ov.some((o) => o.path === "_contentSize" && o.value.width > 0 && o.value.height > 0), `${s.name} 几何烘在 prefab`);

    const type = scriptType(s.comp);
    const component = prefab.find((o) => o && o.__type__ === type);
    check(!!component && component.emptyNode && component.emptyNode.__id__ === id, `${s.comp} 的 emptyNode 指向 ${s.name}`);

    let dangling = 0;
    const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < prefab.length;
    prefab.forEach((o) => {
      if (!o) return;
      for (const k of Object.keys(o)) {
        if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) dangling += 1;
      }
      for (const k of ["_children", "_components"]) {
        (o[k] ?? []).forEach((r) => { if (!valid(r)) dangling += 1; });
      }
    });
    check(dangling === 0, `${path.basename(s.rel)} 0 dangling 引用`);
  }

  check(/leaderboard_empty/.test(generator) && /party_empty/.test(generator), "生成器登记两枚空态节点");

  if (failures === 0) {
    console.log("PASS：列表空态 prefab 化逻辑守点（工厂清理 / 数据接口 / prefab 接线 / 0 dangling）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
