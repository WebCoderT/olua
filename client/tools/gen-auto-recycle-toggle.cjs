#!/usr/bin/env node
/**
 * 自动回收弹窗底部两枚静态勾选开关的来源
 *
 * 1. 生成 `ui/prefabs/lib/CheckToggle.prefab`：根节点 + SpriteSlot 勾选框 + TextLabel 文案 +
 *    CheckToggle 组件（组件只切贴图 / 回调，不拼 UI）；
 * 2. 原位给 `AutoRecycleDialog.prefab` 补两枚实例（自动回收 / 自动穿戴）并写回 Body 的
 *    `@property` 引用。只追加节点，不重烘整份 prefab —— 用户手调过的几何不会被覆盖。
 *
 * 文案从 `configs/texts.ts` 现读，避免生成器里再抄一份中文。
 */
const fs = require("fs");
const path = require("path");
const {
  PrefabBuilder,
  appendPrefabInstance,
  scriptType,
  vec3,
  size,
  TOKENS,
} = require("./lib/prefab-builder.cjs");
const { addSpriteSlot } = require("./lib/lib-parts.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const CHECK_REL = "ui/prefabs/lib/CheckToggle.prefab";
const HOST_REL = "ui/prefabs/dialogs/AutoRecycleDialog.prefab";
const CHECK_SCRIPT = "ui/components/common/CheckToggle.ts.meta";
const BODY_SCRIPT = "ui/components/dialogs/AutoRecycleBody.ts.meta";

function textOf(src, key) {
  const match = src.match(new RegExp(`(?:^|\\n)\\s*${key}:\\s*"([^"]*)"`));
  if (!match) throw new Error(`configs/texts.ts 里找不到 ${key}`);
  return match[1];
}

function buildCheckToggle() {
  for (const rel of [CHECK_REL + ".meta", CHECK_SCRIPT]) {
    if (!fs.existsSync(path.join(ASSETS, rel))) throw new Error(`缺 meta：${rel}`);
  }
  const b = new PrefabBuilder("CheckToggle");
  const root = b.group("CheckToggle", null, { w: 100, h: 36 });
  const check = addSpriteSlot(b, root, {
    name: "CheckToggleCheck", x: -38, y: 0, w: 16, h: 16,
  });
  const label = b.text("CheckToggleLabel", root, {
    x: 8, y: 0, w: 68, h: 20,
    // 快照 configs/tokens.ts 的 fontSize.f12 / text[1]（生成器读不了 TS）
    fontSize: 12, color: TOKENS.text[1], hAlign: 0,
    text: "",
  });
  b.custom(scriptType(CHECK_SCRIPT), root, {
    checkNode: { __id__: check },
    labelNode: { __id__: label },
    text: "",
    checked: false,
  });
  b.finish("ui/prefabs/lib");
}

function patchHost(texts) {
  const hostPath = path.join(ASSETS, HOST_REL);
  const objs = JSON.parse(fs.readFileSync(hostPath, "utf8"));
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) throw new Error(`${HOST_REL}: 找不到根节点`);
  const hasNode = (name) => objs.some((o) => o && o.__type__ === "cc.Node" && o._name === name);
  if (hasNode("auto_recycle_toggle_row") && hasNode("auto_wear_toggle_row")) {
    console.log("自动回收 / 自动穿戴开关已在 prefab 中，跳过");
    return;
  }
  const rootInfo = objs[objs[rootIdx]._prefab.__id__];
  const body = objs.find((o) => o && o.__type__ === scriptType(BODY_SCRIPT));
  if (!body) throw new Error(`${HOST_REL}: 找不到 AutoRecycleBody 组件`);
  const checkComp = `CheckToggle|${scriptType(CHECK_SCRIPT)}`;

  // 借用 builder 的实例追加逻辑（自己只提供 add() / objs / nodePaths / nestedRoots）
  const b = {
    objs,
    name: "AutoRecycleDialog",
    nodePaths: new Map([[rootIdx, "AutoRecycleDialog"]]),
    instanceCounts: new Map(),
    nestedRoots: (rootInfo.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__),
    add(obj) { objs.push(obj); return objs.length - 1; },
  };
  const specs = [
    { name: "auto_recycle_toggle_row", x: 92, text: texts.label_bag_auto_recycle, prop: "autoRecycleToggleNode" },
    { name: "auto_wear_toggle_row", x: 202, text: texts.label_bag_auto_wear, prop: "autoWearToggleNode" },
  ];
  for (const spec of specs) {
    if (hasNode(spec.name)) continue;
    const stub = appendPrefabInstance(b, rootIdx, {
      rel: CHECK_REL,
      name: spec.name,
      overrides: [
        { node: "CheckToggle", path: ["_lpos"], value: vec3(spec.x, -207, 0) },
        { node: "CheckToggle", path: ["_contentSize"], value: size(100, 36) },
        { comp: checkComp, path: ["text"], value: spec.text },
        { comp: checkComp, path: ["checked"], value: false },
      ],
    });
    body[spec.prop] = { __id__: stub };
  }
  rootInfo.nestedPrefabInstanceRoots = b.nestedRoots.map((id) => ({ __id__: id }));
  fs.writeFileSync(hostPath, JSON.stringify(objs, null, 2) + "\n");
  console.log(`已给 ${HOST_REL} 补上 ${specs.length} 枚勾选开关实例`);
}

function main() {
  const texts = fs.readFileSync(path.join(ASSETS, "configs/texts.ts"), "utf8");
  const values = {
    label_bag_auto_recycle: textOf(texts, "label_bag_auto_recycle"),
    label_bag_auto_wear: textOf(texts, "label_bag_auto_wear"),
  };
  buildCheckToggle();
  patchHost(values);
}

main();
