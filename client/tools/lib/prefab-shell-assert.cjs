/**
 * 「弹窗 prefab 只剩真实静态件」断言（#1689 定稿，#1717 增补「嵌套真壳」）
 *
 * 改前：每份弹窗第一子节点是 `editor_preview` —— 一块**只在编辑器可见**的假界面：
 * 真 `DialogFrame` 实例（外壳示意）+ 手画的内容示意，运行时由 `Body.onLoad` 整块隐藏。
 * 它带来三个问题：① 同一份内容画两遍（改公共组件时预览不跟着变）；② 运行时永远不显示的
 * 787 个节点；③ 编辑器里看到的是「壳 + 示意」，分不清哪块是真的。
 *
 * #1689 起口径：prefab 只有真实静态件，外壳由运行时 `createDialog` 建（`DialogFrame.prefab`），
 * 列表区只留滚动视口 + 一枚行 prefab 实例（见 `prefab-content.cjs`）。
 *
 * #1717 起，壳内本体弹窗可以在 root 下放**一枚真的 DialogFrame 实例**（`allowShell`）：
 * 编辑器打开 prefab 即看到完整外壳，运行时由 `mountShellBody()` 把这枚壳提升为整窗根 ——
 * 壳仍只有一份定义（就是 `DialogFrame.prefab`），不再另建。与旧 `editor_preview` 的本质区别：
 * 旧方案运行时整块隐藏 = 多一份死节点；新方案运行时**就用它**，所见即所得。
 * 是否允许由 `NESTED_SHELL_PREFABS` 清单决定，清单外的窗口摆壳一律红。
 *
 * 本模块查「旧形态有没有回潮」：
 * - `editor_preview` / `preview_*` 节点：一个都不许有
 * - `DialogFrame.prefab` 实例：清单外一个都不许有；清单内恰好一枚、且为 root 第一个子节点
 * - 已删除的 `DialogFoot.prefab` 实例 / 实体页脚 `*_foot`：不许回来（#1669 / #1673）
 * - 嵌套实例的占位节点长出了 `_children` / `_components`：实例被展开成复制（#1659 判据）
 *
 * 只认**结构**，不锁外观。
 */
const fs = require("fs");
const path = require("path");
const { prefabFileIds } = require("./prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../../assets");

/** 改前假界面的节点名（一个都不许留） */
const PREVIEW_NODE_NAMES = ["editor_preview"];

const FRAME_REL = "ui/prefabs/dialogs/DialogFrame.prefab";
/**
 * 已删除的 `DialogFoot.prefab` 的 uuid（#1669 并入 DialogFrame）
 *
 * prefab 本身已从仓库删掉，只能留 uuid 常量：旧分支的 prefab 合回来、或有人从编辑器里
 * 拖了一份旧资源，这里会立刻报出来。
 */
const LEGACY_FOOT_UUID = "64228bff-2772-4b44-9a06-58a6e326913a";

/**
 * #1717 / #2202 允许在 prefab 根下放一枚真 DialogFrame 实例的「壳内本体」弹窗清单。
 * 清单里的窗口运行时走 `bindNestedShell()`（只建空宿主，不再 createDialog 另建壳）；
 * 清单外的窗口若出现壳实例 = 第二份外壳，立即红。铺开新窗口时先在此登记，再改生成器 / 运行时。
 */
const NESTED_SHELL_PREFABS = [
  "AchievementDialog",
  "AnnouncementBoardDialog",
  "AutoRecycleDialog",
  "AutoUseDialog",
  "BagDialog",
  "CardCollectionDialog",
  "FashionDialog",
  "MailDialog",
  "MallDialog",
  "MapPreviewDialog",
  "MapTeleportDialog",
  "NpcShopDialog",
  "PartyDialog",
  "QuestDetailDialog",
  "QuestDialog",
  "RankUpgradeDialog",
  "RebirthDialog",
  "RoleInfoDialog",
  "SettingsDialog",
  "LotteryDialog",
  "LotteryResultDialog",
  "LeaderboardFrame", // #2202 运行时外壳统一换成空宿主，排行榜骨架也补内嵌真壳
  "SkillDetailDialog",
  "SkillListDialog",
  "SocialDialog",
  "TitleUpgradeDialog",
  "WarSoulDialog",
  "NobleDialog", // #1951 设计稿 34：贵族弹窗本体带真壳，运行时 adoptNestedShell 绑行为
  "WardrobeOverviewDialog",
  // #2178：拆出的两份总览本体也带真壳，整窗由 adoptNestedShell 接管
  "TitleWardrobeDialog",
  "SoulWardrobeDialog",
  "WarehouseDialog",
  "WorldMapDialog",
];

