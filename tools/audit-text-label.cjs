#!/usr/bin/env node
/**
 * 文字单一来源审计（#1676）：UI prefab 里的文字只能用 `TextLabel.prefab` 的实例
 *
 * 为什么要有这条：文案的字号 / 行高 / 颜色散落在几百个 prefab 里，换一次字体或调一次行高
 * 就得全仓摸一遍；更糟的是「有的字走 `resources/font/global`、有的还是系统 Arial」这种
 * 半吊子状态——在真机上看不出来，一换字体立刻露馅（#1641 踩过）。
 * 现在只剩一条路：`ui/prefabs/lib/TextLabel.prefab` 的实例 + 差异走 override。
 *
 * 四条检查：
 * 1. **本体**：`TextLabel.prefab` 的 Label 必须指向 `resources/font/global.ttf`
 *    （`_font` 非空时 `_isSystemFontUsed` 必须 false，否则引擎仍按系统字体排版）、
 *    尺寸 / 锚点 / 对齐 / 行高齐全（实例的「缺省值」全靠它）；
 * 2. **不许有裸 `cc.Label`**：节点上直接挂 `cc.Label` 就算违规（`ALLOW` 里登记过的除外，
 *    每条都要写清「为什么不能换」与重开条件）；
 * 3. **实例必须有 `_string` override**：少了它运行时文案就是空串，而 prefab 里看着一切正常；
 * 4. **实例必须指向 TextLabel.prefab**：`asset.__uuid__` / `__expectedType__` 对得上。
 *
 * 空扫自证：全仓实例数与 prefab 数达不到下限就报错 —— 扫描逻辑写错（路径 / 正则）时
 * 「0 处违规」会伪装成通过。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const ASSETS = path.join(CLIENT, "assets");
const PREFABS = path.join(ASSETS, "ui/prefabs");
const TEXT_LABEL = path.join(PREFABS, "lib/TextLabel.prefab");

/**
 * 允许保留裸 `cc.Label` 的节点（键 = 相对 `client/assets` 的 prefab 路径）
 *
 * 每条都必须写清理由与重开条件 —— 这张表是「待办」不是「豁免」。
 */
const ALLOW = {
  "ui/prefabs/dialogs/DialogFrame.prefab": {
    nodes: ["Title", "Eyebrow"],
    why:
      "25 份弹窗在 editor_preview 里实例化外壳，靠 `Title|cc.Label` / `Eyebrow|cc.Label` 的 `_string` override " +
      "把标题写进编辑器预览。多层 `cc.TargetInfo.localID` 在 3.8.7 已实测可行（#1795：编辑器给嵌套实例内部的 Label " +
      "写 `_contentSize` 时落的是三段 localID），所以这条豁免**不再有技术理由**，只剩「DialogFrame 还没改成 " +
      "TextLabel 实例」这一条待办。重开条件：DialogFrame.prefab 的 Title/Eyebrow 换成 TextLabel 实例后清空本表",
  },
  "ui/prefabs/lib/InputField.prefab": {
    nodes: ["TEXT_LABEL", "PLACEHOLDER_LABEL"],
    why:
      "这两个名字是 EditBox 的**引擎约定**（edit-box.ts `_updateTextLabel` 按 `getChildByName('TEXT_LABEL')` " +
      "复用并 `getComponent(Label)` 直取）：换成 TextLabel 实例的话占位节点上没有 Label 组件，引擎会当场再 " +
      "addComponent 一枚默认 Label 叠出双份文字（#1819 用户实测）。名字必须一字不差、组件必须内联，" +
      "所以「文字单一来源」在这里让位给「引擎约定名字」。重开条件：引擎改掉按名查找的约定（不会）",
  },
};

const errors = [];
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
const relOf = (abs) => path.relative(ASSETS, abs).split(path.sep).join("/");

const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".prefab")) out.push(p);
  }
  return out;
};

