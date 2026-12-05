#!/usr/bin/env node
/**
 * 活动入口条 prefab 生成器（#1958）
 *
 * 生成 `ui/prefabs/hud/ActStrip.prefab`（+ 固定 uuid 的 .meta）：
 * 小地图面板上方一行的活动入口条，304×30，锚点中心 (0.5,0.5)：
 * - 左端「活动」标签（TextLabel 实例）
 * - 三颗活动砖（幸运抽奖 / 世界首领 / 行会争霸）：每砖 = 圆盘 Logo（RoundPlate 实例）+
 *   单字 Glyph（TextLabel 实例）+ 功能名（TextLabel 实例）；抽奖砖带未领红点（Circle 实例，默认隐藏）
 *
 * 静态件全烘进 prefab（#1810）：从 SmallMap.prefab 拆出（#1958），**几何与配色逐字段镜像现值**，
 * 视觉零变化。运行时（`ActivityStrip` Node 子类）构造收养场景实例（gen-game-scene.cjs 烘进
 * Game.scene），只接线：第一砖开抽奖弹窗、锁定砖弹「暂未开放」、红点显隐。
 *
 * 同时对 `SmallMap.prefab` 做**摘除手术**（幂等）：ActStrip 已是独立 prefab，小地图不再持有
 * 这棵子树 —— SmallMap 无专属生成器（编辑器形态），手术按对象引用图摘除并全量重映射
 * `__id__`，摘完断言无悬挂引用。
 *
 * 用法：node client/tools/gen-act-strip-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, color } = require("./lib/prefab-builder.cjs");
const { addRoundPlate, addCircle } = require("./lib/lib-parts.cjs");

const OUT = path.join(__dirname, "../assets/ui/prefabs/hud/ActStrip.prefab");
const SMALL_MAP = path.join(__dirname, "../assets/ui/prefabs/hud/SmallMap.prefab");
const UUID = "3b6f1a52-9c47-4e8b-a2d1-5f80c3d7b6e9"; // Game.scene actStripNode 引用它

/** 与 SmallMap.prefab 原子树逐字段一致（#1958 拆分：视觉零变化） */
const GEOM = {
  width: 304,
  height: 30,
  /** 屏幕（HUD 层中心原点）位置 = 原 SmallMap(788,398) + ActStrip 相对 (0,151) */
  x: 788,
  y: 549,
  label: { x: -138, y: 0, w: 29, h: 19, lineHeight: 16, color: color(247, 233, 198, 255), spacingX: 2 },
  tiles: [
    {
      name: "ActLottery", x: -72,
      glyph: "抽", glyphColor: color(243, 222, 166, 255),
      label: "幸运抽奖", labelColor: color(243, 222, 166, 255),
      fill: color(26, 18, 9, 255), stroke: color(217, 162, 39, 191),
      /** 抽奖砖（act--hot）：金描边 + 未领红点（默认隐藏，setLotteryDot 点亮） */
      dot: { fill: color(224, 86, 47, 255) },
    },
    {
      name: "ActBoss", x: 20,
      glyph: "首", glyphColor: color(93, 80, 54, 255),
      label: "世界首领", labelColor: color(237, 226, 204, 82),
      fill: color(10, 7, 4, 255), stroke: color(56, 42, 20, 255),
    },
    {
      name: "ActGuild", x: 112,
      glyph: "会", glyphColor: color(93, 80, 54, 255),
      label: "行会争霸", labelColor: color(237, 226, 204, 82),
      fill: color(10, 7, 4, 255), stroke: color(56, 42, 20, 255),
    },
  ],
};

function build() {
  const b = new PrefabBuilder("ActStrip");
  const root = b.node("ActStrip", null, { x: GEOM.x, y: GEOM.y });
  b.ui(root, GEOM.width, GEOM.height);

  // ① 左端「活动」标签（TextLabel 实例）
  b.text("ActLabel", root, {
    x: GEOM.label.x, y: GEOM.label.y, w: GEOM.label.w, h: GEOM.label.h,
    text: "活动", fontSize: 12, lineHeight: GEOM.label.lineHeight,
    color: GEOM.label.color, spacingX: GEOM.label.spacingX,
  });

  // ② 三颗活动砖：圆盘 Logo + 单字 Glyph + 功能名（全部 lib 实例，砖身只是纯容器）
  for (const tile of GEOM.tiles) {
    const brick = b.group(tile.name, root, { x: tile.x, y: 0, w: 81, h: 30 });
    addRoundPlate(b, brick, {
      name: `${tile.name}Logo`, x: -25, y: 0, w: 24, h: 24,
      fill: tile.fill, stroke: tile.stroke, lineWidth: 1, radius: 4,
    });
    b.text(`${tile.name}Glyph`, brick, {
      x: -25, y: 0, w: 24, h: 24, text: tile.glyph, fontSize: 12, lineHeight: 14, color: tile.glyphColor,
    });
    b.text(`${tile.name}Name`, brick, {
      x: 13, y: 0, w: 42, h: 16, text: tile.label, fontSize: 10, lineHeight: 12, color: tile.labelColor,
    });
    if (tile.dot) {
      addCircle(b, brick, {
        name: "ActLotteryDot", x: -18, y: 11, w: 7, h: 7, fill: tile.dot.fill, active: false,
      });
    }
  }

  const out = b.finish("ui/prefabs/hud");
  console.log(`${out.path}  节点 ${out.nodes} / 组件 ${out.components} / objects ${out.objects}`);
}

