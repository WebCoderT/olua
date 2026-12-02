#!/usr/bin/env node
/**
 * 「prefab 都是拼出来的」守点（#1795）
 *
 * ## 判据
 *
 * 除根节点外，每个节点必须落在下面四类之一，否则算**内联手画**：
 *
 * 1. 嵌套实例的占位节点（`_prefab.instance` 存在）—— 引用别的 prefab；
 * 2. 挂在实例里的子节点（`cc.PrefabInstance.mountedChildren[].nodes`）—— 也是引用；
 * 3. **纯布局容器**：只挂 `cc.UITransform` / `cc.Layout`，没有任何渲染或交互组件
 *    （`Sprite` / `Label` / `Graphics` / `Button` / `Mask` / `ScrollView` / `RichText`）。
 *    容器是「积木之间的缝」，不是积木本身；
 * 4. `DRAWN` 白名单：运行期由脚本画出来的节点（小地图点阵 / 路线 / 血条 / 指示器），
 *    它们的内容来自运行时数据，做成 prefab 反而是第二份死的。
 *
 * ## 为什么用基线而不是一刀切
 *
 * 74 份 prefab、300+ 个内联节点，一次改完不现实。`prefab-composition-baseline.json`
 * 记「每个 prefab 现在有几个内联手画的可见元素」，规则是：
 *
 * - 比基线**多** → 红（回潮）；
 * - 比基线**少** → 通过，并提示把基线往下调（`--write` 重算）。
 *
 * 每改完一个域就把基线调下来，最后清零 —— 数字只降不升，这是 ratchet。
 *
 * ## 红了怎么修
 *
 * - 遮罩 / 面板 / 分隔线 / 滚动区 → 用 `lib/` 的 `Scrim` / `Panel` / `Divider` / `ScrollArea`
 *   （生成器里走 `lib/lib-parts.cjs` 的 `addScrim` / `addPanel` / `addDivider` / `addScrollArea`）；
 * - 文字 / 按钮 → `TextLabel` / `ToneButton` 实例（`b.text` / `b.toneButton` 已经是了）；
 * - 真是运行期才画出来的 → 登记到 `DRAWN`，写清「为什么不能做成 prefab」与重开条件。
 *
 * 用法：
 *   node tools/audit-prefab-composition.cjs          # 校验（CI）
 *   node tools/audit-prefab-composition.cjs --write  # 重算基线（只在**减少**时用）
 *   node tools/audit-prefab-composition.cjs --list   # 打印每份 prefab 的内联数
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PREFABS = path.join(ROOT, "client/assets/ui/prefabs");
const BASELINE_FILE = path.join(ROOT, "client/tools/lib/prefab-composition-baseline.json");
const { tierOf, domainOf } = require(path.join(ROOT, "client/tools/lib/prefab-catalog.cjs"));

/** 允许内联的渲染组件：有这些就不是「纯容器」 */
const RENDER_COMPONENTS = new Set([
  "cc.Sprite",
  "cc.Label",
  "cc.RichText",
  "cc.Graphics",
  "cc.Button",
  "cc.Mask",
  "cc.ScrollView",
  "cc.EditBox",
  "cc.ProgressBar",
  "cc.Toggle",
  "cc.UIOpacity",
]);

/**
 * 运行期自绘白名单（键 = 相对 `ui/prefabs` 的 prefab 路径，值 = 节点名数组 + 理由）
 *
 * 每条都要写清「为什么不能做成 prefab」与重开条件 —— 这张表是待办，不是豁免。
 */
const DRAWN = {
  "hud/SmallMap.prefab": {
    nodes: ["small_map_dots", "small_map_route"],
    why: "小地图点阵 / 路线按运行时实体位置逐帧重画（Graphics.moveTo/lineTo），没有静态形态；重开条件：改成 sprite 池后删掉",
  },
  "hud/RouteLine.prefab": {
    nodes: ["RouteLine"],
    why: "寻路路线是运行时折线（Graphics），节点本身就是那块画布；重开条件：同上",
  },
  "dialogs/MapPreviewDialog.prefab": {
    nodes: ["small_map_dots", "small_map_markers", "small_map_route"],
    why: "地图预览的点 / 标记 / 路线来自运行时地图数据，逐次重画；重开条件：改成 sprite 池后删掉",
  },
  "hud/MonsterSelectIndicator.prefab": {
    nodes: ["monster_select_effect"],
    why: "选中指示器是运行时按目标屏幕坐标摆放的贴图，prefab 里没有固定位置；重开条件：目标改为挂到怪物节点后删掉",
  },
};

const walkPrefabs = (dir, out = []) => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkPrefabs(full, out);
    else if (ent.name.endsWith(".prefab")) out.push(full);
  }
  return out;
};

