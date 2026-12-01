/**
 * 弹窗预览区「内容块」的引用清单 + 断言（#1667）
 *
 * 背景：#1662 把**外壳**（`DialogFrame`；`DialogFoot` 在 #1673 已删）收口成嵌套实例，但 `editor_preview`
 * 里的**内容块**（行 / 卡 / 格子）还是一份份手画的复制 —— 改 `lib/ListRow.prefab` 的行高，
 * 二十多份弹窗的预览不会跟着变；一份行的五件在生成器与 `createRow()` 里各写一遍。
 * 唯一做对的是 `SkillListDialog`（#1659，3 行是 `SkillRow.prefab` 实例），它的守点
 * `tools/audit-skill-row-prefab.cjs` 是本模块的模板 —— 只是那份是「一份弹窗一套断言」，
 * 这里改成**清单驱动**：新增一份弹窗只往 `CONTENT_INSTANCES` 加一行。
 *
 * 三条硬约束（写生成器时踩过）：
 * 1. 嵌套实例的**占位节点不能挂 children** —— 动作区（按钮 / 角标）必须作**兄弟节点**
 *    摆在绝对坐标上（`ListRow` 刻意不含动作区，见 `ListRow.ts` 的类注释）。
 * 2. 占位节点在 prefab JSON 里**没有 `_name`** —— 名字只能靠 `_name` override，
 *    所以断言按 override 找名字，不能按节点名找（按名字找永远是空）。
 * 3. 实例只覆盖**数据 + 来自 configs 的几何**；目标 prefab 自己的配色 / 圆角 / 内件结构
 *    一律不动 —— 那正是引用它的意义（改 prefab 预览跟着变）。
 */
const fs = require("fs");
const path = require("path");

const { scriptType, vec3, size } = require("./prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../../assets");

const LIST_ROW_REL = "ui/prefabs/lib/ListRow.prefab";
const LIST_ROW_COMP = scriptType("ui/components/common/ListRow.ts.meta");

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
 * 列表行（`lib/ListRow.prefab`）的 override
 *
 * `text` 是行数据（`nameText` / `metaText` / `rewardText` / `ready`），`geom` 是**来自
 * configs** 的那几个数（`nameX` / `rewardX` / 字号…）。目标 prefab 自带的缺省值就是
 * `questDialogLayout.row` 的镜像，但 `rewardX`（84 vs 121）与 `rewardFontSize`（12 vs 10）
 * 与配置不一致 —— 这种漂移只有 override 写全了才不会被预览暴露成「奖励列压在人名上」。
 */
function listRowOverrides(opt) {
  const root = rootNameOf(LIST_ROW_REL);
  const out = baseOverrides(LIST_ROW_REL, opt);
  const props = {
    nameText: opt.nameText ?? "",
    metaText: opt.metaText ?? "",
    rewardText: opt.rewardText ?? "",
    ready: !!opt.ready,
    ...(opt.geom ?? {}),
    ...(opt.colors ?? {}),
  };
  for (const [key, value] of Object.entries(props)) {
    out.push({ comp: `${root}|${LIST_ROW_COMP}`, path: [key], value });
  }
  return out;
}

/**
 * 预览内容实例清单（**加一份弹窗就加一行**）
 *
 * - `rel` / `comp`：目标 prefab 与它根上的脚本组件类型
 * - `count`：`editor_preview` 下应有几枚实例
 * - `namePattern`：实例 `_name` override 的格式（图里靠它区分，也让报错可读）
 * - `requiredProps`：必须出现的属性 override（少一个就说明生成器漏了）
 * - `distinctProps`：还必须**不等于目标 prefab 缺省值**的那几个（`ready: false` 这种本来
 *   就与缺省同值的只查存在，不查差异）
 * - `forbiddenNodes`：不许再出现的手画副本节点名（复用旧节点名 = 又画回来了）
 * - `siblings`：允许作为**兄弟节点**存在的动作区（`ListRow` 不含动作区，见文件头约束 1）
 */
