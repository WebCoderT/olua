/**
 * 弹窗滚动框「一个条目」的引用清单 + 断言（#1667 → #1689 改口径）
 *
 * 背景：#1662 把**外壳**收口成 `DialogFrame` 嵌套实例；#1689 起连 `editor_preview` 整块都删了 ——
 * 弹窗 prefab 只留**真实静态件**，列表区只剩滚动视口，`content` 里放**一枚**行 prefab 实例
 * 当静态样板（运行时先清空再按数据重建）。
 *
 * 为什么列表里只放一枚：`content` 里的东西是**看起来像行**的节点，放第二枚就是第二份复制 ——
 * 改 `lib/ListRow.prefab` 的行高，弹窗里那份不跟着变，而且看不出来（编辑器里都在）。
 *
 * 四条硬约束（写生成器时踩过）：
 * 1. 嵌套实例的**占位节点不能挂 children** —— 动作区（按钮 / 角标）必须作**兄弟节点**
 *    摆在绝对坐标上（`ListRow` 刻意不含动作区，见 `ListRow.ts` 的类注释）。
 * 2. 占位节点在 prefab JSON 里**没有 `_name`** —— 名字只能靠 `_name` override，
 *    所以断言按 override 找名字，不能按节点名找（按名字找永远是空）。
 * 3. 实例只覆盖**数据 + 来自 configs 的几何**；目标 prefab 自己的配色 / 圆角 / 内件结构
 *    一律不动 —— 那正是引用它的意义（改 prefab 预览跟着变）。
 * 4. 样板行必须是 `content` 的**唯一**子节点：多一个节点就是手画了第二行。
 */
const fs = require("fs");
const path = require("path");

const { scriptType, vec3, size } = require("./prefab-builder.cjs");
const { MAP_GROUPS } = require("./config-seed.cjs");
const { MAP_TELEPORT_SAMPLE } = require("./map-teleport-parts.cjs");
const { isTextNode, flattenText } = require("./prefab-text-assert.cjs");

const ASSETS = path.resolve(__dirname, "../../assets");

/** 按钮的唯一来源：全项目统一 PrimaryButton，档位写死在组件上，实例不再覆写 tone */
const TONE_BUTTON_REL = "ui/prefabs/lib/PrimaryButton.prefab";
const TONE_BUTTON_RELS = [TONE_BUTTON_REL];

/** 读某个资源的 uuid（换成 lazy 免得循环 require `prefab-builder`） */
let toneButtonUuidCache = null;
function toneButtonUuid() {
  if (!toneButtonUuidCache) {
    toneButtonUuidCache = JSON.parse(fs.readFileSync(path.join(ASSETS, TONE_BUTTON_REL + ".meta"), "utf8")).uuid;
  }
  return toneButtonUuidCache;
}

/** 合法按钮 uuid 集合（目前只有 PrimaryButton 一枚） */
let toneButtonUuidsCache = null;
function toneButtonUuids() {
  if (!toneButtonUuidsCache) {
    toneButtonUuidsCache = new Set(
      TONE_BUTTON_RELS.map((rel) => JSON.parse(fs.readFileSync(path.join(ASSETS, rel + ".meta"), "utf8")).uuid),
    );
  }
  return toneButtonUuidsCache;
}
/** PrimaryButton 组件上写死的 tone（不再有实例 override，buttonPropsOf 从这里读） */
let toneDefaultCache = null;
function toneDefault() {
  if (toneDefaultCache == null) {
    const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, TONE_BUTTON_REL), "utf8"));
    const comp = objs.find((o) => o && typeof o.__type__ === "string" && !o.__type__.startsWith("cc.") && typeof o.tone === "string");
    toneDefaultCache = comp?.tone ?? "primary";
  }
  return toneDefaultCache;
}

const SKILL_ROW_REL = "ui/prefabs/dialogs/SkillRow.prefab";

/** 目标 prefab 的根节点名 = 文件名（嵌套实例的 `_name` / `_lpos` override 走这个 key） */
const rootNameOf = (rel) => path.basename(rel, ".prefab");

function readPrefab(rel) {
  return JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
}

/**
 * 目标 prefab 里某个组件属性的**缺省值**
 *
 * 用来断言「override 真的改了东西」：页面文案要是碰巧等于目标 prefab 的占位字
 * （`标题` / `左键操作` 那种），override 写没写都看不出区别，一旦有人删掉 override
 * 也没有任何测试会红（#1662 反证时踩过）。
 */
function defaultsOf(rel, compType) {
  const comp = readPrefab(rel).find((o) => o && o.__type__ === compType);
  if (!comp) throw new Error(`${rel} 里找不到组件 ${compType}（脚本 meta 换了？）`);
  return comp;
}

/** 所有内容实例的公共 override：名字 / 摆位 / 尺寸（都打在目标 prefab 的根节点上） */
function baseOverrides(rel, { name, x, y, w, h }) {
  const root = rootNameOf(rel);
  const out = [
    { node: root, path: ["_name"], value: name },
    { node: root, path: ["_lpos"], value: vec3(x, y, 0) },
  ];
  if (w !== undefined && h !== undefined) {
    out.push({ comp: `${root}|cc.UITransform`, path: ["_contentSize"], value: size(w, h) });
  }
  return out;
}

