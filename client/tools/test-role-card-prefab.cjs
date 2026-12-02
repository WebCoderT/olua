#!/usr/bin/env node
/**
 * 角色卡 prefab 化单测（role_cell 运行时拼装 → dialogs/RoleCard.prefab 的守点）
 *
 * 背景：角色卡（选角页滚动网格单元格）此前在 RoleSelector.ts 里 `new Node` + Graphics
 * 两态重画 + 逐枚 UiHelper.createLabel 拼装；现在壳 / 底板两态 / 信息区 / 角标 / 删除按钮
 * 全部烘进 `ui/prefabs/dialogs/RoleCard.prefab`（gen-role-card-prefab.cjs 生成，Web UI 库式
 * 封装：prefab 是壳，RoleCard.ts 是数据接口，RoleSelector 只实例化喂数据）。
 * 这条链路哪里断了都表现为「卡片空白 / 两态不切 / 管理模式删不了角色」，结构要盯死。
 *
 * 盯的不变量（只校验结构与字段名，**不锁**颜色 / 字号 / 位置精确值：外观归 prefab，编辑器里随便改）：
 * · RoleCard.prefab：根挂 RoleCard 组件，九个引用字段全部指向真节点；
 *   组件字段 ↔ RoleCard.ts 的 @property 一一对应（prefab 序列化与 TS 各一份，两边会漂）；
 *   子件齐全（两态底板 + 亮带 + 预览槽 + 名字/职业点/职业名/等级 + 角标 + 删除按钮）；
 *   底板叠放顺序 = 旧 paintCard 绘制顺序（normal → shine → selected，选中罩要盖住亮带）；
 *   plate_selected / badge / delete_button 缺省隐藏（首帧不闪）；
 *   文字全是 TextLabel 实例；职业点 = Circle 实例（FillCircle 运行时换职业色）；
 *   删除按钮 = ToneButton 实例；preview 槽是空容器（帧动画运行时挂）。
 * · RoleSelector.ts：createRoleCard / paintCard / createBadge 运行时拼装必须已删；
 *   instantiate(this.roleCardPrefab) + getComponent(RoleCard) 链路在位；
 *   roleCardPrefab @property（Prefab 类型）在位。
 * · RoleSelector.scene：roleCardPrefab 绑到 RoleCard.prefab（uuid 现读 meta）。
 * · 反证：改坏的 prefab 副本跑同一份断言必须红 —— 断言真有牙齿。
 *
 * 用法：node client/tools/test-role-card-prefab.cjs
 */
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** 组件脚本在 prefab 里存的是压缩 uuid（Cocos scriptType 序列化形态） */
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** RoleCard 组件引用字段（prefab b.custom 的键；少一个 = 运行时那个功能悄悄断线） */
const CARD_REF_FIELDS = [
  "previewSlotNode",
  "plateNormalNode",
  "plateSelectedNode",
  "nameLabelNode",
  "classDotNode",
  "classLabelNode",
  "levelLabelNode",
  "badgeNode",
  "deleteButtonNode",
];

/** 文字引用落点必须是 TextLabel 实例（Label 烘在实例本体里，占位节点上没有组件） */
const TEXT_FIELDS = ["nameLabelNode", "classLabelNode", "levelLabelNode"];

