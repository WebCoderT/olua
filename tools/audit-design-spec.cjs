#!/usr/bin/env node
/**
 * 设计稿规格守点（#1837）
 *
 * 三方核对 `configs/layout/dialogSpec.ts`（唯一规格表）：
 *   1. 设计稿 `design/olua-ui/screens/<screen>.html` 里确实声明了这个尺寸
 *      （扫 `width:NNNpx;height:NNNpx`，挑最大面积那组做过 sanity，但判据是「集合包含」，
 *      因为一屏可能同时出现列表窗与详情窗、格子 50×50、图标 15×15 等噪声尺寸）
 *   2. 承载 prefab 的根节点 UITransform `_contentSize` = 表里的尺寸
 *   3. 承载配置里存在 `new Size(W, H)`（运行时 `createDialog({ size })` 用的是它，
 *      只改 prefab 不改配置 = 运行期还是老尺寸，这条专治这种漂移）
 *
 * 为什么用「集合包含」而不是「挑最大」：07 技能是 520×380 列表 + 600×520 详情并排、
 * 10 公告是 600×460 板 + 600×480 强提示、11 是 600×480 + 480×520 —— 挑最大会把
 * 小窗判错，而集合包含对每一条都成立，改错任一尺寸都会红。
 *
 * 用法：node tools/audit-design-spec.cjs（`make audit` 自动收编）
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SPEC_FILE = path.join(ROOT, "client/assets/configs/layout/dialogSpec.ts");
const DESIGN_DIR = path.join(ROOT, "design/olua-ui/screens");
const PREFAB_DIR = path.join(ROOT, "client/assets/ui/prefabs");
const SCENE_DIR = path.join(ROOT, "client/assets/scenes");
const CONFIG_DIR = path.join(ROOT, "client/assets/configs/layout");

const errors = [];

/** 解析规格表：每行一条 `{ page: "05", screen: "...", ..., size: [600, 460], asset: "...", config: "..." }` */
function parseSpec() {
  const src = fs.readFileSync(SPEC_FILE, "utf8");
  const rows = [];
  for (const line of src.split("\n")) {
    const page = line.match(/page:\s*"(\d+)"/);
    if (!page) continue;
    const screen = line.match(/screen:\s*"([^"]+)"/);
    const name = line.match(/name:\s*"([^"]+)"/);
    const form = line.match(/form:\s*"([^"]+)"/);
    const size = line.match(/size:\s*\[(\d+),\s*(\d+)\]/);
    const asset = line.match(/asset:\s*"([^"]+)"/);
    const config = line.match(/config:\s*"([^"]+)"/);
    const panelNode = line.match(/panelNode:\s*"([^"]+)"/);
    if (!screen || !name || !form || !asset) {
      errors.push(`规格表行解析失败：${line.trim()}`);
      continue;
    }
    rows.push({
      page: page[1],
      screen: screen[1],
      name: name[1],
      form: form[1],
      size: size ? [Number(size[1]), Number(size[2])] : null,
      asset: asset[1],
      config: config ? config[1] : null,
      /** 全屏遮罩弹窗（scrim 1920×1080 + 居中面板）：尺寸写在面板节点上，不在根 */
      panelNode: panelNode ? panelNode[1] : null,
    });
  }
  if (!rows.length) errors.push("规格表没有任何条目");
  return rows;
}

/**
 * 设计稿里声明的全部「宽×高」组合
 *
 * 尺寸有两种写法：页面内联 `style="width:600px;height:460px"`，或收在 `ui.css` 的
 * 页面级类里（`.chat{356×302}` / `.grow{800×460}`）。所以除页面本身，还要把页面用到的
 * 类名拿去 ui.css 里查一遍 —— 只扫 html 会把「尺寸进了组件库」的页面误判成没尺寸。
 */
const UI_CSS = path.join(ROOT, "design/olua-ui/ui.css");
function cssClassSizes(cls) {
  const css = fs.readFileSync(UI_CSS, "utf8");
  const out = new Set();
  const safe = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const ruleRe = new RegExp(`\\.${safe}[^{}]*\\{([^}]*)\\}`, "g");
  let rule;
  while ((rule = ruleRe.exec(css))) {
    const body = rule[1];
    const w = body.match(/(?:^|;)\s*width\s*:\s*(\d+)px/);
    const h = body.match(/(?:^|;)\s*height\s*:\s*(\d+)px/);
    if (w && h) out.add(`${w[1]}x${h[1]}`);
  }
  return out;
}

function designSizes(screen) {
  const file = path.join(DESIGN_DIR, `${screen}.html`);
  if (!fs.existsSync(file)) {
    errors.push(`设计稿缺失：screens/${screen}.html`);
    return new Set();
  }
  const html = fs.readFileSync(file, "utf8");
  const set = new Set();
  const re = /width:\s*(\d+)px\s*;\s*height:\s*(\d+)px/g;
  let m;
  while ((m = re.exec(html))) set.add(`${m[1]}x${m[2]}`);

  // 页面用到的类名 → ui.css 里的尺寸（只取同时给了宽高的规则）
  const classes = new Set();
  const clsRe = /class="([^"]+)"/g;
  while ((m = clsRe.exec(html))) for (const c of m[1].split(/\s+/)) if (c) classes.add(c);
  for (const c of classes) for (const s of cssClassSizes(c)) set.add(s);
  return set;
}