build();

// meta：固定 uuid，Game.scene 的 actStripNode 实例引用它
fs.writeFileSync(
  `${OUT}.meta`,
  JSON.stringify(
    {
      ver: "4.0.24",
      importer: "prefab",
      imported: true,
      uuid: UUID,
      files: [".json"],
      subMetas: {},
      userData: { syncNodeName: "ActStrip" },
    },
    null,
    2,
  ) + "\n",
);
console.log("written", OUT, "(+ meta)");

//#region SmallMap.prefab 摘除手术（幂等）

/** 沿结构性引用收集 ActStrip 子树的全部对象（不含 _parent 回指） */
function collectSubtree(objs, rootId) {
  const keep = new Set();
  const visit = (id) => {
    if (keep.has(id)) return;
    keep.add(id);
    const o = objs[id];
    if (!o || typeof o !== "object") return;
    for (const [key, value] of Object.entries(o)) {
      // `_parent` / `prefabRootNode` 回指宿主；PrefabInfo.root 永远指宿主 prefab 根、
      // PrefabInfo.asset 指本文件头对象（或 uuid）—— 都是资产级回指。
      // 子树节点靠自身 `_prefab` 边把 compInfo 收进来，不需要再从 compInfo 往外走。
      if (key === "_parent" || key === "prefabRootNode") continue;
      if (o.__type__ === "cc.PrefabInfo" && (key === "root" || key === "asset")) continue;
      if (value && typeof value === "object" && "__id__" in value) visit(value.__id__);
      else if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === "object" && "__id__" in item) visit(item.__id__);
        }
      }
    }
  };
  visit(rootId);
  return keep;
}

/** 全量重映射剩余对象里的 {__id__} 引用 */
function remap(objs, mapping, doomed) {
  const walk = (value, owner, key) => {
    if (Array.isArray(value)) {
      // 数组里指向被摘对象的引用（父 _children 里的子树根）直接移除
      const filtered = value.filter(
        (item) => !(item && typeof item === "object" && "__id__" in item && doomed.has(item.__id__)),
      );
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

const raw = JSON.parse(fs.readFileSync(SMALL_MAP, "utf8"));
const stripId = raw.findIndex(
  (o) => o && o.__type__ === "cc.Node" && o._name === "ActStrip" && o._prefab,
);
if (stripId < 0) {
  console.log("SmallMap.prefab 已无 ActStrip 子树（幂等跳过）");
} else {
  const doomed = collectSubtree(raw, stripId);
  // 根节点必须在保留集里（ActStrip 挂在 SmallMap 根下，子树引用不含根）
  if (doomed.has(1)) throw new Error("摘除集合覆盖了 SmallMap 根节点 —— 引用收集有误");
  // 根 _children 移除 ActStrip 引用（数组项过滤；找不到说明摘错了）
  const children = raw[1]._children ?? [];
  const keptChildren = children.filter((ref) => !doomed.has(ref.__id__));
  if (keptChildren.length === children.length) throw new Error("根 _children 里没有 ActStrip 引用 —— 摘错对象了");
  raw[1]._children = keptChildren;

  const mapping = new Map();
  let next = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (!doomed.has(i)) mapping.set(i, next++);
  }
  const kept = raw.filter((_, i) => !doomed.has(i));
  remap(kept, mapping, doomed);
  // 校验：重映射后所有 __id__ 都是界内数字（undefined 也算悬挂）
  for (const o of kept) {
    JSON.stringify(o, (key, value) => {
      if (value && typeof value === "object" && "__id__" in value) {
        if (!Number.isInteger(value.__id__) || value.__id__ < 0 || value.__id__ >= kept.length) {
          throw new Error(`悬挂引用 __id__=${value.__id__}（键 ${key}）—— 重映射不完整`);
        }
      }
      return value;
    });
  }
  fs.writeFileSync(SMALL_MAP, `${JSON.stringify(kept, null, 2)}\n`);
  console.log(`SmallMap.prefab 摘除 ActStrip 子树：删 ${doomed.size} 个对象，剩 ${kept.length} 个`);
}

//#endregion
