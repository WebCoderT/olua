import { getTitleLevel, nobleTitlesAt, titleAttributeLabels, titleUpgradeChain, titleWardrobeCatalog } from "../../../configs/game-config";
import { titleWardrobeLayout } from "../../../configs/growth";
import { GrowthWardrobeDialog, playWardrobeAnimation, type GrowthWardrobeConfig } from "../growth-wardrobe/GrowthWardrobeDialog";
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
      // 称号没有「第 0 档」：不佩戴 / 未激活都是空串
      emptyKey: "",
      ownedOf: (role, item) => {
        const id = (item as TitleLevelConfig).id;
        // 贵族自动获得（#1957 / #1993）：**达过的档全部拥有** —— 与服务端
        // `nobleGrantOf` / `nobleBonusTitleKeys` 同一判据（阈值 <= 额度、title_id != 0、去重），
        // 升到 2 级后 1 级配的称号仍然「已获得」且可以佩戴 / 激活属性（一次只选一档，属性不叠加）。
        // rechargeTotal 在红包回执里即时更新，用它判定天然实时；帧里的清单 `role.nobleTitles`
        // 是同一份派生结果，作为兜底（老服务端只带标量时也为空 —— 不影响主判定）。
        if (nobleTitlesAt(role.rechargeTotal ?? 0).indexOf(id) >= 0) return true;
        if ((role.nobleTitles ?? []).indexOf(id) >= 0) return true;
        // 成就奖励称号（服务端领取成就时写入角色 achievementTitles）：链外已获得，
        // 与贵族称号同口径可佩戴 / 生效（属性仍按生效槽一次只选一档）
        if ((role.achievementTitles ?? []).indexOf(id) >= 0) return true;
        const index = titleUpgradeChain.findIndex((chainItem) => chainItem.id === id);
        if (index < 0) return false; // 非升级链档（发放/未放出）目前没有获得途径
        const currentIndex = titleUpgradeChain.findIndex((chainItem) => chainItem.id === role.title);
        // 键是 UUID，不能比大小：只能比链下标（当前档不在链上 = 链上一档都没到）
        return currentIndex >= 0 && index <= currentIndex;
      },
      getLevel: getTitleLevel,
      attributeLabels: titleAttributeLabels,
      bodyKind: "title",
      playAnimation: (node, item, key) => {
        const config = item as TitleLevelConfig;
        // 名牌帧宽窄不一，按素材原始尺寸展示（不缩放，与称号升级弹窗同口径）
        return playWardrobeAnimation(node, key, config.animation, config.animationFrameRate, "title_loop");
      },
      progressOf: (role) => role.title,
      wornOf: (role) => role.titleWorn,
      effectiveOf: (role) => role.titleEffective,
    };
    this.dialog = new GrowthWardrobeDialog(config);
  }

  /** 打开弹窗 */
  open() {
    this.dialog.open();
  }
}