/**
 * 有行 prefab 的列表清单（**加一份就加一行**）
 *
 * - `content`：滚动框的内容容器节点名（`ScrollView._content` 指的那个）
 * - `rel` / `comp`：行 prefab 与它根上的脚本组件类型
 * - `sample`：样板行的 `_name` override（图里靠它区分，也让报错可读）
 * - `requiredProps`：必须出现的属性 override（少一个就说明生成器漏了）
 * - `distinctProps`：还必须**不等于目标 prefab 缺省值**的那几个（`ready: false` 这种本来
 *   就与缺省同值的只查存在，不查差异）
 *
 * 还没有行 prefab 的列表**不登记**（`content` 留空）—— 空着是登记待办，不是画第二份复制。
 */
const CONTENT_SAMPLES = [
  // #2213 P0 压轴：选角页三件（CreateRoleDialog / RoleChip / ManageHint）都是 `instantiate(prefab)`
  // 后直接挂节点的动态件 —— 弹窗与提示条是 Scene/根节点直接子级，chips 走 Horizontal Layout
  // 而非 ScrollView.content，三者都**不是**滚动列表样板行，故不进本清单（登记在此备查）。
  // #2229：ChatBubbleStack.prefab 的 Layout 容器烘三枚 ChatBubble 样例槽位（运行时 hideStaticPreview 隐藏），
  // 最大数量与间距都由 prefab 决定，ChatBubbles 只实例化气泡、写文案、交给 Layout 排布。
  {
    prefab: "ChatBubbleStack.prefab",
    stack: "ChatBubbleStack",
    sample: "chat_bubble_static_sample",
    sampleCount: 3,
    rel: "ui/prefabs/hud/ChatBubble.prefab",
    comp: scriptType("ui/components/hud/ChatBubble.ts.meta"),
    requiredProps: [],
    distinctProps: [],
  },
  // #2213：AutoUseDialog 的 auto_use_list_content 里放一枚 CheckRow 样例行（编辑器所见即所得），
  // 运行时按 AutoUseBody.checkRowPrefab instantiate 变长三列网格；整行结构烘在 CheckRow.prefab。
  {
    prefab: "AutoUseDialog.prefab",
    content: "auto_use_list_content",
    rel: "ui/prefabs/dialogs/CheckRow.prefab",
    comp: scriptType("ui/components/panel/CheckRow.ts.meta"),
    sample: "check_row_static_sample",
    requiredProps: [],
    distinctProps: [],
  },
  // #2235：NobleDialog 的 noble_status_slot 里放三枚 NoblePrivilegeCard 样例（编辑器所见即所得），
  // 运行时按 NobleBody.privilegeCards instantiate 特权卡；底板 / 图标 / 两态文字全烘在 NoblePrivilegeCard.prefab。
  {
    prefab: "NobleDialog.prefab",
    content: "noble_status_slot",
    rel: "ui/prefabs/dialogs/NoblePrivilegeCard.prefab",
    comp: scriptType("ui/components/dialogs/NoblePrivilegeCard.ts.meta"),
    sample: "noble_status_card",
    requiredProps: [],
    distinctProps: [],
  },
  // #2223：AnnouncementBoardDialog 的 announcement_list_content 里放一枚 AnnouncementItem 样例行，
  // 运行时按 AnnouncementBoardBody.itemPrefab instantiate 变长列表；卡片结构全烘在 AnnouncementItem.prefab。
  {
    prefab: "AnnouncementBoardDialog.prefab",
    content: "announcement_list_content",
    rel: "ui/prefabs/dialogs/AnnouncementItem.prefab",
    comp: scriptType("ui/components/dialogs/AnnouncementItem.ts.meta"),
    sample: "announcement_item_static_sample",
    requiredProps: [],
    distinctProps: [],
  },
  // #2209：QuestDialog 的 quest_list_content 里放一枚 QuestRow 样例行（编辑器所见即所得），
  // 运行时按 QuestBody.rowPrefab instantiate 变长列表；行结构全烘在 QuestRow.prefab。
  {
    prefab: "QuestDialog.prefab",
    content: "quest_list_content",
    rel: "ui/prefabs/dialogs/QuestRow.prefab",
    comp: scriptType("ui/components/dialogs/QuestRow.ts.meta"),
    sample: "quest_row_sample",
    requiredProps: [],
    distinctProps: [],
  },
  // #2218：PartyDialog 的 party_member_list_content 里放一枚 PartyRow 样例行（编辑器所见即所得），
  // 运行时按 PartyBody.rowPrefab instantiate 变长列表；三态行结构全烘在 PartyRow.prefab。
  // （#2214 曾随 ListRow 死代码下线，本次以 PartyRow 重建登记。）
  {
    prefab: "PartyDialog.prefab",
    content: "party_member_list_content",
    rel: "ui/prefabs/dialogs/PartyRow.prefab",
    comp: scriptType("ui/components/dialogs/PartyRow.ts.meta"),
    sample: "party_row_sample",
    requiredProps: [],
    distinctProps: [],
  },
  // #2222：FashionDialog 的 fashion_list_content 里放一枚 FashionCard 样例（编辑器所见即所得），
  // 运行时按 FashionBody.cardPrefab 实例化卡片池；三态底板 / 图标 / 状态字全烘在 FashionCard.prefab。
  {
    prefab: "FashionDialog.prefab",
    content: "fashion_list_content",
    rel: "ui/prefabs/dialogs/FashionCard.prefab",
    comp: scriptType("ui/components/dialogs/FashionCard.ts.meta"),
    sample: "fashion_static_card_sample",
    requiredProps: [],
    distinctProps: [],
  },
  {
    prefab: "SkillListDialog.prefab",
    // #1795：滚动区是 `lib/ScrollArea.prefab` 的实例，内容容器在 prefab 内部 ——
    // 样板行挂在实例的 `mountedChildren` 上（两段 localID：实例根 → ScrollAreaContent）
    scroll: "skill_list_scroll",
    scrollArea: true,
    rel: SKILL_ROW_REL,
    comp: scriptType("ui/components/dialogs/SkillRow.ts.meta"),
    sample: "skill_row_sample",
    requiredProps: [],
    distinctProps: [],
  },
  {
    // #1977：滚动区是 `lib/ScrollArea.prefab` 的实例 + GRID 密排网格，样板格挂 mountedChildren
    prefab: "LotteryDialog.prefab",
    scroll: "lottery_list_scroll",
    scrollArea: true,
    rel: "ui/prefabs/dialogs/LotteryItemCell.prefab",
    comp: scriptType("ui/components/dialogs/LotteryItemCell.ts.meta"),
    sample: "lottery_cell_sample",
    requiredProps: [],
    distinctProps: [],
  },
  {
    prefab: "NpcShopDialog.prefab",
    content: "npc_shop_list_content",
    rel: "ui/prefabs/dialogs/NpcShopCardRow.prefab",
    sample: "npc_shop_card_row_sample",
    // #1825 卡片化：样板是卡片行（行里烘 4 个卡槽，卡与文案烘在 NpcShopCard /
    // NpcShopCardRow 里）—— 行容器是纯布局件无组件，这里只断言实例存在与摆位
    requiredProps: [],
    distinctProps: [],
  },
  // #2243：排行榜滚动区（Mask/ScrollView/Layout）烘进 LeaderboardFrame.prefab，
  // leaderboard_list_content 里放一枚 LeaderboardRow 样例行（编辑器所见即所得），
  // 运行时按 LeaderboardRow.getPrefab() instantiate 变长列表；Frame.listContent 引用该容器。
  {
    prefab: "LeaderboardFrame.prefab",
    content: "leaderboard_list_content",
    rel: "ui/prefabs/dialogs/LeaderboardRow.prefab",
    comp: scriptType("ui/components/dialogs/LeaderboardRow.ts.meta"),
    sample: "leaderboard_row_static_sample",
    requiredProps: [],
    distinctProps: [],
  },
];

