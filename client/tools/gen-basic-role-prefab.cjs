#!/usr/bin/env node
/**
 * 完整角色 prefab 生成器（#2174）：`ui/prefabs/role/BasicRole.prefab`
 *
 * 这是一棵**可见的角色节点树** —— 编辑器打开就能看到一个完整人物（男裸模 + 名字 +
 * 头顶栏 + 血条），不再是隐藏的克隆源模板。主角与远端玩家共用这一份 prefab：
 *
 * - 主角：Game.start → RoleParts.spawnCharacter() → display.bind(role)（填完整数据 + 输入）
 * - 远端：OtherPlayerManager.create() → 同一份 prefab → display.enabled=false + 填互见数据
 *
 * ## 烘进 prefab（静态外观）
 *
 * - 根节点 UITransform 40×70 锚点 0.5/0（脚底），挂 RoleDisplay 组件 + 子件引用
 * - `cloth` Sprite RAW + 默认裸模帧（role/boy/stand 首帧，从 plist.meta 现读）
 * - `weapon` Sprite RAW（空，运行时按装备数据加载）
 * - `role_name` Label（样板 "角色名"）
 * - `role_head` FlexCol（锚点 0.5/0，对齐/间距/自适应）+ `role_rank` / `hp_bar_slot` / `role_hp_text`
 *
 * ## 不进 prefab（运行时逻辑/数据）
 *
 * - 刚体 / 碰撞圆：权威值在 configs/role，RoleDisplay.addRigid() / 远端命中盒运行时挂（见 #2174 注释）
 * - 血条 Graphics：数据驱动，运行时 createHpBar 插到 hp_bar_slot 占位处
 * - 名字 / 军衔 / 血量文字 / 外观动画：运行时按后端 + 存档数据填
 *
 * 幂等：每次重跑覆盖（几何单一来源 = 本脚本）。
 * 用法：node client/tools/gen-basic-role-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, color, vec2, size } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const OUT = "ui/prefabs/role";
const DISPLAY_COMP = scriptType("ui/components/role/RoleDisplay.ts.meta");
const PREFAB_UUID = "d5f1a842-3e90-4c7b-8a26-6f4e9c1b7d30";
/** 男裸模站姿图集（首帧作为编辑器样板，运行时动画覆盖） */
const CLOTH_ATLAS = "role/boy/stand/stand.plist.meta";

function ensureMeta(file, uuid) {
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "1.1.50", importer: "prefab", imported: true, uuid,
    files: [".json"], subMetas: {}, userData: { syncNodeName: true },
  }, null, 2) + "\n");
}

/** 从图集 meta 现读第一帧 spriteFrame uuid（素材改了不硬编码别人的 uuid） */
function firstClothFrame() {
  const metaFile = path.join(ASSETS, "resources", CLOTH_ATLAS);
  if (!fs.existsSync(metaFile)) {
    console.warn(`  · 裸模图集 ${CLOTH_ATLAS} 不存在，cloth spriteFrame 留空`);
    return null;
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
    const frame = Object.values(meta.subMetas ?? {}).find((m) => m && m.importer === "sprite-frame" && m.uuid);
    if (!frame) throw new Error("图集里没有 sprite-frame 子资源");
    return frame.uuid;
  } catch (error) {
    console.warn(`  · 裸模图集读帧失败（${error.message}），留空`);
    return null;
  }
}

/** cc.Sprite 落盘字段（对齐 Cocos 3.8.7 形状，RAW 尺寸模式） */
function spriteProps(frameUuid) {
  return {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: frameUuid ? { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" } : null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 1, // RAW
    _fillCenter: vec2(0, 0),
    _fillStart: 0,
    _fillRange: 0,
    _trim: false,
    _isFlipX: false,
    _isFlipY: false,
  };
}

function main() {
  fs.mkdirSync(path.join(ASSETS, OUT), { recursive: true });
  const clothFrame = firstClothFrame();
  const b = new PrefabBuilder("BasicRole");
  const root = b.group("BasicRole", null, { w: 40, h: 70, anchor: [0.5, 0] });

  // 外观图层：cloth 放裸模首帧（编辑器可见人物），weapon 空
  const cloth = b.group("cloth", root);
  b.component("cc.Sprite", cloth, spriteProps(clothFrame));
  const weapon = b.group("weapon", root);
  b.component("cc.Sprite", weapon, spriteProps(null));

  // 名字条（人物区域正中间：roleBody 高 70 / 2 = 35）
  const nameLabel = b.label("role_name", root, {
    x: 0, y: 35, w: 100, h: 12, text: "角色名", fontSize: 10,
    color: color(237, 226, 204), hAlign: 1, vAlign: 1,
  });

  // 头顶栏（FlexCol：对齐/CONTAINER/间距3，锚点 0.5/0，y=100）
  const head = b.group("role_head", root, { x: 0, y: 100, w: 100, h: 0, anchor: [0.5, 0] });
  b.layout(head, { type: "vertical", resizeMode: 0, spacingY: 3, align: true });
  b.label("role_rank", head, {
    w: 100, h: 12, text: "军衔", fontSize: 10, color: color(224, 86, 47), hAlign: 1, vAlign: 1,
  });
  b.group("hp_bar_slot", head, { w: 80, h: 4, active: false });
  b.label("role_hp_text", head, {
    w: 100, h: 8, text: "100 / 100", fontSize: 8, color: color(255, 255, 255), hAlign: 1, vAlign: 1,
  });

  // 根组件：RoleDisplay + 子件引用
  b.custom(DISPLAY_COMP, root, {
    nameLabel: { __id__: nameLabel },
    head: { __id__: head },
    clothNode: { __id__: cloth },
    weaponNode: { __id__: weapon },
  });

  b.finish(OUT);
  ensureMeta(path.join(ASSETS, OUT, "BasicRole.prefab.meta"), PREFAB_UUID);
  console.log(`BasicRole.prefab generated (cloth frame: ${clothFrame ?? "空"})`);
}

main();
