#!/usr/bin/env node
/**
 * 世界地图「图节点模板」烘入器（#2157，静态样式全烘 prefab 收尾）
 *
 * #worldmap-static 上一批只把连线层 / 选中圈 / 图例烘进了 prefab，图节点本体
 * （光环 / 圆点 / 名字 / 等级 / 热区）仍在 WorldMapDialog.paintNodes 里运行时
 * new Node + addComponent(Graphics) + 写 fillColor/strokeColor/lineWidth + createLabel，
 * 样式与相对摆位全写在 configs/worldMap.ts（#2142 第一硬规则禁止）。
 *
 * 本脚本烘一枚 `world_map_node_tpl` 模板节点（挂 world_map_area 下、active=false
 * 作克隆源）：所有状态子件的颜色 / 直径 / 字号 / 相对偏移烘死在 prefab；运行时
 * WorldMapBody.renderNode 只 instantiate + 切子件 active + 填文字 + 摆快照落点，
 * 不写任何样式、不算任何静态位置。
 *
 * 四种视觉状态由子件 active 组合（与旧 paintNodes 的分支一一对应）：
 * - 主城：glow + dot_city_out + dot_city + name_city + lv
 * - 野外：dot_field + name_field
 * - 高段/Boss：dot_high + name_field
 * - 锁定：dot_locked + name_locked（主城锁定保留 glow + name_city + lv 但字压暗由 name_locked 顶替）
 *
 * 幂等：已有 world_map_node_tpl 就跳过，重复跑不产生副本。
 * 用法：node client/tools/gen-worldmap-nodes.cjs
 */
const patch = require("./lib/prefab-patch.cjs");
const { color } = require("./lib/prefab-builder.cjs");

const REL = "ui/prefabs/dialogs/WorldMapDialog.prefab";
const TPL = "world_map_node_tpl";

// 色值 = configs/tokens.ts 的镜像（烘进 prefab 后运行时不再引用）
const C = {
  glow: color(194, 146, 69, 40),
  gold3: color(194, 146, 69, 255),
  gold4: color(232, 200, 135, 255),
  gold5: color(247, 233, 198, 255),
  field: color(237, 226, 204, 128),
  high: color(255, 138, 98, 184),
  locked: color(237, 226, 204, 87),
  text3: color(237, 226, 204, 148),
  text4: color(237, 226, 204, 87),
};

function main() {
  const ctx = patch.load(REL);
  const { b } = ctx;
  const objs = b.objs;

  const areaId = patch.findNode(objs, "world_map_area");
  if (areaId < 0) throw new Error(`${REL}: 找不到 world_map_area`);
  // 回填 Body 组件引用（先记 id，commit 前写）
  const bodyId = objs.findIndex((o) => o && o.mapArea && o.hereBar && o.hereLabelNode);
  if (bodyId < 0) throw new Error(`${REL}: 找不到 WorldMapBody 序列化组件`);

  if (patch.hasChild(objs, areaId, TPL)) {
    console.log(`  skip ${TPL}: 模板已在位`);
  } else {
    // 克隆源：默认隐藏，直径 28×28（= 旧 glowRadius*2，覆盖圆 + 名字热区）
    const tpl = b.group(TPL, areaId, { w: 28, h: 28, active: false });
    b.fillCircle("wm_glow", tpl, { w: 28, h: 28, fill: C.glow });
    b.fillCircle("wm_dot_city_out", tpl, { w: 14, h: 14, fill: C.gold4 });
    b.fillCircle("wm_dot_city", tpl, { w: 12, h: 12, fill: C.gold3 });
    b.fillCircle("wm_dot_field", tpl, { w: 6, h: 6, fill: C.field });
    b.fillCircle("wm_dot_high", tpl, { w: 6, h: 6, fill: C.high });
    b.fillCircle("wm_dot_locked", tpl, { w: 6, h: 6, fill: C.locked });
    // 主城大字名在点上方（旧 y + radius + 14 = +20）
    b.text("wm_name_city", tpl, {
      x: 0, y: 20, w: 140, h: 20, fontSize: 16, text: "洛阳", color: C.gold5,
      hAlign: 1, vAlign: 1,
    });
    // 野外 / 高段小字名在点下方（旧 y - radius - 7 = -10）
    b.text("wm_name_field", tpl, {
      x: 0, y: -10, w: 84, h: 12, fontSize: 10, text: "沃玛森林", color: C.text3,
      hAlign: 1, vAlign: 1,
    });
    // 锁定名字：压暗（旧 text[4]）
    b.text("wm_name_locked", tpl, {
      x: 0, y: -10, w: 84, h: 12, fontSize: 10, text: "锁定地图", color: C.text4,
      hAlign: 1, vAlign: 1,
    });
    // 等级行在点下方（旧 y - radius - 6 = -12）
    b.text("wm_lv", tpl, {
      x: 0, y: -12, w: 140, h: 12, fontSize: 9, text: "Lv.55", color: C.gold3,
      hAlign: 1, vAlign: 1,
    });
    // 回填 Body @property（模板根在 commit 后才有最终 id，这里拿当前 id 即可：
    // patch.load 不重排既有节点，新增节点一律追加到数组末尾）
    objs[bodyId].nodeTemplate = { __id__: tpl };
    console.log(`  烘 ${TPL}: 9 子件（6 圆 + 3 文字）+ 等级行`);
  }

  // 已有模板时确保 Body 引用也在（幂等修复：模板在、property 漏绑的情况）
  if (!objs[bodyId].nodeTemplate) {
    const tplId = patch.findNode(objs, TPL);
    if (tplId >= 0) objs[bodyId].nodeTemplate = { __id__: tplId };
  }

  const stat = patch.commit(ctx);
  console.log(`ok ${REL}: nodeTemplate=${objs[bodyId].nodeTemplate?.__id__}（+${stat.nodes} nodes / +${stat.comps} comps）`);
}

if (require.main === module) main();
module.exports = { main, REL, TPL };
