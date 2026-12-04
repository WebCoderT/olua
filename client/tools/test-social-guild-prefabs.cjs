#!/usr/bin/env node
/**
 * 「社交窗 + 帮会页」prefab 化单测（#1620 批 4c → #1853 按稿 13 重做）
 *
 * 这一批把行与段落从代码搬进 prefab：`SocialDialog` / `GuildPanel` 里的 79 处
 * `UiHelper.create*` / `setContentSize` / `setColor` 全部删掉，界面变成五份 prefab：
 *
 * - `SocialRow.prefab`：一行（头像 / 名字 + 标签 / 说明 / 动作键 / 自己那一行）
 * - `SocialSection.prefab`：一段（段落头 + 空态 + 行容器）
 * - `GuildMemberTop.prefab`：帮会页正文顶端（`g-head` + 公告条）
 * - `SocialDialog.prefab` / `GuildPanel.prefab`：两块本体
 *
 * 断言分四层（与「只校验代码不校验数据」同口径：**形状 / 结构 / 接线**进断言，
 * 配色与像素外观不进）：
 *
 * A. 骨架（五份逐一过）：根节点排第一 / data 与 PrefabInfo.root 指向真实根 /
 *    每条 Info 恰好一个宿主 / 无 dangling / 没有裸 EditBox / 没有页脚回潮
 * B. 段落与行：段落头是横向 Layout（标题 / 计数宽度随文字、通栏线固定超长靠 Mask 裁）、
 *    空态默认隐藏、行容器纵向 Layout 撑高；行的四枚动作槽只有第 1 枚亮着、角标默认隐藏
 * C. 两块本体：页签条 = TabBar 实例 + 摆位、五页只亮一块、四页滚动区几何 = layout.body、
 *    滚动区内容 = 段落实例（且带 title / countText / emptyText 三个 override ——
 *    少了 override 编辑器里就是「标题 / 0」，分不清是哪一段）、页脚带几何 + 输入槽 + 加人键、
 *    帮会两形态互斥 / 顶端两件 + 两段挂在同一个滚动区里 / 退出与解散同点
 * D. 接线 + 反证：Game 注入两枚 prefab、Body 用 getComponent 取段落 / 顶端组件；
 *    反证（烘进裸 EditBox / 段落实例丢了 title override / 段落头改成网格 Layout /
 *    两页同时 active / 退出与解散错开）必须被同一套判据判红
 *
 * 用法：node client/tools/test-social-guild-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { previewRemnantErrors, NESTED_SHELL_PREFABS } = require("./lib/prefab-shell-assert.cjs");
const { tabBarErrors } = require("./lib/tab-bar-assert.cjs");
const { scriptType, prefabFileIds } = require("./lib/prefab-builder.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const prefabJson = (name) => JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab`));

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** prefab meta 的 uuid（用来认「这枚节点是哪份 prefab 的实例」） */
const prefabUuid = (name) => JSON.parse(read(`assets/ui/prefabs/dialogs/${name}.prefab.meta`)).uuid;
const SECTION_UUID = prefabUuid("SocialSection");
const ROW_UUID = prefabUuid("SocialRow");
const TOP_UUID = prefabUuid("GuildMemberTop");
const INPUT_FIELD_UUID = JSON.parse(read("assets/ui/prefabs/lib/InputField.prefab.meta")).uuid;
const TONE_BUTTON_UUID = JSON.parse(read("assets/ui/prefabs/lib/ToneButton.prefab.meta")).uuid;
const ROUND_PLATE_UUID = JSON.parse(read("assets/ui/prefabs/lib/RoundPlate.prefab.meta")).uuid;
const DIVIDER_UUID = JSON.parse(read("assets/ui/prefabs/lib/Divider.prefab.meta")).uuid;
const SCROLL_AREA_UUID = JSON.parse(read("assets/ui/prefabs/lib/ScrollArea.prefab.meta")).uuid;
/**
 * `ScrollArea.prefab` 里内容容器的 fileId
 *
 * 往滚动区里挂内容时，`mountedChildren.targetInfo.localID` 必须是**这一段**（引擎建表是扁平
 * targetMap，`ScrollAreaContent` 与宿主同层）。写成「根 + 内容」两段会让 `getTarget()` 逐段
 * 下标到 undefined，挂载被静默跳过 —— 运行时表现是「滚动区永远空的」，编译与单测都不报错。
 */
const SCROLL_CONTENT_FILE_ID = (() => {
  const objs = JSON.parse(read("assets/ui/prefabs/lib/ScrollArea.prefab"));
  const node = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "ScrollAreaContent");
  return node && objs[node._prefab.__id__].fileId;
})();

/**
 * 输入框本体的 fileId 表（按 override 目标分类用）
 *
 * 一个输入框实例里有 **5 条 `_contentSize`**（根 / 底板 / 编辑区 / 两枚 label）—— 只看
 * 「实例有没有尺寸 override」分不出是谁的，必须按目标 fileId 认领。
 */
const INPUT_IDS = prefabFileIds("ui/prefabs/lib/InputField.prefab");

const SECTION_TYPE = scriptType("ui/components/dialogs/SocialSection.ts.meta");const ROW_TYPE = scriptType("ui/components/dialogs/SocialRow.ts.meta");
const SOCIAL_BODY_TYPE = scriptType("ui/components/dialogs/SocialBody.ts.meta");
const GUILD_BODY_TYPE = scriptType("ui/components/dialogs/GuildBody.ts.meta");
const RELATION_LABEL_TYPE = scriptType("ui/components/common/RelationLabel.ts.meta");
/**
 * `TextLabel.prefab` 的 uuid
 *
 * 单测统一用 `flattenText` 把文字实例摊平成实体 Label（值取 override），摊平后 stub 的
 * `_prefab` 被清掉、只留 `__textInstanceOf` —— 所以「是不是文字实例」看这个标记，
 * 「字号 / 溢出模式」直接读摊平出来的 `cc.Label`。
 */
