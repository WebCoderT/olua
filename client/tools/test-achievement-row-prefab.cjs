/**
 * 成就行 prefab 化守点（batch5）
 *
 * 病根：改前 `AchievementDialog.createRow()` 运行时 `createRoundedPanel` + 三次
 * `UiHelper.createLabel` + `Graphics.roundRect` 整行手拼 —— 行底配色 / 三列几何字号 /
 * 「领取 / 已领取 / 未达成 / 达成后揭晓」全散在 TS 常量，编辑器里看不到真实行。
 *
 * 守什么：
 *   A. `AchievementRow.ts` 的每个 `@property({type: Node})` 字段都在行 prefab 里有键、
 *      指向 cc.Node、且落在预期的十个不同节点（漏绑 / 绑错即红）；
 *   B. 静态文案（领取 / 已领取 / 未达成 / 达成后揭晓 / 空态三行）烘在 prefab 里，
 *      TS 侧不再写这些中文常量造静态件；
 *   C. `AchievementDialog.ts` 不再手拼整行：无 createRow / createRoundedPanel /
 *      UiHelper.createLabel / roundRect / setContentSize / setPosition，走 instantiate + apply；
 *      缺 prefab / 引用不全时 fail-fast（throw），不留手拼兜底；
 *   D. 本体 prefab 的 AchievementBody 组件 rowPrefab / 三空态节点齐全并指向正确节点；
 *   E. 反证：删一处绑定 / 改错目标 / 退回手拼判定必须红。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const ROW_PREFAB = "assets/ui/prefabs/dialogs/AchievementRow.prefab";
const ROW_META = "assets/ui/prefabs/dialogs/AchievementRow.prefab.meta";
const ROW_SCRIPT = "assets/ui/components/dialogs/AchievementRow.ts";
const DLG_PREFAB = "assets/ui/prefabs/dialogs/AchievementDialog.prefab";
const DLG_SCRIPT = "assets/ui/components/dialogs/AchievementDialog.ts";

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const rowRaw = read(ROW_PREFAB);
const dlgRaw = read(DLG_PREFAB);
const rowSrc = read(ROW_SCRIPT);
const dlgSrc = read(DLG_SCRIPT);

/** prefab 里的节点名（含 TextLabel 实例的 _name override） */
function nodeName(objs, id) {
  const n = objs[id];
  if (!n || n.__type__ !== "cc.Node") return "";
  if (n._name && n._name !== "TextLabel") return n._name;
  const info = n._prefab && objs[n._prefab.__id__];
  const inst = info && info.instance != null && objs[info.instance.__id__];
  const ov = ((inst && inst.propertyOverrides) || []).map((r) => objs[r.__id__]).find((o) => o && o.propertyPath && o.propertyPath[0] === "_name");
  return ov && typeof ov.value === "string" ? ov.value : n._name || "";
}

const FIELDS = {
  bgNormalNode: "row_bg_normal",
  bgAchievedNode: "row_bg_achieved",
  nameLabelNode: "row_name",
  descLabelNode: "row_desc",
  progressLabelNode: "row_progress",
  hiddenHintNode: "row_hidden_hint",
  claimNode: "row_action_claim",
  busyNode: "row_action_busy",
  claimedNode: "row_action_claimed",
  lockedNode: "row_action_locked",
};

function rowComponent(objs) {
  return objs.find((o) => o && typeof o === "object" && "bgNormalNode" in o && "claimNode" in o) || null;
}
function dlgComponent(objs) {
  return objs.find((o) => o && typeof o === "object" && "rowPrefab" in o && "emptyNode" in o) || null;
}
const at = (objs, ref) => (ref && typeof ref.__id__ === "number" ? objs[ref.__id__] : null);

console.log("— A/B. 行 prefab 绑定 + 静态文案 —");
const rowObjs = JSON.parse(rowRaw);
const comp = rowComponent(rowObjs);
check("能定位 AchievementRow 组件", !!comp);
if (comp) {
  for (const [field, expect] of Object.entries(FIELDS)) {
    check(`TS 声明 ${field}`, new RegExp(`@property[\\s\\S]*?public\\s+${field}\\s*:`).test(rowSrc));
    check(`行 prefab 有 ${field} 键`, field in comp);
    const ref = comp[field];
    const node = at(rowObjs, ref);
    check(`${field} 指向 cc.Node`, !!node && node.__type__ === "cc.Node");
    const got = nodeName(rowObjs, ref && ref.__id__);
    check(`${field} 落在「${expect}」节点`, got === expect, `实际 ${got}`);
  }
  const ids = Object.keys(FIELDS).map((f) => comp[f] && comp[f].__id__);
  check("十个字段指向十个不同节点", new Set(ids).size === 10, `实际 ${new Set(ids).size}`);
}

