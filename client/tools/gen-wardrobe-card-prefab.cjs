#!/usr/bin/env node
/**
 * 生成 lib/WardrobeCard.prefab（#2178 三总览静态化）
 *
 * 总览左栏卡片的样式唯一来源：底色 / 圆徽 / 名称 / 三种徽标（佩戴 pill / 生效 pill /
 * 圆点）全部烘进 prefab。WardrobeCard.applyData() 只写 step / 名称 / 徽标 / 状态，
 * 运行时不 Graphics 现画、不写颜色字号（#1810 用户硬规则）。
 *
 * 三种徽标是常驻节点，运行时只切 active —— 编辑器里三枚都能看到、直接改。
 * 卡片本体尺寸镜像 configs/growth.wardrobeCardList：150×42、圆徽 24。
 *
 * 用法：node client/tools/gen-wardrobe-card-prefab.cjs
 */
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");
const { addCircle, addRoundPlate } = require("./lib/lib-parts.cjs");

const T = TOKENS;

function buildWardrobeCard() {
  const b = new PrefabBuilder("WardrobeCard");
  // #2178 复检：与手调 TitleUpgradeDialog 的 Card 完全一致（176×46 / 26 圆徽 / 名称框 100×18.9）
  const root = b.group("WardrobeCard", null, { w: 176, h: 46 });

  // 背景（Graphics 载体；fill / border 由组件 repaint 按选中态取 @property 画）
  const bg = b.group("Card_bg", root, { w: 176, h: 46 });
  const bgGfx = b.graphics(bg);

  // 阶号圆徽（Graphics 环 + TextLabel 字）
  const step = b.group("Card_step", root, { x: -67.447, y: 0, w: 26, h: 26 });
  const stepGfx = b.graphics(step);
  const stepLabel = b.text("step_label", step, { w: 26, h: 26, fontSize: T.fontSize.f11, text: "1", color: T.text[3], hAlign: 1, vAlign: 1 });
  // 名称（与 Card.prefab 手调位置/列宽对齐）
  const name = b.text("name", root, { x: -49.379, y: 0, w: 100, h: 18.9, fontSize: T.fontSize.f13, text: "", color: T.gold[4], hAlign: 0, vAlign: 1, overflow: 1 });

  // 三态徽标（常驻节点，运行时只切 active）
  // 佩戴 pill：金底深字
  const wear = addRoundPlate(b, root, { name: "wear_pill", x: 58, y: 0, w: 52, h: 16, fill: T.gold[3], radius: 8 });
  b.mountChildren(wear, () => {
    b.text("wear_pill_label", wear, { w: 52, h: 16, fontSize: T.fontSize.f11, text: "佩戴中", color: T.text.onGold, hAlign: 1, vAlign: 1 });
  });
  // 生效 pill：jade 边 + 卡片底，jade 字
  const effective = addRoundPlate(b, root, { name: "effective_pill", x: 58, y: 0, w: 52, h: 16, fill: T.surface.input, stroke: T.jade, lineWidth: 1, radius: 8 });
  b.mountChildren(effective, () => {
    b.text("effective_pill_label", effective, { w: 52, h: 16, fontSize: T.fontSize.f11, text: "生效中", color: T.jade, hAlign: 1, vAlign: 1 });
  });
  // 已获得圆点（5px 金点）
  const dot = addCircle(b, root, { name: "dot", x: 80, y: 0, w: 5, h: 5, fill: T.gold[3] });

  // 组件引用
  const ref = (id) => ({ __id__: id });
  b.component(scriptType("ui/components/common/WardrobeCard.ts.meta"), root, {
    bgGfx: ref(bgGfx),
    stepGfx: ref(stepGfx),
    stepLabelNode: ref(stepLabel),
    nameLabelNode: ref(name),
    wearPillNode: ref(wear),
    effectivePillNode: ref(effective),
    dotNode: ref(dot),
  });

  const out = b.finish("ui/prefabs/lib");
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

buildWardrobeCard();
