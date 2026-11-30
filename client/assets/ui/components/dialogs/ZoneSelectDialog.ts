import { EventTouch, Graphics, instantiate, Label, Layout, Node, ScrollView, UITransform, Vec2, isValid } from "cc";
import { ZoneApi } from "../../utils/net/Api";
import type { Zone } from "../../utils/net/ApiModels";
import { describeError } from "../../utils/net/ApiError";
import { zoneSelectLayout as layout } from "../../../configs/hudLayout";
import { getText } from "../../../configs/texts";
import GameUiHelper from "../../helpers/GameUiHelper";
import UiHelper from "../../helpers/UiHelper";
import ZoneStore from "../../core/ZoneStore";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { designResolution } from "../../utils/layout/ScreenLayout";
import { clearChildren } from "../../utils/node/NodeTree";
import { createRoundedPanel } from "./tab-kit";
import ZoneSelectBody, { type ZoneRowView } from "./ZoneSelectBody";

/**
 * 选服弹窗（全屏模态，#962 / #1009）
 *
 * ## 在哪打开、什么时候
 * **只在登录页**，点顶部那颗「区服：X（点击切换）」才开 —— 不自动弹（登录页一进来就弹窗
 * 会挡住账号输入，也会变成肌肉记忆）。单区服连入口都不给点：点了也是它。
 *
 * ## 为什么数据源是公共的 `GET /zones` 而不是 `/zones/mine`
 * 登录前**没有令牌**，`mine` 会 401。所以这里只能拿公共活区列表：区名 / 状态 / 推荐，
 * 没有「我在这区有几个角色」（那要鉴权）。角色数也不是选区的依据 —— 进哪个区由玩家自己定，
 * 进去以后再拉角色列表（见 Login.loadZones 与 Login.submit）。
 *
 * ## 选了之后不落服务端
 * 登录前没有令牌，**只写本机记录**（ZoneStore）。真正 `POST /zones/select` 在登录成功之后
 * （Login.submit → applyZone）：那时才有身份，服务端也才是权威。
 *
 * ## 进不去的区照样列出来
 * 维护中 / 已关闭的区**置灰但仍占一行**，点了给一句提示（不是静默无反应）。让它们从列表里
 * 消失，玩家会以为「我的区被删了」—— 这正是最该说清楚的时候。
 *
 * ## prefab（#1586 批 2c）
 * 界面本体来自 `ui/prefabs/dialogs/ZoneSelectDialog.prefab`（Login 场景注入）：遮罩 / 面板 /
 * 标题说明 / 滚动列表 / 取消键 / 行与角标两份模板。这里只剩「拉数据 → 按 zones 填行」。
 * prefab 未注入或引用不全时退回代码手拼（`createLegacy`），两条路径共用 `fillRows`
 * —— 差异只在「行怎么造」（`makeRow`）。
 */
export default class ZoneSelectDialog {
  /** 弹窗根（未打开时为 null） */
  private dialog: Node | null = null;
  /** 选好之后的回调（ZoneStore 已更新） */
  private onPicked: ((zone: Zone) => void) | null = null;

  /**
   * 打开
   *
   * @param host 挂载点。登录场景没有 UI 图层容器（从不调 LayerManager.initLayer），
   *   所以挂它自己的节点上 —— 与 AnnouncementNoticeDialog 同一个原因。
   * @param currentZoneId 当前选中的区（登录页已选好的那个）：它那行高亮并标「上次在」
   * @param onPicked 选好之后的回调（调用方刷新顶部区名）
   */
  async open(host: Node, currentZoneId: number | null, onPicked: (zone: Zone) => void): Promise<void> {
    // 已经开着就不重开（连点顶部那颗「区服」不该叠出两个弹窗）
    if (this.dialog && isValid(this.dialog)) return;
    let zones: Zone[];
    try {
      // 不走 silent：拉不到要让玩家知道（网络层统一飘字），静默会让人以为点坏了
      zones = await ZoneApi.list();
    } catch (error) {
      console.warn(`[ZoneSelect] 区服列表拉取失败：${describeError(error)}`);
      return;
    }
    // 拉取期间可能已经切走场景（登录成功进了选角），此时不再建节点
    if (!isValid(host)) return;
    this.onPicked = onPicked;
    this.dialog = this.create(zones, currentZoneId);
    host.addChild(this.dialog);
  }

  /** 关闭并销毁 */
  close() {
    if (this.dialog && isValid(this.dialog)) this.dialog.destroy();
    this.dialog = null;
    this.onPicked = null;
  }

  /** 建弹窗：prefab 优先，缺件退回手拼；输入独占两条路径共用 */
  private create(zones: Zone[], currentZoneId: number | null): Node {
    const dialog = this.createPrefab(zones, currentZoneId) ?? this.createLegacy(zones, currentZoneId);
    this.setupInputOwnership(dialog);
    return dialog;
  }

