import { _decorator, Button, Component, Graphics, Label, Node, Prefab, UITransform } from "cc";
import { buttonStyle, buttonTone, type ToneKey } from "../../../configs/layout/sizes";
import { T } from "../../../configs/layout/tokens";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 矢量底板按钮组件（#1422 组件库批次一，createPlateButton / createToneButton 的组件化）
 *
 * 骨架本体是 `ui/prefabs/lib/ToneButton.prefab`：root（本组件 + UITransform + cc.Button + Graphics）
 * + Label 子件。外观由 `tone` 档位决定（primary / normal / gold / danger / ghost，
 * 映射 configs/layout/sizes.buttonTone 的 token 配色），绘制与旧工厂一字不差：
 * 底色 + 上半亮带（模拟 180deg 渐变）+ 一圈 1px 边框（**四条填充代替 stroke**——
 * 1px 描边在实机整条不渲染，引擎坑）。`executeInEditMode` + 重画随尺寸：
 * 编辑器里改 prefab（档位 / 圆角 / 字号 / 文案占位）所见即运行时所得。
 *
 * 摆位、文案、点击回调归调用方（instantiate 后 setContentSize / setText / onTouch）；
 * 点击音与鼠标通道拦穿透在 start 接线（运行时行为，与 createPlateButton 同款）。
 * prefab 由 Game 场景的 `Game.toneButtonPrefab` 静态注入（DialogFrame 同款，不走 resources.load）。
 *
 * 推广路径：先在称号总览弹窗接入（#1422 验证场）；createToneButton 的其它调用点
 * （Login / RoleSelector / 五个弹窗）迁移完成后删除旧工厂（「换完就删」）。
 */
@ccclass("ToneButton")
@executeInEditMode
export default class ToneButton extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ToneButton.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ToneButton.prefab;
  }

  /** 色调档位（buttonTone 的键；编辑器里改这个字段即换整批外观） */
  @property
  public tone: ToneKey = "primary";
  /** 圆角半径 */
  @property
  public radius: number = buttonStyle.radius;
  /** 边框线宽（1px，四条填充画） */
  @property
  public borderWidth: number = buttonStyle.borderWidth;
  /** 字号 */
  @property
  public fontSize: number = T.fontSize.f14;
  /** 文字子件（`TextLabel.prefab` 实例根节点，Label 见下方 getter） */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 文字子件的 Label（#1676：文字统一走 `TextLabel` 实例，引用按节点给、Label 现取） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  /** 上次重画时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;
  /** 可用态（#1430）：false 时重画用 disabled 档配色，并同步关 cc.Button 的交互反馈 */
  private interactable = true;

  protected onLoad() {
    if (!this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.repaint();
  }

  protected start() {
    // 行为接线只在运行时（start 不进编辑器执行路径）：与 createPlateButton 同一套
    // 点击音（#685）+ 鼠标通道命中拦截；cc.Button 缩放反馈在 prefab 里
    SoundManager.bindClick(this.node);
    blockClickThrough(this.node);
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 写文案 */
  public setText(text: string) {
    if (this.label) this.label.string = text;
  }

  /**
   * 绑点击（#1578：prefab 里的按钮没有工厂替它登记鼠标通道，统一走这里）
   *
   * 两件事：`blockClickThrough` 补鼠标通道拦截（幂等 —— `start()` 里已经登记过一次，
   * 这里是**显式**再登记一次，让「这个节点是点击元素」写在调用点，静态审计也看得见），
   * 然后按项目惯例听 `TOUCH_END`（触屏与鼠标在 touch 通道上是同一套）。
   */
  public onTap(handler: () => void, target?: unknown): void {
    blockClickThrough(this.node);
    // disabled 态不触发回调（#1681）：`setInteractable(false)` 只改外观与 cc.Button 的
    // 交互反馈，挂在 TOUCH_END 上的监听照旧会响 —— 「灰色不可点」的按钮点下去仍然执行
    // 是最难查的一类 bug（看起来点了没反应，其实请求已经发出去了）
    this.node.on(
      Node.EventType.TOUCH_END,
      () => {
        if (this.interactable) handler.call(target);
      },
      target,
    );
  }

  /** 换色调档位（重画） */
  public setTone(tone: ToneKey) {
    this.tone = tone;
    this.repaint();
  }

  /** 切可用态（#1430：总览预览未解锁档）：重画走 disabled 档 + 关 cc.Button 交互反馈；当前态直接返回不重画 */
  public setInteractable(on: boolean) {
    if (this.interactable === on) return;
    this.interactable = on;
    const button = this.node.getComponent(Button);
    if (button) button.interactable = on;
    this.repaint();
  }

  public isInteractable(): boolean {
    return this.interactable;
  }

  /** 按当前档位与尺寸重画（底色 + 上半亮带 + 四条 1px 边），规则与 createPlateButton 一字不差 */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width: w, height: h } = transform.contentSize;
    if (w <= 0 || h <= 0) return;
    this.lastWidth = w;
    this.lastHeight = h;
    const graphics = this.node.getComponent(Graphics);
    if (!graphics) return;
    // 禁用态整体换 disabled 档（暗面板底 + 极弱边 + 禁用字），可用态按档位配色
    const tone = this.interactable ? buttonTone[this.tone] : buttonTone.disabled;
    const bw = this.borderWidth;
    const radius = this.radius;
    graphics.clear();
    // 底色 + 上半亮带（模拟 180deg 渐变）：内缩 bw，把一圈边框让出来
    if (tone.fill.a > 0) {
      graphics.fillColor = tone.fill;
      graphics.roundRect(-w / 2 + bw, -h / 2 + bw, w - bw * 2, h - bw * 2, radius);
      graphics.fill();
      if (tone.fillTopRatio > 0) {
        const bandH = (h - bw * 2) * tone.fillTopRatio;
        graphics.fillColor = tone.fillTop;
        graphics.roundRect(-w / 2 + bw, h / 2 - bw - bandH, w - bw * 2, bandH, radius);
        graphics.fill();
      }
    }
    // 边框：不能用 stroke —— 1px 描边在实机整条不渲染（引擎坑），用四条 1px 填充代替。
    // ghost 档没有底色，边框就是它全部的可见部分
    graphics.fillColor = tone.border;
    graphics.rect(-w / 2, h / 2 - bw, w, bw);
    graphics.rect(-w / 2, -h / 2, w, bw);
    graphics.rect(-w / 2, -h / 2 + bw, bw, h - bw * 2);
    graphics.rect(w / 2 - bw, -h / 2 + bw, bw, h - bw * 2);
    graphics.fill();
    if (this.label) this.label.color = tone.text;
  }
}