/** RoleCard.prefab 断言本体（返回问题列表；反证同款复用） */
function cardPrefabFailures(objs, compId, opts) {
  const { roleCardType, textLabelUuid, toneButtonUuid, circleUuid } = opts;
  const problems = [];
  const comp = objs[compId];
  // 引用字段全在且非空
  for (const key of CARD_REF_FIELDS) {
    if (!comp[key]?.__id__ && comp[key]?.__id__ !== 0) problems.push(`RoleCard 组件缺字段 ${key}`);
  }
  // 节点引用必须真指向 cc.Node（指错对象编辑器会 Type Error）
  for (const key of CARD_REF_FIELDS) {
    const target = objs[comp[key]?.__id__];
    if (!target || target.__type__ !== "cc.Node") problems.push(`RoleCard 组件 ${key} 没指向 cc.Node`);
  }
  if (problems.length) return problems; // 引用全断时后面没法查

  const byName = (name) => objs.find((o) => o?.__type__ === "cc.Node" && o._name === name);
  const root = byName("RoleCard");
  // 子件齐全
  for (const name of ["plate_normal", "shine", "plate_selected", "preview", "name_label", "class_dot", "class_label", "level_label", "badge", "delete_button"]) {
    if (!byName(name)) problems.push(`RoleCard.prefab 缺子件 ${name}`);
  }
  if (problems.length) return problems;

  // 底板叠放顺序 = 旧 paintCard 绘制顺序（normal → shine → selected；选中罩盖住亮带）
  const childOrder = (root._children ?? []).map((r) => objs[r.__id__]?._name);
  const order = ["plate_normal", "shine", "plate_selected"].map((n) => childOrder.indexOf(n));
  if (order.some((i) => i < 0) || order[0] >= order[1] || order[1] >= order[2]) {
    problems.push(`底板叠放顺序应为 normal→shine→selected（实际 ${JSON.stringify(order)}）`);
  }

  // 缺省隐藏件：badge 是普通节点（stub 直接 _active=false）；
  // plate_selected / delete_button 是实例（隐藏走 override，stub 上的 _active 编辑器不认）
  if (byName("badge")._active !== false) problems.push("badge 缺省应为隐藏（_active=false）—— 首帧会闪");
  const hiddenByOverride = (nodeName) => {
    const node = byName(nodeName);
    const info = node?._prefab ? objs[node._prefab.__id__] : null;
    const inst = info?.instance ? objs[info.instance.__id__] : null;
    return (inst?.propertyOverrides ?? []).some((ref) => {
      const ov = objs[ref.__id__];
      return Array.isArray(ov?.propertyPath) && ov.propertyPath[0] === "_active" && ov.value === false;
    });
  };
  for (const name of ["plate_selected", "delete_button"]) {
    const node = byName(name);
    const stubHidden = node._active === false;
    if (!stubHidden && !hiddenByOverride(name)) problems.push(`${name} 缺省应为隐藏（实例 _active=false override）—— 管理模式外会闪现`);
  }

  // 文字落点都是 TextLabel 实例
  for (const key of TEXT_FIELDS) {
    const node = objs[comp[key].__id__];
    const info = node?._prefab ? objs[node._prefab.__id__] : null;
    if (info?.asset?.__uuid__ !== textLabelUuid) problems.push(`RoleCard 组件 ${key} 不是 TextLabel 实例`);
  }
  // 角标文字也是 TextLabel 实例
  {
    const node = byName("badge_label");
    const info = node?._prefab ? objs[node._prefab.__id__] : null;
    if (info?.asset?.__uuid__ !== textLabelUuid) problems.push("badge_label 不是 TextLabel 实例");
  }
  // 职业点 = Circle.prefab 实例（FillCircle 颜色运行时覆盖）
  {
    const node = objs[comp.classDotNode.__id__];
    const info = node?._prefab ? objs[node._prefab.__id__] : null;
    if (info?.asset?.__uuid__ !== circleUuid) problems.push("classDotNode 不是 lib/Circle 实例（FillCircle 职业色换不了）");
  }
  // 删除按钮 = ToneButton 实例
  {
    const node = objs[comp.deleteButtonNode.__id__];
    const info = node?._prefab ? objs[node._prefab.__id__] : null;
    if (info?.asset?.__uuid__ !== toneButtonUuid) problems.push("deleteButtonNode 不是 lib/ToneButton 实例");
  }
  // preview 槽是空容器（帧动画运行时挂；烘死一帧 = 所有角色同一张图）
  {
    const preview = objs[comp.previewSlotNode.__id__];
    if ((preview._children ?? []).length > 0) problems.push("preview 槽不应有子节点（帧动画归运行时）");
  }
  // 根组件类型 = RoleCard.ts
  if (comp.__type__ !== roleCardType) problems.push("RoleCard.prefab 根上挂的不是 RoleCard 组件");
  return problems;
}