  /**
   * prefab 路径
   *
   * @returns 成功返回整块弹窗；prefab 未注入 / 引用不全时 `null`（调用方退回手拼）
   */
  private createPrefab(zones: Zone[], currentZoneId: number | null): Node | null {
    const prefab = ZoneSelectBody.getPrefab();
    if (!prefab) {
      console.warn("ZoneSelectDialog: zoneSelectDialogPrefab 未注入（Login.zoneSelectDialogPrefab），退回代码手拼（#1586）");
      return null;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(ZoneSelectBody);
    if (!view || !view.isComplete() || !view.content) {
      console.warn("ZoneSelectDialog: prefab @property 引用不全，退回代码手拼（#1586）");
      node.destroy();
      return null;
    }
    view.setTexts(getText("zone_select_title"), getText("zone_select_hint"));
    if (view.closeButton) {
      view.closeButton.setText(layout.closeButton.text);
      view.closeButton.onTap(() => this.close(), this);
    }
    this.fillRows(zones, currentZoneId, view.content, (zone) => view.createRow(zone.id));
    return node;
  }

  /**
   * 代码手拼路径（prefab 未注入时的兜底）：与改造前逐节点一致
   *
   * 行由 `createRowLegacy` 现造（`createRoundedPanel` 画底 + 两个 Label），
   * 行的生产接口与 prefab 路径相同（`ZoneRowView`）。
   */
  private createLegacy(zones: Zone[], currentZoneId: number | null): Node {
    const dialog = new Node(layout.name);
    // 全屏尺寸 = 设计分辨率（与确认框 / 公告提醒同一口径）：本作只有一个分辨率，遮罩正好盖满屏幕
    const screenSize = designResolution;
    dialog.addComponent(UITransform).setContentSize(screenSize.width, screenSize.height);
    // 遮罩：黑色半透明 + 兼作下层点击的拦截层
    const mask = new Node(`${layout.name}_mask`);
    const graphics = mask.addComponent(Graphics);
    graphics.fillColor = layout.maskColor;
    graphics.rect(-screenSize.width / 2, -screenSize.height / 2, screenSize.width, screenSize.height);
    graphics.fill();
    dialog.addChild(mask);
    // 居中面板
    const panel = GameUiHelper.createDialogPanel(layout.panel.name, layout.panel.size);
    // 眉题（全弹窗统一副标题口径，见 createEyebrow）
    panel.addChild(GameUiHelper.createEyebrow(`${layout.panel.name}_eyebrow`, layout.panel.size, layout.eyebrow));
    dialog.addChild(panel);
    const title = layout.titleLabel;
    panel.addChild(UiHelper.createLabel(title.name, getText("zone_select_title"), title.color, title.fontSize, title.position, title.size));
    const hint = layout.hint;
    panel.addChild(UiHelper.createLabel("zone_select_hint", getText("zone_select_hint"), hint.color, hint.fontSize, hint.position, hint.size));
    // 区列表（纵向滚动，每行固定高）
    const list = GameUiHelper.createScrollView(layout.list.name, layout.list.position, layout.list.size);
    const content = list.getComponent(ScrollView)?.content;
    if (content) {
      content.getComponent(Layout)!.spacingY = layout.row.gap;
      this.fillRows(zones, currentZoneId, content, (zone, playable, current) => this.createRowLegacy(zone, playable, current));
    }
    panel.addChild(list);
    // 取消：打开选服窗不等于必须换区（关掉就停在原来那个）
    const closeButton = GameUiHelper.createMiddleButton(layout.closeButton.name, layout.closeButton.text, layout.closeButton.position);
    closeButton.on(Node.EventType.TOUCH_END, () => this.close(), this);
    panel.addChild(closeButton);
    return dialog;
  }

  /**
   * 按 zones 把行填进内容容器（两条路径共用）
   *
   * @param content 纵向 Layout 的内容容器
   * @param makeRow 行的生产方（prefab 克隆 / 代码手拼）；状态由这里统一算好再传进去
   */
  private fillRows(
    zones: Zone[],
    currentZoneId: number | null,
    content: Node,
    makeRow: (zone: Zone, playable: boolean, current: boolean) => ZoneRowView | null,
  ): void {
    clearChildren(content);
    zones.forEach((zone) => {
      const current = zone.id === currentZoneId;
      const playable = zone.status === "open";
      const row = makeRow(zone, playable, current);
      if (!row) return;
      row.setName(zone.name, !playable);
      row.setMeta(this.metaText(zone));
      row.paint(playable, current);
      // 角标从右往左摆：先「上次在」再「推荐」（两个都有的区，「上次在」贴右）
      if (current) row.addTag(getText("zone_tag_current"));
      if (zone.recommended) row.addTag(getText("zone_tag_recommended"));
      row.onTap(() => this.pick(zone));
      content.addChild(row.node);
    });
  }

  /**
   * 一行一个区：区名（左）/ 状态（中）/ 角标（右）—— 代码手拼版
   *
   * 登录前拿不到角色数，中间那列只写状态（开放中 / 维护中 / 已关闭）——
   * 也是这一行里唯一会影响玩家决策的信息。
   */
  private createRowLegacy(zone: Zone, playable: boolean, current: boolean): ZoneRowView | null {
    const row = layout.row;
    const node = createRoundedPanel(
      `${layout.name}_row_${zone.id}`,
      row.size,
      playable ? row.fill : row.disabledFill,
      current ? row.currentBorder : row.border,
      row.radius,
    );
    const nameNode = UiHelper.createLabel(
      `${layout.name}_row_${zone.id}_name`,
      zone.name,
      playable ? row.nameColor : row.disabledNameColor,
      row.nameFontSize,
      new Vec2(row.nameX, 0),
      row.nameSize,
    );
    const metaNode = UiHelper.createLabel(
      `${layout.name}_row_${zone.id}_meta`,
      this.metaText(zone),
      row.metaColor,
      row.metaFontSize,
      new Vec2(row.metaX, 0),
      row.metaSize,
    );
    node.addChild(nameNode);
    node.addChild(metaNode);
    const nameLabel = nameNode.getComponent(Label) ?? null;
    const metaLabel = metaNode.getComponent(Label) ?? null;
    /** 已加了几枚角标（决定下一枚的 x） */
    let tagCount = 0;
    return {
      node,
      setName: (text, disabled) => {
        if (!nameLabel) return;
        nameLabel.string = text;
        nameLabel.color = disabled ? row.disabledNameColor : row.nameColor;
      },
      setMeta: (text) => {
        if (metaLabel) metaLabel.string = text;
      },
      // 手拼路径的底色在 createRoundedPanel 时就按状态画好了，这里不需要再动
      paint: () => {},
      addTag: (text) => {
        const tag = createRoundedPanel(
          `${layout.name}_row_${zone.id}_tag_${tagCount}`,
          row.tagSize,
          row.tagFill,
          row.tagBorder,
          row.tagSize.height / 2,
        );
        // 与 prefab 路径同一套摆位：第一枚贴 tagRightX，之后各往左挪「宽 + 间距」
        tag.setPosition(row.tagRightX - row.tagSize.width / 2 - tagCount * (row.tagSize.width + row.tagGap), 0, 0);
        tag.addChild(UiHelper.createLabel(`${tag.name}_label`, text, row.tagColor, row.tagFontSize, new Vec2(), row.tagSize));
        node.addChild(tag);
        tagCount += 1;
      },
      onTap: (handler) => {
        // 整行就是一个点击目标：鼠标通道要独占（否则一次点击会穿透到下面的账号输入框）
        blockClickThrough(node);
        // 点击音：行不是 createButton 建的，按登录页区服选择同一套口径自己贴一行
        SoundManager.bindClick(node);
        node.on(Node.EventType.TOUCH_END, handler);
      },
    };
  }

  /** 中间那列的文案：只写状态（登录前拿不到角色数） */
  private metaText(zone: Zone): string {
    if (zone.status === "open") return getText("zone_status_open");
    return getText(zone.status === "closed" ? "zone_status_closed" : "zone_status_maintenance");
  }

  /**
   * 选一个区
   *
   * 进不去的区先挡下来（本地判断，不浪费一次往返）；能进就**只写本机记录**并回调刷新区名。
   * 真正落到服务端是登录成功之后（Login.submit → applyZone 的 `POST /zones/select`）——
   * 登录前没有令牌，这里也不该假装切成功了。
   */
  private pick(zone: Zone): void {
    if (zone.status !== "open") {
      GameUiHelper.createTip(zone.status === "closed" ? "zone_closed_tip" : "zone_unavailable_tip");
      return;
    }
    ZoneStore.set(zone.id, zone.name);
    const onPicked = this.onPicked;
    this.close();
    GameUiHelper.createTip("zone_picked_tip", { zone: zone.name });
    onPicked?.(zone);
  }

  /**
   * 输入独占：触摸通道让遮罩/面板独占本次触摸，鼠标通道命中即中断
   *
   * 登录页背后是可点的账号输入框与按钮，按下若穿透过去会顺手聚焦某个输入框；
   * 鼠标通道交给 blockClickThrough（它登记的是 MOUSE_UP 的中断）。
   */
  private setupInputOwnership(dialog: Node) {
    blockClickThrough(dialog);
    dialog.on(Node.EventType.TOUCH_START, this.stopTouchBubble, this);
    dialog.on(Node.EventType.TOUCH_MOVE, this.stopTouchBubble, this);
    dialog.on(Node.EventType.TOUCH_END, this.stopTouchBubble, this);
    dialog.on(Node.EventType.TOUCH_CANCEL, this.stopTouchBubble, this);
  }

  /** 停住这次触摸的冒泡（不再传给下层的输入框与按钮） */
  private stopTouchBubble(event: EventTouch) {
    event.propagationStopped = true;
  }
}
