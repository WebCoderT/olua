/**
 * 「弹窗预览区的外壳 / 页脚必须是公共 prefab 的嵌套实例」断言（#1662）
 *
 * 8 份 prefab 单测共用这一份：改前每个测试各写一遍「`preview_plate` 是不是挂了 VectorPlate
 * 组件」—— 迁成实例以后那种断言恒假（节点根本不存在了），而且每加一个弹窗就要抄一遍。
 *
 * 这里只认**结构**，不锁外观：
 * - `editor_preview` 下**有且只有 1 枚** `DialogFrame.prefab` 实例，override 里必须有
 *   尺寸（否则预览按目标 prefab 的默认 600×500 画）与标题文案；眉题要么给文案、
 *   要么 `Eyebrow._active = false`（原口径：不传则不画）
 * - 传了 `opt.foot` → **有且只有 1 枚** `DialogFoot.prefab` 实例，override 里必须有
 *   `Left._string` 与 `Right._string`（文案走属性传递，不烘死在 prefab 里）
 * - 不许再出现画出来的外壳节点（`preview_plate` / `preview_title` / …），也不许
 *   「实体页脚 + 预览页脚」两份同时存在（编辑器里会看到两层）
 *
 * 用 `asset.__uuid__` 认实例、用目标 prefab 的 fileId 反查 override 打到了哪个组件 ——
 * 只检查「有没有 override」挡不住「override 打到了别的节点」。
 */
const fs = require("fs");
const path = require("path");
const { prefabFileIds } = require("./prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../../assets");

/** 改前手画外壳的节点名（迁成实例后一个都不许留） */
const SHELL_NODE_NAMES = [
  "preview_plate",
  "preview_title",
  "preview_eyebrow",
  "preview_close",
  "preview_title_rule",
  "preview_foot_rule",
  "preview_foot_left",
  "preview_foot_right",
];

const FRAME_REL = "ui/prefabs/dialogs/DialogFrame.prefab";
const FOOT_REL = "ui/prefabs/dialogs/DialogFoot.prefab";

/**
 * 校验一份弹窗 prefab 的预览区外壳
 *
 * @param objs prefab 的反序列化数组
 * @param opt.foot 期望有页脚实例（有 `foot` 的弹窗传 true；页脚是根下实体 / 本来没有页脚的传 false）
 * @param opt.label 报错前缀（一般给弹窗名）
 * @returns 错误描述数组（空数组 = 通过）
 */
