/**
 * 弹窗骨架公共基类守点（#1857 批 4）
 *
 * A. DialogFrame / WardrobeFrame 继承 DialogFrameBase，公共头部字段与重排 / 尺寸 /
 *    编辑器摆位只在基类一份；两子类各留自己的静态 prefab（不同骨架，不能共用）。
 * B. prefab 里 Frame 组件的字段名与 TS @property（基类 + 子类）一一对应 —— Cocos 继承
 *    反序列化的实证，防「TS 挪进基类、prefab 没跟上」导致头部四件全空却不报错。
 * C. 刻意保留的差异：通用骨架 Label 直引 + bindDialogRoot + 关闭广播；总览骨架
 *    Node + getter + 三栏锚点 + 老关闭路径（#1717 口径不同批，别抽一半）。
 *
 * 反证：断开继承、改基类字段名、挪走静态 prefab，同一判定必须红。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

const BASE = "assets/ui/components/dialogs/DialogFrameBase.ts";
const base = read(BASE);
const commonFields = [
  "headDrag", "closeButtonNode", "titleRule",
  "titleInsetTop", "titleHeight", "titleWidthPadding",
  "ruleWidth", "ruleHeight", "ruleGap", "headDragHeight",
  "closeButtonInsetX", "closeButtonInsetY",
];
const diffs = {
  DialogFrame: { prefab: "DialogFrame", extra: ["titleLabel"] },
  WardrobeFrame: {
    prefab: "WardrobeFrame",
    extra: ["titleLabelNode", "listSlot", "centerSlot", "sideSlot", "buttonRowSlot"],
  },
};
const fieldDeclared = (src, field) => new RegExp(`public ${field}: [^;]+;`).test(src);

console.log("— A. 继承链与公共段 —");
check("DialogFrameBase 是 Component 子类且默认导出", /@ccclass\("DialogFrameBase"\)/.test(base) && /export default class DialogFrameBase extends Component/.test(base));
for (const [name, spec] of Object.entries(diffs)) {
  const src = read(`assets/ui/components/dialogs/${name}.ts`);
  check(`${name}: 继承 DialogFrameBase`, /extends DialogFrameBase/.test(src));
  check(`${name}: 静态 prefab 留在子类`, /private static prefab: Prefab \| null = null;/.test(src) && /static setPrefab\(/.test(src) && /static getPrefab\(/.test(src));
  check(`${name}: 不再各自重写 relayout / update / setSize / onLoad`, !/public relayout\(/.test(src) && !/protected update\(/.test(src) && !/public setSize\(/.test(src) && !/protected onLoad\(/.test(src));
  check(`${name}: 标题形态用 titleTarget 抹平`, /protected titleTarget\(\): Node \| null/.test(src));
}
check("公共几何字段都在基类", commonFields.every((f) => fieldDeclared(base, f)), commonFields.filter((f) => !fieldDeclared(base, f)).join(","));
check("公共行为只在基类一份", /protected onLoad\(\)/.test(base) && /protected update\(\)/.test(base) && /public setSize\(/.test(base) && /public relayout\(\)/.test(base));
check("基类不持有静态 prefab（两骨架各一份）", !/private static prefab/.test(base));

console.log("— B. 刻意差异留在子类 —");
const dialog = read("assets/ui/components/dialogs/DialogFrame.ts");
const wardrobe = read("assets/ui/components/dialogs/WardrobeFrame.ts");
check("通用骨架：Label 直引 + bindDialogRoot + 关闭广播", /@property\(\{ type: Label \}\)\s+public titleLabel/.test(dialog) && /public bindDialogRoot\(/.test(dialog) && /root\.emit\(DIALOG_CLOSE_EVENT\)/.test(dialog));
check("总览骨架：Node + getter + 三栏锚点 + 老关闭路径", /public titleLabelNode/.test(wardrobe) && ["listSlot", "centerSlot", "sideSlot", "buttonRowSlot"].every((f) => fieldDeclared(wardrobe, f)) && /=> this\.node\.destroy\(\)/.test(wardrobe));

console.log("— C. prefab 字段 ↔ TS @property 一一对应 —");
const BUILTIN = new Set([
  "__type__", "node", "_enabled", "_id", "_name", "_objFlags",
  "__prefab", "__editorExtras__", "__editorDetail__",
]);
for (const [name, spec] of Object.entries(diffs)) {
  const objs = JSON.parse(read(`assets/ui/prefabs/dialogs/${spec.prefab}.prefab`));
  const comp = objs.find((o) => o && o.headDrag && o.closeButtonNode && o.titleRule);
  check(`${name}: prefab 里能找到 Frame 组件`, !!comp);
  if (!comp) continue;
  const actual = Object.keys(comp).filter((k) => !BUILTIN.has(k)).sort();
  const expected = [...commonFields, ...spec.extra].sort();
  check(
    `${name}: prefab 字段与 TS 声明一一对应`,
    JSON.stringify(actual) === JSON.stringify(expected),
    `实际 ${actual.join(",")} / 期望 ${expected.join(",")}`,
  );
}

console.log("— D. 反证 —");
const brokenExtends = wardrobe.replace(/extends DialogFrameBase/, "extends Component");
check("反证：断开继承后继承断言必须红", !/extends DialogFrameBase/.test(brokenExtends) && /extends DialogFrameBase/.test(wardrobe));
const brokenField = base.replace(/public ruleGap: number/, "public ruleGapX: number");
check("反证：基类字段改名后字段断言必须红", !fieldDeclared(brokenField, "ruleGap") && fieldDeclared(base, "ruleGap"));
const brokenStatic = dialog.replace(/private static prefab: Prefab \| null = null;/, "");
check("反证：静态 prefab 挪走后守点必须红", !/private static prefab: Prefab \| null = null;/.test(brokenStatic) && /private static prefab: Prefab \| null = null;/.test(dialog));

if (failures === 0) {
  console.log("\nPASS：弹窗骨架公共基类（继承 / 字段 / prefab 反序列化 / 反证）全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