/**
 * 独立 prefab 的「打开即所见」样例文字（非滚动列表；#2271）
 *
 * `CONTENT_SAMPLES` 只管滚动框里的样板行；像怪物头顶这种直接实例化的 prefab 也要在
 * 编辑器里看到字的样子。这里登记每个文字节点的样例值，运行时一律由 View 覆盖。
 */
const STATIC_SAMPLES = [
  {
    prefab: "hud/MonsterHead.prefab",
    texts: [
      { name: "monster_hp_text", string: "10 / 20", fontSize: 8 },
      { name: "monster_name_aggressive", string: "示例怪物", fontSize: 12 },
      { name: "monster_name_passive", string: "示例怪物", fontSize: 12 },
    ],
  },
  // #2276：立绘三态都是 Sprite 节点，没有静态字，登记空样例以固定「注册表齐全」契约
  {
    prefab: "role/RolePreview.prefab",
    texts: [],
  },
  // #2281：公共件全是 Sprite / Graphics / 动态文案槽，静态样例登记为空
  { prefab: "lib/DropItem.prefab", texts: [] },
  { prefab: "lib/GoodIcon.prefab", texts: [] },
  // 动态特效三件套已从 ItemFxVisual 拆成独立 prefab
  { prefab: "lib/DragGhost.prefab", texts: [] },
  { prefab: "lib/DragHighlight.prefab", texts: [] },
  { prefab: "lib/UpgradeEffect.prefab", texts: [] },
  { prefab: "lib/WarehouseGrid.prefab", texts: [] },
  // #2287：飘字 / 技能·状态特效 / 状态图标；文案运行时写，静态样例登记为空
  { prefab: "lib/FloatingText.prefab", texts: [] },
  { prefab: "lib/SkillEffect.prefab", texts: [] },
  { prefab: "lib/StatusIcon.prefab", texts: [] },
];

/** 节点 → 它挂的嵌套实例 `{ uuid, inst, info, infoId }`；不是实例返回 null */
function instanceInfoOf(objs, id) {
  const node = objs[id];
  const info = node?._prefab && objs[node._prefab.__id__];
  if (!info || !info.instance || !info.asset?.__uuid__) return null;
  return { uuid: info.asset.__uuid__, info, inst: objs[info.instance.__id__] };
}

/** 实例上的 override：`{ localID, path, value }` */
function overridesOf(objs, inst) {
  return (inst.propertyOverrides ?? []).map((ref) => {
    const ov = objs[ref.__id__];
    const target = objs[ov.targetInfo.__id__];
    return { localID: target.localID[0], path: ov.propertyPath.join("."), value: ov.value };
  });
}

/**
 * 节点的有效名字：编辑器重存后，实例占位节点的 `_name` 会被挪到
 * `PrefabInstance.propertyOverrides` 里（本地直接读 `_name` 会是 undefined）。
 */
