import { _decorator, Component, instantiate, Label, Node, Prefab } from "cc";
import GlassPanel from "../common/GlassPanel";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import SoundManager from "../../core/SoundManager";
import { channelSelectDialogPrefab, channelSelectLayout } from "../../../configs/layout/dialogs/world";

const { ccclass, property } = _decorator;

/** 克隆出来的一行（线名 / 行底配色 / 「当前」角标 / 点击） */
export interface ChannelRowView {
  node: Node;
  /** 线名（玩家视角的「N 线」，文案由调用方拼好） */
  setName(text: string): void;
  /** 行底：当前线用金色高亮描边 */
  paint(current: boolean): void;
  /** 挂「当前」角标（只有所在线有） */
  addTag(text: string): void;
  onTap(handler: () => void): void;
}

/**
 * 选线弹窗**本体**组件（#1586 批 2c）
 *
 * 本体是 `ui/prefabs/dialogs/ChannelSelectDialog.prefab`，由 Game 场景的
 * `Game.channelSelectDialogPrefab` 静态注入。这个弹窗**没有外壳**（自己建全屏遮罩 + 面板），
 * 所以 prefab 是整块弹窗，没有 `editor_preview`。
 *
 * 线数来自配置快照（`maps.maxChannels`，#812），行数不定 —— 模板由数据驱动克隆。
 * 与选服弹窗的差别：行里只有线名与「当前」角标（线没有状态列）。
 */
@ccclass("ChannelSelectBody")
export default class ChannelSelectBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ChannelSelectBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ChannelSelectBody.prefab;
  }

  /** 标题（prefab 里是编辑器占位，运行时由 texts.ts 覆盖） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  /** `title` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get title(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }
  /** 说明行 */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 滚动视口（Mask + ScrollView；拦穿透在 onLoad 里接） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 内容容器（顶对齐、纵向 Layout） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 行模板（inactive） */
  @property({ type: Node })
  public rowTemplate: Node | null = null;
  /** 「当前」角标模板（inactive） */
  @property({ type: Node })
  public tagTemplate: Node | null = null;
  /** 取消按钮 */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get closeButton(): ToneButton | null {
    return this.closeButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // 滚动区点击不穿透到世界（弹窗下面是摇杆 / 技能钮 / 地图点击寻路）
    if (this.list) blockClickThrough(this.list);
    this.node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径） */
  public isComplete(): boolean {
    return !!(this.title && this.hint && this.list && this.content && this.rowTemplate && this.tagTemplate && this.closeButton);
  }

  /** 写标题与说明（文案的唯一真相在 texts.ts） */
  public setTexts(title: string, hint: string): void {
    if (this.title) this.title.string = title;
    if (this.hint) this.hint.string = hint;
  }

  /** 克隆一行（`channel` 只进节点名，便于调试时对上是哪条线） */
  public createRow(channel: number): ChannelRowView | null {
    const node = this.cloneTemplate(this.rowTemplate);
    if (!node) return null;
    const nodes = channelSelectDialogPrefab.nodes;
    const panel = node.getComponent(GlassPanel);
    const nameLabel = node.getChildByName(nodes.rowName)?.getComponent(Label) ?? null;
    if (!panel || !nameLabel) {
      node.destroy();
      return null;
    }
    node.name = `${channelSelectLayout.name}_row_${channel}`;
    const row = channelSelectLayout.row;
    return {
      node,
      setName: (text) => {
        nameLabel.string = text;
      },
      paint: (current) => {
        panel.fill = row.fill;
        panel.border = current ? row.currentBorder : row.border;
        panel.repaint();
      },
      addTag: (text) => {
        const tag = this.cloneTemplate(this.tagTemplate);
        if (!tag) return;
        const label = tag.getChildByName(nodes.tagLabel)?.getComponent(Label);
        if (label) label.string = text;
        tag.setPosition(row.tagX, 0, 0);
        node.addChild(tag);
      },
      onTap: (handler) => {
        // 整行是一个点击目标：弹窗下面是可点的游戏世界
        blockClickThrough(node);
        // 行不是 createButton 建的：点击音按项目口径自己贴（旧代码同一行）
        SoundManager.bindClick(node);
        node.on(Node.EventType.TOUCH_END, handler);
      },
    };
  }

  /** 克隆模板并置显形（模板本身 inactive，克隆体不会自动激活） */
  private cloneTemplate(template: Node | null): Node | null {
    if (!template) return null;
    const node = instantiate(template);
    node.active = true;
    node.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    return node;
  }
}
