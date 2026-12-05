import GameUiHelper from "../../helpers/GameUiHelper";
import { getTitleLevel, nobleTierAt, titleAttributeLabels, titleUpgradeChain, titleWardrobeCatalog } from "../../../configs/game-config";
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
        // 贵族自动获得（#1957/#1972）：**现算派生** —— 当前最高已达档配的称号就已有。
        // 服务端佩戴校验（nobleBonusTitleKeys）只认最高档，这里必须同口径（nobleTierAt），
        // 不能「达过的档全算已获得」——低阶档在总览里亮着、佩戴却被 409，等于骗玩家。
        // 只认 role.nobleTitle 字段的话，红包刚用完（字段要等 roleUpdate 帧传播）会闪「未获得」；
        // rechargeTotal 在红包回执里即时更新，用它判定天然实时，两把尺并存互为兜底。
        const tier = nobleTierAt(role.rechargeTotal ?? 0);
        if (tier?.title?.id === id || id === role.nobleTitle) return true;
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
