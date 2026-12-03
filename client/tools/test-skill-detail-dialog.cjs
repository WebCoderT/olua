#!/usr/bin/env node
/**
 * 技能详情弹窗守点（#1711）
 *
 * A. prefab 结构：根排第一 / PrefabInfo 唯一宿主 / 无预览块·外壳·页脚 / 契约节点在位 /
 *    根与滚动区尺寸来自 configs / 图标是空 Sprite 槽 / 升级按钮是 lib 实例 / Body @property 全绑
 * B. 接线：Game 注入 prefab + scene uuid == meta；列表点名称开详情、升级后双向刷新；
 *    行组件两枚文字节点都绑定详情入口；#1718 悬停图标开详情 / 移出只收悬停那一份
 * C. 数据口径：详情表与玩法表同批重建，但**玩法表不含**击退/暴击等服务端结算字段；
 *    详情映射覆盖后台 DTO 的全量字段；文案 key 全部登记
 * D. 反证：错误节点名 / 错 uuid / 契约键写错必须拿不到东西
 *
 * 只守形状与映射，不锁颜色 / 字号 / 精确像素外观。
 * 用法：node client/tools/test-skill-detail-dialog.cjs
 */
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { isInstanceOf, geometry, overrideValue } = require("./lib/prefab-instance-assert.cjs");
const { previewRemnantErrors , NESTED_SHELL_PREFABS} = require("./lib/prefab-shell-assert.cjs");
const { buttonPropsOf } = require("./lib/prefab-content.cjs");
const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

