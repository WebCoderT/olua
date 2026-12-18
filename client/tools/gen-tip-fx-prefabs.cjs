#!/usr/bin/env node
/**
 * tip-fx 静态 UI 工厂收敛 prefab 生成器（#2287）
 *
 * 产出三份公共件，替代 tip-fx.ts 里被删除的静态 UI 工厂：
 * - lib/FloatingText.prefab  九种飘字槽（普通 / 错误 / 伤害 / 格挡 / MISS / 战力升降 / 技能 / 经验）
 * - lib/SkillEffect.prefab   技能 / 状态特效节点（Sprite RAW + 不裁剪）
 * - lib/StatusIcon.prefab    状态图标（古铜描边底板 + 图标槽）
 *
 * 几何 / 字号 / 配色 / 描边全部烘进 prefab；运行时 View 只切 active、写动态文案、摆位 / 计时。
 * 幂等：prefab / View meta 的 uuid 固定，重跑只覆盖内容（CRLF→LF 后 hash 不变）。
 * 场景接线用最小补丁：只补四个场景根组件上的 prefab 字段，不动用户手摆节点（#2276 教训）。
 *
 * 用法：node client/tools/gen-tip-fx-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, prefabRef, color, TOKENS } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;
/** UiHelper.GLOBAL_FONT_UUID：飘字与旧 createLabel 用同一份全局字体 */
const GLOBAL_FONT = "621fa594-849f-483b-b60c-702eb27c17e2";
/** configs/tokens.ts 的 combat 配色（生成器只抄档位，不读运行时） */
const COMBAT = {
  damage: color(255, 156, 122),
  blocked: color(255, 200, 60),
  miss: color(255, 255, 255), // 旧 showDamageText 的 MISS 是 Color.WHITE，不是 tokens.combat.miss
  up: color(111, 191, 142),
  down: color(255, 138, 98),
  exp: color(232, 200, 135), // = gold4
};

const UUIDS = {
  "ui/prefabs/lib/FloatingText.prefab": "9e1b2c3d-4f50-4a61-8b7c-1d2e3f4a5b61",
  "ui/prefabs/lib/SkillEffect.prefab": "af2c3d4e-5061-4b72-9c8d-2e3f4a5b6c72",
  "ui/prefabs/lib/StatusIcon.prefab": "bf3d4e5f-6172-4c83-ad9e-3f4a5b6c7d83",
  "ui/components/common/FloatingTextView.ts.meta": "c14e5f60-7283-4d94-be0f-4a5b6c7d8e94",
  "ui/components/common/SkillEffectView.ts.meta": "d25f6071-8394-4ea5-c1f0-5b6c7d8e9fa5",
  "ui/components/common/StatusIconView.ts.meta": "e3607182-94a5-4fb6-d201-6c7d8e9f0ab6",
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}
function prefabMeta(name, uuid) {
  return { ver: "1.1.50", importer: "prefab", imported: true, uuid, files: [".json"], subMetas: {}, userData: { syncNodeName: name } };
}
function viewMeta(rel, uuid) {
  ensureMeta(rel, { ver: "4.0.24", importer: "typescript", imported: true, uuid, files: [], subMetas: {}, userData: {} });
}
function spriteProps(frameUuid = null, sizeMode = 1, trim = false) {
  return {
    _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: frameUuid ? { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" } : null,
    _type: 0, _fillType: 0, _sizeMode: sizeMode,
    _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 }, _fillStart: 0, _fillRange: 0,
    _trim: trim, _isFlipX: false, _isFlipY: false,
  };
}

