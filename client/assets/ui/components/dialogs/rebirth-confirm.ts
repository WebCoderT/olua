import StorageManager from "../../core/StorageManager";
import LayerManager from "../../core/LayerManager";
import GrowthService from "../../core/storage/growth-service";
import GameUiHelper from "../../helpers/GameUiHelper";
import { getText } from "../../../configs/texts";
import ConfirmDialog from "./ConfirmDialog";

/**
 * 转生确认框（#1781 起就在，**#1787 抽成公用**）
 *
 * 为什么走确认框而不是点一下就转：等级、经验、属性倍率三样一起变，且**不可撤销**
 * （服务端没有「反悔」接口），属于典型的「一次性动作、没有可以再点的对象」。
 *
 * 正文必须把两件事说清楚：
 * - 门槛判的是**当前等级**，转完掉回去重练（这是转生的代价）；
 * - 累计等级（当前 + 历次扣掉的）不变，所以原图进得去、原装备穿得上、原等级的怪照样给经验
 *   —— 不说这句，玩家会以为掉级等于自废武功。
 *
 * 门槛 / 倍率的唯一来源是服务端下发的 `role.nextRebirth`，客户端不读配置表：
 * 转生门槛在管理端随时能改，本地再存一份就是第二个真相。
 *
 * 两个入口共用这一份（「转生弹窗」的转生按钮与角色信息弹窗的第四入口），
 * 差别只在 `onDone`：弹窗要原地刷新，角色信息弹窗关掉就完事。
 *
 * @param onDone 转生成功后的回调（失败不调 —— 失败原因已由请求层 / GrowthService 弹过）
 */
export default function openRebirthConfirm(onDone?: () => void): void {
  const role = StorageManager.findOnlineRole();
  if (!role) return;
  const next = role.nextRebirth;
  if (!next) {
    GameUiHelper.createTip("rebirth_closed_tip");
    return;
  }
  if (role.level < next.levelNeed) {
    GameUiHelper.createTip("rebirth_level_tip", { gap: next.levelNeed - role.level, need: next.levelNeed });
    return;
  }
  // 只在客户端做**显示**用的预览：真正的扣减以接口回执为准（服务端还会夹到 1 级）
  const after = Math.max(1, role.level - next.levelNeed);
  const confirm = new ConfirmDialog({
    title: getText("rebirth_confirm_title"),
    message: getText("rebirth_confirm_message", {
      times: next.times,
      need: next.levelNeed,
      level: role.level,
      after,
      rate: next.attrRate,
      reborn: role.reborn,
      total: role.totalLevel,
    }),
    confirmText: getText("label_confirm_ok"),
    cancelText: getText("label_confirm_cancel"),
    onConfirm: () => {
      void GrowthService.rebirth().then((ok) => {
        if (ok) onDone?.();
      });
    },
    onCancel: () => {
      /* 取消 = 什么都没动，等级 / 经验 / 倍率保持原样 */
    },
  });
  // 确认框自身是全屏模态（盖住整个屏幕并独占输入）：挂在 UI 层顶层
  LayerManager.addDialogToUILayer(confirm);
}
