#!/usr/bin/env node
/**
 * 公告跑马灯 prefab 生成器（#1955）
 *
 * 生成 `ui/prefabs/hud/AnnouncementMarquee.prefab`（+ 固定 uuid 的 .meta）：
 * 游戏界面**上方满宽**的一条横向文字滚动行，1920×52，锚点顶中 (0.5,1)，贴在 Canvas 顶边。
 *
 * 静态件全烘进 prefab（#1810）：
 * - 满宽玻璃底板（GlassPanel 实例）
 * - 左端「公告」标签（TextLabel 实例）
 * - 视口遮罩（cc.Mask 矩形裁剪）：文字只在中间可视区出现、出界即裁
 * - 滚动文字（TextLabel 实例，初始空串、锚点左中，运行时由代码写 string + tween x）
 *
 * 运行时（`AnnouncementMarquee` Node 子类）：构造收养场景实例子件（gen-game-scene.cjs 烘进
 * Game.scene），收到 realtime 的 `announcementMarquee` 帧播一遍，滚完隐藏；客户端零存储。
 *
 * 用法：node client/tools/gen-announcement-marquee-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, color, TOKENS } = require("./lib/prefab-builder.cjs");
const { addGlassPanel } = require("./lib/lib-parts.cjs");

const T = TOKENS;
const OUT = path.join(__dirname, "../assets/ui/prefabs/hud/AnnouncementMarquee.prefab");
const UUID = "8c1f4a76-2d90-4e13-b58a-3f7d6e0a9c24"; // Game.scene announcementMarqueeNode 引用它

/** 与运行时契约（configs/hud.announcementMarqueePrefab.nodes）逐字对应 */
const GEOM = {
  width: 1920,
  height: 52,
  y: 540, // 锚点顶中，贴 Canvas 顶边（Canvas 中心 960,540 / 1920×1080）
  plate: { fill: color(12, 14, 20, 214), border: T.line[2], radius: 0 },
  tag: { x: -880, y: 0, w: 64, h: 28, fontSize: 15, color: T.gold[4] },
  // 视口：左端给标签让位，右缘到屏幕边；文字从左中锚点起跑
  viewport: { x: 40, y: 0, w: 1780, h: 40 },
  text: { x: 0, y: 0, w: 1600, h: 32, fontSize: 18, color: T.text[1] },
};

function build() {
  const b = new PrefabBuilder("AnnouncementMarquee");
  const root = b.node("AnnouncementMarquee", null, { x: 0, y: GEOM.y });
  b.ui(root, GEOM.width, GEOM.height, [0.5, 1]);

  // ① 满宽底板（GlassPanel 实例：圆角/描边/配色来自 lib 件，override 尺寸与配色）
  addGlassPanel(b, root, {
    name: "MarqueePlate",
    x: 0,
    y: -GEOM.height / 2, // 锚点顶中：底板中心在根下方半个条高
    w: GEOM.width,
    h: GEOM.height,
    fill: GEOM.plate.fill,
    border: GEOM.plate.border,
    radius: GEOM.plate.radius,
  });

  // ② 左端「公告」标签（TextLabel 实例）
  b.text("MarqueeTag", root, {
    x: GEOM.tag.x,
    y: GEOM.tag.y - GEOM.height / 2,
    w: GEOM.tag.w,
    h: GEOM.tag.h,
    text: "公告",
    fontSize: GEOM.tag.fontSize,
    color: GEOM.tag.color,
    hAlign: 1,
    vAlign: 1,
    bold: true,
  });

  // ③ 视口遮罩（cc.Mask 矩形）：只裁剪，不拦点击；文字出界即裁
  const viewport = b.group("MarqueeViewport", root, {
    x: GEOM.viewport.x,
    y: GEOM.viewport.y - GEOM.height / 2,
    w: GEOM.viewport.w,
    h: GEOM.viewport.h,
  });
  b.component("cc.Mask", viewport, {
    _materials: [],
    _visFlags: 0,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255, 255),
    _type: 0, // 矩形裁剪
    _inverted: false,
    _segments: 64,
  });

  // ④ 滚动文字（TextLabel 实例，锚点左中、overflow 不换行）：运行时写 string + tween x
  b.text("MarqueeText", viewport, {
    x: GEOM.text.x,
    y: GEOM.text.y,
    w: GEOM.text.w,
    h: GEOM.text.h,
    text: "",
    fontSize: GEOM.text.fontSize,
    color: GEOM.text.color,
    hAlign: 0, // 左对齐
    vAlign: 1,
    anchor: [0, 0.5], // 左中锚点：x 就是文字左缘，便于从右缘外滚入
    overflow: 0, // NONE：不裁字，长串由代码按字数撑宽
  });

  const out = b.finish("ui/prefabs/hud");
  console.log(`${out.path}  节点 ${out.nodes} / 组件 ${out.components} / objects ${out.objects}`);
}

build();

// meta：固定 uuid，Game.scene 的 announcementMarqueeNode 实例引用它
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
      userData: { syncNodeName: "AnnouncementMarquee" },
    },
    null,
    2,
  ) + "\n",
);
console.log("written", OUT, "(+ meta)");
