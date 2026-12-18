import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Label, Node, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import RoleUIManager from "../../core/RoleUIManager";
import StorageManager from "../../core/StorageManager";
import HoverTipManager from "../../core/HoverTipManager";
import { nobleProgress, nobleTiers, statuses, getTitleLevel } from "../../../configs/game-config";
import type { NobleTierConfig } from "../../../types/noble";
import { nobleDiscountLabel } from "../../../types/noble";
import type { StatusId } from "../../../types/status";
import { nobleDialogLayout } from "../../../configs/noble";
import { getText } from "../../../configs/texts";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { bindNestedShell } from "./dialog-kit";
import NobleBody from "./NobleBody";

const layout = nobleDialogLayout;

/**
 * 贵族等级弹窗（#1951 设计稿 34）
 *
 * 纯展示三栏窗：左列全部档位（门槛 + 选中态），中栏档名 + 描述 + 充值进度，
 * 右栏四项特权（商城折扣 / 专属状态 / 专属称号 / 专属特效）+ 门槛 / 累计 kv，
 * 底部「前往商城」。额度 0（没到最低档）走空态文案。
 *
 * 数据来源分两层，别混：
 * - 档位 / 门槛 / 描述 / 折扣 / 称号卡 / 特效卡 = 快照 `nobleTiers`（运营在管理端配）；
 * - 当前档 / 进度 / 累计额度 = `nobleProgress(role.rechargeTotal)`（现算纯函数，服务端权威）；
 * - 「专属状态」卡从 `statusIds` 关联真实 `statuses` 快照取数（客户端零判定）。
 *
 * 静态件全在 `NobleDialog.prefab`（#1810 prefab-only）；左列 6 行档位卡片 / 中栏文字 /
 * 右栏三张特权卡都在 prefab 里可见，运行时只改 Label.string 与两态 active。
 * 缺 prefab 注入 / 引用不全时只告警不出窗（无手拼兜底，免得露空壳）。
 */
export default class NobleDialog {
  /** 当前预览的档位 id（点左列切换；缺省 = 玩家当前档，没档 = 第一档） */
  private selectedId: number | null = null;
  private listContent: Node | null = null;
  /** 已经绑过点击的静态档位行（每次开窗都是新实例，不跨窗复用） */
  private boundRows = new WeakSet<Node>();
  private view: NobleBody | null = null;
  /** 当前打开的弹窗节点（订阅退订与重复打开收尾都认它） */
  private dialogNode: Node | null = null;
  /** 角色数据订阅的退订函数（弹窗打开期间有效，#1972） */
  private unobserve: (() => void) | null = null;
  /** 与 BottomBar 的商城入口共用同一条路（入口接线时注入） */
  private onGoMall: (() => void) | null = null;

  public setGoMallHandler(handler: () => void): void {
    this.onGoMall = handler;
  }

  /** 打开弹窗 */
  open() {
    // 上一份订阅先退订（重复点开 = 新开一份窗；旧窗由玩家手动关，不在这里代销）
    this.unobserve?.();
    this.unobserve = null;
    const dialog = GameUiHelper.createDialog(layout.name, getText("noble_dialog_title"), Vec2.ZERO.clone(), layout.size);
    this.dialogNode = dialog;
    this.view = this.mountPrefab(dialog);
    if (!this.view) {
      dialog.destroy();
      return;
    }
    // 实时刷新（#1972）：红包使用后 updateRoleData 是单一汇合点，挂上去进度/档位跟着变，
    // 不用「关掉重开」。回调按弹窗实例隔离：旧窗销毁不会退掉新窗的订阅。
    const unobserve = RoleUIManager.onRoleDataChange(() => {
      if (!isValid(dialog)) {
        unobserve();
        return;
      }
      this.refresh();
    });
    this.unobserve = unobserve;
    dialog.once(Node.EventType.NODE_DESTROYED, () => {
      if (this.unobserve === unobserve) this.unobserve = null;
      if (this.dialogNode === dialog) {
        this.dialogNode = null;
        this.view = null;
        this.listContent = null;
      }
    });
    const progress = nobleProgress(StorageManager.findOnlineRole()?.rechargeTotal ?? 0);
    // 缺省选中：玩家当前档，没档则第一档，仍没有就 null
    this.selectedId = progress.current?.id ?? nobleTiers[0]?.id ?? null;
    this.listContent = this.view.content;
    this.bindTierRows();
    this.view.mallButton?.onTap(() => this.onGoMall?.(), this);
    bindNestedShell(dialog, { name: layout.name, title: getText("noble_dialog_title"), size: layout.size });
    LayerManager.addDialogToUILayer(dialog);
    this.refresh();
  }

