#!/usr/bin/env node
/**
 * 角色信息栏 prefab 化单测（#1353 HUD prefab 化样板；#1359 口径：prefab 为准）
 *
 * A. prefab 结构：节点层级齐全、组件类型正确、引用完整
 *    —— 注意**不锁**颜色/字号/位置精确值：静态外观归 prefab，用户在编辑器里随便改，
 *       锁精确值会把合法的可视化改动误判成回归
 * B. 接线：Game 静态注入 prefab（@property + 构造传参 + 场景 uuid == meta）；
 *    代码对信息栏只写文字内容，不碰任何样式（无位置覆写、无颜色覆写）
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
// #1795：Sprite 类静态件已换成 lib 实例，展开后单测仍按「实体节点 + 组件」读（口径不变）
const { expandInstances } = require("./lib/prefab-instance-assert.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

// 组件取色器已随精确值断言移除（#1359：外观值归 prefab，不锁）

try {
  // ── A. prefab 结构 ──
  const prefabPath = path.join(PROJECT_ROOT, "assets/ui/prefabs/hud/RoleInfoBar.prefab");
  // #1676：文案是 `TextLabel.prefab` 的实例，展开成实体节点 + Label 后再断言（读的是盘上 override）
  const objs = expandInstances(flattenText(fs.readFileSync(prefabPath, "utf8")));
  const nodes = objs.filter((o) => o.__type__ === "cc.Node");
  const byName = (name) => nodes.find((n) => n._name === name);
  const childrenOf = (name) => (byName(name)._children || []).map((c) => objs[c.__id__]);
  const pathOf = (p) => p.split("/").reduce((acc, part, i) =>
    i === 0 ? byName(part) : (acc ? childrenOf(acc._name).find((n) => n._name === part) : undefined), undefined);
  const compsOf = (p) => (pathOf(p) ? pathOf(p)._components.map((c) => objs[c.__id__]) : []);
  const comp = (p, type) => compsOf(p).find((c) => c.__type__ === type);

  check("prefab 有根节点 RoleInfoBar", !!byName("RoleInfoBar"));
  check("根节点有 UITransform", !!comp("RoleInfoBar", "cc.UITransform"));

  // 节点层级齐全（与 roleInfoBarPrefab.nodes 契约一致）
  // #2160 版式改版：去掉 AvatarFrame 图层（头像 SpriteSlot 实例直接挂根），
  // Combat 分组里也只留数值（CombatLabel 已删）
  const required = [
    "Background", "Avatar", "Name", "Level", "CurrencyBar",
    "CurrencyBar/CurrencyIcon", "CurrencyBar/CurrencyLabel", "CurrencyBar/CurrencyValue",
    "CombatDivider", "Combat", "Combat/CombatValue",
    "RealtimeStatus", "RealtimeStatus/StatusDot", "RealtimeStatus/StatusText", "StatusIcons",
  ];
  for (const p of required) check(`prefab 缺节点 ${p}`, !!pathOf(p));

  // 节点都带 _lpos（摆位归 prefab；数值不锁——用户在编辑器里随便改）
  for (const p of required) check(`节点 ${p} 有 _lpos`, !!pathOf(p)?._lpos);

  // nodes 映射 ↔ prefab 层级一致性（#1357：引擎 getChildByPath 逐段匹配不递归，
  // hud.ts 里的路径必须能在 prefab 里**从根逐段走到**，否则运行时取到 null 直接崩）
  const root = byName("RoleInfoBar");
  const resolveStrict = (p) => p.split("/").reduce((acc, part) => {
    if (!acc) return undefined;
    return (acc._children || []).map((c) => objs[c.__id__]).find((n) => n._name === part);
  }, root);
  const hud = read("assets/configs/hud.ts");
  const mapMatch = /nodes:\s*\{([^}]*)\}/.exec(hud);
  check("hud.ts 有 nodes 映射", !!mapMatch);
  if (mapMatch) {
    const entries = [...mapMatch[1].matchAll(/(\w+):\s*"([^"]+)"/g)];
    check("nodes 映射非空", entries.length >= 7, `只解析到 ${entries.length} 项`);
    for (const [, key, p] of entries) check(`nodes.${key}="${p}" 从根可逐段解析`, !!resolveStrict(p));
  }

  // 组件类型：底板/头像/分隔线/状态点是 Sprite（头像为 lib/SpriteSlot 实例，展开后仍是 Sprite），文本是 Label
  for (const p of ["Background", "Avatar", "CombatDivider", "RealtimeStatus/StatusDot"]) {
    check(`${p} 是 Sprite`, !!comp(p, "cc.Sprite"));
  }
  for (const p of ["Name", "Level", "CurrencyBar/CurrencyLabel", "CurrencyBar/CurrencyValue", "Combat/CombatValue", "RealtimeStatus/StatusText"]) {
    check(`${p} 是 Label`, !!comp(p, "cc.Label"));
  }
  // 文本节点的 Label 带颜色/字号属性（外观值不锁精确值，用户在编辑器里随便改）
  for (const p of ["Name", "Level", "Combat/CombatValue"]) {
    const l = comp(p, "cc.Label");
    check(`${p} Label 带 _color/_fontSize`, !!l && "_color" in l && "_fontSize" in l);
  }

  // 引用完整性：所有 __id__ 在范围内
  let bad = 0;
  for (const o of objs) {
    const walk = (v) => {
      if (!v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach(walk);
      if ("__id__" in v && typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= objs.length)) bad++;
      Object.keys(v).forEach((k) => walk(v[k]));
    };
    walk(o);
  }
  check("prefab 引用完整", bad === 0, `非法引用 ${bad} 处`);

  // ── B. 接线 ──
  const game = read("assets/ui/Game.ts");
  // #1829 起实例直接住 Game.scene：Game 收 @property(Node)，构造时把场景节点交给门面
  check("Game 有 @property(Node) roleInfoBarNode", /@property\(\{\s*type:\s*Node\s*\}\)[\s\S]{0,220}roleInfoBarNode/.test(game));
  check("Game 构造 RoleInfoBar 时传入场景节点", /new RoleInfoBar\(role,\s*this\.roleInfoBarNode!?\)/.test(game));

  const prefabMeta = JSON.parse(read("assets/ui/prefabs/hud/RoleInfoBar.prefab.meta"));
  const sceneObjs = JSON.parse(read("assets/scenes/Game.scene"));
  const gameComp = sceneObjs.find((o) => o && typeof o.roleInfoBarNode?.__id__ === "number");
  check("Game.scene 注入 roleInfoBarNode", !!gameComp);
  const stub = gameComp && sceneObjs[gameComp.roleInfoBarNode.__id__];
  const info = stub && stub._prefab ? sceneObjs[stub._prefab.__id__] : null;
  check("roleInfoBarNode 指向 RoleInfoBar.prefab 实例根", !!info && info.asset?.__uuid__ === prefabMeta.uuid,
    info && `asset=${info.asset?.__uuid__} meta=${prefabMeta.uuid}`);

  const bar = read("assets/ui/components/hud/RoleInfoBar.ts");
  check("RoleInfoBar 收养场景实例子件（#1829 不再 instantiate）", /barNode\.children\.slice\(\)/.test(bar));
  check("不再用 createText 拼名字", !/createText\(/.test(bar));
  check("不再用 createCombatPower 拼战力", !/createCombatPower\(/.test(bar));
  // #1359：代码对信息栏只写文字内容，不碰任何样式
  check("不再运行时改 Level 位置（placeLevel 已删）", !/placeLevel/.test(bar));
  check("本人根节点位置取场景实例位置（#1829 收养）", /applyFixedPosition\(barNode\.position\)/.test(bar));
  check("子节点零 setPosition（根节点定位除外）", !/\w+\.node\.setPosition\(|levelLabel\.node\.setPosition/.test(bar));
  check("零颜色覆写（.color = 全无）", !/\.color\s*=/ .test(bar));
  check("字号零覆写", !/\.fontSize\s*=/ .test(bar));
  check("通道状态只切文案", /realtimeLabel\.string\s*=\s*getText\(/.test(bar));
  check("状态点不再换色（realtimeDot 已删）", !/realtimeDot/.test(bar));
  check("飘字仍走动态工厂（独立浮层，不碰信息栏样式）", /showCombatDelta\(/.test(bar));
  check("头像换图保留（数据内容而非样式）", /applyAvatar\(/.test(bar));
  check("节点名不外泄到组件", !/getChildByName\(["']/.test(bar));

  // 状态图标条（#1760）：图标直接挂 StatusIcons，排列 / 尺寸都在这个节点的 Layout 上，
  // 代码里不再有「门面壳 + 第二份 prefab」两层空节点
  const iconUt = comp("StatusIcons", "cc.UITransform");
  const iconLayout = comp("StatusIcons", "cc.Layout") || {};
  check("StatusIcons 带 cc.Layout（排列归 prefab，不在代码拼行）", !!iconLayout.__type__);
  check("StatusIcons 是网格布局（3 = GRID）", iconLayout._layoutType === 3, String(iconLayout._layoutType));
  check(
    "StatusIcons 起始轴水平 + 从左往右（先横着填，满了换行）",
    iconLayout._startAxis === 0 && iconLayout._horizontalDirection === 0,
    `${iconLayout._startAxis}/${iconLayout._horizontalDirection}`,
  );
  check(
    "StatusIcons 不锁固定行列（0 = NONE：按容器宽度换行，而不是按条数均分）",
    iconLayout._constraint === 0,
    String(iconLayout._constraint),
  );
  check("StatusIcons 间距 4（稿 .buffs gap:4px）", iconLayout._spacingX === 4 && iconLayout._spacingY === 4, `${iconLayout._spacingX}/${iconLayout._spacingY}`);
  check("StatusIcons 锚点 x = 0（图标从节点位置向右长）", iconUt?._anchorPoint?.x === 0, String(iconUt?._anchorPoint?.x));
  check("StatusIcons 容器高 = 3 行（26×3 + 4×2 = 86）", iconUt?._contentSize?.height === 86, String(iconUt?._contentSize?.height));
  check("StatusIcons 不再有子节点（图标全是运行时重建的）", (pathOf("StatusIcons")._children || []).length === 0);

  const iconBar = read("assets/ui/components/hud/StatusIconBar.ts");
  check("StatusIconBar 不自定位", !/setPosition/.test(iconBar));
  check("StatusIconBar 不再 extends Node（只是往给定节点里重建图标）", !/extends Node/.test(iconBar));
  check("StatusIconBar 不再实例化 prefab / 不再 setPrefab", !/instantiate\(|setPrefab/.test(iconBar));
  check("RoleInfoBar 把 StatusIcons 这个节点直接交给 StatusIconBar", /new StatusIconBar\(statusRow\)/.test(bar));

  // 配置里不再有运行时样式覆写项
  const hudCfg = read("assets/configs/hud.ts");
  check("realtimeColors 动态色配置已删", !/realtimeColors/.test(hudCfg));
  check("roleInfoBar 不再有 dividerX / position 自定位项", !/dividerX/.test(hudCfg));
} catch (error) {
  failures += 1;
  console.log("  [!!] 单测抛异常：", error && error.stack ? error.stack.split("\n").slice(0, 3).join("\n") : error);
}

if (failures > 0) {
  console.log(`FAIL：${failures} 项`);
  process.exit(1);
}
console.log("PASS：角色信息栏 prefab 结构 / prefab 为准接线 / 代码零样式覆写全部通过");