const CONTENT_INSTANCES = [
  {
    prefab: "QuestDialog.prefab",
    rel: LIST_ROW_REL,
    comp: LIST_ROW_COMP,
    count: 3,
    namePattern: /^preview_quest_row_\d+$/,
    requiredProps: ["nameText", "metaText", "rewardText", "ready", "rewardX"],
    distinctProps: ["nameText", "metaText", "rewardText", "rewardX"],
    forbiddenNodes: /^(row_plate|row_name|row_meta|row_reward)$/,
    siblings: /^preview_quest_row_\d+_(action|badge|badge_text)$/,
  },
  {
    prefab: "PartyDialog.prefab",
    rel: LIST_ROW_REL,
    comp: LIST_ROW_COMP,
    count: 3,
    namePattern: /^preview_party_row_\d+$/,
    requiredProps: ["nameText", "metaText", "ready", "nameX"],
    distinctProps: ["nameText", "metaText", "nameX"],
    forbiddenNodes: /^(row_plate|row_name|row_meta)$/,
    siblings: /^preview_party_row_\d+_(transfer|kick)$/,
  },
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

/** `editor_preview`：外壳实例与内容实例都挂在它下面（Body 的 onLoad 整块隐藏） */
function previewOf(objs, rootIdx) {
  const id = (function find(at) {
    const node = objs[at];
    if (node._name === "editor_preview") return at;
    for (const child of node._children ?? []) {
      const hit = find(child.__id__);
      if (hit >= 0) return hit;
    }
    return -1;
  })(rootIdx);
  if (id < 0) throw new Error("prefab 里找不到 editor_preview（外壳示意压在最底层的那块）");
  return id;
}

/**
 * 按清单断言一份弹窗的预览内容块
 *
 * @param objs prefab 的 JSON 数组
 * @param spec `CONTENT_INSTANCES` 里的一行
 * @returns 错误文案数组（空 = 通过）
 */
function contentInstanceErrors(objs, spec) {
  const errors = [];
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 0) return [`${spec.prefab}: 找不到无父根节点`];
  const rootInfo = objs[objs[rootIdx]._prefab.__id__];
  const registered = new Set((rootInfo.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__));
  const previewId = previewOf(objs, rootIdx);
  const target = readPrefab(spec.rel);
  const defaults = defaultsOf(spec.rel, spec.comp);
  const relMeta = JSON.parse(fs.readFileSync(path.join(ASSETS, `${spec.rel}.meta`), "utf8"));

  const ids = (objs[previewId]._children ?? []).map((r) => r.__id__);
  const found = [];
  for (const id of ids) {
    const info = instanceInfoOf(objs, id);
    if (info && info.uuid === relMeta.uuid) found.push({ id, ...info });
  }

  if (found.length !== spec.count) {
    errors.push(
      `editor_preview 下应有 ${spec.count} 枚 ${path.basename(spec.rel)} 实例，实际 ${found.length} 枚 —— ` +
        `重跑对应生成器（预览块必须是实例，不能退回节点复制）`,
    );
  }

  const seen = new Set();
  for (const item of found) {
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
    const name = ovs.find((ov) => ov.path === "_name")?.value;
    if (!name || !spec.namePattern.test(name)) {
      errors.push(`实例的 _name override 是 ${JSON.stringify(name)}，不符合 ${spec.namePattern} —— 层级里分不清是哪一块`);
    } else if (seen.has(name)) {
      errors.push(`实例 _name 重复：${name}（两块叠在一个名字上）`);
    } else {
      seen.add(name);
    }
    if (!ovs.some((ov) => ov.path === "_lpos")) {
      errors.push(`${name ?? spec.prefab}: 没有 _lpos override —— 三块会叠在同一个位置`);
    }
    const compLocalID = (target.find((o) => o && o.node && o.__type__ === spec.comp) ?? {})[
      "__prefab"
    ];
    const compFileId = compLocalID && target[compLocalID.__id__]?.fileId;
    for (const prop of spec.requiredProps) {
      const ov = ovs.find((o) => o.path === prop);
      if (!ov) {
        errors.push(`${name ?? spec.prefab}: 缺 ${prop} override（预览块还是目标 prefab 的占位值）`);
        continue;
      }
      if (String(ov.value) === String(defaults[prop]) && (spec.distinctProps ?? []).includes(prop)) {
        errors.push(
          `${name ?? spec.prefab}: ${prop} 的 override 值等于 ${path.basename(spec.rel)} 的缺省值 ` +
            `(${JSON.stringify(ov.value)}) —— 这条 override 等于没写，删了也没人发现`,
        );
      }
      if (compFileId && ov.localID !== compFileId) {
        errors.push(`${name ?? spec.prefab}: ${prop} override 打在了节点上，应该打在组件上（localID 不对）`);
      }
    }
  }

  // 手画副本不许复活：节点名还在 = 有人在生成器里把实例改回了 roundRect + label
  const walk = (id, out) => {
    const node = objs[id];
    if (!node) return out;
    if (typeof node._name === "string") out.push(node._name);
    for (const child of node._children ?? []) walk(child.__id__, out);
    return out;
  };
  const names = walk(previewId, []);
  for (const name of names) {
    if (spec.forbiddenNodes.test(name)) {
      errors.push(`editor_preview 下还有手画的 "${name}" —— 这一块应该是 ${path.basename(spec.rel)} 实例`);
    }
    if (spec.namePattern.test(name)) {
      errors.push(
        `"${name}" 是普通节点而不是 ${path.basename(spec.rel)} 实例 —— ` +
          `实例占位节点在 JSON 里没有 _name，出现同名节点就是我手画了一份`,
      );
    }
    if (spec.siblings && !spec.siblings.test(name) && /^row_/.test(name)) {
      errors.push(`editor_preview 下多了个 "${name}" —— 动作区只允许 ${spec.siblings} 这几种名字`);
    }
  }

  return errors.map((message) => `${spec.prefab}: ${message}`);
}

module.exports = {
  LIST_ROW_REL,
  LIST_ROW_COMP,
  CONTENT_INSTANCES,
  listRowOverrides,
  baseOverrides,
  contentInstanceErrors,
  instanceInfoOf,
  overridesOf,
  previewOf,
  readPrefab,
};
