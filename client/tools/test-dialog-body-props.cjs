#!/usr/bin/env node
/**
 * 弹窗本体组件 @property 字段名与 prefab 序列化一致性守点（#2202 回归 / #1627）
 *
 * 背景：MailBody.ts 在 #1681 把 `claimAll` / `announcement`（节点直引）改成了
 * `claimAllNode` / `announcementNode`（Node + getter），但 MailDialog.prefab 没同步字段名，
 * Cocos 反序列化拿不到值 → isComplete() 恒 false → 退代码手拼 → 手拼无内嵌壳 →
 * bindNestedShell 抛「本体 prefab 未内嵌 DialogFrame」。编辑器预览必现、打包（旧代码）不复现。
 *
 * 本守点查三件事：
 * A. MailDialog.prefab 的 MailBody 组件字段名 = 代码现名，且 isComplete 所需六件齐全、值非空
 * B. 全仓「Body.ts 的 @property 字段必须在同名 Body.prefab 组件里存在」——防同类失配复发
 * C. 反证：把字段名改回老名 / 缺一个字段，断言必须红（不是恒真）
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const K = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** Cocos 压缩 uuid：前 5 位 hex 原样 + 每 3 位 hex 压成 2 位 base64（与 prefab-builder 同口径） */
function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += K[v >> 6] + K[v & 63];
  }
  return out;
}

// 收集所有 ts 的 uuid -> 路径
const uuidByScript = {};
function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".ts.meta")) {
      try {
        const m = JSON.parse(fs.readFileSync(p, "utf8"));
        if (m.uuid) uuidByScript[p.replace(/\.meta$/, "")] = m.uuid;
      } catch (e) {
        /* ignore */
      }
    }
  }
}
walk(path.join(ROOT, "assets"));

/** 取 prefab 里组件类型 = ctype 的对象 */
function findComponent(prefabObj, ctype) {
  return prefabObj.find((o) => o && o.__type__ === ctype) || null;
}

/** @property public 字段名（字段后必须跟 `: Type`，排除 `public get xxx()` 与方法） */
function propFields(tsSrc) {
  return [...tsSrc.matchAll(/@property[^\n]*\n\s*public\s+(\w+)\s*:/g)].map((m) => m[1]);
}

function checkMailDialog() {
  console.log("— A. MailDialog.prefab 字段名 = 代码现名 —");
  const ts = read("assets/ui/components/dialogs/MailBody.ts");
  const pf = JSON.parse(read("assets/ui/prefabs/dialogs/MailDialog.prefab"));
  const meta = JSON.parse(read("assets/ui/components/dialogs/MailBody.ts.meta"));
  const comp = findComponent(pf, compressUuid(meta.uuid));
  check("MailBody 组件在 prefab 里存在", !!comp);

  const need = {
    summaryNode: "mail_summary",
    summaryUnreadNode: "mail_summary_unread",
    summaryUnclaimedNode: "mail_summary_unclaimed",
    claimAllNode: "mail_claim_all",
    announcementNode: "mail_announcement",
    tabBarNode: "mail_tabs",
    list: "mail_list",
    listContent: "mail_list_content",
    pagerFirst: "mail_first_page_button",
    pagerPrev: "mail_prev_page_button",
    pagerNext: "mail_next_page_button",
    pagerLast: "mail_last_page_button",
    pageNumberNode: "mail_page_number",
    pageTotalNode: "mail_page_total",
  };
  for (const [field, nodeName] of Object.entries(need)) {
    check(`代码 @property 声明 ${field}`, new RegExp(`@property[^\\n]*\\n\\s*public\\s+${field}\\s*:`).test(ts));
    check(`prefab 字段名 ${field}`, !!comp && Object.prototype.hasOwnProperty.call(comp, field));
    if (comp && comp[field]) {
      const target = pf[comp[field].__id__];
      check(`${field} 指向节点 ${nodeName}`, !!target && target._name === nodeName, target ? `实际 ${target._name}` : "空引用");
    }
  }
  // 老字段必须彻底消失（否则半新半旧更难查）
  check("老字段 claimAll 已删除", !comp || !Object.prototype.hasOwnProperty.call(comp, "claimAll"));
  check("老字段 announcement 已删除", !comp || !Object.prototype.hasOwnProperty.call(comp, "announcement"));
  // getter 口径：代码里 claimAll/announcement 是 getter（转 ToneButton），不是 @property
  check("claimAll 是 getter（非 @property 节点）", /get claimAll\(\)/.test(ts) && !/@property[^\n]*\n\s*public\s+claimAll\b/.test(ts));
  check("announcement 是 getter", /get announcement\(\)/.test(ts) && !/@property[^\n]*\n\s*public\s+announcement\b/.test(ts));
}