/** prefab 根节点尺寸（objs[1] 是根节点，其 _components[0] 指向 UITransform） */
/** prefab 里按名字找节点（DFS）的尺寸：全屏遮罩弹窗量面板，不量根 */
function prefabNodeSize(rel, nodeName) {
  const file = path.join(PREFAB_DIR, rel);
  if (!fs.existsSync(file)) {
    errors.push(`prefab 缺失：${rel}`);
    return null;
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    errors.push(`prefab 不是合法 JSON：${rel}`);
    return null;
  }
  const nodes = data.filter((o) => o && o.__type__ === "cc.Node");
  const node = nodes.find((o) => o._name === nodeName);
  if (!node) {
    errors.push(`prefab 里没有节点 ${nodeName}：${rel}`);
    return null;
  }
  // 面板可能是 lib 实例（stub 节点）：尺寸写在这个节点自己的 PrefabInstance 的
  // propertyOverrides 里（目标 localID 是 lib 内 UITransform 所在节点，逐条找 _contentSize）
  const info = node._prefab ? data[node._prefab.__id__] : null;
  if (info && info.instance) {
    const inst = data[info.instance.__id__];
    for (const ref of inst?.propertyOverrides ?? []) {
      const ov = data[ref.__id__];
      if ((ov?.propertyPath ?? [])[0] !== "_contentSize") continue;
      const v = ov.value;
      if (v && typeof v.width === "number" && typeof v.height === "number") return [v.width, v.height];
    }
  }
  const comps = (node._components ?? []).map((ref) => data[ref.__id__]);
  const ut = comps.find((comp) => comp && comp.__type__ === "cc.UITransform");
  if (ut && ut._contentSize) return [ut._contentSize.width, ut._contentSize.height];
  errors.push(`prefab 节点 ${nodeName} 上量不到尺寸（非 lib 实例且无 UITransform）：${rel}`);
  return null;
}

function prefabRootSize(rel) {
  const file = path.join(PREFAB_DIR, rel);
  if (!fs.existsSync(file)) {
    errors.push(`prefab 缺失：${rel}`);
    return null;
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    errors.push(`prefab 不是合法 JSON：${rel}`);
    return null;
  }
  const root = data[1];
  if (!root || !Array.isArray(root._components) || !root._components.length) {
    errors.push(`prefab 根节点没有组件：${rel}`);
    return null;
  }
  const comp = data[root._components[0].__id__];
  const size = comp && comp._contentSize;
  if (!size) {
    errors.push(`prefab 根节点首组件不是 UITransform：${rel}`);
    return null;
  }
  return [size.width, size.height];
}

function checkConfig(rel, w, h) {
  const file = path.join(CONFIG_DIR, rel);
  if (!fs.existsSync(file)) {
    errors.push(`配置缺失：${rel}`);
    return;
  }
  const src = fs.readFileSync(file, "utf8");
  // 允许 `new Size(600, 460)` 与 `new Size(600,460)` 两种写法
  const re = new RegExp(`new Size\\(\\s*${w}\\s*,\\s*${h}\\s*\\)`);
  if (!re.test(src)) errors.push(`${rel} 里没有 new Size(${w}, ${h})（配置与规格表不一致）`);
}

const spec = parseSpec();
const sizeCache = new Map();
for (const row of spec) {
  // 1. 设计稿尺寸
  if (!sizeCache.has(row.screen)) sizeCache.set(row.screen, designSizes(row.screen));
  const sizes = sizeCache.get(row.screen);
  if (row.size) {
    const key = `${row.size[0]}x${row.size[1]}`;
    // 贴底对话条：稿里只有高度（.npcbar 通栏、宽度不写），按高度核对
    const heightOk =
      row.form === "bottomBar" &&
      new RegExp(`height:\\s*${row.size[1]}px`).test(
        fs.readFileSync(path.join(DESIGN_DIR, `${row.screen}.html`), "utf8") + fs.readFileSync(UI_CSS, "utf8"),
      );
    if (!sizes.has(key) && !heightOk) {
      errors.push(`${row.screen} 稿里没有 ${key}（稿里是：${[...sizes].join(", ") || "无"}）`);
    }
  }

  // 2/3. 承载物尺寸与配置
  if (row.form === "scene") {
    const file = path.join(SCENE_DIR, row.asset);
    if (!fs.existsSync(file)) errors.push(`场景缺失：${row.asset}`);
    continue;
  }
  if (row.size) {
    // panelNode 行：量的是面板节点，根是全屏遮罩（1920×1080），不参与核对
    const root = row.panelNode ? prefabNodeSize(row.asset, row.panelNode) : prefabRootSize(row.asset);
    if (root && (root[0] !== row.size[0] || root[1] !== row.size[1])) {
      errors.push(`${row.asset} ${row.panelNode ? `面板 ${row.panelNode} 尺寸` : "根尺寸"} ${root[0]}×${root[1]} ≠ 规格 ${row.size[0]}×${row.size[1]}`);
    }
    if (row.config) checkConfig(row.config, row.size[0], row.size[1]);
  } else if (!fs.existsSync(path.join(PREFAB_DIR, row.asset))) {
    errors.push(`prefab 缺失：${row.asset}`);
  }
}

if (errors.length) {
  console.error(`✗ 设计稿规格守点：${errors.length} 处不一致`);
  for (const e of errors) console.error(`  · ${e}`);
  process.exit(1);
}
console.log(`✓ 设计稿规格守点：${spec.length} 条规格（设计稿 / prefab 根尺寸 / 配置）三方一致`);
