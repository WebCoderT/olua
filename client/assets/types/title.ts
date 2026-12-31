import type { ItemCost } from "../ui/utils/net/ApiModels";

/** 称号单级属性加成（数值为该等级的总额，升级后整体替换不叠加，与战魂同构） */
export interface TitleAttributes {
  maxHp: number;
  /** 每秒血量回复量（按等效等级裸回血 × rate × 系列 factor 派生，见服务端 title-seed） */
  hpRecover: number;
  physicalAttack: [number, number];
  magicAttack: [number, number];
  taoistAttack: [number, number];
  physicalDefense: [number, number];
  magicDefense: [number, number];
  taoistDefense: [number, number];
}

/**
 * 称号获得渠道（服务端 `titles.acquire_channel` 原样下发）
 *
 * `noble`（贵族等级赠送，#1974）：贵族档 `titleId` 真关联的自动获得称号 ——
 * 玩家累计充值达到档位即拥有（发放已实现，#1957），服务端保证渠道与贵族关联双向一致。
 * `achievement`（通过成就领取）：成就 `rewards.titleId` 真关联的称号 —— 运营手动把渠道设为本项后
 * 才能选为成就奖励，领取成就即写进角色 `achievementTitles`。
 */
export type TitleAcquireChannel = "upgrade" | "grant" | "noble" | "achievement" | "unavailable";

/** 称号档位配置（单一成长线：每张卡片就是一个档） */
export interface TitleLevelConfig {
  /**
   * 行 id（服务端分配；#1727 起称号没有「等级号」了）
   *
   * 它只是这一行的身份（服务端分配的 UUID）：**不是「第几档」**。先后顺序只由
   * `upgradeOrder` 决定，玩家的 `title` / `titleWorn` / `titleEffective` 记的也是这个 id。
   */
  id: string;
  /** 名称（与素材画面上烙的字一致，如「飞龙在天」） */
  label: string;
  /** 描述 */
  description: string;
  /** 升到该档消耗的绑定元宝（服务端 `titles.bind_gold`，管理端编辑弹窗可改） */
  bindGold: number;
  /** 升到该档额外消耗的道具清单（管理端 `titles.costs`，只含后台物品配置里的 item；空 = 无额外道具） */
  costs: ItemCost[];
  /** 头顶外显与弹窗展示的称号动画（resources 下的散图帧目录，不含扩展名，如 title/_13009） */
  animation: string;
  /** 动画每秒帧数 */
  animationFrameRate: number;
  /**
   * 获得渠道：`upgrade` 称号升级（**只有这类在升级链上**）、`grant` 系统赠送（未实现）、
   * `noble` 贵族等级赠送（#1974，贵族档真关联自动获得）、`unavailable` 暂不放出
   *
   * 升级弹窗的列表只列 `upgrade` 的行 —— 运营没放出的档不该让玩家看见「点得到的空档」。
   * 头顶名牌 / 当前称号展示仍按行 id 读全表（玩家已获得的 grant 称号照样显示）。
   */
  acquireChannel: TitleAcquireChannel;
  /**
   * 成长链序号（1 起；**仅 `upgrade` 渠道的行有值**，其余为 null）
   *
   * 运营在管理端「称号成长列表」里拖动排序改的就是它 —— 这是**唯一**的顺序来源：
   * 「下一档」是链上的下一行，绝不是 `id + 1`（见 configs/game-config.nextTitleUpgrade）。
   */
  upgradeOrder: number | null;
  /** 该档提供的属性加成 */
  attributes: TitleAttributes;
}