  /** 关弹窗时收悬停提示与订阅（挂在其他图层/外部销毁的都兜住） */
  close() {
    HoverTipManager.hide();
    this.unobserve?.();
    this.unobserve = null;
  }

  private mountPrefab(dialog: Node): NobleBody | null {
    const prefab = NobleBody.getPrefab();
    if (!prefab) {
      console.warn("NobleDialog: nobleDialogPrefab 未注入（Game.nobleDialogPrefab），本次不出窗");
      return null;
    }
    const node = mountPrefab(prefab);
    const view = node.getComponent(NobleBody);
    if (!view || !view.isComplete()) {
      console.warn("NobleDialog: prefab @property 引用不全，本次不出窗");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /** 整体刷新：左列表 / 中栏 / 右栏 / 空态全部更新（实时订阅也走这里，弹窗已关则跳过） */
  private refresh() {
    const view = this.view;
    if (!view || !isValid(this.dialogNode)) return;
    const value = StorageManager.findOnlineRole()?.rechargeTotal ?? 0;
    const progress = nobleProgress(value);
    const selected = nobleTiers.find((t) => t.id === this.selectedId) ?? null;
    this.renderList();
    this.renderCenter(view, selected, progress.ratio);
    this.renderPrivileges(view, selected, value);
  }

  /** 静态档位行只绑一次点击；刷新时不再 new Node / addChild */
  private bindTierRows() {
    const content = this.listContent;
    if (!content) return;
    for (let i = 0; i < 6; i += 1) {
      const row = content.getChildByName(`noble_tier_${i + 1}`);
      if (!row || this.boundRows.has(row)) continue;
      this.boundRows.add(row);
      blockClickThrough(row);
      SoundManager.bindClick(row);
      row.on(Node.EventType.TOUCH_END, () => {
        const tier = nobleTiers[i];
        if (!tier || this.selectedId === tier.id) return;
        this.selectedId = tier.id;
        this.refresh();
      }, this);
    }
  }

  /** 只改静态行的数据与选中态（底板是 prefab 里的两张静态实例） */
  private renderList() {
    if (!this.listContent) return;
    for (let i = 0; i < 6; i += 1) {
      const row = this.listContent.getChildByName(`noble_tier_${i + 1}`);
      if (!row) continue;
      const tier = nobleTiers[i];
      row.active = !!tier;
      if (!tier) continue;
      const selected = tier.id === this.selectedId;
      const normal = row.getChildByName(`noble_tier_plate_${i + 1}`);
      const active = row.getChildByName(`noble_tier_plate_selected_${i + 1}`);
      if (normal) normal.active = !selected;
      if (active) active.active = selected;
      this.setRowLabel(row, `noble_tier_badge_${i + 1}`, String(tier.id));
      this.setRowLabel(row, `noble_tier_name_${i + 1}`, tier.label);
      this.setRowLabel(row, `noble_tier_threshold_${i + 1}`, getText("noble_dialog_threshold", { value: tier.threshold }));
    }
  }

  private setRowLabel(row: Node, name: string, text: string) {
    const label = row.getChildByName(name)?.getComponent(Label);
    if (label) label.string = text;
  }

  /** 中栏：档名 + 描述 + 进度条 + 进度文案（文字与进度条都是 prefab 静态节点） */
  private renderCenter(view: NobleBody, tier: NobleTierConfig | null, ratio: number) {
    if (view.nameLabel) view.nameLabel.string = tier ? tier.label : getText("noble_dialog_empty_name");
    if (view.descLabel) {
      // 描述直接取后台档位配置，不再用 label / threshold 拼固定模板；
      // 没选中档位时仍走空态文案（此时没有后台档位描述可取）。
      view.descLabel.string = tier
        ? tier.description
        : getText("noble_dialog_desc_empty", { threshold: nobleTiers[0]?.threshold ?? 0 });
    }
    if (view.progressLabel) view.progressLabel.string = this.progressText();
    view.progressView?.setProgress(ratio);
  }

  /** 进度文案（复用 nobleProgress 的口径） */
  private progressText(): string {
    const value = StorageManager.findOnlineRole()?.rechargeTotal ?? 0;
    const progress = nobleProgress(value);
    if (progress.next) {
      return getText("noble_progress", { value: progress.value, remain: progress.remain, label: progress.next.label });
    }
    if (progress.current) return getText("noble_progress_max", { value: progress.value });
    return getText("noble_progress_none", { value: progress.value });
  }

  /** 右栏四项特权 + 门槛/累计 kv（三张卡都在 prefab，运行时只 apply） */
  private renderPrivileges(view: NobleBody, tier: NobleTierConfig | null, value: number) {
    // 折扣展示由数字现算（#1957：数字唯一真相在库，「9 折」不再是第二份文案）
    if (view.discountLabel) {
      view.discountLabel.string = nobleDiscountLabel(tier?.discount ?? 0) || getText("noble_dialog_no_discount");
    }
    this.renderStatusCard(view, tier);
    this.renderTitleCard(view, tier?.title);
    this.renderEffectCard(view, tier?.effect);
    if (view.thresholdLabel) {
      view.thresholdLabel.string = `${tier ? tier.threshold : nobleTiers[0]?.threshold ?? 0} 元`;
    }
    if (view.rechargeLabel) view.rechargeLabel.string = `${value} 元`;
  }

  /** 专属状态：取该档第一个挂的真实 status（服务端权威快照），卡片两态与悬停数据都来自它 */
  private renderStatusCard(view: NobleBody, tier: NobleTierConfig | null) {
    const statusId = tier?.statusIds?.[0] as StatusId | undefined;
    const status = statusId ? statuses.get(statusId) : undefined;
    view.statusCard?.apply({
      active: !!status,
      glyph: Array.from(status?.label ?? "")[0] ?? "贵",
      title: status?.label ?? "",
      description: status?.description ?? "",
      icon: status?.icon,
      hoverIcon: status?.icon,
      hoverRows: [
        getText("noble_dialog_status_tag"),
        `${getText("noble_dialog_status_effect")}：${status?.description || "—"}`,
      ],
      hoverDescription: getText("noble_dialog_status_tip"),
    });
  }

  /** 称号卡：名牌动画由卡片组件播在 prefab 的图标槽上，没关联就切未激活态 */
  private renderTitleCard(view: NobleBody, title: NobleTierConfig["title"]) {
    const name = title?.label ?? "";
    view.titleCard?.apply({
      active: !!name,
      glyph: Array.from(name)[0] ?? "贵",
      title: name,
      description: title?.description ?? "",
      animation: title?.animation,
      frameRate: title && name ? getTitleLevel(title.id)?.animationFrameRate ?? 0 : 0,
      hoverRows: [getText("noble_dialog_title_tag"), title?.description || "—"],
      hoverDescription: getText("noble_dialog_title_tip"),
    });
  }

  /** 特效卡：循环特效帧由卡片组件播在 prefab 的图标槽上，没关联就切未激活态 */
  private renderEffectCard(view: NobleBody, effect: NobleTierConfig["effect"]) {
    const name = effect?.name || effect?.resource || "";
    view.effectCard?.apply({
      active: !!effect && !!name,
      glyph: Array.from(name)[0] ?? "贵",
      title: name,
      description: effect?.resource ?? "",
      effect: effect?.resource,
      action: effect?.action,
      hoverRows: [getText("noble_dialog_effect_tag"), effect?.resource ?? ""],
      hoverDescription: getText("noble_dialog_effect_tip"),
    });
  }
}
