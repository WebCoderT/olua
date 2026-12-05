/**
 * 贵族档位配置（#1798 服务端 / #1803 客户端显示 / #1957 真关联）
 *
 * 服务端 `nobles` 表一行 = 一档，随快照 `nobles` 段整表下发（按 threshold 升序）。
 * 客户端只用它在**角色信息弹窗与 HUD**上画「当前档 / 下一档 / 充值进度」，
 * **特权状态的激活不在这里**：服务端 `NobleRepository.highestAtOrBelow` 读时现算
 * （`threshold <= rechargeTotal` 取最高档，同阈值按 id 取大），客户端不参与判定。
 */
export interface NobleTierConfig {
  /** 行 id（服务端按 max+1 分配；同阈值并列时按它取大，与服务端一致） */
  id: number;
  /** 档位名（如「青铜贵族」） */
  label: string;
  /** 档位描述（管理端可改，纯展示） */
  description: string;
  /** 图标资源路径（resources 相对路径；空串 = 不显示） */
  icon: string;
  /** 激活所需的累计充值额度（元），本档起点 */
  threshold: number;
  /** 该档挂的角色状态 id（只陈列；激活在服务端） */
  statusIds: string[];
  /** 商城折扣倍率（0.9 = 9 折；0 / 1 = 不打折；#1957 结算在服务端，这里只出展示文案） */
  discount: number;
  /** 该档自动获得的称号 id（0 = 不配；#1957 达到档位自动进称号收藏） */
  titleId: number;
  /** 该档自动获得的特效 id（0 = 不配；#1957 达到档位自动常驻播放） */
  effectId: number;
  /** 关联的称号简介（服务端展开；null = 未配 / 已删。展示卡由它自动生成） */
  title: NobleTitleBrief | null;
  /** 关联的特效记录（服务端展开；null = 未配 / 已删。常驻播放与展示卡都由它出） */
  effect: NobleEffectRecord | null;
}

/**
 * 贵族关联的称号简介（#1957）：只带展示要用的几列
 *
 * 完整的称号配置在快照 `titles` 段（`titleLevels`），需要动画 / 属性时按 id 去那边查。
 */
export interface NobleTitleBrief {
  id: number;
  label: string;
  description: string;
  /** 名牌动画资源目录（resources 相对路径；展示卡 / 预览可用） */
  animation: string;
}

/**
 * 贵族关联的特效记录（#1957）：`effects` 表一行的对外形状（camelCase）
 *
 * 与技能 / 状态里嵌的特效对象同源（服务端 EffectDto）；转成引擎可播的
 * `SkillEffectConfig` 走 `toSkillEffect`（同一套转换，不另写一份）。
 */
export interface NobleEffectRecord {
  id: number;
  /** 显示名（展示卡用） */
  name: string;
  resource: string;
  action: string;
  playMode: string;
  duration: number;
  layer: string;
  offsets: Array<{ x: number; y: number }>;
  scale: number;
}

/**
 * 折扣倍率 → 展示文案（#1957）：0.9 → 「9 折」、0.85 → 「8.5 折」；不打折返回空串
 *
 * 与服务端 `nobleDiscountLabel` 同一口径（数字唯一真相在库，文案两端现算）。
 */
export function nobleDiscountLabel(discount: number): string {
  const value = Number(discount);
  if (!Number.isFinite(value) || value <= 0 || value >= 1) return "";
  const fold = Math.round(value * 100) / 10;
  return `${String(fold)} 折`;
}

/**
 * 充值进度（本档 → 下一档，#1803 用户口径）
 *
 * 以角色 `rechargeTotal`（元）为分子算档与进度；所有判定都是纯查表，
 * 不回写、不参与特权结算 —— 服务端另有权威算档。
 */
export interface NobleProgress {
  /** 当前档（额度没到任何档 / 运营没配 → null） */
  current: NobleTierConfig | null;
  /** 下一档（已是最高档 / 没配 → null） */
  next: NobleTierConfig | null;
  /** 本档起点阈值（当前档为 null 时 = 0） */
  start: number;
  /** 本档终点阈值 = 下一档阈值；最高档时 = value（进度条填满） */
  end: number;
  /** 当前累计充值额度（元，读角色快照） */
  value: number;
  /** 进度比例 0..1；空表 / 最高档 = 1（画面上由文案区分「未开放 / 已满档」） */
  ratio: number;
  /** 距下一档还差多少元（最高档 / 空表 = 0） */
  remain: number;
}