// ── 1. 本体 ──
const textLabelUuid = JSON.parse(fs.readFileSync(`${TEXT_LABEL}.meta`, "utf8")).uuid;
const fontUuid = JSON.parse(fs.readFileSync(path.join(ASSETS, "resources/font/global.ttf.meta"), "utf8")).uuid;
{
  const objs = readJson("ui/prefabs/lib/TextLabel.prefab");
  const label = objs.find((o) => o && o.__type__ === "cc.Label");
  const ui = objs.find((o) => o && o.__type__ === "cc.UITransform");
  const node = objs.find((o) => o && o.__type__ === "cc.Node");
  if (!label || !ui || !node) {
    errors.push("TextLabel.prefab 结构不完整（缺 cc.Node / cc.UITransform / cc.Label）");
  } else {
    if (!label._font || label._font.__uuid__ !== fontUuid) {
      errors.push(`TextLabel.prefab 的 _font 不是 resources/font/global.ttf（实际 ${JSON.stringify(label._font)}）—— 换字体只覆盖这个文件`);
    }
    if (label._isSystemFontUsed !== false) {
      errors.push("TextLabel.prefab 的 _isSystemFontUsed 必须是 false —— 为 true 时引擎忽略 _font，仍用系统字体");
    }
    if (!label._font || label._font.__expectedType__ !== "cc.TTFFont") {
      errors.push("TextLabel.prefab 的 _font.__expectedType__ 必须是 cc.TTFFont（否则加载器按默认资源类型取，字体静默丢失）");
    }
    if (node._name !== "TextLabel") {
      errors.push(`TextLabel.prefab 的根节点名是 ${JSON.stringify(node._name)}，override 的 localID 靠它定位（见 PrefabBuilder.TEXT_LABEL_ROOT）`);
    }
    for (const key of ["_contentSize", "_anchorPoint"]) {
      if (!ui[key]) errors.push(`TextLabel.prefab 的 UITransform 缺 ${key} —— 实例的尺寸缺省值无处可回退`);
    }
    for (const key of ["_string", "_fontSize", "_lineHeight", "_color", "_horizontalAlign", "_verticalAlign", "_overflow"]) {
      if (!(key in label)) errors.push(`TextLabel.prefab 的 Label 缺 ${key}`);
    }
  }
}

// ── 2~4. 全仓扫 ──
let instances = 0;
let prefabCount = 0;
for (const file of walk(PREFABS)) {
  const rel = relOf(file);
  if (rel === "ui/prefabs/lib/TextLabel.prefab") continue;
  prefabCount += 1;
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const allow = ALLOW[rel]?.nodes ?? [];

  for (const node of objs) {
    if (!node || node.__type__ !== "cc.Node") continue;
    const info = node._prefab ? objs[node._prefab.__id__] : null;
    const isInstance = !!info && !!info.instance && (info.asset || {}).__uuid__ === textLabelUuid;

    if (isInstance) {
      instances += 1;
      if ((info.asset || {}).__expectedType__ !== "cc.Prefab") {
        errors.push(`${rel}: 文字实例 ${node._name} 的 asset.__expectedType__ 不是 cc.Prefab（加载器会当成别的资源）`);
      }
      const inst = objs[info.instance.__id__];
      const paths = (inst.propertyOverrides ?? []).map((r) => (objs[r.__id__]?.propertyPath ?? []).join("."));
      if (!paths.includes("_string")) {
        errors.push(`${rel}: 文字实例 ${node._name} 没有 _string override —— 运行时是空串，prefab 里却看着正常`);
      }
      if (!paths.includes("_fontSize")) {
        errors.push(`${rel}: 文字实例 ${node._name} 没有 _fontSize override —— 首帧按本体 14 号排版`);
      }
      // `propertyPath` 在、`value` 没了 = 运行时把属性设成 undefined（序列化时静默丢字段，肉眼看不出来）
      for (const ref of inst.propertyOverrides ?? []) {
        const ov = objs[ref.__id__];
        if (!ov || !("value" in ov)) {
          errors.push(`${rel}: 文字实例 ${node._name} 有一条空值 override（${(ov?.propertyPath ?? []).join(".")}）—— 运行时会把它设成 undefined`);
        }
      }
      continue;
    }

    const hasLabel = (node._components ?? []).some((r) => objs[r.__id__]?.__type__ === "cc.Label");
    if (hasLabel && !allow.includes(node._name)) {
      const hint = ALLOW[rel] ? `（本文件只允许 ${allow.join(" / ")}）` : "";
      errors.push(
        `${rel}: 节点 ${node._name} 上直接挂着 cc.Label${hint} —— ` +
          `改成 TextLabel 实例：有生成器的用 PrefabBuilder.text()，手建的跑 node client/tools/migrate-text-instances.cjs`,
      );
    }
  }
}

// ── 空扫自证：扫描逻辑写错时「0 处违规」会伪装成通过 ──
// 门槛只是「扫描器还活着」的下限，不是目标值：
// #1689 删掉弹窗的 editor_preview 后从 400+ 降到 250 上下（预览里那些示意文案整块消失）；
// 同一批又把 39 颗按钮收成 `lib/ToneButton.prefab` 实例（按钮的文案搬进库件），再降到 200 上下。
if (prefabCount < 50) errors.push(`只扫到 ${prefabCount} 个 prefab（预期 ≥50）—— 路径或扩展名判断写错了`);
if (instances < 180) errors.push(`只扫到 ${instances} 个文字实例（预期 ≥180）—— 实例判据写错了`);

if (errors.length) {
  console.error("✗ 文字单一来源（TextLabel.prefab）：\n");
  for (const e of errors) console.error(`  ${e}`);
  console.error("\n参考：client/tools/gen-text-label-prefab.cjs（本体）/ lib/prefab-builder.cjs 的 text()");
  process.exit(1);
}
console.log(`文字单一来源：${prefabCount} 个 prefab / ${instances} 个 TextLabel 实例，零裸 cc.Label（豁免 ${Object.keys(ALLOW).length} 处）`);
