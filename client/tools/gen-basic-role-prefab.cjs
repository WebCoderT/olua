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
 * - `role_head` FlexCol（锚点 0.5/0，对齐/间距/自适应）+ `role_rank` / `hp_bar_slot`（内含血条底槽与填充） / `role_hp_text`
 *
 * ## 不进 prefab（运行时逻辑/数据）
 *
 * - 刚体 / 碰撞圆：权威值在 configs/role，RoleDisplay.addRigid() / 远端命中盒运行时挂（见 #2174 注释）
 * - 血条比例：填充节点挂 VectorBarFill 组件载体，运行时只 setFill(ratio)
 * - 名字 / 军衔 / 血量文字 / 外观动画：运行时按后端 + 存档数据填
 *
 * 幂等：每次重跑覆盖（几何单一来源 = 本脚本）。
 * 用法：node client/tools/gen-basic-role-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, color, vec2, size, TOKENS } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const OUT = "ui/prefabs/role";
const FILL_REL = "ui/components/hud/VectorBarFill.ts";
const FILL_META_UUID = "7a31c6d2-9e84-4b50-a3f7-2c6d81e0b4a9";

function ensureTsMeta(rel, uuid) {
  const file = path.join(ASSETS, `${rel}.meta`);
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "4.0.24", importer: "typescript", imported: true, uuid,
    files: [], subMetas: {}, userData: {},
  }, null, 2) + "\n");
}
ensureTsMeta(FILL_REL, FILL_META_UUID);

const DISPLAY_COMP = scriptType("ui/components/role/RoleDisplay.ts.meta");
const FILL_COMP = scriptType(`${FILL_REL}.meta`);
const PREFAB_UUID = "d5f1a842-3e90-4c7b-8a26-6f4e9c1b7d30";
/** 男裸模站姿图集（d0_00 = down 方向站姿首帧，编辑器样板；运行时动画覆盖） */
const CLOTH_ATLAS = "role/boy/stand/stand.plist.meta";
const CLOTH_FRAME = "d0_00";
/** 称号图集（编辑器样板帧，运行时由 mountTitleShow 按佩戴档替换） */
const TITLE_ATLAS = "title/13009.plist.meta";
/** 战魂图集（编辑器样板帧，运行时由 applySoulShow 按佩戴档替换） */
const SOUL_ATLAS = "soul/13001.plist.meta";

function ensureMeta(file, uuid) {
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "1.1.50", importer: "prefab", imported: true, uuid,
    files: [".json"], subMetas: {}, userData: { syncNodeName: true },
  }, null, 2) + "\n");
}

