#!/usr/bin/env node
/**
 * 生成 ui/prefabs/dialogs/PartyRow.prefab（队伍列表的一行，唯一结构源）
 *
 * 改前 PartyDialog 三种数据行全部运行时手拼（createRoundedPanel 现画底板 + UiHelper.createLabel
 * 现排文字 + createAction 现建小按钮），几何/字号/颜色散在 layout.row / layout.inviteRow，
 * prefab 里没有静态件 —— 编辑器看到的和运行时是两套外观（#2213 P0）。现在骨架全烘进本 prefab：
 *
 * - 两态行底（成员/候选 surface1 暗底 / 邀请 surface2+金边）、名字 / 第二行各两档文字色、
 *   邀请行标题与提示、动作区（转让 / 踢出 / 邀请 / 同意 / 拒绝五枚 lib/PrimaryButton 实例 +
 *   已邀请 / 等待回应两枚灰字）—— 全部常驻节点；
 * - 运行时 `PartyRow.apply()` 只写动态文本、切 active、绑点击，不画 Graphics / 不写几何
 *   （#1810 用户硬规则）。
 *
 * 几何口径 = PartyDialog.ts 改造前的 layout.row / layout.inviteRow（唯一外观真相）：
 * 成员/候选 552×56 圆角 r2、名字 f13 左缘 -100 y12、第二行 f11 y-12；
 * 邀请 552×52 surface2+金边、标题 f12 金 y10、提示 f11 y-12；
 * 行内小按钮 56.5×24 f10（configs/sizes.ts 的 smallButtonSize）。
 *
 * 顺带幂等 patch PartyDialog.prefab：PartyBody 组件补 `rowPrefab` 引用；
 * `party_member_list_content` 下放一枚 PartyRow 静态样例行（编辑器所见即所得）。
 *
 * 用法：node client/tools/gen-party-row-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

/** 行 prefab 固定 uuid（meta / 本体字段引用两处同源） */
const ROW_PREFAB_UUID = "b1c7e430-6a58-4f29-9d03-8e5f1a2c7d64";