try {
  const roleCardType = compressUuid(readJson("assets/ui/components/common/RoleCard.ts.meta").uuid);
  const textLabelUuid = readJson("assets/ui/prefabs/lib/TextLabel.prefab.meta").uuid;
  const toneButtonUuid = readJson("assets/ui/prefabs/lib/ToneButton.prefab.meta").uuid;
  const circleUuid = readJson("assets/ui/prefabs/lib/Circle.prefab.meta").uuid;
  const cardMeta = readJson("assets/ui/prefabs/dialogs/RoleCard.prefab.meta");

  console.log("== A. RoleCard.prefab 结构 ==");
  const prefabObjs = readJson("assets/ui/prefabs/dialogs/RoleCard.prefab");
  const compId = prefabObjs.findIndex((o) => o?.__type__ === roleCardType);
  check("prefab 里挂了 RoleCard 组件", compId >= 0, "没找到压缩 uuid 匹配的 RoleCard 脚本");
  if (compId >= 0) {
    for (const problem of cardPrefabFailures(prefabObjs, compId, { roleCardType, textLabelUuid, toneButtonUuid, circleUuid })) {
      check("RoleCard.prefab", false, problem);
    }
  }

  console.log("== B. RoleCard.ts @property ↔ prefab 字段一一对应 ==");
  const roleCardTs = read("assets/ui/components/common/RoleCard.ts");
  {
    // TS 里声明的节点 @property 字段（`@property({ type: Node })` 紧跟字段名）
    const tsFields = [...roleCardTs.matchAll(/@property\(\{ type: Node \}\)\s*\n\s*(\w+)/g)].map((m) => m[1]).sort();
    const prefabFields = CARD_REF_FIELDS.filter((key) => compId >= 0 && prefabObjs[compId][key] !== undefined).sort();
    check("TS @property 数量与 prefab 引用字段一致", tsFields.length === CARD_REF_FIELDS.length, `TS：${JSON.stringify(tsFields)}`);
    check("prefab 字段与 TS @property 集合一致", JSON.stringify(tsFields) === JSON.stringify(prefabFields), `prefab：${JSON.stringify(prefabFields)}`);
  }

  console.log("== C. RoleSelector.ts 接线 ==");
  const roleTs = read("assets/ui/RoleSelector.ts");
  check("roleCardPrefab @property（Prefab 类型）", /@property\(\{ type: Prefab \}\)\s*\n\s*roleCardPrefab/.test(roleTs));
  check("createRoleCard 实例化 roleCardPrefab", /instantiate\(this\.roleCardPrefab!\)/.test(roleTs), "运行时拼装回流 = prefab 与代码两份来源");
  check("取 RoleCard 数据接口喂数据", /getComponent\(RoleCard\)/.test(roleTs));
  // 运行时拼装必须已删（壳 / 两态 / 角标都归 prefab）
  for (const gone of ["paintCard", "createBadge", "DELETE_ROLE_BUTTON_PREFIX", "CARD_BADGE_PREFIX", "LEVEL_LABEL_PREFIX", "NAME_PLATE_PREFIX"]) {
    check(`RoleSelector.ts 不再有 ${gone}`, !roleTs.includes(gone), "卡片拼装回流 = prefab 与代码两份来源");
  }
  // 立绘仍是运行时动态件（数据驱动内容），挂进 prefab 预留的槽位
  check("createRolePreview 仍由 ts 挂进 preview 槽", /createRolePreview/.test(roleTs));

  console.log("== D. RoleSelector.scene 绑定 ==");
  {
    const sceneObjs = readJson("assets/scenes/RoleSelector.scene");
    const roleSelectorType = compressUuid(readJson("assets/ui/RoleSelector.ts.meta").uuid);
    const comp = sceneObjs.find((o) => o?.__type__ === roleSelectorType);
    check("场景里有 RoleSelector 组件", !!comp);
    check("roleCardPrefab 绑 RoleCard.prefab（uuid 现读 meta）", comp?.roleCardPrefab?.__uuid__ === cardMeta.uuid, comp?.roleCardPrefab?.__uuid__);
  }

  console.log("== E. 反证 ==");
  if (compId >= 0) {
    const tampered = JSON.parse(JSON.stringify(prefabObjs));
    delete tampered[compId].plateSelectedNode;
    check("反证：删掉 plateSelectedNode 必须报错", cardPrefabFailures(tampered, compId, { roleCardType, textLabelUuid, toneButtonUuid, circleUuid }).some((p) => p.includes("plateSelectedNode")), "断言没抓住 = 接线断言失效");
    const badgeTampered = JSON.parse(JSON.stringify(prefabObjs));
    const badge = badgeTampered.find((o) => o?.__type__ === "cc.Node" && o._name === "badge");
    badge._active = true;
    check("反证：角标改成显示必须报错", cardPrefabFailures(badgeTampered, compId, { roleCardType, textLabelUuid, toneButtonUuid, circleUuid }).some((p) => p.includes("badge")), "断言没抓住 = 首帧闪现断言失效");
    const orderTampered = JSON.parse(JSON.stringify(prefabObjs));
    {
      // 把 shine 提到 plate_normal 之前（叠放顺序破坏）
      const root = orderTampered.find((o) => o?.__type__ === "cc.Node" && o._name === "RoleCard");
      const names = root._children.map((r) => orderTampered[r.__id__]?._name);
      const shineIdx = names.indexOf("shine");
      root._children.unshift(root._children.splice(shineIdx, 1)[0]);
      check("反证：底板叠放顺序改坏必须报错", cardPrefabFailures(orderTampered, compId, { roleCardType, textLabelUuid, toneButtonUuid, circleUuid }).some((p) => p.includes("叠放顺序")), "断言没抓住 = 两态视觉断言失效");
    }
  }

  if (failures > 0) {
    console.error(`\n[test-role-card-prefab] ${failures} 处失败`);
    process.exit(1);
  }
  console.log("\n角色卡 prefab 化：prefab 结构 / 字段对应 / 纯逻辑 / 场景绑定 / 反证 全部通过");
} catch (error) {
  console.error("[test-role-card-prefab] 用例执行失败：", error.message);
  process.exit(1);
}