/** 从图集 meta 现读第一帧 spriteFrame uuid（素材改了不硬编码别人的 uuid） */
/** 从图集 meta 按帧名读 spriteFrame uuid（不硬编码别人的 uuid） */
function frameUuidOf(atlasRel, frameName) {
  const metaFile = path.join(ASSETS, "resources", atlasRel);
  if (!fs.existsSync(metaFile)) {
    console.warn(`  · 图集 ${atlasRel} 不存在，spriteFrame 留空`);
    return null;
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
    const frames = Object.values(meta.subMetas ?? {}).filter((m) => m && m.importer === "sprite-frame" && m.uuid);
    const frame = frameName ? frames.find((m) => m.name === frameName) : frames[0];
    if (!frame) throw new Error(`图集里没有 sprite-frame${frameName ? " " + frameName : ""}`);
    return frame.uuid;
  } catch (error) {
    console.warn(`  · 图集 ${atlasRel} 读帧失败（${error.message}），留空`);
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
  const clothFrame = frameUuidOf(CLOTH_ATLAS, CLOTH_FRAME);
  const titleFrame = frameUuidOf(TITLE_ATLAS, null);
  const soulFrame = frameUuidOf(SOUL_ATLAS, null);
  const b = new PrefabBuilder("BasicRole");
  const root = b.group("BasicRole", null, { w: 40, h: 70, anchor: [0.5, 0] });

  // 外观图层：cloth 放裸模首帧（编辑器可见人物），weapon 空
  const cloth = b.group("cloth", root);
  b.component("cc.Sprite", cloth, spriteProps(clothFrame));
  const weapon = b.group("weapon", root);
  b.component("cc.Sprite", weapon, spriteProps(null));

  // 战魂外显槽（#2179 用户摆位，旧值 69.098 / 78.638 / 72×72；#2275 缺件 fail-fast 的前提）
  // 挂根节点而非头顶栏：坐标是用户调好的绝对局部位置，尺寸模式沿用旧版 0（按素材原始尺寸）
  const soulShow = b.group("soul_show", root, { x: 69.098, y: 78.638, w: 72, h: 72 });
  b.component("cc.Sprite", soulShow, { ...spriteProps(soulFrame), _sizeMode: 0 });

  // 名字条（人物区域正中间：roleBody 高 70 / 2 = 35）
  const nameLabel = b.label("role_name", root, {
    x: 0, y: 35, w: 100, h: 12, text: "角色名", fontSize: 10,
    color: color(237, 226, 204), hAlign: 1, vAlign: 1,
  });

  // 头顶栏（FlexCol：对齐/CONTAINER/间距3，锚点 0.5/0，y=100）
  const head = b.group("role_head", root, { x: 0, y: 100, w: 100, h: 0, anchor: [0.5, 0] });
  b.layout(head, { type: "vertical", resizeMode: 0, spacingY: 3, align: true });
  // 称号名牌样板（运行时 mountTitleShow 会先摘掉这个再挂真实佩戴档；编辑器里打开能看到完整效果）
  const titleShow = b.group("title_show", head, { w: 260, h: 140 });
  b.component("cc.Sprite", titleShow, { ...spriteProps(titleFrame), _trim: false });
  b.label("role_rank", head, {
    w: 100, h: 12, text: "军衔", fontSize: 10, color: color(224, 86, 47), hAlign: 1, vAlign: 1,
  });
  const hpSlot = b.group("hp_bar_slot", head, { w: 80, h: 4 });
  // 血条底槽 / 填充都是 prefab 静态件（#2276）：组件载体只吃业务比例，运行时不再 createHpBar
  const hpBar = b.glassPanel("role_hp_bar", hpSlot, {
    w: 80, h: 4, fill: TOKENS.surface.scrim,
    border: TOKENS.line[1], radius: 2,
  });
  const hpFill = b.group("role_hp_bar_fill", hpBar, { w: 76, h: 2 });
  // 填充烘成 24 节静态小段（#2301）：组件只按血量比例切 active，不写几何 / 配色
  const segCount = 24;
  const segW = 76 / segCount;
  const segments = [];
  for (let i = 0; i < segCount; i += 1) {
    segments.push(b.fillRect(`bar_segment_${String(i + 1).padStart(2, "0")}`, hpFill, {
      x: -38 + segW * (i + 0.5),
      y: 0,
      w: segW,
      h: 2,
      fill: TOKENS.ember[3],
    }));
  }
  b.custom(FILL_COMP, hpFill, {
    segments: segments.map((id) => ({ __id__: id })),
    ratio: 1,
  });
  b.label("role_hp_text", head, {
    w: 100, h: 8, text: "100 / 100", fontSize: 8, color: color(255, 255, 255), hAlign: 1, vAlign: 1,
  });

  // 根组件：RoleDisplay + 子件引用
  b.custom(DISPLAY_COMP, root, {
    nameLabel: { __id__: nameLabel },
    head: { __id__: head },
    clothNode: { __id__: cloth },
    weaponNode: { __id__: weapon },
    hpFillNode: { __id__: hpFill },
  });

  b.finish(OUT);
  ensureMeta(path.join(ASSETS, OUT, "BasicRole.prefab.meta"), PREFAB_UUID);
  console.log(`BasicRole.prefab generated (cloth: ${clothFrame ?? "空"}, title: ${titleFrame ?? "空"})`);
}

main();
