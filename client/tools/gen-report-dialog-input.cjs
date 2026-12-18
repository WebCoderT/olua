/**
 * #2295：给 ReportDialog.prefab 的报告理由槽补一枚 InputField.prefab 静态实例。
 *
 * 原先举报弹窗的 EditBox 由 UiHelper.createInputBox 在运行时裸建（占位符字号 / 颜色 / 几何全在 TS）。
 * 现在几何、字号、占位符全部烘进 InputField 实例 override，运行时只取 EditBox 写动态文本 / 切 active。
 * 幂等：已有同名子节点直接跳过。
 */
const path = require("node:path");
const patch = require("./lib/prefab-patch.cjs");
const LIB_PARTS = require("./lib/lib-parts.cjs");

const REL = "ui/prefabs/dialogs/ReportDialog.prefab";
const SLOT = "report_reason_slot";
const INPUT_NAME = "report_reason";
const { vec3, size } = require("./lib/prefab-builder.cjs");

function main() {
  const ctx = patch.load(REL);
  const { b } = ctx;
  const objs = b.objs;
  const slot = patch.findNode(objs, SLOT);
  if (slot < 0) throw new Error(`${REL}: 找不到 ${SLOT}`);
  if (!patch.hasChild(objs, slot, INPUT_NAME)) {
    LIB_PARTS.addInputField(b, slot, {
      name: INPUT_NAME,
      w: 400, h: 30,
      placeholder: "补充说明（可留空）",
    });
  }
  const r = patch.commit(ctx);
  console.log(`patch ${REL} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

main();
