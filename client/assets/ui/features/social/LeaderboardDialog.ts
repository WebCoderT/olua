import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { Node, isValid } from "cc";
import LeaderboardStore, { LEADERBOARD_BOARD } from "../../core/LeaderboardStore";
import BaseDialog, { bindRootCloseButton } from "../shell/dialog-kit";

import LeaderboardFrame from "./LeaderboardFrame";
import RoleInShowView, { type RoleInShowSubject } from "../role/RoleInShowView";
import { SEX } from "../../../types/role";
import type { LeaderboardEntry } from "../../utils/net/ApiModels";

/**
 * 战力榜弹窗（#400；#1474 起 UI 全部 prefab 化，精简后只显示自己排名文字 + 前三名内观）
 *
 * ## 只保留战力榜
 * 本弹窗固定展示服务端战力榜（`LEADERBOARD_BOARD.COMBAT`）：自己的名次文字按 `me` 接口现算，
 * 前三名内观按榜单前三条的 `appearance` 显示 —— 与角色弹窗共用同一套 `RoleInShowView`。
 * 等级榜另做弹窗，不再塞进这里。
 *
 * ## 数据从哪来
 * `LeaderboardStore`（HTTP 拉的，不是帧）：打开时按战力榜拉一次 `page` + `me`，
 * 两份是同一份服务端快照（一分钟重算一次），避免「名次」和「前三名」对不上。
 *
 * ## UI 全在 prefab
 * 整窗本体 `LeaderboardFrame.prefab`（底板 / 标题 / 右上角 `DialogCloseButton` 均烘死，
 * `openStaticRoot` 直接以本体根为弹窗）；三枚 `in_show_slot` 与 `self` 文字节点由编辑器
 * 拖入 `LeaderboardFrame` 的 `@property`，TS 只写 string、切 active、播内观，不建任何静态件。
 */
/** 弹窗业务文案（整窗尺寸 / 标题 / 底板 / 关闭键全烘在 LeaderboardFrame.prefab） */
const layout = {
  texts: {
    /** 战力榜 · 你的排名 {rank}（{rank} 取服务端 me 接口返回） */
    selfRank: "战力榜 · 你的排名 {rank}",
    /** 没有名次（没有在线角色 / 还没上榜） */
    selfOut: "战力榜 · 你还没有名次",
  },
};

export default class LeaderboardDialog extends BaseDialog {
  /** 静态整窗骨架（自己排名文字与三枚内观槽位都在它身上） */
  private frame: LeaderboardFrame | null = null;
  /** LeaderboardStore 订阅（打开期间有效） */
  private unsubscribe: (() => void) | null = null;
  /** 前三名内观（与角色弹窗同一套 RoleInShowView，按名次顺序复用） */
  private topInShows: (RoleInShowView | null)[] = [null, null, null];

  /** 打开 / 关闭弹窗（重复点即关闭；本体即整窗，不再套 DialogFrame 壳） */
  open() {
    this.openStaticRoot(() => this.build());
  }

  /** 首次建窗：挂本体 prefab + 绑关闭键 + 拉战力榜，返回整窗根 */
  private build(): Node {
    const frame = this.mountBody();
    this.unsubscribe = LeaderboardStore.onChange(() => this.render());
    // 每次打开都重拉：榜是分钟级的，缓存旧快照会让玩家怀疑「我战力涨了怎么没动」
    LeaderboardStore.reload(LEADERBOARD_BOARD.COMBAT);
    this.render();
    return frame.node;
  }

  /** 关闭弹窗时退订（销毁与清引用在 BaseDialog.close） */
  protected onClose() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.topInShows = [null, null, null];
  }

  isOpen(): boolean {
    return !!this.dialog && isValid(this.dialog) && this.dialog.active;
  }

  //#region 整窗骨架

  /** 挂本体整窗 prefab 并接管关闭键（缺件 fail-fast） */
  private mountBody(): LeaderboardFrame {
    const prefab = LeaderboardFrame.getPrefab();
    if (!prefab) {
      throw new Error("LeaderboardFrame.prefab 未注入：请确认 Game 场景 Game 组件的 leaderboardFramePrefab 字段已绑定（#1474）");
    }
    const node = mountPrefab(prefab);
    const frame = node.getComponent(LeaderboardFrame);
    if (!frame || !frame.isComplete() || !frame.closeButton) {
      node.destroy();
      throw new Error("LeaderboardDialog: LeaderboardFrame.prefab @property 引用不全（请把根下 DialogCloseButton 与 self 文字节点分别拖入 closeButtonNode / selfLabelNode，并确认 top1~3InShowSlot 均已绑定）");
    }
    bindRootCloseButton(frame.closeButton, node);
    this.frame = frame;
    return frame;
  }

  //#endregion

  //#region 渲染

  private render() {
    const frame = this.frame;
    if (!frame || !isValid(frame.node)) return;
    const state = LeaderboardStore.state(LEADERBOARD_BOARD.COMBAT);
    const rank = state.self ? state.self.rank : 0;
    frame.setSelfText(rank > 0 ? layout.texts.selfRank.split("{rank}").join(`${rank}`) : layout.texts.selfOut);
    this.renderTopInShows(state.page ? state.page.list : []);
  }

  /**
   * 前三名内观：按名次顺序复用三个 `in_show_slot`，走角色弹窗同一套 RoleInShowView
   * （裸模 + 衣服 + 武器，几何取管理端内观对齐配置）。榜单不足三人时隐藏空槽，
   * 榜单重算后按新外观键刷新，指纹不变则不重建节点。
   */
  private renderTopInShows(entries: LeaderboardEntry[]) {
    const frame = this.frame;
    if (!frame || !isValid(frame.node)) return;
    const slots = frame.topInShowSlots;
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      const entry = entries[i];
      if (!entry) {
        slot.active = false;
        continue;
      }
      slot.active = true;
      const subject = this.inShowSubjectOf(entry);
      let view = this.topInShows[i];
      if (!view || !isValid(view)) {
        view = RoleInShowView.mountInto(slot, subject);
        this.topInShows[i] = view;
      } else {
        view.refresh(subject);
      }
    }
  }

  /** 服务端下发的公开外观键与角色名 → RoleInShowView 的最小数据源（与角色弹窗解析路径完全一致） */
  private inShowSubjectOf(entry: LeaderboardEntry): RoleInShowSubject {
    const ap = entry.appearance;
    const worn = (id: string) => (id ? { id } : null);
    return {
      name: entry.name ?? "",
      sex: ap && ap.sex === SEX.GRIL ? SEX.GRIL : SEX.BOY,
      equipments: {
        cloth: worn(ap?.cloth ?? ""),
        weapon: worn(ap?.weapon ?? ""),
      },
    };
  }

  //#endregion

  protected reset() {
    this.frame = null;
    this.topInShows = [null, null, null];
  }
}