function effectiveNameOf(objs, id) {
  const node = objs[id];
  if (!node || node.__type__ !== "cc.Node") return null;
  if (typeof node._name === "string") return node._name;
  const info = node._prefab && objs[node._prefab.__id__];
  if (!info?.instance) return null;
  const inst = objs[info.instance.__id__];
  const override = overridesOf(objs, inst).find((ov) => ov.path === "_name" && ov.localID === info.fileId);
  return typeof override?.value === "string" ? override.value : null;
}

/**
 * 一份 prefab 里所有滚动视口：`{ scroll, content }`（都是节点下标）
 *
 * 只认 `ScrollView._content` 指的节点 —— 名字不参与判断（各窗的前缀不同，
 * 按名字找就等于把命名约定又抄一遍）。
 */
function scrollViewsOf(objs) {
  const out = [];
  objs.forEach((node, id) => {
    if (!node || node.__type__ !== "cc.Node") return;
    for (const ref of node._components ?? []) {
      const comp = objs[ref.__id__];
      if (comp?.__type__ !== "cc.ScrollView") continue;
      const content = comp._content && comp._content.__id__;
      if (typeof content === "number") out.push({ scroll: id, content });
    }
  });
  return out;
}

/** 某份 prefab 的根节点下标 */
function rootIndexOf(objs) {
  return objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
}

/**
 * 「滚动框里只许有一枚行实例」的通用守点
 *
 * `content` 里要么空（还没有行 prefab，登记待办），要么**恰好一枚**嵌套实例：
 * 多一枚 = 有人又把行抄了一遍（改行 prefab 不会跟着变）；不是实例 = 手画的复制行。
 *
 * @returns 错误文案数组（空 = 通过）
 */
function scrollContentErrors(objs, skipContents = new Set(), multiInstanceContents = new Set()) {
  const errors = [];
  const rootIdx = rootIndexOf(objs);
  if (rootIdx < 0) return ["找不到无父根节点"];
  const rootInfo = objs[objs[rootIdx]._prefab?.__id__];
  const registered = new Set((rootInfo?.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));

  for (const { content } of scrollViewsOf(objs)) {
    const node = objs[content];
    const name = node?._name ?? `#${content}`;
    // 分组型内容（#1788）走 groupedContentErrors，不受「最多一枚」约束
    if (skipContents.has(name)) continue;
    const kids = (node?._children ?? []).map((r) => r.__id__);
    if (kids.length === 0) continue;
    // #2164 续：rank/title 的 content 允许放多枚 Card 实例作为编辑器可见的示例卡；
    // 这些卡仍是同一枚行 prefab 的实例，不是手画副本，所以逐枚校验实例形态即可。
    const allowMany = multiInstanceContents.has(name);
    if (kids.length > 1 && !allowMany) {
      errors.push(`滚动框 ${name} 里有 ${kids.length} 个子节点 —— 只允许一枚行 prefab 实例（多出来的就是手画的复制行）`);
      continue;
    }
    for (const id of kids) {
      const info = instanceInfoOf(objs, id);
      if (!info) {
        errors.push(`滚动框 ${name} 里的子节点不是 prefab 实例 —— 行必须来自行 prefab，不能在弹窗里手画`);
        continue;
      }
      const stub = objs[id];
      for (const key of ["_children", "_components"]) {
        if (key in stub) errors.push(`滚动框 ${name} 里的实例占位节点带了 "${key}" —— 它被展开成复制节点了`);
      }
      if (!registered.has(id)) {
        errors.push(`滚动框 ${name} 里的实例没登记在根 PrefabInfo 的 nestedPrefabInstanceRoots 里（编辑器不认它是实例）`);
      }
    }
  }
  return errors;
}

/**
 * 按清单断言某份弹窗的样板行
 *
 * @param objs prefab 的 JSON 数组
 * @param spec `CONTENT_SAMPLES` 里的一行
 * @returns 错误文案数组（空 = 通过）
 */
