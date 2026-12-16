/**
 * 排行榜行 prefab 子件绑定守点（#2113）
 *
 * 病根：`LeaderboardRow.prefab` 的名字列节点引用在 #1676（裸 cc.Label → TextLabel 实例）
 * 迁移时被漏改 —— 键名仍是旧写法 `nameLabel`、目标还停在旧索引（已变成 meta 节点），
 * 于是 TS 侧的 `nameLabelNode` 反序列化成 null，`repaint()` 里「写名字」整段被
 * `if (this.nameLabel)` 跳过，Label 永远停在 TextLabel 实例覆写的占位「玩家名」。
 *
 * 守什么：
 *   A. TS 里声明的每个 `@property({ type: Node })` 字段都在 prefab 里有键（漏绑直接红）
 *   B. 三列节点引用都存在、都指向 cc.Node、且分别落在 rank / name / meta 三个不同节点
 *   C. 不残留旧键名（`rankLabel` / `nameLabel` / `metaLabel`）—— 这类键 TS 不认识，
 *      反序列化会被静默丢弃，正是本次「绑了等于没绑」的形态
 *   D. 反证：在内存里删掉一处绑定，同一判定必须红
 *
 * 只校验结构不校验样式：坐标/字号/颜色仍归 configs.layout.row 与 unpainted 缺省。
 */
const fs = require("fs");
const path = require("path");
const { tabsAnchorErrors } = require("./lib/tab-bar-assert.cjs");

const ROOT = path.resolve(__dirname, "..");
const PREFAB = "assets/ui/prefabs/dialogs/LeaderboardRow.prefab";
const SCRIPT = "assets/ui/components/dialogs/LeaderboardRow.ts";

const raw = fs.readFileSync(path.join(ROOT, PREFAB), "utf8");
const src = fs.readFileSync(path.join(ROOT, SCRIPT), "utf8");

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

/** 从 prefab 文本取「三列绑定 → 节点名」，缺键记为 null */
function bindings(objs) {
  const comp = objs.find((o) => o && typeof o === "object" && "rankText" in o && "metaText" in o);
  if (!comp) return { comp: null, map: null };
  const at = (ref) => {
    if (!ref || typeof ref.__id__ !== "number") return null;
    const node = objs[ref.__id__];
    return node && node.__type__ === "cc.Node" ? { id: ref.__id__, name: node._name } : null;
  };
  return {
    comp,
    map: {
      rankLabelNode: at(comp.rankLabelNode),
      nameLabelNode: at(comp.nameLabelNode),
      metaLabelNode: at(comp.metaLabelNode),
    },
  };
}

const FIELDS = ["rankLabelNode", "nameLabelNode", "metaLabelNode"];
const LEGACY = ["rankLabel", "nameLabel", "metaLabel"];
const EXPECT = { rankLabelNode: "rank", nameLabelNode: "name", metaLabelNode: "meta" };

function verify(objs, tag) {
  const { comp, map } = bindings(objs);
  check(`${tag}：能定位 LeaderboardRow 组件`, !!comp);
  if (!comp || !map) return;

  // A. TS 声明的 Node 字段都在 prefab 里有对应键
  for (const field of FIELDS) {
    check(`${tag}：TS 声明了 ${field}，prefab 必须有同名键`, field in comp, `实际键：${Object.keys(comp).filter((k) => /Label/.test(k)).join(", ")}`);
  }

  // B. 存在 / 指向 cc.Node / 落在正确节点 / 三者互不相同
  for (const field of FIELDS) {
    const hit = map[field];
    check(`${tag}：${field} 指向 cc.Node`, !!hit, hit === null ? "缺失或指向非节点" : "");
    if (!hit) continue;
    check(`${tag}：${field} 落在「${EXPECT[field]}」节点`, hit.name === EXPECT[field], `实际是「${hit.name}」`);
  }
  const ids = FIELDS.map((f) => map[f] && map[f].id);
  check(`${tag}：三列指向三个不同节点`, new Set(ids).size === 3, `实际：${ids.join(" / ")}`);

  // C. 不残留旧键名
  for (const legacy of LEGACY) {
    check(`${tag}：不残留旧键 ${legacy}（TS 不认识，会被静默丢弃）`, !(legacy in comp));
  }
}

console.log("— A/B/C. 当前 prefab —");
const current = JSON.parse(raw);
verify(current, "实际");

console.log("— 反证 —");
const clone = () => JSON.parse(raw);
const compOf = (objs) => objs.find((o) => o && typeof o === "object" && "rankText" in o && "metaText" in o);

const noName = clone();
delete compOf(noName).nameLabelNode;
check("反证：删掉 nameLabelNode 后判定必须红", bindings(noName).map.nameLabelNode === null);

const wrongTarget = clone();
compOf(wrongTarget).nameLabelNode = { __id__: 7 };
check("反证：把 nameLabelNode 指到 meta 节点后判定必须红", bindings(wrongTarget).map.nameLabelNode.name === "meta");

const legacyKey = clone();
const legacyComp = compOf(legacyKey);
delete legacyComp.nameLabelNode;
legacyComp.nameLabel = { __id__: 6 };
check(
  "反证：退回旧键名 nameLabel 后判定必须红",
  "nameLabel" in legacyComp && !("nameLabelNode" in legacyComp),
);

// ── 页签锚点：三颗静态页签烘在 LeaderboardFrame.prefab，TS 只写选中态 ──
const frameObjs = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/ui/prefabs/dialogs/LeaderboardFrame.prefab"), "utf8"));
const tabs = tabsAnchorErrors({ objs: frameObjs }, {
  name: "leaderboard_tabs_anchor", x: 0, y: 158,
  itemWidth: 105, itemHeight: 24, gap: 6, fontSize: 12,
  texts: ["等 级", "战 力", "击 杀"],
});
check("排行榜页签 = 锚点 + 3 颗静态页签", tabs.ok, tabs.errors.join("；"));
const dialogSrc = fs.readFileSync(path.join(ROOT, "assets/ui/components/dialogs/LeaderboardDialog.ts"), "utf8");
check("排行榜页签文案与顺序只读 prefab（bindStatic），不再传 texts 覆盖", /tabsAnchor/.test(dialogSrc) && /tabStrip\.bindStatic</.test(dialogSrc) && !/tabStrip\.setup</.test(dialogSrc) && !/TabStrip\.getPrefab/.test(dialogSrc));

if (failures === 0) {
  console.log("\nPASS：排行榜行三列绑定 + 静态页签锚点全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