const TEXT_LABEL_UUID = JSON.parse(read("assets/ui/prefabs/lib/TextLabel.prefab.meta")).uuid;
const isText = (node) => node?.__textInstanceOf === TEXT_LABEL_UUID;

/** 从 configs 里抠一个常量对象的正文（够用即可，读不到就抛） */
const blockOf = (source, name) => {
  const m = new RegExp(`(?:export )?const ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(source);
  if (!m) throw new Error(`configs 里找不到 ${name}`);
  return m[1];
};
/** 从一段源码里抠出 `name: {` 起的字段对象正文（按大括号配对） */
const fieldBody = (source, name) => {
  const m = new RegExp(`\\b${name}: \\{`).exec(source);
  if (!m) throw new Error(`configs 里找不到字段 ${name}`);
  const start = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  throw new Error(`字段 ${name} 的大括号不配对`);
};
const geoOf = (block, label) => {
  const pos = /position: new Vec2\((-?[\d.]+), (-?[\d.]+)\)/.exec(block);
  const size = /size: new Size\(([\d.]+), ([\d.]+)\)/.exec(block);
  if (!pos || !size) throw new Error(`configs 里读不到 ${label} 的几何`);
  return { x: Number(pos[1]), y: Number(pos[2]), width: Number(size[1]), height: Number(size[2]) };
};

/** 把一份 prefab 的 objects 包成几个常用查询（反证时喂改造过的副本） */
const viewOf = (objs) => {
  const nodes = objs.filter((o) => o && o.__type__ === "cc.Node");
  const byName = (n) => nodes.find((x) => x._name === n);
  const childrenOf = (node) => (node?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);
  const sizeOf = (node) => {
    const ut = compOf(node, "cc.UITransform");
    return ut ? { width: ut._contentSize.width, height: ut._contentSize.height } : null;
  };
  /** 节点挂的实例：目标 prefab uuid + override / mountedChildren */
  const instanceOf = (node) => {
    const info = node?._prefab && objs[node._prefab.__id__];
    if (!info?.instance) return null;
    const inst = objs[info.instance.__id__];
    return {
      uuid: info.asset?.__uuid__ ?? "",
      node,
      overrides: (inst?.propertyOverrides ?? []).map((r) => objs[r.__id__]).filter(Boolean),
      mounted: (inst?.mountedChildren ?? []).flatMap((r) => objs[r.__id__]?.nodes ?? []).map((r) => objs[r.__id__]),
      // 挂载宿主用的 localID（引擎 `getTarget()` 是逐段下标，段数写错 = 静默不挂）
      mountLocalIDs: (inst?.mountedChildren ?? [])
        .map((r) => objs[objs[r.__id__]?.targetInfo?.__id__]?.localID)
        .filter(Boolean),
    };
  };
  return { objs, nodes, byName, childrenOf, compsOf, compOf, sizeOf, instanceOf, isInstanceOf: (node, uuid) => instanceOf(node)?.uuid === uuid };
};
const loadPrefab = (name) => viewOf(flattenText(read(`assets/ui/prefabs/dialogs/${name}.prefab`)));

/** 实例里某个 override 的值（`prop` 是属性名，如 "title" / "_lpos"） */
const overrideValue = (inst, prop) => {
  const hit = inst?.overrides.find((o) => Array.isArray(o.propertyPath) && o.propertyPath.length === 1 && o.propertyPath[0] === prop);
  return hit ? hit.value : undefined;
};

/**
 * 节点的尺寸 / 位置
 *
 * 实例占位节点上没有 `_contentSize` / `_lpos`（几何都在 override 里），
 * 所以先读节点、读不到再翻实例的 override —— 两种节点用同一套断言写法。
 */
const nodeSizeOf = (p, node) => p.sizeOf(node) ?? overrideValue(p.instanceOf(node), "_contentSize") ?? null;
const nodePosOf = (p, node) => node?._lpos ?? overrideValue(p.instanceOf(node), "_lpos") ?? null;

/**
 * 输入框实例的四层几何（根 / 底板 / 编辑区 / 两枚 label）
 *
 * 只改根的 `_contentSize` 是既有坑：底板是 GlassPanel 实例（自己 408×44 的 override）、
 * 两枚 label 是 406×44 @ (-202, 22)，输入框一旦不是缺省档，三层全与根错位 —— 真机表现是
 * 「框里还有一层框 + 占位文字跑到框外」。`_contentSize` 必须打在 **cc.UITransform** 上
 * （节点没有这个字段，写成 `node` 目标引擎静默忽略），`_lpos` 反过来只在节点上。
 */
const inputFieldGeometry = (p, node) => {
  const inst = p.instanceOf(node);
  const one = (fileId, prop) => {
    const hit = inst?.overrides.find((ov) => {
      const ti = ov.targetInfo && p.objs[ov.targetInfo.__id__];
      const ids = ti?.localID ?? [];
      return ids.length === 1 && ids[0] === fileId && (ov.propertyPath ?? []).join(".") === prop;
    });
    return hit ? hit.value : null;
  };
  return {
    root: one(INPUT_IDS.comps["InputField|cc.UITransform"], "_contentSize"),
    plate: one(INPUT_IDS.comps["plate|cc.UITransform"], "_contentSize"),
    edit: one(INPUT_IDS.comps["edit|cc.UITransform"], "_contentSize"),
    editPos: one(INPUT_IDS.nodes["edit"], "_lpos"),
    text: one(INPUT_IDS.comps["TEXT_LABEL|cc.UITransform"], "_contentSize"),
    placeholder: one(INPUT_IDS.comps["PLACEHOLDER_LABEL|cc.UITransform"], "_contentSize"),
    textPos: one(INPUT_IDS.nodes["TEXT_LABEL"], "_lpos"),
  };
};

/** 四层几何自洽（根 / 底板 / 编辑区 / label 摆位） */
const checkInputGeometry = (p, slotName) => {
  const g = inputFieldGeometry(p, p.byName(slotName));
  check(`${slotName} 根有 _contentSize`, !!g.root, JSON.stringify(g));
  if (!g.root) return;
  check(
    `${slotName} 底板尺寸 = 根（${g.root.width}×${g.root.height}）`,
    g.plate?.width === g.root.width && g.plate?.height === g.root.height,
    JSON.stringify(g.plate),
  );
  check(`${slotName} 编辑区高 = 根高`, g.edit?.height === g.root.height, JSON.stringify(g.edit));
  check(`${slotName} 编辑区宽 ≤ 根宽`, (g.edit?.width ?? Infinity) <= g.root.width, JSON.stringify(g.edit));
  const labelWidth = (g.edit?.width ?? 0) - 2;
  const labelOk = (s) => s?.width === labelWidth && s?.height === g.root.height;
  check(`${slotName} 两枚 label 尺寸 = 编辑区−2 × 根高`, labelOk(g.text) && labelOk(g.placeholder), JSON.stringify([g.text, g.placeholder]));
  check(
    `${slotName} label 摆位 = 编辑区左上内缩 2`,
    g.textPos?.x === -(g.edit?.width ?? 0) / 2 + 2 && g.textPos?.y === g.root.height / 2,
    JSON.stringify(g.textPos),
  );
};

/** 组件字段指向的节点名（字段可能是 `xxxNode: Node`） */
const targetNameOf = (objs, ref) => {
  const target = ref && objs[ref.__id__];
  if (!target) return "";
  if (target.__type__ === "cc.Node") return target._name;
  return target.node ? objs[target.node.__id__]?._name : "";
};

//#region A. 骨架

/** 五份共用的骨架判据（根 / Info 归属 / 悬空引用 / 形态） */
const checkSkeleton = (name) => {
  console.log(`\n— A. ${name} 骨架 —`);
  const p = loadPrefab(name);
  const { objs, nodes, byName } = p;
  const root = byName(name);

  check("根节点存在且无父、名字 = 文件名", !!root && !root._parent, `根是 ${root?._name}`);
  check("根节点是数组里第一个 cc.Node（#1494）", nodes[0] === root, `第一个节点是 ${nodes[0]?._name}`);
  check("cc.Prefab.data 指向根节点", objs[0].__type__ === "cc.Prefab" && objs[0].data.__id__ === objs.indexOf(root));

  let dangling = 0;
  for (const o of objs) {
    for (const v of Object.values(o ?? {})) {
      if (!v || typeof v !== "object") continue;
      if (Array.isArray(v)) {
        v.forEach((r) => {
          if (r && typeof r === "object" && "__id__" in r && (r.__id__ < 0 || r.__id__ >= objs.length)) dangling += 1;
        });
      } else if ("__id__" in v && (v.__id__ < 0 || v.__id__ >= objs.length)) dangling += 1;
    }
  }
  check("引用完整（无 dangling __id__）", dangling === 0, `${dangling} 处`);

  const indegree = {};
  for (const [idx, o] of objs.entries()) {
    if (o.__textInstanceOf) continue;
    if (o.__type__ === "cc.Node") {
      const info = o._prefab && objs[o._prefab.__id__];
      check(`节点 ${o._name || idx} 有 PrefabInfo`, !!info && info.__type__ === "cc.PrefabInfo" && !!info.fileId && !!info.root);
      if (o._prefab) indegree[o._prefab.__id__] = (indegree[o._prefab.__id__] || 0) + 1;
    } else if (!["cc.Prefab", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__) && "node" in o) {
      const info = o.__prefab && objs[o.__prefab.__id__];
      check(`组件 ${o.__type__} 有 CompPrefabInfo`, !!info && info.__type__ === "cc.CompPrefabInfo" && !!info.fileId);
      if (o.__prefab) indegree[o.__prefab.__id__] = (indegree[o.__prefab.__id__] || 0) + 1;
    }
  }
  for (const [idx, o] of objs.entries()) {
    if (o.__type__ !== "cc.PrefabInfo" && o.__type__ !== "cc.CompPrefabInfo") continue;
    if (o.__type__ === "cc.PrefabInfo" && o.instance) continue;
    check(`${o.__type__}[${idx}] 唯一宿主`, indegree[idx] === 1, `被 ${indegree[idx] || 0} 个宿主引用`);
  }

  // 形态：#1689 起 prefab 只留真实静态件；#1826 起输入框也烘进 prefab ——
  // 但 EditBox 只能待在 `InputField.prefab` 里，别处冒出裸 EditBox 就是「手拼输入框」回潮
  const remnantErrs = previewRemnantErrors(objs, { label: name, allowShell: NESTED_SHELL_PREFABS.includes(name) });
  check("无预览块 / 无外壳实例回潮 / 无页脚", remnantErrs.length === 0, remnantErrs.join("；"));
  check("没有裸 cc.EditBox（输入框只走 InputField.prefab 实例）", !objs.some((o) => o.__type__ === "cc.EditBox"));
  return p;
};

//#endregion

//#region B. 段落 / 行

/** 段落（`SocialSection.prefab`）的形状判据 —— 反证时对改造过的副本跑同一份 */
const sectionShape = (p) => {
  const { objs, byName, compOf, sizeOf } = p;
  const header = byName("sec_header");
  const rootLayout = compOf(byName("SocialSection"), "cc.Layout");
  const headerLayout = compOf(header, "cc.Layout");
  const listLayout = compOf(byName("sec_list"), "cc.Layout");
  return {
    rootLayout,
    headerLayout,
    listLayout,
    /** 段落头：横向（1）+ 不改子件尺寸（NONE = 0）→ 标题 / 计数各自按文字长 */
    headerHorizontal: !!headerLayout && headerLayout._layoutType === 1 && headerLayout._resizeMode === 0,
    rootVertical: !!rootLayout && rootLayout._layoutType === 2 && rootLayout._resizeMode === 1,
    listVertical: !!listLayout && listLayout._layoutType === 2 && listLayout._resizeMode === 1,
    titleIsText: isText(byName("sec_title")),
    countIsText: isText(byName("sec_count")),
    titleOverflow: compOf(byName("sec_title"), "cc.Label")?._overflow,
    countOverflow: compOf(byName("sec_count"), "cc.Label")?._overflow,
    ruleIsDivider: p.isInstanceOf(byName("sec_rule"), DIVIDER_UUID),
    // 通栏线是 Divider 实例：几何在 override 里，不在节点上
    ruleWidth: overrideValue(p.instanceOf(byName("sec_rule")), "_contentSize")?.width ?? 0,
    emptyIsText: isText(byName("sec_empty")),
    emptyHidden: byName("sec_empty")?._active === false,
    width: sizeOf(byName("SocialSection"))?.width ?? 0,
  };
};

const checkSection = () => {
  console.log("\n— B. 段落 prefab —");
  const p = checkSkeleton("SocialSection");
  const s = sectionShape(p);
  check("段落头是横向 Layout（标题 / 计数 / 通栏线依次排）", s.headerHorizontal, JSON.stringify(s.headerLayout));
  check(
    "段落头横向方向 = 从左往右（写 RIGHT_TO_LEFT 会把标题倒到右边缘）",
    s.headerLayout?._horizontalDirection === 0,
    `${s.headerLayout?._horizontalDirection}`,
  );
  check("段落根是纵向 Layout 且按内容撑高（CONTAINER）", s.rootVertical, JSON.stringify(s.rootLayout));
  check("行容器是纵向 Layout 且按内容撑高", s.listVertical, JSON.stringify(s.listLayout));
  check("标题是 TextLabel 实例", s.titleIsText);
  check("计数是 TextLabel 实例", s.countIsText);
  check("标题 Overflow.NONE（宽度随文字）", s.titleOverflow === 0, `${s.titleOverflow}`);
  check("计数 Overflow.NONE（通栏线紧跟计数右缘）", s.countOverflow === 0, `${s.countOverflow}`);
  check("通栏细线是 Divider 实例", s.ruleIsDivider);
  check("通栏细线固定超长（靠 Mask 裁到右缘，不算坐标）", s.ruleWidth > s.width, `${s.ruleWidth} vs 段宽 ${s.width}`);
  check("空态是 TextLabel 实例且默认隐藏", s.emptyIsText && s.emptyHidden);

  const { objs, byName } = p;
  const comp = (byName("SocialSection")?._components ?? []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === SECTION_TYPE);
  check("根上挂 SocialSection（脚本 uuid = .ts.meta）", !!comp);
  if (comp) {
    const want = { titleNode: "sec_title", countNode: "sec_count", emptyNode: "sec_empty", contentNode: "sec_list" };
    for (const [field, nodeName] of Object.entries(want)) {
      const got = targetNameOf(objs, comp[field]);
      check(`SocialSection.${field} 指向 ${nodeName}`, got === nodeName, `实际是 ${got}`);
    }
  }
  return p;
};

const checkRow = () => {
  console.log("\n— B. 行 prefab —");
  const p = checkSkeleton("SocialRow");
  const { objs, byName, compOf, compsOf } = p;

  check("行底是 RoundPlate 实例", p.isInstanceOf(byName("row_bg"), ROUND_PLATE_UUID));
  check("自己那一行的高亮默认隐藏", byName("self_mark")?._active === false);
  check("头像默认可见", byName("row_avatar")?._active === true);
  check("名字行是横向 Layout（标签永远紧跟名字）", compOf(byName("row_name_row"), "cc.Layout")?._layoutType === 1);
  check("名字 Overflow.NONE（宽度随文字）", p.compOf(byName("row_name"), "cc.Label")?._overflow === 0, `${p.compOf(byName("row_name"), "cc.Label")?._overflow}`);
  check("「好友」标签默认隐藏（有标签才亮）", byName("row_tag")?._active === false);
  check("职位角标默认隐藏", byName("row_badge")?._active === false);

  const actions = [1, 2, 3, 4].map((i) => byName(`row_action${i}`));
  const actionActive = actions.map((n) => overrideValue(p.instanceOf(n), "_active") !== false);
  check("四枚动作槽都是 ToneButton 实例", actions.every((n) => p.isInstanceOf(n, TONE_BUTTON_UUID)));
  check("只有第 1 枚动作槽默认亮着（右起第一枚贴行右缘）", actionActive.join(",") === "true,false,false,false", actionActive.join(","));

  const nameRow = byName("row_name_row");
  const relation = compsOf(nameRow).find((c) => c.__type__ === RELATION_LABEL_TYPE);
  check("名字行上挂 RelationLabel（关系色的唯一出口）", !!relation);
  if (relation) check("RelationLabel.labelNode 指向 row_name", targetNameOf(objs, relation.labelNode) === "row_name", targetNameOf(objs, relation.labelNode));

  check("根上挂 SocialRow", !!compsOf(byName("SocialRow")).find((c) => c.__type__ === ROW_TYPE));
  return p;
};

//#endregion

try {
  // #1883 guild 块已从 social.ts 删除：文案读 configs/social.ts 的 guildTexts，几何改读
  // gen-social-guild 的 GuildPanel region 镜像常量（真相源 configs → 生成器），契约读 GuildBody.ts
  // #1883/#1885 guild 与 social 块已从 social.ts 删除：文案读 configs/social.ts（guildTexts/socialTexts），
  // 几何改读 gen-social-guild 的镜像常量（真相源 configs → 生成器），契约读各 Body 组件源码
  const guildSocialSrc = read("assets/configs/social.ts");
  const guildGenSrc = read("tools/gen-social-guild-prefabs.cjs");
  const guildBodySrc = read("assets/ui/components/dialogs/GuildBody.ts");
  const socialBodySrc = read("assets/ui/components/dialogs/SocialBody.ts");
  const sizesConfig = read("assets/configs/layout/sizes.ts");
  const game = read("assets/ui/Game.ts");

  const socialTexts = blockOf(guildSocialSrc, "socialTexts");
  const guildTexts = blockOf(guildSocialSrc, "guildTexts");
  // 生成器镜像：buildGuildPanel 的 BODY 与 footBand 的 W/H（改生成器同步守点，prefab 为视觉真相源）
  const guildBodyM = /const BODY = \{ x: (-?\d+), y: (-?\d+), width: (\d+), height: (\d+) \};/.exec(guildGenSrc);
  const guildFootM = /function footBand\(b, parent, name\) \{\n  const W = (\d+);\n  const H = (\d+);/.exec(guildGenSrc);
  if (!guildBodyM || !guildFootM) throw new Error("gen-social-guild 里读不到 BODY / footBand 镜像");
  const GUILD_BODY = { x: Number(guildBodyM[1]), y: Number(guildBodyM[2]), width: Number(guildBodyM[3]), height: Number(guildBodyM[4]) };
  const GUILD_FOOT = { width: Number(guildFootM[1]), height: Number(guildFootM[2]) };

  // 生成器镜像：buildSocialDialog 的 TAB 与 BODY（#1885 起 socialDialogLayout 配置已删）
  const socialDialogFn = guildGenSrc.slice(guildGenSrc.indexOf("function buildSocialDialog"));
  const TAB_M = /const TAB = \{ size: \{ width: (\d+), height: (\d+) \}, y: (-?\d+), columns: \[(-?\d+), (-?\d+), (-?\d+), (-?\d+), (-?\d+)\], fontSize: T\.fontSize\.f(\d+) \};/.exec(socialDialogFn);
  if (!TAB_M) throw new Error("gen-social-guild 里读不到 TAB 镜像");
  const TAB = {
    y: Number(TAB_M[3]),
    width: Number(TAB_M[1]),
    height: Number(TAB_M[2]),
    fontSize: Number(TAB_M[9]),
  };
  const TAB_COLUMNS = [4, 5, 6, 7, 8].map((i) => Number(TAB_M[i]));
  const SMALL_BUTTON = {
    width: Number(/smallButtonSize: new Size\(([\d.]+), \d+\)/.exec(sizesConfig)[1]),
    height: Number(/smallButtonSize: new Size\([\d.]+, ([\d.]+)\)/.exec(sizesConfig)[1]),
  };
  const EXPECT_RULE_WIDTH = Number(/ruleWidth: (\d+),/.exec(guildGenSrc.slice(guildGenSrc.indexOf("const SECTION")))[1]);
  const BODY_M = /const BODY = \{ x: (-?\d+), y: (-?\d+), width: (\d+), height: (\d+) \};/.exec(socialDialogFn);
  if (!BODY_M) throw new Error("gen-social-guild 里读不到 SocialDialog BODY 镜像");
  const BODY = { x: Number(BODY_M[1]), y: Number(BODY_M[2]), width: Number(BODY_M[3]), height: Number(BODY_M[4]) };
  const FOOT = { x: 0, y: -202.5, width: Number(guildFootM[1]), height: Number(guildFootM[2]) };

  /** 段落标题 = configs 文案里「（计数）」之前那一段（标题本身是静态的，计数才是数据） */
  const sectionTitle = (texts, key) => {
    const m = new RegExp(`\\n    ${key}: "([^"（]+)`).exec(texts);
    if (!m) throw new Error(`configs 里读不到 texts.${key}`);
    return m[1];
  };

  // A. 五份骨架逐一过
  checkSkeleton("SocialRow");
  checkSkeleton("SocialSection");
  checkSkeleton("GuildMemberTop");
  const social = checkSkeleton("SocialDialog");
  const guild = checkSkeleton("GuildPanel");

  // B. 段落 / 行
  const sectionPrefab = checkSection();
  checkRow();
  check("段落宽 = layout.body 宽", sectionPrefab.sizeOf(sectionPrefab.byName("SocialSection"))?.width === BODY.width);
  check(
    "通栏线宽度 = layout.section.ruleWidth",
    overrideValue(sectionPrefab.instanceOf(sectionPrefab.byName("sec_rule")), "_contentSize")?.width === EXPECT_RULE_WIDTH,
  );

  // C. 社交窗本体
  console.log("\n— C. 社交窗本体 —");
  check("契约 name = prefab 文件名", /\n  name: "SocialDialog",/.test(blockOf(socialBodySrc, "socialDialogPrefab")));
  const socialRoot = social.sizeOf(social.byName("SocialDialog"));
  check("根尺寸 = layout.size（600×460）", socialRoot?.width === 600 && socialRoot?.height === 460, JSON.stringify(socialRoot));

  const tabsResult = tabBarErrors(social, {
    name: "social_dialog_tabs",
    x: 0,
    y: TAB.y,
    itemWidth: TAB.width,
    itemHeight: TAB.height,
    gap: TAB_COLUMNS[1] - TAB_COLUMNS[0] - TAB.width,
    fontSize: TAB.fontSize,
  });
  check("页签条 = TabBar 实例且摆位 / 档位 = layout.tabs", tabsResult.ok, tabsResult.errors.join("；"));

  const PAGE_KEYS = ["guild", "friends", "enemies", "nearby", "blocks"];
  const pageNodes = PAGE_KEYS.map((k) => social.byName(`social_page_${k}`));
  const activePages = pageNodes.filter((n) => n && n._active !== false).map((n) => n._name);
  check("五块页容器都在", pageNodes.every(Boolean));
  check("只有一块页容器亮着（切页只切 active）", activePages.length === 1, activePages.join(","));
  check("默认亮「帮会」页", activePages[0] === "social_page_guild", activePages.join(","));

  /** 一页：滚动区几何 = layout.body，内容 = 若干段落实例（顺序 = 生成顺序） */
  const checkPage = (scrollName, expectSections) => {
    const scroll = social.byName(scrollName);
    const scrollSize = nodeSizeOf(social, scroll);
    const scrollPos = nodePosOf(social, scroll);
    check(`${scrollName} 几何 = layout.body（${BODY.width}×${BODY.height}）`, scrollSize?.width === BODY.width && scrollSize?.height === BODY.height, JSON.stringify(scrollSize));
    check(`${scrollName} 摆位 = layout.body（${BODY.x},${BODY.y}）`, scrollPos?.x === BODY.x && scrollPos?.y === BODY.y, `(${scrollPos?.x},${scrollPos?.y})`);
    // 视口 / Mask / ScrollView 都在 `ScrollArea.prefab` 内部：宿主只认「这是它的一枚实例」
    check(`${scrollName} 是 ScrollArea 实例`, social.isInstanceOf(scroll, SCROLL_AREA_UUID));

    const mountLocalIDs = social.instanceOf(scroll)?.mountLocalIDs ?? [];
    check(
      `${scrollName} 挂载 localID = 一段（内容容器的 fileId）`,
      mountLocalIDs.length > 0 && mountLocalIDs.every((ids) => ids.length === 1 && ids[0] === SCROLL_CONTENT_FILE_ID),
      JSON.stringify(mountLocalIDs),
    );

    const mounted = social.instanceOf(scroll)?.mounted ?? [];
    check(
      `${scrollName} 内容 = 段落实例 ${expectSections.join(" / ")}`,
      mounted.map((n) => n._name).join(",") === expectSections.join(","),
      mounted.map((n) => n._name).join(","),
    );
    mounted.forEach((node) => check(`${node._name} 是 SocialSection 实例`, social.isInstanceOf(node, SECTION_UUID)));
  };
  checkPage("social_friends_scroll", ["social_incoming_section", "social_friend_section", "social_outgoing_section"]);
  checkPage("social_enemy_scroll", ["social_enemy_section"]);
  checkPage("social_nearby_scroll", ["social_nearby_section"]);
  checkPage("social_block_scroll", ["social_block_section"]);

  /** 段落实例的三句文案 override 是否齐（反证时也用它判红） */
  const sectionTextsOk = (p, nodeName, expectTitle) => {
    const inst = p.instanceOf(p.byName(nodeName));
    if (inst?.uuid !== SECTION_UUID) return false;
    return overrideValue(inst, "title") === expectTitle && !!overrideValue(inst, "countText") && !!overrideValue(inst, "emptyText");
  };
  const sectionTexts = (nodeName, expectTitle) => {
    check(`${nodeName} 带 title / countText / emptyText 三个 override，title = 「${expectTitle}」`, sectionTextsOk(social, nodeName, expectTitle), JSON.stringify(overrideValue(social.instanceOf(social.byName(nodeName)), "title")));
  };
  sectionTexts("social_incoming_section", sectionTitle(socialTexts, "incomingTitle"));
  sectionTexts("social_friend_section", sectionTitle(socialTexts, "friendsTitle"));
  sectionTexts("social_outgoing_section", sectionTitle(socialTexts, "outgoingTitle"));
  sectionTexts("social_enemy_section", sectionTitle(socialTexts, "enemiesTitle"));
  sectionTexts("social_nearby_section", sectionTitle(socialTexts, "nearbyHint"));
  sectionTexts("social_block_section", sectionTitle(socialTexts, "blocksTitle"));

  const checkFoot = (footName, inputSlotName, buttonName) => {
    const foot = social.byName(footName);
    const size = nodeSizeOf(social, foot);
    const pos = nodePosOf(social, foot);
    check(`${footName} 几何 = layout.foot（${FOOT.width}×${FOOT.height}）`, size?.width === FOOT.width && size?.height === FOOT.height, JSON.stringify(size));
    check(`${footName} 摆位 = layout.foot（${FOOT.x},${FOOT.y}）`, pos?.x === FOOT.x && pos?.y === FOOT.y, `(${pos?.x},${pos?.y})`);
    check(`${inputSlotName} 是 InputField 实例`, social.isInstanceOf(social.byName(inputSlotName), INPUT_FIELD_UUID));
    checkInputGeometry(social, inputSlotName);
    const button = social.byName(buttonName);
    check(`${buttonName} 是 ToneButton 实例`, social.isInstanceOf(button, TONE_BUTTON_UUID));
    const buttonSize = nodeSizeOf(social, button);
    check(`${buttonName} 高度不低于小键档（${SMALL_BUTTON.height}）`, (buttonSize?.height ?? 0) >= SMALL_BUTTON.height, `${buttonSize?.height}`);
  };
  checkFoot("social_friends_footer", "social_add_friend_input_slot", "social_add_friend");
  checkFoot("social_enemy_footer", "social_add_enemy_input_slot", "social_add_enemy");
  checkFoot("social_block_footer", "social_add_block_input_slot", "social_add_block");
  check("附近页没有页脚（加人靠行内键）", !social.byName("social_nearby_footer"));

  const socialBodyComp = social.compsOf(social.byName("SocialDialog")).find((c) => c.__type__ === SOCIAL_BODY_TYPE);
  check("根上挂 SocialBody", !!socialBodyComp);
  if (socialBodyComp) {
    const contract = Object.fromEntries([...blockOf(socialBodySrc, "socialDialogPrefab").matchAll(/\n    (\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v]));
    for (const [field, nodeName] of Object.entries(contract)) {
      const ref = `${field}Node` in socialBodyComp ? socialBodyComp[`${field}Node`] : socialBodyComp[field];
      const got = targetNameOf(social.objs, ref);
      check(`SocialBody.${field} 指向 ${nodeName}`, got === nodeName, `实际是 ${got}`);
    }
    check("SocialBody.rowPrefab 指向 SocialRow.prefab", socialBodyComp.rowPrefab?.__uuid__ === ROW_UUID);
  }

  // C2. 帮会页本体
  console.log("\n— C2. 帮会页本体 —");
  const guestForm = guild.byName("guild_guest");
  const memberForm = guild.byName("guild_member");
  check("两形态容器都在", !!guestForm && !!memberForm);
  check("未加入形态默认亮、已加入默认藏", guestForm?._active === true && memberForm?._active === false);
  check("门槛说明是 TextLabel 实例", isText(guild.byName("guild_guest_hint")));
  check("建帮名输入槽是 InputField 实例", guild.isInstanceOf(guild.byName("guild_name_input_slot"), INPUT_FIELD_UUID));
  checkInputGeometry(guild, "guild_name_input_slot");
  check("建帮键是 ToneButton 实例", guild.isInstanceOf(guild.byName("guild_create_button"), TONE_BUTTON_UUID));

  const listMounted = guild.instanceOf(guild.byName("guild_list_scroll"))?.mounted ?? [];
  check("未加入页列表 = 一枚段落实例 guild_list_section", listMounted.length === 1 && listMounted[0]._name === "guild_list_section", listMounted.map((n) => n._name).join(","));
  check("guild_list_section 是 SocialSection 实例", guild.isInstanceOf(guild.byName("guild_list_section"), SECTION_UUID));

  const memberScroll = guild.byName("guild_member_scroll");
  const memberSize = nodeSizeOf(guild, memberScroll);
  check("已加入页滚动区几何 = guild.body", memberSize?.width === GUILD_BODY.width && memberSize?.height === GUILD_BODY.height, JSON.stringify(memberSize));
  const memberMounted = guild.instanceOf(memberScroll)?.mounted ?? [];
  check(
    "已加入页正文 = 顶端两件 + 成员段 + 待审批段（三枚实例，顺序固定）",
    memberMounted.map((n) => n._name).join(",") === "guild_member_top,guild_member_section,guild_applicant_section",
    memberMounted.map((n) => n._name).join(","),
  );
  check("guild_member_top 是 GuildMemberTop 实例", guild.isInstanceOf(guild.byName("guild_member_top"), TOP_UUID));
  check(
    "成员段 / 待审批段是 SocialSection 实例",
    [guild.byName("guild_member_section"), guild.byName("guild_applicant_section")].every((n) => guild.isInstanceOf(n, SECTION_UUID)),
  );
  check(
    "两段标题 = configs（成员 / 待审批）",
    overrideValue(guild.instanceOf(guild.byName("guild_member_section")), "title") === sectionTitle(guildTexts, "memberTitle") &&
      overrideValue(guild.instanceOf(guild.byName("guild_applicant_section")), "title") === sectionTitle(guildTexts, "applicantTitle"),
  );

  const leave = guild.byName("guild_leave_button");
  const disband = guild.byName("guild_disband_button");
  const samePos = (p, a, b) => {
    const pa = nodePosOf(p, a);
    const pb = nodePosOf(p, b);
    return !!pa && !!pb && pa.x === pb.x && pa.y === pb.y;
  };
  check("页脚两键都在且同点摆位（服务端 canDisband 决定亮哪一枚）", samePos(guild, leave, disband), `${JSON.stringify(nodePosOf(guild, leave))} vs ${JSON.stringify(nodePosOf(guild, disband))}`);
  check("默认亮「退出」、藏「解散」（成员形态）", leave && overrideValue(guild.instanceOf(leave), "_active") !== false && overrideValue(guild.instanceOf(disband), "_active") === false);
  const leaveSize = nodeSizeOf(guild, leave);
  check("页脚键尺寸 = guild.member.singleButtonSize（100×36）", leaveSize?.width === 100 && leaveSize?.height === 36, JSON.stringify(leaveSize));
  const footSize = guild.sizeOf(guild.byName("guild_member_footer"));
  check("页脚带几何 = guild.foot", footSize?.width === GUILD_FOOT.width && footSize?.height === GUILD_FOOT.height, JSON.stringify(footSize));

  const guildBodyComp = guild.compsOf(guild.byName("GuildPanel")).find((c) => c.__type__ === GUILD_BODY_TYPE);
  check("根上挂 GuildBody", !!guildBodyComp);
  if (guildBodyComp) {
    const contract = Object.fromEntries([...blockOf(guildBodySrc, "guildPanelPrefab").matchAll(/\n    (\w+): "([^"]+)"/g)].map(([, k, v]) => [k, v]));
    for (const [field, nodeName] of Object.entries(contract)) {
      const ref = `${field}Node` in guildBodyComp ? guildBodyComp[`${field}Node`] : guildBodyComp[field];
      const got = targetNameOf(guild.objs, ref);
      check(`GuildBody.${field} 指向 ${nodeName}`, got === nodeName, `实际是 ${got}`);
    }
    check("GuildBody.rowPrefab 指向 SocialRow.prefab", guildBodyComp.rowPrefab?.__uuid__ === ROW_UUID);
  }

  // D. 接线
  console.log("\n— D. 接线 —");
  check("Game 声明并注入社交窗 prefab", /socialDialogPrefab: Prefab \| null = null/.test(game) && /SocialBody\.setPrefab\(this\.socialDialogPrefab\)/.test(game));
  check("Game 声明并注入帮会页 prefab", /guildPanelPrefab: Prefab \| null = null/.test(game) && /GuildBody\.setPrefab\(this\.guildPanelPrefab\)/.test(game));

  const dialogSrc = read("assets/ui/components/dialogs/SocialDialog.ts");
  const panelSrc = read("assets/ui/components/dialogs/GuildPanel.ts");
  check("SocialBody 用 getComponent(SocialSection) 取段落（不碰实例内部子节点）", /getComponent\(SocialSection\)/.test(socialBodySrc));
  check("GuildBody 用 getComponent(SocialSection) 取段落", /getComponent\(SocialSection\)/.test(guildBodySrc));
  check("GuildBody 用 getComponent(GuildMemberTop) 取顶端两件", /getComponent\(GuildMemberTop\)/.test(guildBodySrc));
  check("社交窗按 rowPrefab 实例化行", /instantiate\(/.test(dialogSrc) && /rowPrefab/.test(dialogSrc));
  check("帮会页按 rowPrefab 实例化行", /instantiate\(/.test(panelSrc) && /rowPrefab/.test(panelSrc));

  // D2. 反证：把 prefab 改坏，同一套判据必须判红
  console.log("\n— D2. 反证（判据必须能判红）—");
  const cloneSection = () => viewOf(JSON.parse(JSON.stringify(prefabJson("SocialSection"))));
  const cloneDialog = () => viewOf(flattenText(JSON.stringify(prefabJson("SocialDialog"))));

  // ① 段落头改成网格 Layout（3）→ 结构判据必须红
  const badHeader = cloneSection();
  badHeader.compOf(badHeader.byName("sec_header"), "cc.Layout")._layoutType = 3;
  check("反证：段落头改成网格 Layout 会被结构判据抓到", sectionShape(badHeader).headerHorizontal === false && sectionShape(loadPrefab("SocialSection")).headerHorizontal === true);

  // ② 把空态改成默认显示 → 判据必须红
  const badEmpty = cloneSection();
  badEmpty.byName("sec_empty")._active = true;
  check("反证：空态默认显示会被抓到", sectionShape(badEmpty).emptyHidden === false);

  // ③ 段落实例丢掉 title override → 文案判据必须红
  const badDialog = cloneDialog();
  const friendSection = badDialog.instanceOf(badDialog.byName("social_friend_section"));
  const info = badDialog.objs[badDialog.byName("social_friend_section")._prefab.__id__];
  const inst = badDialog.objs[info.instance.__id__];
  inst.propertyOverrides = inst.propertyOverrides.filter((r) => {
    const ov = badDialog.objs[r.__id__];
    return !(ov && ov.propertyPath?.length === 1 && ov.propertyPath[0] === "title");
  });
  check(
    "反证：段落实例丢 title override 会被文案判据抓到",
    sectionTextsOk(badDialog, "social_friend_section", sectionTitle(socialTexts, "friendsTitle")) === false &&
      sectionTextsOk(social, "social_friend_section", sectionTitle(socialTexts, "friendsTitle")) === true,
  );

  // ④ 两页同时 active → 「只亮一块」必须红
  const badPages = cloneDialog();
  badPages.byName("social_page_friends")._active = true;
  const badActive = PAGE_KEYS.map((k) => badPages.byName(`social_page_${k}`)).filter((n) => n && n._active !== false);
  check("反证：两页同时 active 会被「只亮一块」抓到", badActive.length === 2);

  // ⑤ 退出 / 解散错开摆位 → 同点判据必须红
  const badGuild = viewOf(JSON.parse(JSON.stringify(prefabJson("GuildPanel"))));
  badGuild.byName("guild_disband_button")._lpos = { __type__: "cc.Vec3", x: 60, y: 0, z: 0 };
  check("反证：退出与解散错开摆位会被同点判据抓到", samePos(badGuild, badGuild.byName("guild_leave_button"), badGuild.byName("guild_disband_button")) === false);
} catch (error) {
  failures += 1;
  console.log(`\n测试执行失败：${error.stack}`);
}

if (failures) {
  console.log(`\n失败 ${failures} 条`);
  process.exit(1);
}
console.log("\nPASS：社交 / 帮会五份 prefab 的结构、段落与行形状、两块本体接线与反证全部通过。");
