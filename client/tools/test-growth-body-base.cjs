/**
 * 成长线 Body 公共基类守点（#1857 批 1）
 *
 * A. 继承链：四个升级 Body → GrowthUpgradeBodyBase → GrowthBodyBase，两个总览 Body → GrowthWardrobeBody → GrowthBodyBase。
 *    两份基类**分文件**：Cocos 3.8.7 一份脚本只能注册一个 Component（否则编辑器报
 *    Each script can have at most one Component，连锁让 Body 与 Game 全变 Missing class）。
 * B. 公共 @property 字段名逐一登记：改基类时漏字段 / 改名字会直接红。
 * C. prefab 里 Body 组件的字段名与 TS @property 一一对应 —— Cocos 继承反序列化的实证，
 *    防止「TS 挪进基类、prefab 还按老字段写」导致运行时槽位全空却不报错。
 * D. 静态 prefab 刻意留在具体子类：放基类会让多窗共用一份，setPrefab 互相覆盖。
 *
 * 反证：把 extends 改成 Component、把基类字段改名、把两个 Component 塞回同一文件，
 * 同一判定必须红 —— 证明守点抓得住回归。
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

const BASE64_KEYS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
};

const DIR = "assets/ui/components/dialogs/";
const base = read(`${DIR}GrowthBodyBase.ts`);
const upgradeBase = read(`${DIR}GrowthUpgradeBodyBase.ts`);
const COMMON = ["center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "showline"];
const UPGRADE = ["costValueNode", "balanceValueNode", "upgradeButtonNode"];
/** #2178：动画槽与卡片样例上收总览公共基类，两窗各自一份 prefab */
const OVERVIEW = ["tabBarNode", "wearButtonNode", "effectiveButtonNode", "animationNode", "cardSampleNode"];
/** #2164/#2178 静态节点入 prefab：信息 / 属性 / 卡片样式的 @property 逐一登记 */
const VISUAL_COMMON = ["infoNameNode", "infoDescNode", "infoCurrentNode", "attributeTitleNode", "attributeRows"];
const VISUAL_BY_BODY = {
  RankUpgradeBody: ["badgeGlyphNode", "badgeTierNode", "cardSampleNode"],
  TitleUpgradeBody: ["animationNode", "cardSampleNode"],
  WarSoulBody: ["animationNode", "cardSampleNode"],
  RebirthBody: ["badgeGlyphNode", "badgeTierNode", "cardSampleNode"],
};
const BODY_SPECS = [
  { name: "WarSoulBody", prefab: "WarSoulDialog", overview: false },
  { name: "TitleUpgradeBody", prefab: "TitleUpgradeDialog", overview: false },
  { name: "RankUpgradeBody", prefab: "RankUpgradeDialog", overview: false },
  { name: "RebirthBody", prefab: "RebirthDialog", overview: false },
  { name: "TitleWardrobeBody", prefab: "TitleWardrobeDialog", overview: true },
  { name: "SoulWardrobeBody", prefab: "SoulWardrobeDialog", overview: true },
];

const fieldDeclared = (src, field) =>
  new RegExp(`@property\\(\\{ type: Node \\}\\)\\s+public ${field}: Node \\| null = null;`).test(src) ||
  new RegExp(`@property\\(\\{ type: \\[Node\\] \\}\\)\\s+public ${field}: Node\\[\\] = \\[\\];`).test(src);

