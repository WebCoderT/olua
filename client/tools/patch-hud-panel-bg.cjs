// 常驻 HUD 右上角小地图 / 右下角消息记录的底板统一为左上角信息栏同款半透明黑板。
//
// 背景：这两处的底板原来挂 VectorPlate（Graphics 每帧重画暖棕渐变 + 描边 + 铆钉）。
// VectorPlate 的 paintVerticalGradient / blendOver 采样色恒 alpha=255 —— 画不出半透明，
// 且 native 上反复重画会闪。左上角信息栏底板是静态 Sprite（lib/SpriteSlot.prefab 实例
// + npc-solid.png 白图 + surface.glass = rgba(25,18,9,219)），所见即所得、零重绘。
//
// 这两个 prefab 是编辑器形态手建（无生成器），故用对象图手术而非重生成。
// 幂等：角标已是 SpriteSlot / Plate 已是 Sprite 时跳过。编辑器若回写覆盖，重跑本脚本即可。
//
// 用法：node client/tools/patch-hud-panel-bg.cjs
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "assets/ui/prefabs");
const SMALL_MAP = path.join(ROOT, "hud/SmallMap.prefab");
const MESSAGE_LOG = path.join(ROOT, "hud/MessageLog.prefab");

// lib/SpriteSlot.prefab 内部 fileId（改组件属性 override 时 localID 直接用组件 fileId）
const SPRITE_SLOT_UUID = "6f14a224-adc1-4e6a-9b3b-be5ec1b50970";
const ROOT_FID = "gT8WavZiZHzVI9MtXnchpt";
const UITRANS_FID = "SRowkjhzvV9gPcOTaP3KqF";
const SPRITE_FID = "zfYW14mmFKepfHrW3f3tlj";
// surface.glass（tokens.ts）+ npc-solid.png 白图（左上角底板同款）
const GLASS = { __type__: "cc.Color", r: 25, g: 18, b: 9, a: 219 };
const SOLID_FRAME = { __uuid__: "3c6f7b8e-4d21-4f9a-9c30-8b5e2a1d7f44@f9941", __expectedType__: "cc.SpriteFrame" };

const vec3 = (x, y, z) => ({ __type__: "cc.Vec3", x, y, z });
const size = (width, height) => ({ __type__: "cc.Size", width, height });
const vec2 = (x, y) => ({ __type__: "cc.Vec2", x, y });

/** 全量重映射 {__id__} 引用；指向被摘对象的引用直接报错 */
function remap(objs, mapping, doomed) {
  const walk = (value, owner, key) => {
    if (Array.isArray(value)) {
      const filtered = value.filter((item) => !(item && typeof item === "object" && "__id__" in item && doomed.has(item.__id__)));
      if (owner && filtered.length !== value.length) owner[key] = filtered;
      for (const item of filtered) walk(item, item, null);
    } else if (value && typeof value === "object") {
      if ("__id__" in value) {
        const mapped = mapping.get(value.__id__);
        if (mapped === undefined) {
          throw new Error(`字段引用指向被摘对象 ${value.__id__}（${owner?._name ?? owner?.__type__ ?? "?"}.${key}）`);
        }
        value.__id__ = mapped;
      } else {
        for (const [k, item] of Object.entries(value)) walk(item, value, k);
      }
    }
  };
  for (const o of objs) walk(o, null, null);
}

/** 校验所有 {__id__} 都是界内整数 */
function assertNoDangling(objs, label) {
  for (const o of objs) {
    JSON.stringify(o, (key, value) => {
      if (value && typeof value === "object" && "__id__" in value) {
        if (!Number.isInteger(value.__id__) || value.__id__ < 0 || value.__id__ >= objs.length) {
          throw new Error(`[${label}] 悬挂引用 __id__=${value.__id__}（键 ${key}）—— 重映射不完整`);
        }
      }
      return value;
    });
  }
}