function contentSampleErrors(objs, spec) {
  const errors = [];
  const rootIdx = rootIndexOf(objs);
  if (rootIdx < 0) return [`${spec.prefab}: 找不到无父根节点`];
  const rootInfo = objs[objs[rootIdx]._prefab.__id__];
  const registered = new Set((rootInfo.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));

  // 滚动区两种形态：
  // - 普通节点（还没改的弹窗）：内容容器是本文件的节点，样板行是它的子节点；
  // - `lib/ScrollArea.prefab` 的实例（#1795）：内容容器在 prefab 内部，样板行在
  //   `mountedChildren` 里（两段 localID：实例根 → `ScrollAreaContent`）。
  let itemIds;
  if (spec.stack) {
    // 气泡栈：Layout 容器本身烘 N 枚静态样例槽位（不是 ScrollView），
    // 运行时只 hideStaticPreview + instantiate，槽位数 = 最大气泡数。
    const hostId = effectiveNameOf(objs, rootIdx) === spec.stack
      ? rootIdx
      : objs.findIndex((_, id) => effectiveNameOf(objs, id) === spec.stack);
    if (hostId < 0) return [`${spec.prefab}: 找不到 Layout 容器 ${spec.stack} —— 节点改名了？同步本清单`];
    itemIds = (objs[hostId]._children ?? []).map((r) => r.__id__);
  } else if (spec.scrollArea) {
    const hostId = objs.findIndex((_, id) => effectiveNameOf(objs, id) === spec.scroll);
    const info = hostId >= 0 ? instanceInfoOf(objs, hostId) : null;
    if (!info) return [`${spec.prefab}: ${spec.scroll} 不是嵌套实例 —— 滚动区应当是 lib/ScrollArea.prefab 的实例`];
    itemIds = mountedChildrenOf(objs, info.inst).map((node) => objs.indexOf(node));
  } else {
    const view = scrollViewsOf(objs).find((v) => objs[v.content]?._name === spec.content);
    if (!view) {
      return [`${spec.prefab}: 找不到滚动框内容容器 ${spec.content} —— 节点改名了？同步本清单`];
    }
    itemIds = (objs[view.content]._children ?? []).map((r) => r.__id__);
  }
  const target = readPrefab(spec.rel);
  const defaults = spec.requiredProps.length ? defaultsOf(spec.rel, spec.comp) : {};
  const relMeta = JSON.parse(fs.readFileSync(path.join(ASSETS, `${spec.rel}.meta`), "utf8"));

  const ids = itemIds;
  const found = [];
  for (const id of ids) {
    const info = instanceInfoOf(objs, id);
    if (info && info.uuid === relMeta.uuid) found.push({ id, ...info });
  }

  const expected = spec.sampleCount ?? 1;
  if (found.length !== expected) {
    const where = spec.stack ?? spec.content ?? spec.scroll;
    errors.push(
      `${where} 里应有 ${expected} 枚 ${path.basename(spec.rel)} 实例，实际 ${found.length} 枚 —— ` +
        `重跑对应生成器（样板行必须是引用，不能退回节点复制）`,
    );
    return errors.map((message) => `${spec.prefab}: ${message}`);
  }

  const item = found[0];
  const stub = objs[item.id];
  // #1676：占位节点允许带 `_name`（生成器会写一份，让静态工具能按名找到），
  // 真正的判据是「有没有被展开成复制节点」——那会带上 `_children` / `_components`
  for (const key of ["_children", "_components"]) {
    if (key in stub) {
      errors.push(`实例占位节点带了 "${key}" —— 它已经不是引用，是被展开的复制节点了`);
    }
  }
  if (!registered.has(item.id)) {
    errors.push(`实例没有登记在根 PrefabInfo 的 nestedPrefabInstanceRoots 里（编辑器不认它是实例）`);
  }

  const ovs = overridesOf(objs, item.inst);
  // #1795：名字在占位节点上（`_name` propertyOverride 会被编辑器保存时丢掉）；
  // 旧的两种写法兼容：override 优先，其次读节点名。
  const name = ovs.find((ov) => ov.path === "_name")?.value ?? stub._name;
  const nameOk = spec.stack ? typeof name === "string" && name.startsWith(`${spec.sample}_`) : name === spec.sample;
  if (!nameOk) {
    errors.push(`样板行的 _name override 是 ${JSON.stringify(name)}，应为 ${spec.sample}${spec.stack ? "_N" : ""} —— 层级里分不清是哪一块`);
  }
  if (!ovs.some((ov) => ov.path === "_lpos")) {
    errors.push(`${spec.sample}: 没有 _lpos override —— 样板行会摆在内容区中线而不是首行`);
  }
  const compLocalID = (target.find((o) => o && o.node && o.__type__ === spec.comp) ?? {})["__prefab"];
  const compFileId = compLocalID && target[compLocalID.__id__]?.fileId;
  for (const prop of spec.requiredProps) {
    const ov = ovs.find((o) => o.path === prop);
    if (!ov) {
      errors.push(`${spec.sample}: 缺 ${prop} override（样板行还是目标 prefab 的占位值）`);
      continue;
    }
    if (String(ov.value) === String(defaults[prop]) && (spec.distinctProps ?? []).includes(prop)) {
      errors.push(
        `${spec.sample}: ${prop} 的 override 值等于 ${path.basename(spec.rel)} 的缺省值 ` +
          `(${JSON.stringify(ov.value)}) —— 这条 override 等于没写，删了也没人发现`,
      );
    }
    if (compFileId && ov.localID !== compFileId) {
      errors.push(`${spec.sample}: ${prop} override 打在了节点上，应该打在组件上（localID 不对）`);
    }
  }

  return errors.map((message) => `${spec.prefab}: ${message}`);
}

/**
 * 断言独立 prefab 里烘好的样例文字（展开 TextLabel 实例后读真实 override）
 *
 * @param objs prefab 的 JSON 数组
 * @param spec `STATIC_SAMPLES` 里的一行
 * @returns 错误文案数组（空 = 通过）
 */
function staticSampleErrors(objs, spec) {
  const errors = [];
  const flat = flattenText(objs);
  for (const want of spec.texts) {
    const nodeId = flat.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === want.name);
    if (nodeId < 0) {
      errors.push(`${spec.prefab}: 找不到样例文字节点 ${want.name}`);
      continue;
    }
    const label = flat.find((o) => o && o.__type__ === "cc.Label" && o.node?.__id__ === nodeId);
    if (!label) {
      errors.push(`${spec.prefab}: ${want.name} 不是 TextLabel 实例（读不到 cc.Label）`);
      continue;
    }
    if (label._string !== want.string) errors.push(`${spec.prefab}: ${want.name} 样例文案 ${JSON.stringify(label._string)}，应为 ${JSON.stringify(want.string)}`);
    if (label._fontSize !== want.fontSize) errors.push(`${spec.prefab}: ${want.name} 字号 ${label._fontSize}，应为 ${want.fontSize}`);
  }
  return errors;
}