/** 行几何（= PartyDialog.ts 改造前 layout.row / layout.inviteRow 快照；.cjs 读不了 TS，改版面同步这里） */
const ROW = {
  width: 552,
  memberHeight: 56,
  inviteHeight: 52,
  radius: T.radius.r2,
  member: { fill: T.surface[1], border: T.surface[3] },
  invite: { fill: T.surface[2], border: T.gold[2] },
  /** 成员/候选两列文字（x=-100 左缘，name y12 / meta y-12） */
  name: { x: -100, y: 12, w: 320, h: 20, fontSize: T.fontSize.f13, color: T.text[1], leaderColor: T.gold[4] },
  meta: { x: -100, y: -12, w: 320, h: 18, fontSize: T.fontSize.f11, color: T.text[3], offlineColor: T.text[4] },
  /** 邀请行标题 / 提示 */
  inviteTitle: { x: -100, y: 10, w: 320, h: 20, fontSize: T.fontSize.f12, color: T.gold[4] },
  inviteHint: { x: -100, y: -12, w: 320, h: 20, fontSize: T.fontSize.f11, color: T.text[3] },
  /** 行内小按钮（configs/sizes.ts smallButtonSize 56.5×24, f10） */
  btn: { w: 56.5, h: 24, fontSize: T.fontSize.f10 },
  /** 候选行右侧灰字（已邀请 / 等待回应） */
  gray: { x: 184, y: 0, w: 80, h: 20, fontSize: T.fontSize.f11, color: T.text[3] },
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

/** 行内小按钮（lib/PrimaryButton.prefab 实例，静态文案烘死） */
function addButton(b, parentId, name, text, x, opt = {}) {
  return b.toneButton(name, parentId, {
    x, y: 0, w: ROW.btn.w, h: ROW.btn.h, fontSize: ROW.btn.fontSize, text,
    ...(opt.active === false ? { active: false } : {}),
  });
}

/** 候选行右侧灰字（纯展示不可点，文案烘死） */
function addGrayLabel(b, parentId, name, text) {
  const g = ROW.gray;
  return b.text(name, parentId, {
    x: g.x, y: g.y, w: g.w, h: g.h, text, fontSize: g.fontSize, color: g.color, hAlign: 1, vAlign: 1,
    active: false,
  });
}

function buildRowPrefab() {
  const b = new PrefabBuilder("PartyRow");
  const root = b.group("PartyRow", null, { w: ROW.width, h: ROW.memberHeight });

  // 两态行底（互斥常驻，运行时只切 active）
  const bgMember = b.glassPanel("party_row_bg_member", root, {
    w: ROW.width, h: ROW.memberHeight, fill: ROW.member.fill, border: ROW.member.border, radius: ROW.radius,
  });
  const bgInvite = b.glassPanel("party_row_bg_invite", root, {
    w: ROW.width, h: ROW.inviteHeight, fill: ROW.invite.fill, border: ROW.invite.border, radius: ROW.radius, active: false,
  });

  // 成员 / 候选两列文字（普通 + 队长金 / 普通 + 离线灰，互斥）
  const name = b.text("party_row_name", root, {
    x: ROW.name.x, y: ROW.name.y, w: ROW.name.w, h: ROW.name.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: ROW.name.fontSize, color: ROW.name.color, text: "玩家甲",
  });
  const nameLeader = b.text("party_row_name_leader", root, {
    x: ROW.name.x, y: ROW.name.y, w: ROW.name.w, h: ROW.name.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: ROW.name.fontSize, color: ROW.name.leaderColor, text: "队长（我）", active: false,
  });
  const meta = b.text("party_row_meta", root, {
    x: ROW.meta.x, y: ROW.meta.y, w: ROW.meta.w, h: ROW.meta.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: ROW.meta.fontSize, color: ROW.meta.color, text: "30级 · 在线",
  });
  const metaOffline = b.text("party_row_meta_offline", root, {
    x: ROW.meta.x, y: ROW.meta.y, w: ROW.meta.w, h: ROW.meta.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: ROW.meta.fontSize, color: ROW.meta.offlineColor, text: "30级 · 离线", active: false,
  });

  // 邀请行标题 / 提示（样式与提示文案烘在 prefab，标题动态）
  const inviteTitle = b.text("party_row_invite_title", root, {
    x: ROW.inviteTitle.x, y: ROW.inviteTitle.y, w: ROW.inviteTitle.w, h: ROW.inviteTitle.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: ROW.inviteTitle.fontSize, color: ROW.inviteTitle.color, text: "张三 邀请你加入队伍（2/4）", active: false,
  });
  const inviteHint = b.text("party_row_invite_hint", root, {
    x: ROW.inviteHint.x, y: ROW.inviteHint.y, w: ROW.inviteHint.w, h: ROW.inviteHint.h, anchor: [0, 0.5], hAlign: 0,
    fontSize: ROW.inviteHint.fontSize, color: ROW.inviteHint.color, text: "同意后就能一起打怪分经验（30 秒内有效）", active: false,
  });

  // 队长操作（转让 x244 / 踢出 x184）
  const transfer = addButton(b, root, "party_row_transfer", "转 让", 244, { active: false });
  const kick = addButton(b, root, "party_row_kick", "踢 出", 184, { active: false });

  // 候选行右侧三态（邀请按钮 / 已邀请灰字 / 等待回应灰字）
  const invite = addButton(b, root, "party_row_invite", "邀 请", 184, { active: false });
  const inParty = addGrayLabel(b, root, "party_row_in_party", "已邀请");
  const wait = addGrayLabel(b, root, "party_row_wait", "等待回应");

  // 邀请行操作（同意 x150 / 拒绝 x232）
  const accept = addButton(b, root, "party_row_accept", "同 意", 150, { active: false });
  const decline = addButton(b, root, "party_row_decline", "拒 绝", 232, { active: false });

  const ref = (id) => ({ __id__: id });
  b.custom(scriptType("ui/components/dialogs/PartyRow.ts.meta"), root, {
    bgMemberNode: ref(bgMember),
    bgInviteNode: ref(bgInvite),
    nameNode: ref(name),
    nameLeaderNode: ref(nameLeader),
    metaNode: ref(meta),
    metaOfflineNode: ref(metaOffline),
    inviteTitleNode: ref(inviteTitle),
    inviteHintNode: ref(inviteHint),
    transferNode: ref(transfer.node),
    kickNode: ref(kick.node),
    inviteNode: ref(invite.node),
    inPartyNode: ref(inParty),
    waitNode: ref(wait),
    acceptNode: ref(accept.node),
    declineNode: ref(decline.node),
  });

  const out = b.finish("ui/prefabs/dialogs");
  ensureMeta("ui/prefabs/dialogs/PartyRow.prefab.meta", {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: ROW_PREFAB_UUID,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "PartyRow" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

/**
 * 幂等 patch 队伍弹窗本体：
 * - PartyBody 组件补 `rowPrefab` 引用（uuid 指向本 prefab）；
 * - `party_member_list_content` 下放一枚 PartyRow 静态样例行（编辑器所见即所得，
 *   运行时 clearChildren 后重建）。
 */
function patchDialogPrefab() {
  const rel = "ui/prefabs/dialogs/PartyDialog.prefab";
  const ctx = patch.load(rel);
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
  const childNamed = (parentId, name) => {
    for (const r of objs[parentId]?._children ?? []) if (nodeName(r.__id__) === name) return r.__id__;
    return -1;
  };

  const content = patch.findNode(objs, "party_member_list_content");
  if (content < 0) throw new Error(`${rel}: party_member_list_content 不存在`);

  // 样例行：一枚 PartyRow 嵌套实例（编辑器所见即所得，运行时 clearChildren 后重建）
  const oldSample = childNamed(content, "party_row_sample");
  if (oldSample < 0) {
    b.instance(content, {
      rel: "ui/prefabs/dialogs/PartyRow.prefab",
      name: "party_row_sample",
      overrides: [
        { node: "PartyRow", path: ["_name"], value: "party_row_sample" },
        { node: "PartyRow", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 } },
      ],
    });
  }

  const body = objs.find((o) => o && "tabBarNode" in o && "content" in o && "scroll" in o);
  if (!body) throw new Error(`${rel}: 找不到 PartyBody 组件`);
  body.rowPrefab = { __uuid__: ROW_PREFAB_UUID, __expectedType__: "cc.Prefab" };

  const r = patch.commit(ctx);
  console.log(`patch ${rel} nodes=${r.nodes} comps=${r.comps}（幂等）`);
}

buildRowPrefab();
patchDialogPrefab();