// ── 一、SmallMap/Panel：lib/Panel.prefab 实例 → lib/SpriteSlot.prefab 实例 ──
{
  const raw = JSON.parse(fs.readFileSync(SMALL_MAP, "utf8"));
  const panel = raw.find((o) => o.__type__ === "cc.Node" && o._name === "Panel");
  if (!panel) throw new Error("SmallMap.prefab 找不到 Panel 节点");
  const info = raw[panel._prefab.__id__];
  if (info.asset && info.asset.__uuid__ === SPRITE_SLOT_UUID) {
    console.log("SmallMap/Panel 已是 SpriteSlot 半透明黑板（幂等跳过）");
  } else {
    if (!info.instance) throw new Error("SmallMap/Panel 不是实例，结构已变，拒绝手术");
    const inst = raw[info.instance.__id__];
    // 1. 旧 override + targetInfo 全部进 doomed
    const doomed = new Set();
    for (const ref of inst.propertyOverrides) {
      doomed.add(ref.__id__);
      const ov = raw[ref.__id__];
      if (ov.targetInfo) doomed.add(ov.targetInfo.__id__);
    }
    // 2. 追加新的 targetInfo + override（先落在旧 id 空间，随后随全量 remap 一起重映射）
    const newRefs = [];
    const push = (localID, propertyPath, value) => {
      const ti = raw.length;
      raw.push({ __type__: "cc.TargetInfo", localID: [localID] });
      const ov = raw.length;
      raw.push({ __type__: "CCPropertyOverrideInfo", propertyPath, value, targetInfo: { __id__: ti } });
      newRefs.push({ __id__: ov });
    };
    const w = 304, h = 256;
    push(ROOT_FID, ["_name"], "Panel");
    push(ROOT_FID, ["_lpos"], vec3(0, 0, 0));
    push(ROOT_FID, ["_lrot"], { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 });
    push(ROOT_FID, ["_lscale"], vec3(1, 1, 1));
    push(ROOT_FID, ["_euler"], vec3(0, 0, 0));
    push(ROOT_FID, ["_active"], true);
    push(ROOT_FID, ["_layer"], 33554432);
    push(UITRANS_FID, ["_contentSize"], size(w, h));
    push(UITRANS_FID, ["_anchorPoint"], vec2(0.5, 0.5));
    push(SPRITE_FID, ["_color"], GLASS);
    push(SPRITE_FID, ["_spriteFrame"], SOLID_FRAME);
    push(SPRITE_FID, ["_type"], 0);
    push(SPRITE_FID, ["_fillType"], 0);
    push(SPRITE_FID, ["_sizeMode"], 0);
    push(SPRITE_FID, ["_fillCenter"], vec2(0, 0));
    push(SPRITE_FID, ["_fillStart"], 0);
    push(SPRITE_FID, ["_fillRange"], 0);
    push(SPRITE_FID, ["_isTrimmedMode"], true);
    push(SPRITE_FID, ["_useGrayscale"], false);
    push(SPRITE_FID, ["_atlas"], null);
    push(ROOT_FID, ["_contentSize"], size(w, h));
    // 3. 换实例源与根 fileId
    info.asset = { __uuid__: SPRITE_SLOT_UUID, __expectedType__: "cc.Prefab" };
    info.fileId = ROOT_FID;
    inst.propertyOverrides = newRefs;
    // 4. 摘除旧对象 + 全量重映射
    const mapping = new Map();
    let next = 0;
    for (let i = 0; i < raw.length; i += 1) if (!doomed.has(i)) mapping.set(i, next++);
    const kept = raw.filter((_, i) => !doomed.has(i));
    remap(kept, mapping, doomed);
    assertNoDangling(kept, "SmallMap");
    fs.writeFileSync(SMALL_MAP, `${JSON.stringify(kept, null, 2)}\n`);
    console.log(`SmallMap/Panel 改为 SpriteSlot 半透明黑板：删 ${doomed.size} 个旧 VectorPlate/Graphics override 对象，剩 ${kept.length} 个`);
  }
}

// ── 二、MessageLog/Plate：内联 VectorPlate 组件 → 内联 Sprite 组件 ──
{
  const raw = JSON.parse(fs.readFileSync(MESSAGE_LOG, "utf8"));
  const plate = raw.find((o) => o.__type__ === "cc.Node" && o._name === "Plate");
  if (!plate) throw new Error("MessageLog.prefab 找不到 Plate 节点");
  const vpRef = plate._components.find((c) => {
    const comp = raw[c.__id__];
    return comp && (comp.__type__ === "cc.Sprite" || comp.__type__.startsWith("8049bj"));
  });
  if (!vpRef) throw new Error("MessageLog/Plate 找不到底板组件");
  const comp = raw[vpRef.__id__];
  if (comp.__type__ === "cc.Sprite") {
    console.log("MessageLog/Plate 已是 Sprite 半透明黑板（幂等跳过）");
  } else {
    const keptPrefab = comp.__prefab;
    const keptNode = comp.node;
    // 重建为 Sprite（字段逐项照 lib/SpriteSlot.prefab 的 cc.Sprite）
    const sprite = {
      __type__: "cc.Sprite",
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: keptNode,
      _enabled: true,
      _id: "",
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: GLASS,
      _spriteFrame: SOLID_FRAME,
      _type: 0,
      _fillType: 0,
      _sizeMode: 0,
      _fillCenter: vec2(0, 0),
      _fillStart: 0,
      _fillRange: 0,
      _isTrimmedMode: true,
      _useGrayscale: false,
      _atlas: null,
      __prefab: keptPrefab,
    };
    raw[vpRef.__id__] = sprite;
    assertNoDangling(raw, "MessageLog");
    fs.writeFileSync(MESSAGE_LOG, `${JSON.stringify(raw, null, 2)}\n`);
    console.log("MessageLog/Plate 的 VectorPlate 换成 Sprite 半透明黑板");
  }
}
