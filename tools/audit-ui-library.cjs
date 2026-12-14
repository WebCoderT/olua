#!/usr/bin/env node
/**
 * 「prefab 组件库」守点（#1681）
 *
 * 库 = `client/assets/ui/prefabs/lib/` 下那几枚公共 prefab（TextLabel / Dot / ToneButton /
 * Badge / Card / Slot / ListRow / GlassPanel）。它们的价值全在「一份」——
 * 一旦某个弹窗又照着画了第二份，改公共组件时就有一半界面不跟着变，而且看不出来
 * （编辑器里都在，只是长得像）。
 *
 * 本守点查五件事：
 * 1. **页签必须成条**：`ui/prefabs/dialogs/` 下的 `TabItem` 要么在 `TabStrip` 锚点下
 *    （2026-12-15 起用户定：ChatBox TabsAnchor 静态件，编辑器里能直接删），要么没有；
 *    不许散落成孤儿（那才是半套迁移）。旧的固定 6 槽 `TabBar.prefab` 嵌套实例已不再用于弹窗。
 * 1b. **按钮只能来自 `ToneButton.prefab`**（#1689）：同理，`dialogs/` 与 `hud/` 下的 prefab
 *     里不许挂裸 `ToneButton` 组件 —— 摆一颗按钮 = 挂一枚 `lib/ToneButton.prefab` 实例、传
 *    `tone` / `fontSize` / `text` 三个 props。以前 39 颗按钮是生成器照着库件现场搭的，
 *    改库件的圆角 / 边框，弹窗里那些一颗都不跟着变。
 * 2b. **按钮底板只许画一次**（#1697）：`roundRect` + 亮带 + 四条 1px 填充边这套几何只允许在
 *     `ToneButton.ts` 的 `paintTonePlate()` 里出现 —— 它曾经在组件 / 旧工厂 / 聊天框各画一遍，
 *     改圆角要同时改三处。
 * 2. **库里的 prefab 不许变成死件**：每份 lib prefab 必须被 ≥1 份别的 prefab 引用
 *    （`__uuid__` 出现即算，节点级嵌套与字段级资源引用都覆盖）。没人引用的库件等于
 *    「以为在用、其实某处画了第二份」。
 * 3. **按钮配色只认白名单**：`ToneButton` 的 `tone` 必须是 `sizes.ts` 的 `buttonTone` 键。
 *    写错一个字（`solidJade` → `solidjade`）运行时不会报错，只是回落成默认色 ——
 *    界面上少一个绿按钮，没人会发现。
 *
 * 红了怎么修：
 *   裸 TabItem      → 重跑对应生成器（`client/tools/gen-*-prefab*.cjs`，里面用 `addTabsAnchor`）
 *   裸 ToneButton   → 生成器里改用 `b.toneButton()`（它落的是 `lib/ToneButton.prefab` 实例）
 *   库件没人引用    → 要么接上调用点，要么删掉这枚 prefab（别留「备着以后用」）
 *   tone 不在白名单 → 改回 `buttonTone` 里已有的键；确实要新档就先加进 `sizes.ts`
 *   自画按钮底板    → 改调 `ToneButton` 导出的 `paintTonePlate()`（组件、旧工厂、聊天框共用这一份）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "client");
const ASSETS = path.join(CLIENT, "assets");
const LIB = path.join(ASSETS, "ui/prefabs/lib");
const DIALOGS = path.join(ASSETS, "ui/prefabs/dialogs");
const HUD = path.join(ASSETS, "ui/prefabs/hud");

const errors = [];

/** 压缩 uuid（`xxxxx` + base64 变体），与 prefab 里的 `__type__` 写法一致 */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const v = parseInt(s.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};
const metaOf = (file) => JSON.parse(fs.readFileSync(`${file}.meta`, "utf8"));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** 递归列出某目录下指定扩展名的资源（不含 `.meta`） */
const listAssets = (dir, ext) => {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listAssets(full, ext));
    else if (ent.name.endsWith(ext)) out.push(full);
  }
  return out;
};
const listPrefabs = (dir) => listAssets(dir, ".prefab");

// ── 0. 前置：三样东西必须都在，否则下面的断言会「因为什么都不存在而全绿」 ──
for (const rel of ["ui/prefabs/lib/PrimaryButton.prefab"]) {
  if (!fs.existsSync(path.join(ASSETS, rel))) errors.push(`${rel} 不在库里 —— 路径变了就同步本守点，别静默跳过`);
}
const tabItemType = compressUuid(metaOf(path.join(ASSETS, "ui/components/dialogs/TabItem.ts")).uuid);
const tabStripType = compressUuid(metaOf(path.join(ASSETS, "ui/components/dialogs/TabStrip.ts")).uuid);
const toneButtonType = compressUuid(metaOf(path.join(ASSETS, "ui/components/common/ToneButton.ts")).uuid);

