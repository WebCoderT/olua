#!/usr/bin/env node
/**
 * 把列表空态文字烘进本体 prefab（#2213 P0 收尾）
 *
 * 改前 `dialog-kit.createListEmpty` 用 `UiHelper.createLabel` 在运行时现造一行灰字，
 * LeaderboardDialog / PartyDialog 各往内容容器 addChild —— 编辑器打开 prefab 看不到空态，
 * 且几何 / 字号 / 颜色全在 TS 里，和 prefab 是两套真相。
 *
 * 现在空态唯一来源是本生成器：
 * - `leaderboard_empty` 挂 LeaderboardFrame.prefab 的 `list_slot`（与滚动内容容器同级，
 *   因此 `clearChildren(listContent)` 不会把它销毁）；
 * - `party_empty` 挂 PartyDialog.prefab 的 `party_member_list`（同上，三个页签共用一枚）；
 * - 两枚都是 `TextLabel.prefab` 嵌套实例，灰字 / 字号 / 尺寸 / 居中全烘在 prefab；
 * - 各自 Body 组件的 `emptyNode` 指向该节点，运行时只写 string、切 active。
 *
 * 幂等：节点与字段都在位就跳过；重跑无 diff、无新 fileId。
 *
 * 用法：node client/tools/gen-list-empty-prefab.cjs
 */
const patch = require("./lib/prefab-patch.cjs");
const { scriptType } = require("./lib/prefab-builder.cjs");

/** T.text[3]：次要说明灰字（#EDE2CC / 148） */
const DIM = { r: 237, g: 226, b: 204, a: 148 };

const SPECS = [
  {
    rel: "ui/prefabs/dialogs/LeaderboardFrame.prefab",
    comp: "ui/components/dialogs/LeaderboardFrame.ts.meta",
    viewport: "list_slot",
    name: "leaderboard_empty",
    prop: "emptyNode",
    w: 558,
    h: 250,
    fontSize: 13,
  },
  {
    rel: "ui/prefabs/dialogs/PartyDialog.prefab",
    comp: "ui/components/dialogs/PartyBody.ts.meta",
    viewport: "party_member_list",
    name: "party_empty",
    prop: "emptyNode",
    w: 552,
    h: 32,
    fontSize: 11,
  },
];

function patchOne(spec) {
  const ctx = patch.load(spec.rel);
  const { b } = ctx;
  const objs = b.objs;

  const viewport = patch.findNode(objs, spec.viewport);
  if (viewport < 0) throw new Error(`${spec.rel}: 找不到视口 ${spec.viewport}`);

  const type = scriptType(spec.comp);
  const component = objs.find((o) => o && o.__type__ === type);
  if (!component) throw new Error(`${spec.rel}: 找不到组件 ${spec.comp}`);

  let empty = patch.findNode(objs, spec.name);
  const wired = empty >= 0 && component[spec.prop] && component[spec.prop].__id__ === empty;
  if (wired) {
    console.log(`${spec.rel}: ${spec.name} 与 ${spec.prop} 已就位，跳过（幂等）`);
    return;
  }

  if (empty < 0) {
    empty = b.text(spec.name, viewport, {
      x: 0,
      y: 0,
      w: spec.w,
      h: spec.h,
      fontSize: spec.fontSize,
      color: DIM,
      text: "暂无数据",
      active: false,
    });
  }
  component[spec.prop] = { __id__: empty };

  const r = patch.commit(ctx);
  console.log(`patch ${spec.rel}: +${spec.name} → ${spec.prop}（nodes=${r.nodes} comps=${r.comps}）`);
}

for (const spec of SPECS) patchOne(spec);
