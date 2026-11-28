import GameUiHelper from "../../helpers/GameUiHelper";
import { getTitleLevel, titleAttributeLabels, titleUpgradeChain } from "../../../configs/game-config";
import { titleWardrobeLayout } from "../../../configs/hudLayout";
import { GrowthWardrobeDialog, type GrowthWardrobeConfig } from "./GrowthWardrobeDialog";
import type { TitleLevelConfig } from "../../../types/title";

/**
 * 称号总览弹窗（稿 25，#1406 双槽位）：引擎见 GrowthWardrobeDialog，这里只给称号的差分参数
 * 入口 = 底部快捷导航栏「称号」按钮（GrowthEntries 回调，#1381/#1387 预留位）；
 * 升级仍走 TitleUpgradeDialog（角色信息 → 称号），本窗只切佩戴 / 生效两个槽位。
 */
export default class TitleWardrobeDialog {
  private readonly dialog: GrowthWardrobeDialog;

  constructor() {
    const config: GrowthWardrobeConfig = {
      kind: "title",
      layout: titleWardrobeLayout,
      chain: titleUpgradeChain,
      getLevel: getTitleLevel,
      attributeLabels: titleAttributeLabels,
      createAnimation: (config) => GameUiHelper.createTitleAnimation(config as TitleLevelConfig),
      progressOf: (role) => role.title,
      wornOf: (role) => role.titleWorn,
      effectiveOf: (role) => role.titleEffective,
      // #1417：页签条走 TabStrip.prefab（用户拍板先在称号总览验证效果，元神总览暂走 tab-kit）
      tabStripPrefab: true,
    };
    this.dialog = new GrowthWardrobeDialog(config);
  }

  /** 打开弹窗 */
  open() {
    this.dialog.open();
  }
}