/** 一份 prefab 里的内联手画节点（返回节点名列表） */
function inlineNodes(objs) {
  const mounted = new Set();
  for (const o of objs) {
    if (!o || o.__type__ !== "cc.PrefabInstance") continue;
    for (const info of o.mountedChildren ?? []) {
      for (const ref of objs[info?.__id__]?.nodes ?? []) mounted.add(ref?.__id__);
    }
  }
  const out = [];
  objs.forEach((o, id) => {
    if (!o || o.__type__ !== "cc.Node") return;
    if (o._parent === null) return; // 根
    if (o._prefab && objs[o._prefab.__id__]?.instance) return; // 实例
    if (mounted.has(id)) return; // 挂在实例里的子节点
    const comps = (o._components ?? []).map((r) => objs[r.__id__]?.__type__).filter(Boolean);
    if (!comps.some((t) => RENDER_COMPONENTS.has(t))) return; // 纯容器
    out.push(o._name || `<#${id}>`);
  });
  return out;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function main() {
  const args = process.argv.slice(2);
  const write = args.includes("--write");
  const list = args.includes("--list");
  const baseline = fs.existsSync(BASELINE_FILE) ? readJson(BASELINE_FILE) : {};

  const errors = [];
  const counts = {};
  const files = walkPrefabs(PREFABS).sort();

  for (const file of files) {
    const rel = path.relative(PREFABS, file).split(path.sep).join("/");
    const name = path.basename(file, ".prefab");
    const objs = readJson(file);

    // 分类登记：每份 prefab 必须能归到 base / part / feature+域
    if (!domainOf(name)) errors.push(`${rel}: 没在 prefab-catalog.cjs 登记（基础件 / 公用件 / 功能域）`);

    // 基础件自己就是原子：内部允许内联（TextLabel 的 Label / Card 的底板），不纳入统计
    const isBase = tierOf(name) === "base";
    const inline = isBase ? [] : inlineNodes(objs);
    const allowed = new Set(DRAWN[rel]?.nodes ?? []);
    const count = inline.filter((n) => !allowed.has(n)).length;
    counts[rel] = count;
    if (list) console.log(`${String(count).padStart(3)}  ${rel}  [${tierOf(name)}/${domainOf(name)}]`);
  }

  // 白名单只许写「真存在且真被用到」的节点（写错的条目等于偷偷放过）
  for (const [rel, spec] of Object.entries(DRAWN)) {
    const file = path.join(PREFABS, rel);
    if (!fs.existsSync(file)) {
      errors.push(`DRAWN 登记了不存在的 prefab：${rel}`);
      continue;
    }
    const names = new Set(readJson(file).filter((o) => o && o.__type__ === "cc.Node").map((o) => o._name));
    for (const n of spec.nodes) {
      if (!names.has(n)) errors.push(`DRAWN 登记了 ${rel} 里不存在的节点：${n}`);
    }
    if (!spec.why || spec.why.length < 10) errors.push(`DRAWN 的 ${rel} 没写理由（要能说服人：为什么不能做成 prefab）`);
  }

  if (write) {
    // 只许往下调：比旧基线大的项不许写进去（防止「改坏了顺手刷新基线」）
    const next = {};
    for (const [rel, n] of Object.entries(counts)) {
      const before = baseline[rel];
      next[rel] = typeof before === "number" ? Math.min(before, n) : n;
      if (typeof before === "number" && n > before) {
        errors.push(`${rel}: 内联数从 ${before} 涨到 ${n} —— 只许降不许升，别刷新基线掩盖回潮`);
      }
    }
    for (const [rel, before] of Object.entries(baseline)) {
      if (!(rel in next)) next[rel] = before;
    }
    fs.writeFileSync(BASELINE_FILE, JSON.stringify(next, null, 2) + "\n");
    const total = Object.values(next).reduce((a, b) => a + b, 0);
    console.log(`基线已更新：${Object.keys(next).length} 份 prefab，内联手画合计 ${total}`);
  } else {
    let total = 0;
    let baseTotal = 0;
    for (const [rel, n] of Object.entries(counts)) {
      const before = baseline[rel];
      total += n;
      baseTotal += typeof before === "number" ? before : 0;
      if (typeof before !== "number") {
        errors.push(`${rel}: 基线里没有这一项（新 prefab 请跑 --write）`);
      } else if (n > before) {
        errors.push(`${rel}: 内联手画 ${n} 个，超过基线 ${before} —— 又手画了一份（见文件头「红了怎么修」）`);
      }
    }
    const improved = Object.entries(counts).filter(([rel, n]) => typeof baseline[rel] === "number" && n < baseline[rel]);
    console.log(
      `内联手画：${total} 个（基线 ${baseTotal}，已降 ${baseTotal - total}）；` +
        `${files.length} 份 prefab 全部分类登记${improved.length ? `；${improved.length} 份可下调基线` : ""}`,
    );
  }

  if (errors.length) {
    for (const e of errors) console.error(`  ✗ ${e}`);
    console.error(`\n[audit-prefab-composition] ${errors.length} 处问题`);
    process.exit(1);
  }
}

main();
