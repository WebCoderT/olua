import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { RolesService } from "../roles/roles.service";

/**
 * 自然回复结算（#1136 批次 1）
 *
 * ===========================================================================
 * 它是什么
 * ===========================================================================
 * 每秒醒一次，问 `RolesService.applyRegenTicks()` 把全体在线角色的自然回复
 * 结算落库（#1136 起血蓝回复归服务端，客户端那份已删）。
 * **血量变化不推 revision**（`updateDataKeepRevision`），但会推进 `updated_at` ——
 * 实时通道的 `roleUpdate` 轮询比较的是 `revision:updated_at`，所以本人一秒内就能
 * 看到血条下降，不需要新协议帧。
 *
 * 别人眼里的血条走 presence 在场表：客户端下一次 `pos` 帧带上新的 hp，
 * 广播时按变化发（`sentHp`）。
 *
 * #1713 起状态的「层数与周期」整块下线，这里的 DoT / HoT 那半条拍也一并删掉。
 *
 * ===========================================================================
 * 为什么住在实时模块（与 SoakPointService 同一理由）
 * ===========================================================================
 * 结算要「整个游戏只跑一份」：拆进程形态（`main.realtime.ts`）里只有实时进程装载
 * `RealtimeModule`；放 RolesModule 就得在两个进程里各跑一份，周期伤害翻倍。
 *
 * 承伤者只认在线角色（`accounts.online_role_id`）：离线的人没有每秒一拍的时间源，
 * 若按挂上的时刻补，会在他不在的时候被烧死 —— 那不是玩法，是数据事故。
 *
 * ===========================================================================
 * 出错怎么办
 * ===========================================================================
 * **一个人失败不影响这一拍的其他所有人**：`applyRegenTicks` 内部逐条 try 化了写库，
 * 这里再兜一层 —— 一秒后还有下一拍，漏掉一拍比整轮断掉轻得多。
 */
@Injectable()
export class StatusTickService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(StatusTickService.name);

  /** 心跳节拍（毫秒）：与泡点同一把尺子 */
  private static readonly BEAT_MS = 1000;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly roles: RolesService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.tick(), StatusTickService.BEAT_MS).unref();
    this.logger.log("自然回复结算已启动（每秒：全体在线角色）");
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private tick(): void {
    try {
      const regen = this.roles.applyRegenTicks();
      if (regen.length > 0) {
        const digits = regen.map((entry) => `${entry.roleId.slice(0, 6)}:${entry.hp}/${entry.mp}`).join(" ");
        this.logger.debug(`自然回复结算 ${regen.length} 人 —— ${digits}`);
      }
    } catch (error) {
      this.logger.warn(`自然回复结算失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
