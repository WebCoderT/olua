#!/usr/bin/env node
/**
 * 把邮件窗所有固定文案 / 固定结构烘进 MailDialog.prefab（2026-12-16）
 *
 * 口径：`MailDialog.ts` 只写随数据变化的文字（未读数、邮件标题/时间、附件摘要、
 * 飘字与删除确认消息）。页签文案与顺序、按钮文字、行内领取/删除、空态、翻页条
 * 五件全部是 prefab 的静态内容 —— 编辑器里改 prefab 即改界面，代码不再覆盖。
 *
 * 行池和翻页条也烘在 prefab 里：4 行 × 固定子件 + 一条 5 件翻页条，运行时只切
 * active / 填动态文本，不再 instantiate 任何 UI（同背包静态格做法）。
 *
 * 幂等：同名节点已在位就只补组件引用与覆写，不重复建件。
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { TOKENS, color } = require("./lib/prefab-builder.cjs");

const REL = "ui/prefabs/dialogs/MailDialog.prefab";
const ROOT = path.resolve(__dirname, "../assets");
const ctx = patch.load(REL);
const { b } = ctx;
const objs = b.objs;

const nodeName = (id) => {
  const n = objs[id];
  if (!n || n.__type__ !== "cc.Node") return "";
  if (n._name && n._name !== "TextLabel") return n._name;
  const info = n._prefab && objs[n._prefab.__id__];
  const inst = info?.instance && objs[info.instance.__id__];
  const ov = (inst?.propertyOverrides ?? []).map((r) => objs[r.__id__]).find((o) => o?.propertyPath?.[0] === "_name");
  return typeof ov?.value === "string" ? ov.value : (n._name || "");
};

function childNamed(parentId, name) {
  const parent = objs[parentId];
  for (const ref of parent?._children ?? []) {
    if (nodeName(ref.__id__) === name) return ref.__id__;
  }
  return -1;
}

function ensureComponent(type, nodeId, extra = {}) {
  const node = objs[nodeId];
  const found = (node._components ?? []).map((r) => r.__id__).find((id) => objs[id]?.__type__ === type);
  if (found != null) return found;
  return b.component(type, nodeId, extra);
}

/** 给已有的嵌套实例补一条属性覆写（用于隐藏旧的动态小结样例） */
function addOverride(instId, fileId, propPath, value) {
  const inst = objs[instId];
  if (!inst) return;
  const exists = (inst.propertyOverrides ?? []).some((r) => {
    const o = objs[r.__id__];
    return o && o.propertyPath?.[0] === propPath[0] && JSON.stringify(o.value) === JSON.stringify(value);
  });
  if (exists) return;
  const ti = b.add({ __type__: "cc.TargetInfo", localID: [fileId] });
  const ov = b.add({ __type__: "CCPropertyOverrideInfo", targetInfo: { __id__: ti }, propertyPath: propPath, value });
  inst.propertyOverrides.push({ __id__: ov });
}