function shellPreviewErrors(objs, opt = {}) {
  const errors = [];
  const tag = opt.label ? `${opt.label}：` : "";

  const nodes = [];
  objs.forEach((o, i) => {
    if (o && o.__type__ === "cc.Node") nodes.push({ id: i, name: o._name, node: o });
  });

  const preview = nodes.find((n) => n.name === "editor_preview");
  if (!preview) return [`${tag}没有 editor_preview（壳内本体形态的弹窗必须有）`];

  // 画出来的外壳节点：一个都不许留
  const leftovers = nodes.filter((n) => SHELL_NODE_NAMES.includes(n.name)).map((n) => n.name);
  if (leftovers.length) {
    errors.push(`${tag}editor_preview 下还有手画的外壳节点：${leftovers.join(" / ")}（应改成公共 prefab 实例）`);
  }

  const frame = prefabFileIds(FRAME_REL);
  const foot = prefabFileIds(FOOT_REL);

  /** 找出指向某个 prefab 的实例（`asset.__uuid__` 命中），返回 { stubId, info, inst } */
  const instancesOf = (uuid) => {
    const out = [];
    objs.forEach((o, i) => {
      if (!o || o.__type__ !== "cc.PrefabInfo") return;
      if (!o.instance || !o.asset || o.asset.__uuid__ !== uuid) return;
      out.push({ id: i, info: o, inst: objs[o.instance.__id__], stub: o.root && o.root.__id__ });
    });
    return out;
  };

  /** 把某个实例的 override 摊平成 `Map<fileId, Map<propertyPath[0], value>>` */
  const overrideMap = (inst) => {
    const map = new Map();
    for (const ref of inst?.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      const ti = ov && ov.targetInfo && objs[ov.targetInfo.__id__];
      const localID = ti && Array.isArray(ti.localID) ? ti.localID[0] : null;
      if (!localID) continue;
      if (!map.has(localID)) map.set(localID, new Map());
      map.get(localID).set((ov.propertyPath ?? [])[0], ov.value);
    }
    return map;
  };

  /**
   * 目标 prefab 里某个节点上 Label 的默认文案（占位文案）
   *
   * 用来挡「override 写了但值还是占位」—— 只查「有没有 override」看不出来。
   */
  const labelDefaultOf = (rel, nodeName) => {
    const src = JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
    const node = src.find((o) => o && o.__type__ === "cc.Node" && o._name === nodeName);
    if (!node) return null;
    const label = (node._components ?? []).map((r) => src[r.__id__]).find((c) => c && c.__type__ === "cc.Label");
    return label ? label._string : null;
  };

  // 占位节点被「展开成复制」：`_prefab` 指向带 instance 的 Info 却长出了 `_name` / `_children` /
  // `_components` —— 那就不再是实例了，改目标 prefab 这份不会跟着变（#1659 判据）
  for (const { id, node } of nodes) {
    const info = node._prefab && objs[node._prefab.__id__];
    if (!info || !info.instance) continue;
    const grown = ["_name", "_children", "_components"].filter((k) => k in node);
    if (grown.length) {
      errors.push(`${tag}嵌套实例的占位节点（#${id}）长出了 ${grown.join(" / ")} —— 实例被展开成复制了，重跑生成器`);
    }
  }

  // ── 外壳 ──
  const frames = instancesOf(frame.uuid);
  if (frames.length !== 1) {
    errors.push(`${tag}DialogFrame 实例应有且只有 1 枚，实际 ${frames.length} 枚`);
  } else {
    const paths = overrideMap(frames[0].inst);
    const get = (comp, key) => (paths.get(frame.comps[comp]) ?? new Map()).get(key);
    if (!get("DialogFrame|cc.UITransform", "_contentSize")) {
      errors.push(`${tag}DialogFrame 实例没覆盖尺寸（预览会按目标 prefab 默认 600×500 画）`);
    }
    const title = get("Title|cc.Label", "_string");
    if (!title) {
      errors.push(`${tag}DialogFrame 实例没覆盖标题文案（标题应通过属性传递）`);
    } else if (title === labelDefaultOf(FRAME_REL, "Title")) {
      errors.push(`${tag}DialogFrame 实例的标题还是目标 prefab 的占位文案「${title}」`);
    }
    const eyebrowText = get("Eyebrow|cc.Label", "_string");
    const eyebrowOff = (paths.get(frame.nodes["Eyebrow"]) ?? new Map()).has("_active");
    if (!eyebrowText && !eyebrowOff) {
      errors.push(`${tag}DialogFrame 实例既没给眉题文案、也没把 Eyebrow 关掉（会留着目标 prefab 的占位文案）`);
    } else if (eyebrowText === labelDefaultOf(FRAME_REL, "Eyebrow")) {
      errors.push(`${tag}DialogFrame 实例的眉题还是目标 prefab 的占位文案「${eyebrowText}」`);
    }
  }

  // ── 页脚 ──
  // opt.foot：true = 必须有实例（运行时由 openFrame / createDialogFoot 建的那种窗）
  //           false = 不许有实例（页脚是根下实体，或本窗无页脚）
  //           "auto"（守点用）= 有实例就校验、没有也不报，但实体 + 实例并存算重复
  // 缺省按 false（严格）：测试不传 foot 就是「本窗不该有页脚实例」，守点才显式传 "auto"
  const footMode = opt.foot === undefined ? false : opt.foot;
  const feet = instancesOf(foot.uuid);
  const entityFoot = nodes.filter((n) => n.name && /^[a-z][a-z0-9_]*_foot$/.test(n.name));
  const checkFootOverrides = () => {
    const paths = overrideMap(feet[0].inst);
    const get = (comp, key) => (paths.get(foot.comps[comp]) ?? new Map()).get(key);
    for (const [comp, node, what] of [
      ["Left|cc.Label", "Left", "左端文案"],
      ["Right|cc.Label", "Right", "右端文案"],
    ]) {
      const value = get(comp, "_string");
      if (!value) {
        errors.push(`${tag}DialogFoot 实例没覆盖${what}（页脚文案应通过属性传递）`);
      } else if (value === labelDefaultOf(FOOT_REL, node)) {
        errors.push(`${tag}DialogFoot 实例的${what}还是目标 prefab 的占位文案「${value}」`);
      }
    }
  };

  if (footMode === true) {
    if (feet.length !== 1) errors.push(`${tag}DialogFoot 实例应有且只有 1 枚，实际 ${feet.length} 枚`);
    else checkFootOverrides();
    if (entityFoot.length) {
      errors.push(
        `${tag}根下有实体页脚 ${entityFoot.map((n) => n.name).join(" / ")}，预览里不该再挂 DialogFoot 实例（编辑器里会看到两层）`,
      );
    }
  } else if (footMode === false) {
    if (feet.length) errors.push(`${tag}没传 foot 却挂了 ${feet.length} 枚 DialogFoot 实例（凭空多一条页脚）`);
  } else {
    if (feet.length > 1) errors.push(`${tag}DialogFoot 实例最多 1 枚，实际 ${feet.length} 枚`);
    if (feet.length === 1) checkFootOverrides();
    if (feet.length && entityFoot.length) {
      errors.push(
        `${tag}根下有实体页脚 ${entityFoot.map((n) => n.name).join(" / ")}，预览里又挂了 DialogFoot 实例（编辑器里会看到两层）`,
      );
    }
  }

  return errors;
}

/**
 * 取某份 prefab 实例上「某个组件 / 某个属性」的 override 值
 *
 * 迁成实例后，几何与文案都在 override 里（prefab 里没有可读的节点），测试要校验数值只能走这里。
 * 用目标 prefab 的 fileId 精确定位到组件 —— 只看「有没有 override」挡不住「打到了别的节点」。
 *
 * @param rel 目标 prefab（相对 `client/assets`）
 * @param target `"节点名|组件类型"`（组件属性）或 `"节点名"`（节点自身属性，如 `_lpos` / `_active`）
 * @param key `propertyPath[0]`
 * @returns override 的 value（没有则 null）
 */
function instanceOverride(objs, rel, targetKey, key) {
  const target = prefabFileIds(rel);
  const fileId = target.comps[targetKey] ?? target.nodes[targetKey];
  if (!fileId) throw new Error(`${rel} 里没有节点/组件 ${targetKey}`);
  for (const o of objs) {
    if (!o || o.__type__ !== "cc.PrefabInfo" || !o.instance || !o.asset) continue;
    if (o.asset.__uuid__ !== target.uuid) continue;
    const inst = objs[o.instance.__id__];
    for (const ref of inst?.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      const ti = ov && ov.targetInfo && objs[ov.targetInfo.__id__];
      if (!ti || !Array.isArray(ti.localID) || ti.localID[0] !== fileId) continue;
      if ((ov.propertyPath ?? [])[0] === key) return ov.value;
    }
  }
  return null;
}

module.exports = { FOOT_REL, FRAME_REL, SHELL_NODE_NAMES, instanceOverride, shellPreviewErrors };