/**
 * 按钮节点 → 它**实际会渲染成什么**（`{ isInstance, tone, fontSize, text, pos, size }`）
 *
 * #1689：按钮收口成 `lib/ToneButton.prefab` 的嵌套实例，`ToneButton` 组件不再挂在宿主
 * prefab 上 —— 按老办法 `compOf(node, ToneButton)` 找组件永远是 undefined。组件的**有效值**
 * 现在全在实例的 override 里，断言要读 override，不然「档位写错一个字」这类漂移没人发现。
 *
 * @param objs prefab 的 `__type__` 数组
 * @param idOrNode 节点下标或节点对象
 */
function buttonPropsOf(objs, idOrNode) {
  const id = typeof idOrNode === "number" ? idOrNode : objs.indexOf(idOrNode);
  const node = objs[id];
  const out = { isInstance: false, name: node?._name ?? null, tone: null, fontSize: null, text: null, pos: null, size: null };
  const info = instanceInfoOf(objs, id);
  if (!info || !toneButtonUuids().has(info.uuid)) return out;
  out.isInstance = true;
  // 档位写死在 prefab 源上（不再有实例 override）：没有 override 时回退到源值
  out.tone = toneDefault();
  for (const ov of overridesOf(objs, info.inst)) {
    if (ov.path === "tone") out.tone = ov.value;
    else if (ov.path === "fontSize") out.fontSize = ov.value;
    else if (ov.path === "text") out.text = ov.value;
    else if (ov.path === "_contentSize") out.size = { w: ov.value.width, h: ov.value.height };
    else if (ov.path === "_lpos") out.pos = { x: ov.value.x, y: ov.value.y };
  }
  return out;
}

/**
 * 分组型内容（#1788 → #1791）：内容容器里是「分组标题 + 网格」成对出现，地图格挂在网格下
 *
 * 与 #1689 的「只放一枚样板行」不冲突：这些节点**就是运行时在用的那一份**
 * （`MapTeleportBody.render` 只改文案与 `active`，不重建节点），不是隐藏的示意副本。
 *
 * #1791 起标题与格子是**共用 prefab 的实例**（`titlePrefab` / `cellPrefab`）；网格也是共用
 * prefab 的实例，格子全量静态挂在它下面。本文件按快照核分组与格子是否齐全，
 * 运行时不再用模板 prefab 补任何 UI。
 *
 * 登记在这里的容器不走 `scrollContentErrors` 的「最多一枚」规则，改走本文件的分组结构校验。
 */
const GROUPED_CONTENTS = [
  {
    prefab: "MapTeleportDialog.prefab",
    content: "map_teleport_content",
    titlePrefix: "map_group_title_",
    gridPrefix: "map_grid_",
    cellPrefix: "map_cell_",
    /** 服务端地图类型码（`MAP_TYPE_GROUPS` 的顺序，这里只做集合校验） */
    types: MAP_GROUPS.map((group) => group.type),
    /** 三件内容件的 prefab：只用于静态审计同源校验，运行时不实例化 */
    titlePrefab: "ui/prefabs/dialogs/MapTeleportGroupTitle.prefab",
    gridPrefab: "ui/prefabs/dialogs/MapTeleportGrid.prefab",
    cellPrefab: "ui/prefabs/dialogs/MapTeleportCell.prefab",
    /** 标题 prefab 里承载文字的子节点（运行时按名字取 Label 写文案） */
    titleText: "map_group_title_text",
    /** 一个地图格必须齐的四件（两态各一套，运行时只切 active） */
    cellParts: ["map_button", "map_level", "map_button_locked", "map_level_locked"],
  },
];

const uuidCache = new Map();
/** 资源 uuid（读 `.meta`，缓存；实例同源校验按它比） */
function prefabUuid(rel) {
  if (!uuidCache.has(rel)) {
    uuidCache.set(rel, JSON.parse(fs.readFileSync(path.join(ASSETS, `${rel}.meta`), "utf8")).uuid);
  }
  return uuidCache.get(rel);
}

/** 根节点（无父的那个 `cc.Node`） */
function rootNodeOf(objs) {
  return objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
}

const fileIdCache = new Map();
/** 目标 prefab 根节点的 fileId（嵌套实例的 `targetInfo.localID` / override 靠它定位本体） */
function prefabFileIdOf(rel) {
  if (!fileIdCache.has(rel)) {
    const objs = readPrefab(rel);
    const root = rootNodeOf(objs);
    const info = root?._prefab ? objs[root._prefab.__id__] : null;
    fileIdCache.set(rel, info?.fileId ?? "");
  }
  return fileIdCache.get(rel);
}

/**
 * 实例上挂的子节点（`cc.PrefabInstance.mountedChildren[].nodes`，#1793）
 *
 * 这些节点不在宿主的 `_children` 里 —— 引擎展开实例时由 `applyMountedChildren()` 挂回去，
 * 静态工具要自己顺着这条链找。
 */
function mountedChildrenOf(objs, inst) {
  const out = [];
  for (const ref of inst?.mountedChildren ?? []) {
    const entry = objs[ref?.__id__];
    for (const n of entry?.nodes ?? []) {
      const node = objs[n?.__id__];
      if (node) out.push(node);
    }
  }
  return out;
}

/**
 * 校验分组型内容的层级与必备件
 *
 * @param objs prefab 的 JSON 数组
 * @param spec `GROUPED_CONTENTS` 里的一行
 * @returns 错误文案数组（空 = 通过）
 */