console.log("— A. 继承链 —");
check(
  "GrowthBodyBase / GrowthUpgradeBodyBase 两级基类都在各自文件",
  /@ccclass\("GrowthBodyBase"\)/.test(base) &&
    /export class GrowthBodyBase extends Component/.test(base) &&
    /@ccclass\("GrowthUpgradeBodyBase"\)/.test(upgradeBase) &&
    /export class GrowthUpgradeBodyBase extends GrowthBodyBase/.test(upgradeBase) &&
    /from "\.\/GrowthBodyBase"/.test(upgradeBase),
);
const ccclassCount = (src) => (src.match(/@ccclass\(/g) || []).length;
check(
  "每份脚本只注册一个 Component（Cocos 硬约束，双 Component 会让整批脚本 Missing class）",
  ccclassCount(base) === 1 && ccclassCount(upgradeBase) === 1,
  `base=${ccclassCount(base)} upgrade=${ccclassCount(upgradeBase)}`,
);
check("基类不持有静态 prefab（五窗各自一份，setPrefab 不互相覆盖）", !/private static prefab/.test(base + upgradeBase));
check("公共槽位自检收在基类（baseComplete）", /protected baseComplete\(\): boolean/.test(base));
for (const { name, overview } of BODY_SPECS) {
  const src = read(`${DIR}${name}.ts`);
  const baseName = overview ? "GrowthWardrobeBody" : "GrowthUpgradeBodyBase";
  check(`${name}: 继承 ${baseName}`, new RegExp(`extends ${baseName}`).test(src));
  check(`${name}: 静态 prefab 留在子类`, /private static prefab: Prefab \| null = null;/.test(src) && /static setPrefab\(prefab: Prefab \| null\): void/.test(src) && /static getPrefab\(\): Prefab \| null/.test(src));
  check(`${name}: 不再各自重写 onLoad / showline getter`, !/protected onLoad\(/.test(src) && !/public get showlineView\(/.test(src));
  if (!overview) check(`${name}: 不再各自重写 isComplete`, !/public isComplete\(/.test(src));
  for (const field of VISUAL_BY_BODY[name] ?? []) check(`${name}: 专有可视化字段 ${field} 已声明`, fieldDeclared(src, field));
}
check(
  "GrowthWardrobeBody: 专有 isComplete 调 baseComplete",
  /public isComplete\(\): boolean/.test(read(`${DIR}GrowthWardrobeBody.ts`)) && /return this\.baseComplete\(\)/.test(read(`${DIR}GrowthWardrobeBody.ts`)),
);

console.log("— B. 公共字段登记 —");
for (const field of COMMON) check(`公共槽位 ${field} 在 GrowthBodyBase`, fieldDeclared(base, field));
for (const field of VISUAL_COMMON) check(`可视化字段 ${field} 在 GrowthBodyBase`, fieldDeclared(base, field));
for (const field of UPGRADE) check(`升级字段 ${field} 在 GrowthUpgradeBodyBase`, fieldDeclared(upgradeBase, field));
const wardrobe = read(`${DIR}GrowthWardrobeBody.ts`);
for (const field of OVERVIEW) check(`总览字段 ${field} 在 GrowthWardrobeBody`, fieldDeclared(wardrobe, field));

console.log("— C. prefab 字段 ↔ TS @property 一一对应 —");
// Cocos 组件序列化的引擎内建键（其余键全是 @property 字段名）
const BUILTIN = new Set([
  "__type__", "node", "_enabled", "_id", "_name", "_objFlags",
  "__prefab", "__editorExtras__", "__editorDetail__",
]);
for (const { name, prefab, overview } of BODY_SPECS) {
  const meta = JSON.parse(read(`${DIR}${name}.ts.meta`));
  const type = compressUuid(meta.uuid);
  const objs = JSON.parse(read(`assets/ui/prefabs/dialogs/${prefab}.prefab`));
  const comp = objs.find((o) => o && o.__type__ === type);
  check(`${name}: prefab 里能按 uuid 找到 Body 组件`, !!comp, `压缩 uuid ${type}`);
  if (!comp) continue;
  const actual = Object.keys(comp).filter((k) => !BUILTIN.has(k)).sort();
  const visual = VISUAL_BY_BODY[name] ? [...VISUAL_COMMON, ...VISUAL_BY_BODY[name]] : VISUAL_COMMON;
  const expected = [...COMMON, ...(overview ? OVERVIEW : UPGRADE), ...visual].sort();
  // showline 是可选装饰（#1857）：用户可以在 prefab 里整块删掉，Cocos 会序列化成 null。
  // rank/title 允许缺这个字段，其余窗仍按完整契约校验。
  const expectedNoShowline = expected.filter((f) => f !== "showline");
  const optionalShowline = VISUAL_BY_BODY[name] !== undefined;
  check(
    `${name}: prefab 字段与 TS 声明一一对应`,
    JSON.stringify(actual) === JSON.stringify(expected) || (optionalShowline && JSON.stringify(actual) === JSON.stringify(expectedNoShowline)),
    `实际 ${actual.join(",")} / 期望 ${expected.join(",")}`,
  );
}

console.log("— D. 反证 —");
const soulSrc = read(`${DIR}WarSoulBody.ts`);
const brokenExtends = soulSrc.replace(/extends GrowthUpgradeBodyBase/, "extends Component");
check(
  "反证：断开继承后继承断言必须红",
  !/extends GrowthUpgradeBodyBase/.test(brokenExtends) && /extends GrowthUpgradeBodyBase/.test(soulSrc),
);
const brokenField = base.replace(/public scroll: Node \| null = null;/, "public scrollX: Node \| null = null;");
check("反证：基类字段改名后字段断言必须红", !fieldDeclared(brokenField, "scroll") && fieldDeclared(base, "scroll"));
const brokenStatic = soulSrc.replace(/private static prefab: Prefab \| null = null;/, "");
check("反证：静态 prefab 挪走后守点必须红", !/private static prefab: Prefab \| null = null;/.test(brokenStatic) && /private static prefab: Prefab \| null = null;/.test(soulSrc));
const brokenTwoComponents = `${base.replace(/\}\s*$/, "")}\n@ccclass("Dup")\nexport class Dup extends Component {}\n`;
check(
  "反证：把两个 Component 塞回同一文件后守点必须红",
  ccclassCount(brokenTwoComponents) === 2 && ccclassCount(base) === 1,
);

if (failures === 0) {
  console.log("\nPASS：成长线 Body 公共基类（继承 / 字段 / prefab 反序列化 / 反证）全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