/** 静态锚点页签：TabItem 组件挂在一个带 TabStrip 的普通节点下（ChatBox TabsAnchor 同款，用户 2026-12-15 定） */
const isAnchorTab = (objs, comp) => {
  const node = comp.node && objs[comp.node.__id__];
  const parent = node && node._parent && objs[node._parent.__id__];
  if (!parent || parent._prefab && objs[parent._prefab.__id__]?.instance) return false;
  return (parent._components ?? []).some((r) => objs[r.__id__]?.__type__ === tabStripType);
};

/** `buttonTone` 的键（从源码抠：这是唯一来源，别在守点里抄第二份名单） */
const sizesSrc = fs.readFileSync(path.join(ASSETS, "configs/sizes.ts"), "utf8");
const buttonToneBody = (() => {
  const m = /export const buttonTone = \{([\s\S]*?)\n\} as const;/.exec(sizesSrc);
  if (!m) throw new Error("sizes.ts 里找不到 buttonTone");
  return m[1];
})();
const TONES = [...buttonToneBody.matchAll(/^ {2}(\w+): \{/gm)].map((m) => m[1]);
if (TONES.length < 6) errors.push(`buttonTone 只解析出 ${TONES.length} 档（${TONES.join(",")}）—— 解析写坏了会让白名单变成空壳`);

// ── 1. dialogs/ 下不许「散落」的 TabItem ──
// #1810 原本要求全收进 TabBar 实例；用户 2026-12-15 改用 ChatBox 的 TabsAnchor 口径：
// 锚点是普通节点、下面直接摆真实数量的静态页签（编辑器里能直接删），由 TabStrip 组件接线。
// 所以这里只拦「不在 TabStrip 锚点下」的散落 TabItem（旧 TabBar/TabItem.prefab 已删除）。
let dialogCount = 0;
for (const file of listPrefabs(DIALOGS)) {
  dialogCount += 1;
  const objs = readJson(file);
  const rel = path.relative(ASSETS, file);
  const stubs = objs.filter((o) => o && o.__type__ === tabItemType && !isAnchorTab(objs, o)).length;
  if (stubs) errors.push(`${rel}：还有 ${stubs} 处散落 TabItem —— 页签要挂在 TabStrip 锚点下（生成器用 addTabsAnchor）`);
}
if (dialogCount === 0) errors.push("ui/prefabs/dialogs/ 下一份 prefab 都没扫到 —— 路径是不是变了？");

// ── 1b. dialogs/ + hud/ 下不许裸 ToneButton（#1689：按钮 = lib 实例 + 三个 props） ──
let bareToneButtons = 0;
for (const file of [...listPrefabs(DIALOGS), ...listPrefabs(HUD)]) {
  const rel = path.relative(ASSETS, file);
  const stubs = readJson(file).filter((o) => o && o.__type__ === toneButtonType).length;
  bareToneButtons += stubs;
  if (stubs) errors.push(`${rel}：还有 ${stubs} 处裸 ToneButton 组件 —— 按钮要用 lib/ToneButton.prefab 实例（生成器里 b.toneButton）`);
}

// ── 2. 库件不许是死件 ──
// 引用有两种形态：prefab 里的节点级嵌套 / 字段级资源引用，以及**场景**里挂到 `@property`
// （`Badge` / `Card` / `GlassPanel` / `Slot` / `ToneButton` 都是运行时 instantiate 的，
// 只在 Game.scene 里绑一次）—— 两种都算「有人用」。
const libFiles = fs.readdirSync(LIB).filter((f) => f.endsWith(".prefab")).sort();
const libUuids = new Map(libFiles.map((f) => [metaOf(path.join(LIB, f)).uuid, f]));
const referenced = new Set();
for (const file of [...listPrefabs(ASSETS), ...listAssets(ASSETS, ".scene")]) {
  const selfUuid = fs.existsSync(`${file}.meta`) ? metaOf(file).uuid : null;
  const text = fs.readFileSync(file, "utf8");
  for (const [uuid, name] of libUuids) {
    if (uuid === selfUuid) continue;
    if (text.includes(uuid)) referenced.add(name);
  }
}
// 唯一按钮，免受「无引用」误判；前置检查已保证它存在。
const TONE_BUTTON_KIT = new Set(["PrimaryButton"]);
for (const file of libFiles) {
  if (TONE_BUTTON_KIT.has(file.replace(/\.prefab$/, ""))) continue;
  if (!referenced.has(file)) errors.push(`ui/prefabs/lib/${file} 没有任何 prefab / 场景引用 —— 要么接上调用点，要么删掉`);
}

// ── 2b. 按钮底板只许画一次（#1697） ──
// 「底色圆角块 + 上半亮带 + 四条 1px 填充边」这份几何曾经在三个地方各画一遍：
// `ToneButton.repaint()`、旧工厂 `createPlateButton()`、聊天框 `paintTone()`。三份靠人工
// 保持一致 —— 改圆角或亮带比例，漏一处就是「弹窗里的按钮是圆角、登录页是直角」，
// 而且编辑器里看着都在，没人会发现。现在只允许 `ToneButton.ts` 的 `paintTonePlate()` 画。
//
// 判据（文件级，宁可漏也不误报）：同一个 .ts 里同时出现
//   ① `roundRect(` ② `fillTopRatio` ③ ≥4 次 `.rect(`
// 三条都中才算「按钮底板」：玻璃板 `drawGlassPlate` 有 ①③ 但没有亮带 ②；
// 面板底板 `VectorPlate` 有 ② 但只有 1 次 `.rect(`（内侧高光）。
const PLATE_PAINT_ALLOW = new Set(["ui/components/common/ToneButton.ts"]);
for (const file of listAssets(ASSETS, ".ts")) {
  const rel = path.relative(ASSETS, file).split(path.sep).join("/"); // Windows 下统一成 "/" 才能命中白名单
  if (PLATE_PAINT_ALLOW.has(rel)) continue;
  const src = fs.readFileSync(file, "utf8");
  const rects = (src.match(/\.rect\(/g) || []).length;
  if (src.includes("roundRect(") && src.includes("fillTopRatio") && rects >= 4) {
    errors.push(`${rel}：又画了一份按钮底板（roundRect + 亮带 + 四条 1px 边）—— 改调 ToneButton 导出的 paintTonePlate()`);
  }
}
// 反向自证：允许名单里那处必须命中同一套判据 —— 否则「零命中」可能只是判据本身失效了
{
  const src = fs.readFileSync(path.join(ASSETS, "ui/components/common/ToneButton.ts"), "utf8");
  const rects = (src.match(/\.rect\(/g) || []).length;
  if (!(src.includes("roundRect(") && src.includes("fillTopRatio") && rects >= 4)) {
    errors.push("反证失败：ToneButton.ts 没命中「按钮底板」判据 —— 本段的字符串判据失效了，改判据前先确认还能抓到真实副本");
  }
}

// ── 3. ToneButton 的 tone 必须在白名单 ──
// 空串是合法档：`ToneButton.ts` 里 `tone` 缺省空串 = 用 `normal`，
// 库本体（`lib/ToneButton.prefab`）就是这种形态，实例想换色才写具体键。
//
// #1689 之后 `tone` 有两种来源：库本体里的组件字段（只有 1 处），以及**实例的 override**
// （39 颗按钮各自的档位都在这里）。只扫前者会变成「永远只有 1 个按钮」的假绿。
let toneCount = 0;
const seenTones = new Set();
const checkTone = (rel, tone) => {
  toneCount += 1;
  if (tone == null || tone === "") return;
  seenTones.add(tone);
  if (!TONES.includes(tone)) errors.push(`${rel}：tone = "${tone}" 不在 buttonTone 白名单（${TONES.join(" / ")}）`);
};
for (const file of listPrefabs(ASSETS)) {
  const objs = readJson(file);
  const rel = path.relative(ASSETS, file);
  for (const obj of objs) {
    if (!obj) continue;
    if (obj.__type__ === toneButtonType) checkTone(rel, obj.tone);
    // 实例 override：`{ propertyPath: ["tone"], value: "solidGold" }`
    if (obj.__type__ === "CCPropertyOverrideInfo" && obj.propertyPath?.[0] === "tone") checkTone(rel, obj.value);
  }
}

// ── 反证：改动真的会被看见（守点自己也要能被证明不是恒绿） ──
// 1b 是「不许出现」型断言，全仓零命中时会恒绿 —— 用「实际有多少份 prefab 引了库件」当活性证据
const toneButtonUuids = [metaOf(path.join(LIB, "PrimaryButton.prefab")).uuid];
const toneButtonUsers = [...listPrefabs(DIALOGS), ...listPrefabs(HUD)].filter((file) => {
  const text = fs.readFileSync(file, "utf8");
  return toneButtonUuids.some((uuid) => text.includes(uuid));
}).length;
const guard = [];
guard.push(["白名单解析", TONES.includes("solidJade") && !TONES.includes("solidjade")]);
guard.push(["TabItem 类型压缩", tabItemType.length > 5 && tabItemType !== toneButtonType]);
guard.push(["库件引用扫描", referenced.has("TextLabel.prefab") && libFiles.length >= 5]);
guard.push(["按钮实例扫描", toneButtonUsers >= 15, `只有 ${toneButtonUsers} 份 prefab 引了 PrimaryButton`]);
for (const [name, ok] of guard) if (!ok) errors.push(`自检失败（${name}）—— 守点本身失效了，先修它`);

if (errors.length) {
  console.log("✗ prefab 组件库守点");
  for (const e of errors) console.log("  - " + e);
  process.exit(1);
}

const toneList = [...seenTones].sort().join(" / ");
console.log(
  `✓ 组件库：${libFiles.length} 枚库件全被引用；${dialogCount} 份弹窗无裸 TabItem；${toneCount} 个按钮 tone 全在白名单（用到 ${toneList}）`,
);
