import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/** 一条公告要写的三段文字（标题 / 级别·时间窗 / 正文） */
export interface AnnouncementItemTexts {
  title: string;
  meta: string;
  body: string;
}

/**
 * 登录页公告提醒**本体**组件（#1578）
 *
 * 本体是 `ui/prefabs/dialogs/AnnouncementNoticeDialog.prefab`，由 `Login.announcementNoticePrefab`
 * 静态注入（这个弹窗只挂在登录场景，`Game` 不在场）。
 *
 * prefab 里能看到完整一张「公告」：遮罩 / 600×460 底板 / 眉题 / 标题 / 列表槽位 / 「知道了」。
 * **列表条目是模板**（`announcement_notice_item`，inactive）：标题 / 级别·时间窗 / 正文三段
 * 是可编辑的实体 Label，纵向 `cc.Layout` 按内容撑高 —— 运行时按公告条数克隆模板并写文案，
 * 条目数量与内容属于数据，不烘进 prefab（与 #1572 的世界地图城卡同一口径）。
 *
 * 滚动区（`Mask` + `ScrollView` + 内容容器）仍由 `UiHelper.createScrollView` 在运行时建进
 * `listSlot` —— 现有三个弹窗 prefab 都不含滚动区，且这层是纯机制、没有可调的视觉。
 */
/**
 * 三个「全屏遮罩 + 居中面板」弹窗的本体 prefab 契约（#1578）
 *
 * 这三个弹窗不走 `DialogFrame` —— 面板是它们自己画的，所以整块界面都在自己的 prefab 里
 * （`ui/prefabs/dialogs/{Confirm,Death,AnnouncementNotice}Dialog.prefab`）。
 * 组件对 prefab 里固定节点的引用**优先走 @property**（编辑器里看得见、改名会变红）；
 * 本契约是给「运行时按名字找子件」的那一处 + 单测断言用的单一真相：
 * · `AnnouncementNoticeBody` 按 `itemTitle` / `itemMeta` / `itemBody` 往条目模板里写文案；
 * · 单测（`test-overlay-dialog-prefabs`）按它断言结构，不手抄节点名。
 * prefab 改层级 / 重命名节点要同步这里。
 */
export const overlayDialogPrefabs = {
  confirm: {
    name: "ConfirmDialog",
    nodes: {
      mask: "confirm_mask",
      panel: "confirm_panel",
      title: "confirm_title",
      underline: "confirm_underline",
      close: "confirm_close_button",
      message: "confirm_message",
      ok: "confirm_ok_button",
      cancel: "confirm_cancel_button",
    },
  },
  death: {
    name: "DeathDialog",
    nodes: {
      mask: "death_mask",
      panel: "death_panel",
      base: "death_panel_base",
      band: "death_panel_band",
      border: "death_panel_border",
      title: "death_title",
      subtitle: "death_subtitle",
      reviveInPlace: "revive_in_place_button",
      reviveSafe: "revive_safe_button",
    },
  },
  notice: {
    name: "AnnouncementNoticeDialog",
    nodes: {
      mask: "announcement_notice_mask",
      panel: "announcement_notice_panel",
      title: "announcement_notice_title",
      list: "announcement_notice_list",
      item: "announcement_notice_item",
      itemTitle: "item_title",
      itemMeta: "item_meta",
      itemBody: "item_body",
      confirm: "announcement_notice_confirm_button",
    },
  },
};

@ccclass("AnnouncementNoticeBody")
export default class AnnouncementNoticeBody extends Component {
  /** 由调用场景在 start 时把 prefab 注入进来（DialogFrame / WorldMapBody 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AnnouncementNoticeBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AnnouncementNoticeBody.prefab;
  }

  /** 全屏遮罩（登录页背后是可输入的账号 / 密码框，遮罩要独占触摸） */
  @property({ type: Node })
  public mask: Node | null = null;
  /** 居中面板（600×460 矢量底板） */
  @property({ type: Node })
  public panel: Node | null = null;
  /** 左上角眉题 */
  @property({ type: Node })
  /** 面板标题「公告」 */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 列表槽位（576×350，运行时把滚动区挂进来） */
  @property({ type: Node })
  public listSlot: Node | null = null;
  /** 条目模板（inactive：标题 / 级别·时间窗 / 正文三段 Label + 纵向 Layout） */
  @property({ type: Node })
  public itemTemplate: Node | null = null;
  /** 「知道了」（中号常规档） */
  @property({ type: Node })
  public confirmButtonNode: Node | null = null;
  /** `confirmButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get confirmButton(): ToneButton | null {
    return this.confirmButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径） */
  public isComplete(): boolean {
    return !!(this.mask && this.panel && this.title && this.listSlot && this.itemTemplate && this.confirmButton);
  }

  /**
   * 克隆一条公告条目（模板留在 prefab 里不动，克隆体置 active 并改名便于排查）
   *
   * @param name 克隆体节点名（调用方按「第几条」给，报错时能从节点树直接定位）
   */
  public cloneItem(name: string): Node | null {
    if (!this.itemTemplate) return null;
    const item = instantiate(this.itemTemplate);
    item.name = name;
    item.active = true;
    // 模板在 prefab 里摆在列表示意位置（编辑器可见）；克隆体先归零，交给内容容器的
    // 纵向 Layout 排位 —— 否则首帧会停在模板那个坐标上闪一下
    item.setPosition(0, 0, 0);
    return item;
  }

  /** 往一条公告里写三段文案（节点名走 configs 契约，不在组件里写字面量） */
  public setItemTexts(item: Node, texts: AnnouncementItemTexts): void {
    const nodes = overlayDialogPrefabs.notice.nodes;
    this.setLabel(item, nodes.itemTitle, texts.title);
    this.setLabel(item, nodes.itemMeta, texts.meta);
    this.setLabel(item, nodes.itemBody, texts.body);
  }

  private setLabel(item: Node, childName: string, text: string): void {
    const label = item.getChildByName(childName)?.getComponent(Label);
    if (label) label.string = text;
  }
}
