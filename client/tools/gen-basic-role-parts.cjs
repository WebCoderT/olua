#!/usr/bin/env node
/**
 * 角色静态子件模板 prefab 生成器（#2171）
 *
 * 产出 `ui/prefabs/role/BasicRoleParts.prefab`：根节点挂 RoleParts 组件，下面挂 4 个
 * **隐藏的模板节点**（克隆源），运行时由 RoleDisplay / RoleAppearance `instantiate` + 填数据：
 *
 * - `role_name`  名字条（Label，f10 / text[1]，100×12，位置 y=35 = roleBody 高一半）
 * - `role_head`  头顶栏（FlexCol 容器 + 军衔红字 role_rank + 血条槽 hp_bar_slot + 血量文字 role_hp_text）
 * - `cloth`      衣服图层（Sprite，RAW 尺寸模式）
 * - `weapon`     武器图层（Sprite，RAW 尺寸模式）
 *
 * ## 为什么模板是隐藏的
 *
 * 这些节点不是要显示的那一份，而是**克隆源**（和 WorldMapDialog 的 world_map_node_tpl 同款）：
 * 默认 active=false，运行时 instantiate 出来的副本 active=true 后挂到角色节点上。
 *
 * ## 几何单一来源
 *
 * 位置 / 尺寸 / 字号 / 颜色全烘进 prefab，与旧 `createRoleName` / `createHead` /
 * `createRoleClothNode` / `createRoleWeaponNode` + ROLE_NAME_STYLE / RANK_STYLE 逐项一致。
 * ts 侧不再写这些样式。
 *
 * ## 样板值
 *
 * label 放占位文字（"角色名" / "军衔" / "100 / 100"），编辑器打开能看到效果 ——
 * 运行时一律被后端/存档数据覆盖（名字、血量、军衔），不是数据源。
 *
 * 幂等：每次重跑覆盖（几何单一来源 = 本脚本）。
 * 用法：node client/tools/gen-basic-role-parts.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, color, size, vec2 } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const OUT = "ui/prefabs/role";
const ROLE_PARTS_COMP = scriptType("ui/components/role/RoleParts.ts.meta");
const PREFAB_UUID = "c8e1f473-92b5-4a60-9d18-7b3e5f0a2c64";

/** cc.Sprite 落盘字段（对齐 Cocos 3.8.7 形状，见 lib/SpriteSlot.prefab） */
function spriteProps() {
  return {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 1, // RAW：外观按帧原始像素显示（与 createRoleClothNode / WeaponNode 一致）
    _fillCenter: vec2(0, 0),
    _fillStart: 0,
    _fillRange: 0,
    _trim: false,
    _isFlipX: false,
    _isFlipY: false,
  };
}

function ensureMeta(file, uuid) {
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: true },
  }, null, 2) + "\n");
}

function main() {
  fs.mkdirSync(path.join(ASSETS, OUT), { recursive: true });
  const b = new PrefabBuilder("BasicRoleParts");
  const root = b.group("BasicRoleParts", null);

  // —— 名字条模板：roleBody 高 70 → y=35，100×12，f10，text[1] ——
  const nameTpl = b.label("role_name", root, {
    x: 0, y: 35, w: 100, h: 12, text: "角色名", fontSize: 10,
    color: color(237, 226, 204), hAlign: 1, vAlign: 1, active: false,
  });

  // —— 头顶栏模板：FlexCol 容器（100×0 / CONTAINER / spacingY=3 / 锚点 0.5/0）——
  const headTpl = b.group("role_head", root, { x: 0, y: 100, w: 100, h: 0, anchor: [0.5, 0], active: false });
  b.layout(headTpl, { type: "vertical", resizeMode: 0, spacingY: 3, align: true }); // 0 = CONTAINER；align=true 对齐 applyFlexColStyle 的 alignHorizontal
  // 军衔红字：f10 / ember[3] / 100×12
  b.label("role_rank", headTpl, {
    w: 100, h: 12, text: "军衔", fontSize: 10, color: color(224, 86, 47), hAlign: 1, vAlign: 1,
  });
  // 血条槽占位：80×4，运行时把 createHpBar 的实例插到这个位置再摘掉占位（保持 Top→Bottom 顺序）
  b.group("hp_bar_slot", headTpl, { w: 80, h: 4, active: false });
  // 血量文字：f8 / 白 / 100×8
  b.label("role_hp_text", headTpl, {
    w: 100, h: 8, text: "100 / 100", fontSize: 8, color: color(255, 255, 255), hAlign: 1, vAlign: 1,
  });

  // —— 衣服 / 武器图层模板：Sprite RAW，默认隐藏 ——
  const clothTpl = b.group("cloth", root, { active: false });
  b.component("cc.Sprite", clothTpl, spriteProps());
  const weaponTpl = b.group("weapon", root, { active: false });
  b.component("cc.Sprite", weaponTpl, spriteProps());

  // 根组件：持有 4 个模板节点引用
  b.custom(ROLE_PARTS_COMP, root, {
    nameTpl: { __id__: nameTpl },
    headTpl: { __id__: headTpl },
    clothTpl: { __id__: clothTpl },
    weaponTpl: { __id__: weaponTpl },
  });

  b.finish(OUT);
  const prefabFile = path.join(ASSETS, OUT, "BasicRoleParts.prefab");
  ensureMeta(prefabFile + ".meta", PREFAB_UUID);
  console.log("BasicRoleParts.prefab generated");
}

main();