// ── 1. 标题 / 旧小结样例 ──
const titleOverride = objs.find((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath?.[0] === "_string" && o.value === "消息");
if (titleOverride) titleOverride.value = "消息中心";
const oldSummary = patch.findNode(objs, "mail_summary");
if (oldSummary >= 0) {
  const infoId = objs[oldSummary]._prefab?.__id__;
  const info = infoId != null ? objs[infoId] : null;
  const instId = info?.instance?.__id__;
  if (info && instId != null) addOverride(instId, info.fileId, ["_active"], false);
  objs[oldSummary]._active = false;
}

// ── 2. 小结：静态两段 + 两个动态数字 ──
const root = ctx.rootIdx;
const summaryStatic = [
  ["mail_summary_unread_prefix", "未读", -254, 30, 0],
  ["mail_summary_unread", "0", -222, 20, 0],
  ["mail_summary_unclaimed_prefix", "· 待领", -190, 52, 0],
  ["mail_summary_unclaimed", "0", -140, 20, 0],
];
const summaryIds = {};
for (const [name, text, x, w, hAlign] of summaryStatic) {
  let id = childNamed(root, name);
  if (id < 0) {
    id = b.text(name, root, {
      x, y: 164, w, h: 22, text, fontSize: 12, hAlign,
      color: TOKENS.text[3],
    });
  }
  summaryIds[name] = id;
}

// ── 3. 四行行池：底板 / 未读点 / 标题 / 描述 / 来源时间 / 两枚按钮，两态全烘死 ──
const content = patch.findNode(objs, "mail_list_content");
if (content < 0) throw new Error(`${REL}: mail_list_content 不存在`);
const rowIds = [];
for (let i = 1; i <= 4; i += 1) {
  const rowName = `mail_row_${i}`;
  let row = childNamed(content, rowName);
  if (row < 0) row = b.group(rowName, content, { w: 552, h: 62 });
  rowIds.push(row);

  const plateRead = childNamed(row, "mail_plate_read");
  if (plateRead < 0) b.glassPanel("mail_plate_read", row, { w: 552, h: 62, fill: TOKENS.surface[2], border: TOKENS.line[1], radius: 2 });
  const plateUnread = childNamed(row, "mail_plate_unread");
  if (plateUnread < 0) b.glassPanel("mail_plate_unread", row, { w: 552, h: 62, fill: TOKENS.surface[3], border: TOKENS.line[3], radius: 2, active: false });

  const flagRead = childNamed(row, "mail_flag_read");
  if (flagRead < 0) b.fillCircle("mail_flag_read", row, { x: -260, y: 0, w: 7, h: 7, fill: TOKENS.line[1], active: false });
  const flagUnread = childNamed(row, "mail_flag_unread");
  if (flagUnread < 0) b.fillCircle("mail_flag_unread", row, { x: -260, y: 0, w: 7, h: 7, fill: TOKENS.gold[4] });

  const titleRead = childNamed(row, "mail_title_read");
  if (titleRead < 0) b.text("mail_title_read", row, { x: -82, y: 14, w: 330, h: 20, text: "示例邮件", fontSize: 13, hAlign: 0, color: TOKENS.text[2] });
  const titleUnread = childNamed(row, "mail_title_unread");
  if (titleUnread < 0) b.text("mail_title_unread", row, { x: -82, y: 14, w: 330, h: 20, text: "示例邮件", fontSize: 13, hAlign: 0, color: TOKENS.gold[5], active: false });

  const desc = childNamed(row, "mail_desc");
  if (desc < 0) b.text("mail_desc", row, { x: -82, y: -8, w: 330, h: 16, text: "绑定元宝 100", fontSize: 11, hAlign: 0, color: TOKENS.text[3] });
  const descNone = childNamed(row, "mail_desc_none");
  if (descNone < 0) b.text("mail_desc_none", row, { x: -82, y: -8, w: 330, h: 16, text: "无附件", fontSize: 11, hAlign: 0, color: TOKENS.text[3], active: false });

  const kind = childNamed(row, "mail_meta_kind");
  if (kind < 0) b.text("mail_meta_kind", row, { x: 140, y: 9, w: 100, h: 17, text: "系统", fontSize: 10, hAlign: 2, color: TOKENS.text[4] });
  const time = childNamed(row, "mail_meta_time");
  if (time < 0) b.text("mail_meta_time", row, { x: 140, y: -9, w: 100, h: 17, text: "12-16 18:00", fontSize: 10, hAlign: 2, color: TOKENS.text[4] });

  let action = childNamed(row, "mail_action");
  if (action < 0) action = b.group("mail_action", row, { x: 232, y: 12, w: 64, h: 22 });
  if (childNamed(action, "mail_action_bg_claim") < 0) b.roundRect("mail_action_bg_claim", action, { w: 64, h: 22, radius: 1, fill: TOKENS.jadeDeep });
  if (childNamed(action, "mail_action_bg_claimed") < 0) b.roundRect("mail_action_bg_claimed", action, { w: 64, h: 22, radius: 1, fill: TOKENS.surface[4], active: false });
  if (childNamed(action, "mail_action_label_claim") < 0) b.text("mail_action_label_claim", action, { w: 64, h: 22, text: "领取", fontSize: 10, color: TOKENS.text.onEmber });
  if (childNamed(action, "mail_action_label_claimed") < 0) b.text("mail_action_label_claimed", action, { w: 64, h: 22, text: "已领取", fontSize: 10, color: TOKENS.text[4], active: false });
  ensureComponent("cc.Button", action, { _interactable: true });

  let remove = childNamed(row, "mail_remove");
  if (remove < 0) remove = b.group("mail_remove", row, { x: 232, y: -14, w: 64, h: 20 });
  if (childNamed(remove, "mail_remove_bg_on") < 0) b.roundRect("mail_remove_bg_on", remove, { w: 64, h: 20, radius: 1, fill: TOKENS.surface[3] });
  if (childNamed(remove, "mail_remove_bg_off") < 0) b.roundRect("mail_remove_bg_off", remove, { w: 64, h: 20, radius: 1, fill: TOKENS.surface[2], active: false });
  if (childNamed(remove, "mail_remove_label_on") < 0) b.text("mail_remove_label_on", remove, { w: 64, h: 20, text: "删除", fontSize: 10, color: TOKENS.text[2] });
  if (childNamed(remove, "mail_remove_label_off") < 0) b.text("mail_remove_label_off", remove, { w: 64, h: 20, text: "删除", fontSize: 10, color: TOKENS.text[4], active: false });
  ensureComponent("cc.Button", remove, { _interactable: true });
}

// ── 4. 四种空态：固定文案烘死，运行时只切 active ──
const emptySamples = [
  ["mail_empty_loading", "正在取邮件…"],
  ["mail_empty_failed", "没取到，稍后再试"],
  ["mail_empty_channel", "这个频道还没有消息"],
  ["mail_empty_list", "收件箱是空的"],
];
const emptyIds = [];
for (const [name, text] of emptySamples) {
  let id = childNamed(content, name);
  if (id < 0) id = b.text(name, content, { w: 558, h: 30, text, fontSize: 13, color: TOKENS.text[3], active: false });
  emptyIds.push(id);
}

// ── 5. 翻页条：五件 + 页码三段静态字，只留两个数字给运行时写 ──
const list = patch.findNode(objs, "mail_list");
if (list < 0) throw new Error(`${REL}: mail_list 不存在`);
const pager = {};
for (const [field, name, x, text] of [
  ["pagerFirst", "mail_first_page_button", -200, "首 页"],
  ["pagerPrev", "mail_prev_page_button", -130, "上一页"],
  ["pagerNext", "mail_next_page_button", 130, "下一页"],
  ["pagerLast", "mail_last_page_button", 200, "末 页"],
]) {
  let id = childNamed(list, name);
  if (id < 0) id = b.toneButton(name, list, { x, y: -140, w: 64, h: 24, text, fontSize: 12 }).node;
  pager[field] = id;
}
for (const [name, text, x, w] of [
  ["mail_page_prefix", "第 ", -38, 22],
  ["mail_page_number", "1", -18, 18],
  ["mail_page_separator", " / ", 0, 18],
  ["mail_page_total", "1", 18, 18],
  ["mail_page_suffix", " 页", 38, 22],
]) {
  let id = childNamed(list, name);
  if (id < 0) id = b.text(name, list, { x, y: -140, w, h: 24, text, fontSize: 12, color: TOKENS.text[4] });
  pager[name === "mail_page_number" ? "pageNumber" : name === "mail_page_total" ? "pageTotal" : name] = id;
}

// ── 6. 写回组件引用 ──
const bodyMeta = JSON.parse(fs.readFileSync(path.join(ROOT, "ui/components/dialogs/MailBody.ts.meta"), "utf8"));
function compressUuid(uuid) {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
}
const body = objs.find((o) => o && o.__type__ === compressUuid(bodyMeta.uuid));
if (!body) throw new Error(`${REL}: 找不到 MailBody 组件`);
const ref = (id) => ({ __id__: id });
Object.assign(body, {
  summaryUnreadNode: ref(summaryIds.mail_summary_unread),
  summaryUnclaimedNode: ref(summaryIds.mail_summary_unclaimed),
  rows: rowIds.map(ref),
  emptyTips: emptyIds.map(ref),
  pagerFirst: ref(pager.pagerFirst),
  pagerPrev: ref(pager.pagerPrev),
  pagerNext: ref(pager.pagerNext),
  pagerLast: ref(pager.pagerLast),
  pageNumberNode: ref(pager.pageNumber),
  pageTotalNode: ref(pager.pageTotal),
});

const tabMeta = JSON.parse(fs.readFileSync(path.join(ROOT, "ui/components/dialogs/TabStrip.ts.meta"), "utf8"));
const tab = objs.find((o) => o && o.__type__ === compressUuid(tabMeta.uuid));
if (!tab) throw new Error(`${REL}: 找不到 TabStrip 组件`);
// 页签顺序也在 prefab 里：代码只按这个顺序绑回调，不再持有标签数组
tab.keys = ["all", "system", "reward", "social", "combat"];

const out = patch.commit(ctx);
console.log(`生成 ${path.join(ROOT, REL)}（新增节点 ${out.nodes} / 组件 ${out.comps}，行 ${rowIds.length}）`);
