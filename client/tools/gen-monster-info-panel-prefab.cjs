#!/usr/bin/env node
/**
 * 幂等 patch ui/prefabs/hud/MonsterInfoPanel.prefab：头像框静态几何烘进 prefab（#2213 P0）
 *
 * 改造前 `MonsterInfoPanelView.paintAvatarFrame()` 在 onLoad 里 addComponent(Graphics) 现画
 * 「描边色圆角矩形 + 内缩 1px 底色」——Graphics 指令进不了 prefab，编辑器打开只看到空槽。
 * 现在改为在 `MonsterAvatarFrame` 下挂一枚 lib/GlassPanel 嵌套实例（plate 节点），
 * 圆角 / 描边色 / 内缩底全部以组件 @property override 序列化；头像贴图仍叠在 plate 之上。
 *
 * 几何与配色是改造前 TS 的常量快照（.cjs 读不了 TS，改版面同步这里）：
 *   frame = 56×64（frame 节点 UITransform.contentSize），radius = T.radius.r2 = 4，
 *   border = 序列化 avatarBorder = (198,58,32,128)，fill = T.surface[2] = (25,18,9,255)。
 *
 * 同时删掉根组件上不再使用的 `avatarBorder` 字段（真相源回到 prefab 的 GlassPanel.border）。
 * 血条仍是矢量填充（随血量变），保持运行时 GameUiHelper.createVectorBar 不动。
 *
 * 用法：node client/tools/gen-monster-info-panel-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { color, TOKENS } = require("./lib/prefab-builder.cjs");

const PREFAB = "ui/prefabs/hud/MonsterInfoPanel.prefab";
const GLASS_PANEL_REL = "ui/prefabs/lib/GlassPanel.prefab";
/** GlassPanel 组件在 lib/GlassPanel.prefab 里的 CompPrefabInfo.fileId（= scriptType 压缩 uuid） */
const GLASS_COMP = "GlassPanel|49c64CfpnZCOLKIPOa4dgJQ";
const PLATE_NAME = "MonsterAvatarFramePlate";
const FRAME_NAME = "MonsterAvatarFrame";

/** 改造前 paintAvatarFrame 的常量快照 */
const FRAME = {
  width: 56,
  height: 64,
  radius: TOKENS.radius.r2, // 4
  border: color(198, 58, 32, 128), // 序列化 avatarBorder（T.ember[2] + a128）
  fill: TOKENS.surface[2], // (25,18,9,255) = 原 graphics.fillColor = T.surface[2]
};

function main() {
  const ctx = patch.load(PREFAB);
  const objs = ctx.b.objs;
  const frameId = patch.findNode(objs, FRAME_NAME);
  if (frameId < 0) throw new Error(`${PREFAB}: 找不到 ${FRAME_NAME}`);

  // 幂等：plate 已在位就不再追加（重跑只可能删多余字段，不产生新节点）
  if (!patch.hasChild(objs, frameId, PLATE_NAME)) {
    ctx.b.instance(frameId, {
      rel: GLASS_PANEL_REL,
      name: PLATE_NAME,
      index: 0, // 底板先画，头像贴图 MonsterAvatarPic 叠在上面
      overrides: [
        { node: "GlassPanel", path: ["_contentSize"], value: { __type__: "cc.Size", width: FRAME.width, height: FRAME.height } },
        { comp: GLASS_COMP, path: ["fill"], value: FRAME.fill },
        { comp: GLASS_COMP, path: ["border"], value: FRAME.border },
        { comp: GLASS_COMP, path: ["radius"], value: FRAME.radius },
      ],
    });
  }

  // 真相源回到 prefab：组件上不再持有 avatarBorder
  const rootComp = objs.find((o) => o && "avatarFrameNode" in o && "hpFill" in o);
  if (!rootComp) throw new Error(`${PREFAB}: 找不到 MonsterInfoPanelView 组件`);
  delete rootComp.avatarBorder;

  const r = patch.commit(ctx);
  console.log(`patch ${PREFAB} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

main();