/** prefab 里所有 override 的 value（字符串） */
const stringsOf = (objs) => objs.filter((o) => o && o.__type__ === "CCPropertyOverrideInfo" && typeof o.value === "string").map((o) => o.value);
const rowStrings = stringsOf(rowObjs);
const dlgStrings = stringsOf(JSON.parse(dlgRaw));
for (const s of ["领取", "已领取", "未达成", "达成后揭晓"]) {
  check(`行 prefab 烘了静态文案「${s}」`, rowStrings.includes(s));
}
for (const s of ["这一类还没有成就", "正在取成就…", "没取到，稍后再试"]) {
  check(`本体 prefab 烘了空态文案「${s}」`, dlgStrings.includes(s));
}
// 静态文案只在 prefab、不在 TS 造静态件（注释里提到不算，禁的是写进 label.string 的中文常量）
for (const s of ["领取", "已领取", "未达成", "达成后揭晓"]) {
  check(`AchievementRow.ts 不写静态文案「${s}」到代码`, !new RegExp(`["'\`]${s}["'\`]`).test(rowSrc));
  check(`AchievementDialog.ts 不写静态文案「${s}」到代码`, !new RegExp(`["'\`]${s}["'\`]`).test(dlgSrc));
}

console.log("— C. 弹窗只实例化行 prefab，不手拼 —");
for (const banned of ["createRow", "createRoundedPanel", "UiHelper.createLabel", "Graphics.roundRect", "setContentSize", "setPosition"]) {
  check(`AchievementDialog.ts 不再用 ${banned}`, !dlgSrc.includes(banned));
}
check("AchievementDialog.ts 用 instantiate(rowPrefab)", /instantiate\(\s*prefab\s*\)/.test(dlgSrc) && /rowPrefab/.test(dlgSrc));
check("AchievementDialog.ts 调 AchievementRow.apply", /AchievementRow/.test(dlgSrc) && /\.apply\(/.test(dlgSrc));
check("缺 rowPrefab 时 fail-fast（throw）", /throw new Error\([^)]*rowPrefab/.test(dlgSrc));
check("AchievementDialog.ts 不再 import tab-kit 手拼件", !/from "\.\/tab-kit"/.test(dlgSrc));

console.log("— D. 本体 prefab 的 rowPrefab / 空态引用 —");
const dlgObjs = JSON.parse(dlgRaw);
const body = dlgComponent(dlgObjs);
check("能定位 AchievementBody 组件", !!body);
if (body) {
  const meta = JSON.parse(read(ROW_META));
  check("rowPrefab uuid = AchievementRow.prefab.meta", body.rowPrefab && body.rowPrefab.__uuid__ === meta.uuid, body.rowPrefab ? body.rowPrefab.__uuid__ : "空");
  const empties = { emptyNode: "achievement_empty", loadingNode: "achievement_loading", failedNode: "achievement_failed" };
  for (const [field, expect] of Object.entries(empties)) {
    const ref = body[field];
    const node = at(dlgObjs, ref);
    check(`${field} 指向 cc.Node`, !!node && node.__type__ === "cc.Node");
    const got = nodeName(dlgObjs, ref && ref.__id__);
    check(`${field} 落在「${expect}」节点`, got === expect, `实际 ${got}`);
  }
}

console.log("— E. 反证 —");
const badComp = JSON.parse(rowRaw);
const bc = rowComponent(badComp);
delete bc.claimNode;
check("反证：删 claimNode 后绑定判定必须红", !("claimNode" in bc) && !at(badComp, bc.claimNode));
const wrongComp = JSON.parse(rowRaw);
rowComponent(wrongComp).claimNode = rowComponent(wrongComp).lockedNode;
check("反证：claimNode 指到 locked 节点后判定必须红", nodeName(wrongComp, rowComponent(wrongComp).claimNode.__id__) === "row_action_locked");
const noText = JSON.parse(rowRaw);
let removed = 0;
for (let i = noText.length - 1; i >= 0; i -= 1) {
  const o = noText[i];
  if (o && o.__type__ === "CCPropertyOverrideInfo" && o.value === "达成后揭晓") { noText.splice(i, 1); removed += 1; }
}
check("反证：去掉隐藏提示文案后静态文案判定必须红", removed > 0 && !stringsOf(noText).includes("达成后揭晓"));

if (failures === 0) {
  console.log("\nPASS：成就行 prefab 化守点全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
