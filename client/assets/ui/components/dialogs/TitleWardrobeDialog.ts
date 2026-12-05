import GameUiHelper from "../../helpers/GameUiHelper";
import { getTitleLevel, titleAttributeLabels, titleUpgradeChain, titleWardrobeCatalog } from "../../../configs/game-config";
import { titleWardrobeLayout } from "../../../configs/growth";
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
      // #1428：「全部」页签画 titles 全量（升级链在前，发放/未放出渠道压暗在后）；已获得仍按升级链进度判
      catalog: titleWardrobeCatalog,
      // 称号的身份键是行 id（#1727 起没有等级号），引擎里一律走 keyOf
      keyOf: (item) => (item as TitleLevelConfig).id,
      ownedOf: (role, item) => {
        const id = (item as TitleLevelConfig).id;
        // 贵族自动获得（#1957）：链外但已获得 —— 达到档位自动进收藏（佩戴 / 激活与其他称号同规则）
        if (id === role.nobleTitle) return true;
        const index = titleUpgradeChain.findIndex((chainItem) => chainItem.id === id);
        if (index < 0) return false; // 非升级链档（发放/未放出）目前没有获得途径
        const currentIndex = titleUpgradeChain.findIndex((chainItem) => chainItem.id === role.title);
        return currentIndex >= 0 ? index <= currentIndex : id <= role.title;
      },
      getLevel: getTitleLevel,
      attributeLabels: titleAttributeLabels,
      createAnimation: (config) => GameUiHelper.createTitleAnimation(config as TitleLevelConfig),
      progressOf: (role) => role.title,
      wornOf: (role) => role.titleWorn,
      effectiveOf: (role) => role.titleEffective,
      // #1417：页签条走 TabBar.prefab（用户拍板先在称号总览验证效果，元神总览暂走 tab-kit）
      tabStripPrefab: true,
    };
    this.dialog = new GrowthWardrobeDialog(config);
  }

  /** 打开弹窗 */
  open() {
    this.dialog.open();
  }
}