/** 九种飘字：普通 / 错误带描边，其余按 tokens 配色；几何与字号来自 TIPS / uiTheme */
function buildFloatingText() {
  const rel = "ui/prefabs/lib/FloatingText.prefab";
  const b = new PrefabBuilder("FloatingText");
  const root = b.group("FloatingText", null, { w: 0, h: 0 });
  const opacity = b.component("cc.UIOpacity", root, { _opacity: 255 });
  const tipOutline = { color: T.surface[0], width: 2 };
  const variant = (name, w, h, fontSize, col, outline) =>
    b.label(name, root, { w, h, fontSize, color: col, font: GLOBAL_FONT, overflow: 1, active: false, outline });
  const slots = {
    tipMessageNode: b.label("tip_message", root, { w: 480, h: 24, fontSize: T.fontSize.f16, color: color(0, 255, 0), font: GLOBAL_FONT, overflow: 2, active: false, outline: tipOutline }),
    tipErrorNode: variant("tip_error", 480, 24, T.fontSize.f16, color(255, 0, 0), tipOutline),
    damageNode: variant("damage", 80, 24, T.fontSize.f18, COMBAT.damage),
    damageBlockedNode: variant("damage_blocked", 80, 24, T.fontSize.f18, COMBAT.blocked),
    damageMissNode: variant("damage_miss", 80, 24, T.fontSize.f18, COMBAT.miss),
    combatUpNode: variant("combat_up", 90, 18, T.fontSize.f14, COMBAT.up),
    combatDownNode: variant("combat_down", 90, 18, T.fontSize.f14, COMBAT.down),
    skillNode: variant("skill", 120, 20, T.fontSize.f14, T.gold[4]),
    expNode: variant("exp", 100, 20, T.fontSize.f14, COMBAT.exp),
  };
  const extra = {};
  for (const [key, id] of Object.entries(slots)) extra[key] = { __id__: id };
  b.custom(scriptType("ui/components/common/FloatingTextView.ts.meta"), root, extra);
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("FloatingText", UUIDS[rel]));
  console.log(`生成 ${out.path} nodes=${out.nodes}`);
}

function buildSkillEffect() {
  const rel = "ui/prefabs/lib/SkillEffect.prefab";
  const b = new PrefabBuilder("SkillEffect");
  const root = b.group("SkillEffect", null, { w: 0, h: 0 });
  b.component("cc.Sprite", root, spriteProps(null, 1, false)); // RAW + 不裁剪
  b.custom(scriptType("ui/components/common/SkillEffectView.ts.meta"), root, {});
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("SkillEffect", UUIDS[rel]));
  console.log(`生成 ${out.path} nodes=${out.nodes}`);
}

function buildStatusIcon() {
  const rel = "ui/prefabs/lib/StatusIcon.prefab";
  const b = new PrefabBuilder("StatusIcon");
  const root = b.group("StatusIcon", null, { w: 26, h: 26 });
  const plate = b.glassPanel("status_plate", root, {
    w: 26, h: 26, radius: T.radius.r1, fill: T.surface[2], border: T.line[3],
  });
  const art = b.group("status_art", root, { w: 20, h: 20 });
  b.component("cc.Sprite", art, spriteProps(null, 0));
  b.custom(scriptType("ui/components/common/StatusIconView.ts.meta"), root, {
    plateNode: { __id__: plate }, artNode: { __id__: art },
  });
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("StatusIcon", UUIDS[rel]));
  console.log(`生成 ${out.path} nodes=${out.nodes}`);
}

/** 场景最小补丁：只补根组件上的 prefab 字段，不动用户手摆节点 */
function patchScene(scene, componentRel, fields) {
  const file = path.join(ASSETS, `scenes/${scene}.scene`);
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const type = scriptType(componentRel);
  const component = objs.find((o) => o && o.__type__ === type);
  if (!component) throw new Error(`${scene}.scene 找不到 ${componentRel} 组件`);
  let changed = false;
  for (const [field, rel] of Object.entries(fields)) {
    const ref = prefabRef(rel);
    if (JSON.stringify(component[field]) !== JSON.stringify(ref)) {
      component[field] = ref;
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
    console.log(`patch scenes/${scene}.scene ${Object.keys(fields).join(",")}（幂等）`);
  }
}

function main() {
  for (const rel of Object.keys(UUIDS)) {
    if (rel.endsWith(".ts.meta")) viewMeta(rel, UUIDS[rel]);
  }
  buildFloatingText();
  buildSkillEffect();
  buildStatusIcon();
  const floating = { floatingTextPrefab: "ui/prefabs/lib/FloatingText.prefab" };
  const gameFields = {
    ...floating,
    skillEffectPrefab: "ui/prefabs/lib/SkillEffect.prefab",
    statusIconPrefab: "ui/prefabs/lib/StatusIcon.prefab",
  };
  patchScene("Game", "ui/Game.ts.meta", gameFields);
  patchScene("Login", "ui/Login.ts.meta", floating);
  patchScene("RoleSelector", "ui/RoleSelector.ts.meta", floating);
  patchScene("Loading", "ui/Loading.ts.meta", floating);
}

if (require.main === module) main();
module.exports = { main, UUIDS };
