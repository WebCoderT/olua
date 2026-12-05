/**
 * 贵族档位配置（#1798 服务端 / #1803 客户端显示）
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
  /** 商城折扣文案（#1951 设计稿 34，如「9 折」；空 = 无折扣） */
  discount: string;
  /** 专属称号特权卡（#1951，空 name = 不显示；只陈列不参与判档） */
  titlePrivilege: NoblePrivilegeCard;
  /** 专属特效特权卡（#1951，空 name = 不显示；只陈列不参与判档） */
  effectPrivilege: NoblePrivilegeCard;
}

/**
 * 贵族特权卡（#1951 设计稿 34）：管理端可配的一段展示文案
 *
 * 「专属状态」不走这里 —— 它从 `NobleTierConfig.statusIds` 关联真实 `statuses` 快照取数，
 * 客户端零决策；这里只承载「商城折扣以外的称号 / 特效」两段纯展示文案。
 */
export interface NoblePrivilegeCard {
  name: string;
  tag: string;
  effect: string;
  tip: string;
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