/** 从 configs 源码抠一个布局块 / 契约块 */
const blockOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
const num = (src, re, label) => {
  const m = re.exec(src);
  if (!m) throw new Error(`configs 里读不到 ${label}`);
  return Number(m[1]);
};
const contractOf = (source, name) => {
  const m = new RegExp(`export const ${name} = \\{\\n  name: "([^"]+)",\\n  nodes: \\{([\\s\\S]*?)\\n  \\},`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name} 契约`);
  return { name: m[1], nodes: Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v])) };
};
/** 按大括号配对切方法体（注释里的字段名不算） */
const methodBody = (source, signature) => {
  const at = source.indexOf(signature);
  if (at < 0) throw new Error(`源码里找不到方法 ${signature}`);
  const open = source.indexOf("{", at + signature.length - 1);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`方法体没闭合：${signature}`);
};

try {
  const character = read("assets/configs/layout/dialogs/character.ts");
  const game = read("assets/ui/Game.ts");
  const scene = read("assets/scenes/Game.scene");
  const listDialog = read("assets/ui/components/dialogs/SkillListDialog.ts");
  const row = read("assets/ui/components/dialogs/SkillRow.ts");
  const detailDialog = read("assets/ui/components/dialogs/SkillDetailDialog.ts");
  const detailBody = read("assets/ui/components/dialogs/SkillDetailBody.ts");
  const gameConfig = read("assets/configs/game-config.ts");
  const detailData = read("assets/configs/skill-detail.ts");
  const texts = read("assets/configs/texts.ts");

  const layoutBlock = blockOf(character, "skillDetailDialogLayout");
  const listBlock = blockOf(character, "skillListDialogLayout");
  const W = num(layoutBlock, /size: new Size\((\d+),/, "size.width");
  const H = num(layoutBlock, /size: new Size\(\d+, (\d+)\)/, "size.height");
  const LIST_W = num(layoutBlock, /list: \{ name: "skill_detail_scroll", position: new Vec2\(0, -?\d+\), size: new Size\((\d+),/, "list.width");
  const LIST_H = num(layoutBlock, /list: \{ name: "skill_detail_scroll", position: new Vec2\(0, -?\d+\), size: new Size\(\d+, (\d+)\)/, "list.height");
  const contract = contractOf(character, "skillDetailDialogPrefab");

  const bodyUuid = compressUuid(JSON.parse(read("assets/ui/components/dialogs/SkillDetailBody.ts.meta")).uuid);
  const meta = JSON.parse(read("assets/ui/prefabs/dialogs/SkillDetailDialog.prefab.meta"));

  //#region A. prefab 结构
  console.log("— A. SkillDetailDialog prefab 结构 —");
  const objs = flattenText(read(`assets/ui/prefabs/dialogs/${contract.name}.prefab`));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  const root = byName(contract.name);

  check("根节点存在且无父、名字 = 契约", !!root && !root._parent, `根是 ${root?._name}`);
  check("根节点是数组里第一个 cc.Node", nodes[0] === root);
  check("cc.Prefab.data 指向根节点", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));

  let dangling = 0;
  for (const o of objs) {
    for (const v of Object.values(o ?? {})) {
      if (!v || typeof v !== "object") continue;
      if (Array.isArray(v)) v.forEach((r) => { if (r && typeof r === "object" && "__id__" in r && (r.__id__ < 0 || r.__id__ >= objs.length)) dangling += 1; });
      else if ("__id__" in v && (v.__id__ < 0 || v.__id__ >= objs.length)) dangling += 1;
    }
  }
  check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);

  const indegree = {};
  for (const [idx, o] of objs.entries()) {
    if (o.__textInstanceOf) continue;
    if (o.__type__ === "cc.Node") {
      check(`节点 ${o._name || idx} 无 __prefab`, !("__prefab" in o));
      const info = o._prefab && objs[o._prefab.__id__];
      check(`节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId);
      if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
    } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__) && "node" in o) {
      check(`组件 ${o.__type__} 无 _prefab`, !("_prefab" in o));
      const info = o.__prefab && objs[o.__prefab.__id__];
      check(`组件 ${o.__type__} 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId);
      if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
    }
  }
  for (const [idx, o] of objs.entries()) {
    if (o.__type__ === "cc.PrefabInfo" || o.__type__ === "cc.CompPrefabInfo") {
      if (o.__type__ === "cc.PrefabInfo" && o.instance) continue;
      check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
    }
  }

  const remnant = previewRemnantErrors(objs, { label: contract.name, allowShell: NESTED_SHELL_PREFABS.includes(contract.name) });
  check("无预览块 / 无外壳实例 / 无页脚", remnant.length === 0, remnant.join("；"));
  check("根下没有实体页脚", !nodes.some((n) => /_foot$/.test(n._name ?? "")));
  for (const [field, nodeName] of Object.entries(contract.nodes)) {
    check(`契约节点 ${field} = ${nodeName} 在位`, !!byName(nodeName));
  }
  const rootSize = sizeOf(root);
  check("根尺寸 = configs.layout.size", rootSize?.width === W && rootSize?.height === H, `${rootSize?.width}×${rootSize?.height} / ${W}×${H}`);
  // #1718：悬停落点必须在技能列表右缘之外，否则开窗当场 MOUSE_LEAVE = 闪一下就关
  const hoverX = num(layoutBlock, /hoverPosition: new Vec2\((-?\d+),/, "hoverPosition.x");
  const listW = num(listBlock, /size: new Size\((\d+),/, "skill list width");
  check("悬停落点不盖住技能列表（图标始终在窗左）", hoverX - W / 2 > listW / 2, `详情左缘 ${hoverX - W / 2} / 列表右缘 ${listW / 2}`);

  const scroll = byName(contract.nodes.scroll);
  const content = byName(contract.nodes.content);
  const scrollSize = sizeOf(scroll);
  check("滚动视口尺寸 = configs.list.size", scrollSize?.width === LIST_W && scrollSize?.height === LIST_H, `${scrollSize?.width}×${scrollSize?.height}`);
  check("滚动视口有 Mask", compsOf(scroll).some((c) => c.__type__ === "cc.Mask"));
  const scrollView = compOf(scroll, "cc.ScrollView");
  check("滚动视口有 ScrollView 且只纵向滚动", !!scrollView && scrollView.horizontal === false && scrollView.vertical === true);
  check("ScrollView._content 指向内容容器", !!scrollView && scrollView._content.__id__ === objs.indexOf(content));
  check("内容容器是视口子节点", content?._parent?.__id__ === objs.indexOf(scroll));
  check("内容容器锚点顶对齐", compOf(content, "cc.UITransform")?._anchorPoint.y === 1);
  check("内容容器是纵向 Layout + CONTAINER（数据行往下排）", compOf(content, "cc.Layout")?._layoutType === 2 && compOf(content, "cc.Layout")?._resizeMode === 1);

  const icon = byName(contract.nodes.icon);
  // #1795：图标改成 lib/SpriteSlot.prefab 实例，占位节点没有组件/尺寸 —— 读实例来源与 override
  const iconId = objs.indexOf(icon);
  check("图标是 lib/SpriteSlot.prefab 实例（空 Sprite 槽，帧运行时填）",
    isInstanceOf(objs, iconId, "SpriteSlot") && overrideValue(objs, iconId, ["_spriteFrame"]) === undefined);
  check("图标尺寸 = configs.icon.size", geometry(objs, iconId).width === num(layoutBlock, /icon: \{[^\n]*size: new Size\((\d+),/, "icon.width"));

  const upgrade = byName(contract.nodes.upgradeButton);
  const tone = buttonPropsOf(objs, upgrade);
  check("升级按钮是 lib/ToneButton.prefab 实例", tone.isInstance);
  check("升级按钮文案 override 非空", !!tone.text, `${tone.text}`);

  const bodyComp = objs.find((o) => o.__type__ === bodyUuid);
  check("根节点挂 SkillDetailBody 组件", !!bodyComp && bodyComp.node.__id__ === objs.indexOf(root));
  const REFS = {
    iconNode: "cc.Node", titleNode: "cc.Node", levelNode: "cc.Node", scroll: "cc.Node",
    content: "cc.Node", pointsNode: "cc.Node", upgradeButtonNode: "cc.Node",
  };
  for (const [field, type] of Object.entries(REFS)) {
    const ref = bodyComp?.[field];
    check(`Body.${field} 已绑且指向 ${type}`, !!ref && objs[ref.__id__]?.__type__ === type, `实际 ${objs[ref?.__id__]?.__type__}`);
  }
  for (const field of ["titleNode", "levelNode", "pointsNode"]) {
    const node = objs[bodyComp?.[field]?.__id__];
    check(`Body.${field} 指向的节点含 cc.Label`, !!node && !!compOf(node, "cc.Label"));
  }
  check("Body.upgradeButtonNode 指向 ToneButton 实例", buttonPropsOf(objs, objs[bodyComp?.upgradeButtonNode?.__id__]).isInstance);
  //#endregion

  //#region B. 接线
  console.log("\n— B. 接线 —");
  const sceneMatch = /"skillDetailDialogPrefab": \{\s*\n\s*"__uuid__": "([0-9a-f-]+)"/.exec(scene);
  check("Game.scene 绑定 skillDetailDialogPrefab", !!sceneMatch);
  check("场景 uuid == SkillDetailDialog.prefab.meta", sceneMatch?.[1] === meta.uuid, `${sceneMatch?.[1]} ≠ ${meta.uuid}`);
  check("Game 有 @property skillDetailDialogPrefab", /@property\(\{ type: Prefab \}\)\s*\n\s*skillDetailDialogPrefab/.test(game));
  check("Game.start 注入 SkillDetailBody", /SkillDetailBody\.setPrefab\(this\.skillDetailDialogPrefab\)/.test(game));
  check("Game import SkillDetailBody", /import SkillDetailBody from "\.\/components\/dialogs\/SkillDetailBody"/.test(game));
  check("Body 有 setPrefab / getPrefab", /static setPrefab\(prefab: Prefab \| null\): void/.test(detailBody) && /static getPrefab\(\): Prefab \| null/.test(detailBody));
  check("Body 有 isComplete 自检", /public isComplete\(\): boolean/.test(detailBody));
  check("详情弹窗 prefab 优先、缺件 fail fast（#1857 批 2）", /getPrefab\(\)/.test(detailDialog) && /throw new Error\([\s\S]*fail fast/.test(detailDialog) && !/buildLegacy\(/.test(detailDialog));
  check("列表持有详情弹窗，关闭时一并收", /new SkillDetailDialog\(\)/.test(listDialog) && /this\.skillDetailDialog\.close\(\)/.test(listDialog));
  check("点行内名称打开详情，并把列表重建作为升级回调", /this\.skillDetailDialog\.open\(skillId, \(\) => this\.rebuild\(\)\)/.test(listDialog));
  check("列表升级成功后刷新详情", /this\.skillDetailDialog\.refresh\(\)/.test(listDialog));
  const applySig = /public apply\([\s\S]*?onUpgrade: \(\) => void,[\s\S]*?onOpenDetail: \(\) => void,[\s\S]*?\): void/s;
  check("SkillRow.apply 增加 onOpenDetail 回调", applySig.test(row));
  check("名称 / 说明两枚节点都绑详情入口", /\[this\.nameLabelNode, this\.descLabelNode\]/.test(row) && /node\.on\(Node\.EventType\.TOUCH_END, onOpenDetail, this\)/.test(row));
  check("详情入口重绑前先摘旧监听（行实例会复用）", /node\.targetOff\(this\)/.test(row));
  check("详情弹窗关闭清状态", /this\.skillId = null/.test(detailDialog));

  // #1718：悬停图标开详情，移出即关；两条入口的收尾互不串台
  const createRow = methodBody(listDialog, "private createRow(");
  check("图标 MOUSE_ENTER 打开详情并先收轻量 hover 提示", /MOUSE_ENTER[\s\S]{0,200}HoverTipManager\.hide\(\)[\s\S]{0,200}this\.skillDetailDialog\.show\(skillId, \(\) => this\.rebuild\(\)\)/.test(createRow));
  check("图标 MOUSE_LEAVE 只收悬停打开的那一份", /MOUSE_LEAVE, \(\) => this\.skillDetailDialog\.closeIfHovered\(\)/.test(createRow));
  check("行被销毁时也收悬停详情（不留孤儿窗）", /NODE_DESTROYED, \(\) => this\.skillDetailDialog\.closeIfHovered\(\)/.test(createRow));
  check("图标上不再挂轻量 showSkill（避免两份浮层叠加）", !/HoverTipManager\.showSkill/.test(createRow));
  check("悬停入口走独立 show，不复用「再点即关」的 open", /show\(skillId: SkillId, onUpgraded\?: \(\) => void\): void/.test(detailDialog));
  check("closeIfHovered 只认悬停来源", /closeIfHovered\(\): void \{\s*\n\s*if \(!this\.hovered\) return;/.test(detailDialog));
  check("悬停窗开窗后挪到列表右侧落点", /if \(hovered && this\.dialog[\s\S]{0,240}setPosition\(cfg\.hoverPosition\.x, cfg\.hoverPosition\.y, 0\)/.test(detailDialog));
  check("关闭时清 hovered 来源标记", /this\.hovered = false/.test(methodBody(detailDialog, "protected onClose()")));
  //#endregion

  //#region C. 数据口径
  console.log("\n— C. 数据口径 —");
  check("applySkillData 同批重建详情表", /applySkillDetailRows\(rows\)/.test(methodBody(gameConfig, "export function applySkillData(rows: SkillSeedLike[]): void")));
  const toSkill = methodBody(gameConfig, "function toSkillData(row: SkillSeedLike): SkillData & { id: SkillId }");
  const BATTLE_ONLY = ["pushDistance", "pushChance", "critRate", "critDamage", "defIgnore", "secondHitRatio", "pullDistance"];
  for (const field of BATTLE_ONLY) {
    // 注释里提字段名不算（#670 那条守点注释就在函数体里）
    const code = toSkill.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
    check(`玩法表 toSkillData 不带 ${field}（只在详情表展示）`, !new RegExp(`\\b${field}\\b`).test(code));
  }
  for (const field of BATTLE_ONLY) {
    check(`详情映射覆盖后台字段 ${field}`, new RegExp(`${field}: finite\\(row\\.${field}\\)`).test(detailData));
  }
  check("详情表整表重建（后台删行不残留）", /skillDetails\.clear\(\)/.test(detailData));
  check("详情表只读：玩法代码不许 import", !/import .*skill-detail/.test(read("assets/configs/skill.ts")) && !/import .*skill-detail/.test(read("assets/ui/core/SkillManager.ts")));
  const detailKeys = [
    "skill_detail_section_basic", "skill_detail_section_growth", "skill_detail_section_combat", "skill_detail_section_effects",
    "skill_detail_row", "skill_detail_tier", "skill_detail_points", "skill_detail_upgrade", "skill_detail_empty",
    "skill_detail_field_type", "skill_detail_field_damage", "skill_detail_field_crit_rate", "skill_detail_field_pull",
    "skill_detail_value_none", "skill_detail_effect_main", "skill_detail_effect_extra",
  ];
  for (const key of detailKeys) check(`文案 key 已登记：${key}`, new RegExp(`\\n\\s*${key}: "`).test(texts));
  //#endregion

  //#region D. 反证
  console.log("\n— D. 反证 —");
  check("反证：不存在的节点名拿不到", !nodes.some((o) => o._name === "不存在的节点名"));
  check("反证：错 Body 脚本 uuid 判不出", !objs.some((o) => o.__type__ === compressUuid("00000000-0000-0000-0000-000000000000")));
  check("反证：契约键写错拿不到", !("nonexistent" in contract.nodes));
  check("反证：错 uuid 的 meta 与场景对不上", "00000000-0000-0000-0000-000000000000" !== meta.uuid);
  //#endregion

  if (failures === 0) {
    console.log("\nPASS：技能详情弹窗（prefab 结构 / 接线 / 数据口径 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