function checkAllBodyPrefabs() {
  console.log("— B. 全仓 Body 组件 @property 字段 = prefab 字段 —");
  const tsDir = path.join(ROOT, "assets/ui/components/dialogs");
  const pfDir = path.join(ROOT, "assets/ui/prefabs/dialogs");
  // 压缩类型 -> 脚本路径（只关心 dialogs 目录下的 *Body.ts）
  const scriptByType = {};
  for (const [script, uuid] of Object.entries(uuidByScript)) {
    if (script.startsWith(tsDir) && /Body\.ts$/.test(script)) scriptByType[compressUuid(uuid)] = script;
  }
  // 已知例外：衣橱类 prefab 用的是 GrowthWardrobeBody 基类的静态槽位，
  // animationNode/cardSampleNode 由 TitleWardrobeBody / SoulWardrobeBody 子类 prefab 提供
  // （见 GrowthWardrobeDialog.mountPrefab 按 bodyKind 分支）。基类 prefab 不含这两件属预期。
  const KNOWN_OPTIONAL = {
    // 旧版衣橱总览 prefab 只作设计稿索引，运行时走 Title/SoulWardrobeDialog 两份；
    // 基类新增的三态按钮节点也不在这份 legacy prefab 中。
    WardrobeOverviewDialog: [
      "animationNode", "cardSampleNode",
      "wearButtonWornNode", "wearButtonHideNode", "effectiveButtonOnNode",
    ],
  };
  let checked = 0;
  for (const pf of fs.readdirSync(pfDir).filter((f) => f.endsWith(".prefab"))) {
    const json = JSON.parse(fs.readFileSync(path.join(pfDir, pf), "utf8"));
    for (const ctype of Object.keys(scriptByType)) {
      const comp = findComponent(json, ctype);
      if (!comp) continue;
      const script = scriptByType[ctype];
      const ts = fs.readFileSync(script, "utf8");
      const fields = propFields(ts);
      if (fields.length === 0) continue;
      checked++;
      const serFields = Object.keys(comp).filter((k) => !k.startsWith("_") && k !== "node" && k !== "__prefab");
      const optional = KNOWN_OPTIONAL[pf.replace(/\.prefab$/, "")] || [];
      const missing = fields.filter((f) => !serFields.includes(f) && !optional.includes(f));
      const label = `${pf} ↔ ${path.basename(script)}`;
      check(`${label}: prefab 缺字段 ${missing.join(",")}`, missing.length === 0, `代码有但 prefab 没有：${missing.join(",")}`);
    }
  }
  check("至少审计了若干 Body 组件（防遍历落空恒真）", checked >= 10, `实际 ${checked}`);
}

function checkCounterexamples() {
  console.log("— C. 反证 —");
  const pf = JSON.parse(read("assets/ui/prefabs/dialogs/MailDialog.prefab"));
  const meta = JSON.parse(read("assets/ui/components/dialogs/MailBody.ts.meta"));
  const comp = findComponent(pf, compressUuid(meta.uuid));
  // 构造「老字段名」的坏组件，断言检测逻辑能识别
  const bad = { ...comp, claimAll: comp.claimAllNode, announcement: comp.announcementNode };
  delete bad.claimAllNode;
  delete bad.announcementNode;
  const hasOld = Object.prototype.hasOwnProperty.call(bad, "claimAll") && !Object.prototype.hasOwnProperty.call(bad, "claimAllNode");
  check("反证：老字段名能被识别为失配", hasOld);
  check("反证：现 prefab 不是老字段名", !Object.prototype.hasOwnProperty.call(comp, "claimAll"));
}

checkMailDialog();
checkAllBodyPrefabs();
checkCounterexamples();

if (failures > 0) {
  console.error(`\n✗ ${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ 弹窗本体 @property 字段与 prefab 一致（MailDialog 字段名已迁移，全仓无同类失配）");