/** 节点上挂的实例的资产 uuid（不是实例返回 null） */
function instanceUuidOf(objs, id) {
  const node = objs[id];
  const info = node?._prefab && objs[node._prefab.__id__];
  return info?.instance && info.asset?.__uuid__ ? info.asset.__uuid__ : null;
}

/**
 * 校验一份弹窗 prefab 里没有预览块 / 外壳实例回潮
 *
 * @param objs prefab 的反序列化数组
 * @param opt.label 报错前缀（一般给弹窗名）
 * @param opt.allowShell #1717：该窗口在 `NESTED_SHELL_PREFABS` 清单里 —— 允许恰好一枚壳实例
 * @returns 错误描述数组（空数组 = 通过）
 */
function previewRemnantErrors(objs, opt = {}) {
  const errors = [];
  const tag = opt.label ? `${opt.label}：` : "";
  const frameUuid = prefabFileIds(FRAME_REL).uuid;
  const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  const shellNodes = [];

  objs.forEach((o, id) => {
    if (!o || o.__type__ !== "cc.Node") return;
    const name = typeof o._name === "string" ? o._name : "";

    if (PREVIEW_NODE_NAMES.includes(name) || /^preview_/.test(name)) {
      errors.push(`${tag}还有预览节点 "${name}" —— #1689 起 prefab 只留真实静态件，重跑生成器`);
    }
    if (/^[a-z][a-z0-9_]*_foot$/.test(name)) {
      errors.push(`${tag}还有实体页脚 "${name}"（#1673 页脚已整体退役）`);
    }

    const uuid = instanceUuidOf(objs, id);
    if (uuid === frameUuid) {
      shellNodes.push({ id, name });
      if (!opt.allowShell) {
        errors.push(`${tag}还挂着 DialogFrame.prefab 实例 —— 外壳由运行时 createDialog 建，prefab 里再摆一个就是第二份`);
      }
    }
    if (uuid === LEGACY_FOOT_UUID) {
      errors.push(`${tag}还挂着已删除的 DialogFoot.prefab 实例（#1669 并入外壳、#1673 整体删除）`);
    }

    // 占位节点被「展开成复制」：`_prefab` 指向带 instance 的 Info 却长出了 `_children` / `_components`
    // —— 那就不再是实例了，改目标 prefab 这份不会跟着变（#1659 判据）
    //
    // `_name` 不算判据（#1676）：文字实例需要节点名可静态读，`appendPrefabInstance` 会同时写
    // stub 的 `_name` 字段与 override，两份同值 —— 只有**子节点 / 组件**才是「展开了」的铁证。
    const info = o._prefab && objs[o._prefab.__id__];
    if (info?.instance) {
      const grown = ["_children", "_components"].filter((k) => k in o);
      if (grown.length) {
        errors.push(`${tag}嵌套实例的占位节点（#${id}）长出了 ${grown.join(" / ")} —— 实例被展开成复制了，重跑生成器`);
      }
    }
  });

  // #1717 清单内的窗口：壳实例恰好一枚、且必须是 root 第一个子节点（底板垫在最下）
  if (opt.allowShell) {
    if (shellNodes.length !== 1) {
      errors.push(`${tag}嵌套真壳要恰好一枚 DialogFrame 实例，实得 ${shellNodes.length} 枚`);
    } else if (root && (root._children?.[0]?.__id__ ?? -1) !== shellNodes[0].id) {
      errors.push(`${tag}DialogFrame 实例必须是 root 的第一个子节点（底板要垫在最下），否则会盖住内容`);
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

module.exports = { FRAME_REL, LEGACY_FOOT_UUID, PREVIEW_NODE_NAMES, NESTED_SHELL_PREFABS, instanceOverride, previewRemnantErrors };
