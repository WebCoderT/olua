import { instantiate, Node, Size, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import HoverTipManager from "../../core/HoverTipManager";
import { nobleProgress, nobleTiers, statuses } from "../../../configs/game-config";
import type { NobleEffectRecord, NobleTierConfig, NobleTitleBrief } from "../../../types/noble";
import { nobleDiscountLabel } from "../../../types/noble";
import type { StatusBadge, StatusId } from "../../../types/status";
import { nobleDialogLayout, noblePrivilegeLayout } from "../../../configs/noble";
import { getText } from "../../../configs/texts";
import { T } from "../../../configs/tokens";
import { clearChildren } from "../../utils/node/NodeTree";
import { blockClickThrough } from "../../utils/input/UiHit";
import { trackUiPress } from "../../utils/input/Pointer";
import SoundManager from "../../core/SoundManager";
import { adoptNestedShell } from "./dialog-kit";
import NobleBody from "./NobleBody";

const layout = nobleDialogLayout;

/**
 * 贵族等级弹窗（#1951 设计稿 34）
 *
 * 纯展示三栏窗：左列全部档位（门槛 + 选中态），中栏徽记 + 档名 + 描述 + 充值进度，
 * 右栏四项特权（商城折扣 / 专属状态 / 专属称号 / 专属特效）+ 门槛 / 累计 kv + 规则说明，
 * 底部「前往商城」。额度 0（没到最低档）走空态文案。
 *
 * 数据来源分两层，别混：
 * - 档位 / 门槛 / 描述 / 折扣 / 称号卡 / 特效卡 = 快照 `nobleTiers`（运营在管理端配）；
 * - 当前档 / 进度 / 累计额度 = `nobleProgress(role.rechargeTotal)`（现算纯函数，服务端权威）；
 * - 「专属状态」卡从 `statusIds` 关联真实 `statuses` 快照取数（客户端零判定）。
 *
 * 静态件全在 `NobleDialog.prefab`（#1810 prefab-only）；档位行 / 徽记 / 特权图标按数据重建。
 * 缺 prefab 注入 / 引用不全时只告警不出窗（无手拼兜底，免得露空壳）。
 */
export default class NobleDialog {
  /** 当前预览的档位 id（点左列切换；缺省 = 玩家当前档，没档 = 第一档） */
  private selectedId: number | null = null;
  private listContent: Node | null = null;
  private view: NobleBody | null = null;
  /** 与 BottomBar 的商城入口共用同一条路（入口接线时注入） */
  private onGoMall: (() => void) | null = null;

  public setGoMallHandler(handler: () => void): void {
    this.onGoMall = handler;
  }

  /** 打开弹窗 */
  open() {
    const dialog = GameUiHelper.createDialog(layout.name, getText("noble_dialog_title"), new Vec2(), layout.size);
    this.view = this.mountPrefab(dialog);
    if (!this.view) {
      dialog.destroy();
      return;
    }
    const progress = nobleProgress(StorageManager.findOnlineRole()?.rechargeTotal ?? 0);
    // 缺省选中：玩家当前档，没档则第一档，仍没有就 null
    this.selectedId = progress.current?.id ?? nobleTiers[0]?.id ?? null;
    this.listContent = this.view.content;
    this.view.mallButton?.onTap(() => this.onGoMall?.(), this);
    adoptNestedShell(dialog);
    LayerManager.addDialogToUILayer(dialog);
    this.refresh();
  }

  /** 关弹窗时收悬停提示（挂在其他图层，父节点销毁带不走） */
  close() {
    HoverTipManager.hide();
  }

  private mountPrefab(dialog: Node): NobleBody | null {
    const prefab = NobleBody.getPrefab();
    if (!prefab) {
      console.warn("NobleDialog: nobleDialogPrefab 未注入（Game.nobleDialogPrefab），本次不出窗");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(NobleBody);
    if (!view || !view.isComplete()) {
      console.warn("NobleDialog: prefab @property 引用不全，本次不出窗");
      node.destroy();
      return null;
    }
    dialog.addChild(node);
    return view;
  }

  /** 整体刷新：左列表 / 中栏 / 右栏 / 空态全部重建 */
  private refresh() {
    const view = this.view;
    if (!view) return;
    const value = StorageManager.findOnlineRole()?.rechargeTotal ?? 0;
    const progress = nobleProgress(value);
    const selected = nobleTiers.find((t) => t.id === this.selectedId) ?? null;
    this.renderList(progress.current?.id ?? null, value);
    this.renderCenter(view, selected, progress.ratio);
    this.renderPrivileges(view, selected, value);
  }

  /** 左列档位卡片：全部档位，当前档高亮，未达门槛的灰化（仍可点开看特权） */
  private renderList(currentId: number | null, value: number) {
    if (!this.listContent) return;
    clearChildren(this.listContent);
    for (const tier of nobleTiers) {
      const reached = tier.threshold <= value;
      this.listContent.addChild(this.makeTierCard(tier, tier.id === this.selectedId, reached));
    }
  }

  /** 一枚档位卡片：胶囊底板 + 序号徽记 + 档名 + 门槛，点击切换预览 */
  private makeTierCard(tier: NobleTierConfig, selected: boolean, reached: boolean): Node {
    const cfg = noblePrivilegeLayout.card;
    const card = UiHelper.createNode(`noble_tier_${tier.id}`, new Vec2(), cfg.size);
    card.addChild(
      GameUiHelper.createGlassPlate(
        `noble_tier_plate_${tier.id}`,
        cfg.size,
        cfg.radius,
        selected ? cfg.borderSelected : cfg.border,
        selected ? cfg.fillSelected : cfg.fill,
      ),
    );
    card.addChild(
      UiHelper.createLabel(
        `noble_tier_badge_${tier.id}`,
        String(tier.id),
        selected ? cfg.badgeSelectedColor : reached ? cfg.badgeReachedColor : cfg.badgeLockedColor,
        cfg.badgeFontSize,
        new Vec2(-cfg.size.width / 2 + cfg.badgeX, cfg.badgeBadgeY),
        new Size(cfg.badgeSize, cfg.badgeSize),
      ),
    );
    card.addChild(
      UiHelper.createLabel(
        `noble_tier_name_${tier.id}`,
        tier.label,
        selected ? cfg.nameSelectedColor : reached ? cfg.nameColor : cfg.nameLockedColor,
        cfg.nameFontSize,
        new Vec2(cfg.nameX, cfg.nameY),
        new Size(cfg.nameWidth, cfg.nameHeight),
      ),
    );
    card.addChild(
      UiHelper.createLabel(
        `noble_tier_threshold_${tier.id}`,
        getText("noble_dialog_threshold", { value: tier.threshold }),
        cfg.thresholdColor,
        cfg.thresholdFontSize,
        new Vec2(cfg.thresholdX, cfg.thresholdY),
        new Size(cfg.thresholdWidth, cfg.thresholdHeight),
      ),
    );
    blockClickThrough(card);
    SoundManager.bindClick(card);
    card.on(Node.EventType.TOUCH_END, () => {
      if (this.selectedId === tier.id) return;
      this.selectedId = tier.id;
      this.refresh();
    }, this);
    return card;
  }

  /** 中栏：徽记 + 档名 + 描述 + 进度条 + 进度文案 */
  private renderCenter(view: NobleBody, tier: NobleTierConfig | null, ratio: number) {
    clearChildren(view.badgeSlot);
    view.badgeSlot.addChild(this.makeBadge(tier?.label ?? null));
    if (view.nameLabel) view.nameLabel.string = tier ? tier.label : getText("noble_dialog_empty_name");
    if (view.descLabel) {
      view.descLabel.string = tier
        ? getText("noble_dialog_desc", { label: tier.label, threshold: tier.threshold })
        : getText("noble_dialog_desc_empty", { threshold: nobleTiers[0]?.threshold ?? 0 });
    }
    if (view.progressLabel) view.progressLabel.string = this.progressText();
    view.progressView?.setProgress(ratio);
  }

  /** 中栏徽记：圆牌 + 「贵」字（空态淡化由 opacity 数据控制，不改尺寸） */
  private makeBadge(tierLabel: string | null): Node {
    const cfg = noblePrivilegeLayout.badge;
    const node = UiHelper.createNode("noble_badge", new Vec2(), cfg.size);
    node.addChild(GameUiHelper.createGlassPlate("noble_badge_plate", cfg.size, cfg.radius, cfg.border, cfg.fill));
    node.addChild(
      UiHelper.createLabel("noble_badge_glyph", getText("noble_dialog_badge"), cfg.glyphColor, cfg.glyphFontSize, new Vec2(), cfg.glyphSize),
    );
    if (tierLabel) {
      node.addChild(
        UiHelper.createLabel("noble_badge_tier", tierLabel, cfg.tierColor, cfg.tierFontSize, new Vec2(0, cfg.tierY), cfg.tierSize),
      );
    }
    return node;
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

  /** 右栏四项特权 + 门槛/累计 kv + 规则说明 */
  private renderPrivileges(view: NobleBody, tier: NobleTierConfig | null, value: number) {
    // 折扣展示由数字现算（#1957：数字唯一真相在库，「9 折」不再是第二份文案）
    if (view.discountLabel) {
      view.discountLabel.string = nobleDiscountLabel(tier?.discount ?? 0) || getText("noble_dialog_no_discount");
    }
    this.renderStatusCard(view, tier);
    this.renderTitleCard(view, view.titleSlot, tier?.title);
    this.renderEffectCard(view, view.effectSlot, tier?.effect);
    if (view.thresholdLabel) {
      view.thresholdLabel.string = `${tier ? tier.threshold : nobleTiers[0]?.threshold ?? 0} 元`;
    }
    if (view.rechargeLabel) view.rechargeLabel.string = `${value} 元`;
    if (view.hintLabel) view.hintLabel.string = tier ? getText("noble_dialog_hint") : getText("noble_dialog_hint_empty");
  }

  /** 专属状态：取该档第一个挂的真实 status，物品格 + 悬停详情 */
  private renderStatusCard(view: NobleBody, tier: NobleTierConfig | null) {
    clearChildren(view.statusSlot);
    const statusId = tier?.statusIds?.[0] as StatusId | undefined;
    const status = statusId ? statuses.get(statusId) : undefined;
    if (status && statusId) {
      const badge: StatusBadge = { id: statusId, label: status.label, icon: status.icon };
      const icon = GameUiHelper.createStatusIcon(badge);
      bindPrivilegeHover(icon, {
        title: status.label,
        icon: status.icon,
        rows: [getText("noble_dialog_status_tag"), `${getText("noble_dialog_status_effect")}：${status.description || "—"}`],
        description: getText("noble_dialog_status_tip"),
      });
      view.statusSlot.addChild(icon);
    } else {
      view.statusSlot.addChild(this.inactiveLabel("noble_status_inactive"));
    }
  }

  /**
   * 称号 / 特效展示卡（#1957 起由真实关联自动生成，管理端不再手配文案）
   *
   * 两张卡共用一个绘制骨架（圆牌 + 首字 glyph + 悬停详情），只是数据源与文案键不同：
   * 称号卡读 `titles.id` 的简介（名称 / 描述），特效卡读 `effects.id` 的记录（名称 / 资源）。
   * 没关联（或关联行被删）显示「未激活」，与 #1951 手配卡为空时的口径一致。
   */
  private renderTitleCard(view: NobleBody, slot: Node | null, title: NobleTitleBrief | null | undefined) {
    if (!slot) return;
    clearChildren(slot);
    if (!title || !title.label) {
      slot.addChild(this.inactiveLabel("noble_priv_inactive"));
      return;
    }
    slot.addChild(
      this.makePrivilegeIcon(title.label, {
        title: title.label,
        rows: [getText("noble_dialog_title_tag"), title.description || "—"],
        description: getText("noble_dialog_title_tip"),
      }),
    );
  }

  private renderEffectCard(view: NobleBody, slot: Node | null, effect: NobleEffectRecord | null | undefined) {
    if (!slot) return;
    clearChildren(slot);
    const name = effect?.name || effect?.resource;
    if (!effect || !name) {
      slot.addChild(this.inactiveLabel("noble_priv_inactive"));
      return;
    }
    slot.addChild(
      this.makePrivilegeIcon(name, {
        title: name,
        rows: [getText("noble_dialog_effect_tag"), effect.resource],
        description: getText("noble_dialog_effect_tip"),
      }),
    );
  }

  /** 特权卡图标（圆牌 + 名称首字 glyph + 悬停详情）；称号 / 特效两张卡共用 */
  private makePrivilegeIcon(name: string, hover: { title: string; rows: string[]; description?: string }): Node {
    const glyph = Array.from(name)[0] ?? "贵";
    const node = UiHelper.createNode("noble_priv_icon", new Vec2(), noblePrivilegeLayout.card.iconSize);
    node.addChild(
      GameUiHelper.createGlassPlate("noble_priv_plate", noblePrivilegeLayout.card.iconSize, noblePrivilegeLayout.card.radius),
    );
    node.addChild(
      UiHelper.createLabel("noble_priv_glyph", glyph, noblePrivilegeLayout.card.glyphColor, noblePrivilegeLayout.card.glyphFontSize, new Vec2(), noblePrivilegeLayout.card.glyphSize),
    );
    bindPrivilegeHover(node, hover);
    return node;
  }

  private inactiveLabel(name: string): Node {
    return UiHelper.createLabel(name, getText("noble_dialog_inactive"), T.text[4], noblePrivilegeLayout.card.fontSize, new Vec2(), noblePrivilegeLayout.card.labelSize);
  }
}

/** 给特权物品格绑定悬停详情（MOUSE_ENTER / LEAVE / NODE_DESTROYED 三件套） */
function bindPrivilegeHover(node: Node, data: { title: string; icon?: string; rows: string[]; description?: string }) {
  // 格子只注册悬停事件，这条链上没有别处记按压起点 —— 自己登记一次（同 StatusIconBar）
  trackUiPress(node);
  node.on(Node.EventType.MOUSE_ENTER, () => HoverTipManager.showCustom(data, node), node);
  node.on(Node.EventType.MOUSE_LEAVE, () => HoverTipManager.hide(), node);
  node.once(Node.EventType.NODE_DESTROYED, () => HoverTipManager.hide(), node);
}