function groupedContentErrors(objs, spec) {
  const errors = [];
  const contentIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === spec.content);
  if (contentIdx < 0) return [`找不到内容容器 ${spec.content}`];
  const kids = (objs[contentIdx]._children ?? []).map((ref) => objs[ref.__id__]);
  if (kids.length === 0) {
    return [`${spec.content} 是空的 —— 分组型内容必须把真实分组铺进来（否则编辑器打开看不到弹窗）`];
  }
  if (kids.length % 2 !== 0) errors.push(`${spec.content} 有 ${kids.length} 个子节点，不是「标题 + 网格」成对的偶数`);

  const rootIdx = rootIndexOf(objs);
  const rootInfo = rootIdx >= 0 ? objs[objs[rootIdx]._prefab?.__id__] : null;
  const registered = new Set((rootInfo?.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));
  const titleName = path.basename(spec.titlePrefab);
  const gridName = path.basename(spec.gridPrefab);
  const cellName = path.basename(spec.cellPrefab);
  const titleUuid = prefabUuid(spec.titlePrefab);
  const gridUuid = prefabUuid(spec.gridPrefab);
  const cellUuid = prefabUuid(spec.cellPrefab);
  const gridFileId = prefabFileIdOf(spec.gridPrefab);
  // #1795：网格 prefab 自带一颗样板格子（承担本组第 1 张图），先读出来供「全空」判断用
  const gridObjs = readPrefab(spec.gridPrefab);
  const gridRoot = rootNodeOf(gridObjs);
  const hasSampleCell = (gridRoot?._children ?? []).some(
    (ref) => gridObjs[ref.__id__]?._name === MAP_TELEPORT_SAMPLE,
  );

  for (const [index, node] of kids.entries()) {
    const name = node?._name ?? "";
    const id = objs.indexOf(node);
    if (index % 2 === 0) {
      if (!name.startsWith(spec.titlePrefix)) {
        errors.push(`${spec.content} 第 ${index + 1} 个子节点 ${name} 应是分组标题（${spec.titlePrefix}<type>）`);
        continue;
      }
      const type = name.slice(spec.titlePrefix.length);
      if (!spec.types.includes(type)) errors.push(`${spec.content} 的分组标题 ${name}：type「${type}」不在 ${spec.types.join(" / ")} 里`);
      const info = instanceInfoOf(objs, id);
      if (!info || info.uuid !== titleUuid) {
        errors.push(`${spec.content} 的分组标题 ${name} 不是 ${titleName} 的实例 —— 标题必须是共用 prefab 的引用，不能在弹窗里手画`);
        continue;
      }
      for (const key of ["_children", "_components"]) {
        if (key in node) errors.push(`${spec.content} 的分组标题 ${name} 占位节点带了 "${key}" —— 它被展开成复制节点了`);
      }
      if (!registered.has(id)) errors.push(`${spec.content} 的分组标题 ${name} 没登记在根 PrefabInfo 的 nestedPrefabInstanceRoots 里`);
      // #1795：实例的名字落在**占位节点**上（生成器与编辑器都认这一处；写 `_name`
      // propertyOverride 的形态在编辑器保存时会被清掉，见 `appendPrefabInstance`）
      if (node._name !== name) {
        errors.push(`${spec.content} 的分组标题 ${name} 的节点名是 ${JSON.stringify(node._name)} —— 运行时按名字取不到它`);
      }
      continue;
    }

    if (!name.startsWith(spec.gridPrefix)) {
      errors.push(`${spec.content} 第 ${index + 1} 个子节点 ${name} 应是分组网格（${spec.gridPrefix}<type>）`);
      continue;
    }
    const gridType = name.slice(spec.gridPrefix.length);
    const pairType = (kids[index - 1]?._name ?? "").slice(spec.titlePrefix.length);
    if (gridType !== pairType) errors.push(`${spec.content} 的 ${name} 与它前面的标题 type 不一致（${pairType} vs ${gridType}）`);
    const gridInfo = instanceInfoOf(objs, id);
    if (!gridInfo || gridInfo.uuid !== gridUuid) {
      errors.push(
        `${spec.content} 的网格 ${name} 不是 ${gridName} 的实例 —— 网格的版式（朝向 / 行配置 / 间距 / 单元格）` +
          `必须只有 prefab 那一份，不能在弹窗里各写一份普通节点`,
      );
      continue;
    }
    for (const key of ["_children", "_components"]) {
      if (key in node) errors.push(`${spec.content} 的网格 ${name} 占位节点带了 "${key}" —— 它被展开成复制节点了`);
    }
    if (!registered.has(id)) errors.push(`${spec.content} 的网格 ${name} 没登记在根 PrefabInfo 的 nestedPrefabInstanceRoots 里`);
    if (node._name !== name) {
      errors.push(`${spec.content} 的网格 ${name} 的节点名是 ${JSON.stringify(node._name)} —— 运行时按名字取不到它`);
    }
    // #1793：格子挂在网格实例的 mountedChildren 上 —— 宿主的 targetInfo.localID 必须是网格
    // prefab 根节点的 fileId（`applyMountedChildren` 的 getTarget 靠它找宿主）
    for (const ref of gridInfo.inst?.mountedChildren ?? []) {
      const entry = objs[ref?.__id__];
      const target = objs[entry?.targetInfo?.__id__];
      if (!target || target.localID?.[0] !== gridFileId) {
        errors.push(`${spec.content} 的网格 ${name} 的 mountedChildren 指向 ${JSON.stringify(target?.localID)}，不是 ${gridName} 根节点的 fileId（${gridFileId}）—— 展开时找不到宿主`);
      }
    }
    const cells = mountedChildrenOf(objs, gridInfo.inst);
    // #1795：网格 prefab 自带一颗样板格子（`map_cell_sample`）承担本组第 1 张图，所以挂载数
    // 可以比图数少 1（只有 1 张图的组一个都不挂）。样板本身在下面按目标 prefab 核两态四件。
    // 这里只兜「全空」：既没挂、目标 prefab 也没样板。
    if (cells.length === 0 && !hasSampleCell) {
      errors.push(`${spec.content} 的网格 ${name} 里一个地图格都没有（既没挂实例，${gridName} 也没有样板格子）—— 编辑器打开看不到内容`);
    }
    for (const cell of cells) {
      const name2 = cell?._name ?? "";
      if (!name2.startsWith(spec.cellPrefix)) {
        errors.push(`${spec.content}/${name} 里挂的 ${name2} 不是地图格（${spec.cellPrefix}<mapId>）`);
        continue;
      }
      const cellId = objs.indexOf(cell);
      const info = instanceInfoOf(objs, cellId);
      if (!info || info.uuid !== cellUuid) {
        errors.push(`${spec.content}/${name}/${name2} 不是 ${cellName} 的实例 —— 格子必须是共用 prefab 的引用`);
        continue;
      }
      for (const key of ["_children", "_components"]) {
        if (key in cell) errors.push(`${spec.content}/${name}/${name2} 占位节点带了 "${key}" —— 它被展开成复制节点了`);
      }
      // 挂在实例里的子节点**也要**登记在根上（#1795：Cocos 3.8.7 保存后就是这个形态，
      // 生成器必须同构，否则用户存一次盘就多一批 diff）。漏登记 = 编辑器不认它是实例。
      if (!registered.has(cellId)) {
        errors.push(`${spec.content}/${name}/${name2} 挂在网格实例里但没登记在根 nestedPrefabInstanceRoots 上（编辑器保存后会补上，生成器要提前对齐）`);
      }
    }
  }

  // 实例内部不在本文件里：两态四件与标题文字改到目标 prefab 上核（改共用件时这里会红）
  const cellObjs = readPrefab(spec.cellPrefab);
  const cellRoot = rootNodeOf(cellObjs);
  const parts = (cellRoot?._children ?? []).map((ref) => cellObjs[ref.__id__]?._name ?? "");
  const missing = spec.cellParts.filter((part) => !parts.includes(part));
  if (missing.length) errors.push(`${cellName} 缺 ${missing.join(" / ")}（两态四件必须齐全）`);

  const titleObjs = readPrefab(spec.titlePrefab);
  if (!titleObjs.some((o) => o && o.__type__ === "cc.Node" && o._name === spec.titleText)) {
    errors.push(`${titleName} 里找不到文字节点 ${spec.titleText}（运行时按名字取 Label）`);
  }

  // 网格那份 prefab 与弹窗里的网格节点是同一份构造 —— 参数漂了就是两侧不一致
  // 网格那份 prefab 本身就是格子容器：GRID Layout；格子全量静态烘在弹窗里，
  // 根组件不再持 cellPrefab（禁止运行时补 UI）。
  const gridLayout = (gridRoot?._components ?? []).map((ref) => gridObjs[ref.__id__]).find((comp) => comp?.__type__ === "cc.Layout");
  if (!gridLayout || gridLayout._layoutType !== 3) {
    errors.push(`${gridName} 的根节点不是 GRID Layout`);
  }
  const gridComps = (gridRoot?._components ?? []).map((ref) => gridObjs[ref.__id__]);
  if (gridComps.some((comp) => comp && "cellPrefab" in comp)) {
    errors.push(`${gridName} 的根组件还绑着 cellPrefab —— 静态 prefab 口径下不允许运行时补格子`);
  }
  const sampleNode = (gridRoot?._children ?? []).map((ref) => gridObjs[ref.__id__]).find((n) => n?._name === MAP_TELEPORT_SAMPLE);
  if (!sampleNode) {
    errors.push(`${gridName} 里没有样板格子 ${MAP_TELEPORT_SAMPLE} —— 单开网格 prefab 时看不到效果`);
  } else if (instanceInfoOf(gridObjs, gridObjs.indexOf(sampleNode))?.uuid !== cellUuid) {
    errors.push(`${gridName} 的样板格子 ${MAP_TELEPORT_SAMPLE} 不是 ${cellName} 的实例`);
  }

  return errors;
}

module.exports = {
  SKILL_ROW_REL,
  TONE_BUTTON_REL,
  TONE_BUTTON_RELS,
  CONTENT_SAMPLES,
  STATIC_SAMPLES,
  staticSampleErrors,
  GROUPED_CONTENTS,
  baseOverrides,
  contentSampleErrors,
  groupedContentErrors,
  scrollContentErrors,
  scrollViewsOf,
  instanceInfoOf,
  overridesOf,
  mountedChildrenOf,
  prefabFileIdOf,
  buttonPropsOf,
  toneButtonUuid,
  toneButtonUuids,
  toneDefault,
  readPrefab,
};
