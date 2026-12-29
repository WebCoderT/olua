import { getSoulLevel, soulAttributeLabels, soulUpgradeChain } from "../../../configs/game-config";
import { soulWardrobeLayout } from "../../../configs/growth";
import { GrowthWardrobeDialog, playWardrobeAnimation, type GrowthWardrobeConfig } from "../growth-wardrobe/GrowthWardrobeDialog";
import type { SoulLevelConfig } from "../../../types/soul";

/**
 * 战魂总览弹窗（稿 26，#1406 双槽位）：引擎见 GrowthWardrobeDialog，这里只给战魂的差分参数
 * 入口 = 底部快捷导航栏「战魂」按钮（GrowthEntries 回调，#1381/#1387 预留位）；
 * 升级仍走 WarSoulDialog（角色信息 → 战魂），本窗只切佩戴 / 生效两个槽位；
 * 原 WarSoulDialog 的「外显」勾选框由本窗的佩戴槽取代（废弃勾选框，统一佩戴槽）。
 */
export default class SoulWardrobeDialog {
  private readonly dialog: GrowthWardrobeDialog;

  constructor() {
    const config: GrowthWardrobeConfig = {
      kind: "soul",
      layout: soulWardrobeLayout,
      chain: soulUpgradeChain,
      // 战魂的身份键仍是阶数
      keyOf: (item) => (item as SoulLevelConfig).level,
      getLevel: (key) => getSoulLevel(Number(key)),
      emptyKey: 0,
      attributeLabels: soulAttributeLabels,
      bodyKind: "soul",
      playAnimation: (node, item, key) => {
        const config = item as SoulLevelConfig;
        // 整格方图的等比适配已烘进 prefab 的 Sprite._sizeMode，TS 只换帧
        return playWardrobeAnimation(node, key, config.animation, config.animationFrameRate, "soul_stand");
      },
      progressOf: (role) => role.soulOfWar,
      wornOf: (role) => role.soulWorn,
      effectiveOf: (role) => role.soulEffective,
    };
    this.dialog = new GrowthWardrobeDialog(config);
  }

  /** 打开弹窗 */
  open() {
    this.dialog.open();
  }
}
