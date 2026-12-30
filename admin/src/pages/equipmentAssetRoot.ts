/**
 * 装备素材根：一个部位的美术素材放在 `resources` 的哪一棵树（#1594）
 *
 * ===========================================================================
 * 为什么单独一个模块
 * ===========================================================================
 * 这个映射同时被三处用（图标 / 内观 / 外观），写错的表现还**各不相同**：
 * 图标错 → 列表缩略图空白；内观错 → 角色弹窗里穿不上；外观错 → 场景里不跟着走。
 * 放在页面里就只能靠人眼，抽成纯函数才能被 `tools/test-equipment-asset-root.ts` 焊住。
 *
 * ===========================================================================
 * 统一磁盘形态（2026-12-30 起，武器与衣服全部按新衣服格式）
 * ===========================================================================
 * `resources/equipment/<部位根>/<套装>/{icon,in,out}`：
 * - **根按部位分**：衣服等穿戴部位在 `equipment/clothes`，武器在 `equipment/weapons`；
 * - **每一套是一个目录**，三个字段锁定目录里的固定基名 `icon` / `in` / `out`
 *   （如 `equipment/clothes/0000002/icon`、`.../in`、`.../out`）；
 * - **内观 `in` 永远是一张静态普通图片**（`in.png`，无 plist 帧动画）；
 * - **外观 `out` 是整表图集**（`out.png` + `out.plist`），不再是 `stand/stand` 子目录。
 *
 * 旧武器树 `equipment/weapons/{icon,in,out}/<编号>` 已随旧武器数据一并退役，不再兼容。
 * `equipmentAssetField(slot, kind)` 给出该部位该字段的 `{ rootDir, leafName, placeholder }`，
 * 三种 `kind` 对所有部位走同一套规则，由 `tools/test-equipment-asset-root.ts` 焊住。
 */
export function equipmentAssetRoot(slot: string): string {
  return slot === "weapon" ? "equipment/weapons" : "equipment/clothes";
}

export type EquipmentAssetKind = "icon" | "in" | "out";

export type EquipmentAssetField = {
  /** 选择器扫描的根目录 */
  rootDir: string;
  /** 每一套里固定的资源基名（icon / in / out） */
  leafName: EquipmentAssetKind;
  /** 输入框占位示例 */
  placeholder: string;
};

/**
 * 一个部位某个资源字段的选择器口径
 *
 * 武器与衣服的唯一差别是根（`equipment/weapons` vs `equipment/clothes`），
 * 三个字段的「一套一目录 + 固定文件名」规则完全一致。
 */
export function equipmentAssetField(slot: string, kind: EquipmentAssetKind): EquipmentAssetField {
  const root = equipmentAssetRoot(slot);
  return { rootDir: root, leafName: kind, placeholder: `${root}/0000002/${kind}` };
}
