import type { Role } from "../entities/Role";
import { nobleProgress } from "./game-config";
import { getText } from "./texts";

/**
 * 贵族 / 充值进度 / 转生行的展示文案（#1803）
 *
 * 纯函数（不碰 cc 节点）：角色信息弹窗的 prefab 路径（RoleInfoBody）与旧路径
 * （RoleInfoDialog.buildLegacy）共用同一份文案，避免两条路径分叉。
 * 数据来自快照 `nobles` 段与角色快照（服务端权威），这里只负责拼字符串。
 */
export interface NobleDisplayText {
  /** 徽记首字（没档位时「贵」） */
  badge: string;
  /** 档名行 */
  tier: string;
  /** 进度文案 */
  progress: string;
  /** 转生行 */
  rebirth: string;
  /** 进度比例（0..1；空表 / 最高档 = 1，由文案区分语义） */
  ratio: number;
}

export function nobleDisplayTextOf(role: Role): NobleDisplayText {
  const progress = nobleProgress(role.rechargeTotal);
  const tier = progress.current ? progress.current.label : getText("noble_none");
  let progressText: string;
  if (progress.next) {
    progressText = getText("noble_progress", { value: progress.value, remain: progress.remain, label: progress.next.label });
  } else if (progress.current) {
    progressText = getText("noble_progress_max", { value: progress.value });
  } else {
    progressText = getText("noble_progress_none", { value: progress.value });
  }
  return {
    badge: progress.current ? Array.from(tier)[0] ?? "贵" : "贵",
    tier,
    progress: progressText,
    rebirth:
      role.reborn > 0
        ? getText("noble_rebirth_line", { reborn: role.reborn, total: role.totalLevel, rate: role.rebirthRate })
        : getText("noble_rebirth_none"),
    ratio: progress.ratio,
  };
}
