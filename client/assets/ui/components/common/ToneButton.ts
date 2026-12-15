import { _decorator, Button, Color, Component, Graphics, Label, Node, Prefab, Size, Sprite, UITransform, Vec2 } from "cc";
import { buttonStyle, buttonTone, type ToneKey } from "../../../configs/sizes";
import { T } from "../../../configs/tokens";
import UiHelper from "../../helpers/UiHelper";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/** 按钮底板需要的最小色板形状（`buttonTone` 的每一档都满足，自定义配色也能直接传） */
export interface PlateTone {
  fill: Color;
  fillTop: Color;
  border: Color;
  /** 亮带占高度的比例（0 = 不画亮带，ghost / disabled 档就是 0） */
  fillTopRatio: number;
}

/**
 * 画一块按钮底板：底色圆角块 + 上半亮带（模拟 180deg 渐变）+ 四条 1px 填充边
 *
 * **这是按钮外观的唯一实现**（#1697）。三处曾经各画一遍 —— 本组件的 `repaint()`、
 * 旧工厂 `createPlateButton()`、聊天框的 `paintTone()` —— 改圆角或亮带比例必须同时改三处，
 * 漏一处就是「弹窗里的按钮是圆角、登录页是直角」这种没人会发现的不一致。现在它们都调这里。
 *
 * 两条不能改的细节：
 * - **不能用 `stroke`**：1px 描边在实机整条不渲染（引擎坑），边框是四条 1px 填充；
 * - **`fill.a === 0` 整块跳过**（ghost 档没有底色，边框就是它全部的可见部分），
 *   `fillTopRatio === 0` 跳过亮带（disabled 档）。
 *
 * 画之前先 `clear()`：调用方（组件每帧比对尺寸、聊天框每次重绘）都不需要自己清。
 */
export function paintTonePlate(
  graphics: Graphics,
  size: Size,
  tone: PlateTone,
  radius: number = buttonStyle.radius,
  borderWidth: number = buttonStyle.borderWidth,
): void {
  const w = size.width;
  const h = size.height;
  if (w <= 0 || h <= 0) return;
  const bw = borderWidth;
  graphics.clear();
  // 底色 + 上半亮带：内缩 bw，把一圈边框让出来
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
  // 边框：四条 1px 填充（上 / 下 / 左 / 右），不用 stroke —— 见上方注释
  graphics.fillColor = tone.border;
  graphics.rect(-w / 2, h / 2 - bw, w, bw);
  graphics.rect(-w / 2, -h / 2, w, bw);
  graphics.rect(-w / 2, -h / 2 + bw, bw, h - bw * 2);
  graphics.rect(w / 2 - bw, -h / 2 + bw, bw, h - bw * 2);
  graphics.fill();
}

/**
 * 矢量底板按钮组件（#1422 组件库批次一，createPlateButton / createToneButton 的组件化）
 *
 * 骨架本体是 `ui/prefabs/lib/ToneButton.prefab`：root（本组件 + UITransform + cc.Button + Graphics）
 * + Label 子件。外观由 `tone` 档位决定（primary / normal / gold / danger / ghost，
 * 映射 configs/sizes.buttonTone 的 token 配色（#1909 迁入）），绘制与旧工厂一字不差：
 * 底色 + 上半亮带（模拟 180deg 渐变）+ 一圈 1px 边框（**四条填充代替 stroke**——
 * 1px 描边在实机整条不渲染，引擎坑）。`executeInEditMode` + 重画随尺寸：
 * 编辑器里改 prefab（档位 / 圆角 / 字号 / 文案占位）所见即运行时所得。
 *
 * **三种用法，一份定义**（#1689 / #1697）：
 * - 弹窗 prefab 里静态摆的按钮 = 这枚 prefab 的**嵌套实例**，调用方只传 props
 *   （`_name` / `_lpos` / `_contentSize` / `tone` / `fontSize` / `text`），不再照着画第二份；
 * - 运行时动态建的按钮（列表行里的按钮）= `ToneButton.getPrefab()` + instantiate，
 *   随后 `setText` / `setContentSize` / `onTap`；
 * - 场景里没有 `Game` 组件、拿不到 prefab 的（`Login` / `RoleSelector` / 各弹窗降级路径）
 *   = `ToneButton.create()`，节点 + 组件当场组装。
 * 三条路径的外观都走 `paintTonePlate()` 这一份绘制。
 *
 * 摆位、文案、点击回调归调用方；点击音与鼠标通道拦穿透在 start 接线（运行时行为）。
 * prefab 由 Game 场景的 `Game.toneButtonPrefab` 静态注入（DialogFrame 同款，不走 resources.load）。
 *
 * 为什么 `text` / `fontSize` 要自己写一遍到 Label 上：嵌套实例只能 override **本组件**的
 * 字段，碰不到实例内部的 Label 子件（那是第二层嵌套）。所以文案与字号必须收成 props
 * 由本组件在 `onLoad` 落到 Label —— 与 `ListRow` 的 `nameText` / `metaText` 同一套做法。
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

  /**
   * 运行时建一枚按钮（#1697）
   *
   * 与 `lib/ToneButton.prefab` 是**同一份外观**（都走 `paintTonePlate`），只是没有编辑器序列化：
   * 节点 + `cc.Button`（SCALE 反馈）+ 文字子件 + 本组件。给「场景里没有 `Game` 组件、
   * 拿不到 prefab 注入」的代码建界面用（`Login` / `RoleSelector` / 各弹窗的降级路径）。
   *
   * 点击音与鼠标通道拦穿透在 `start()` 接线，**这里不重复登记**（重复 = 点一次响两声）。
   * 本组件不依赖 prefab：静态 prefab 实例用 Sprite 图片底，纯代码建的没有图片底时
   * `onLoad` 才补 Graphics 画矢量底作为兜底。
   */
  public static create(opt: {
    name: string;
    text: string;
    size: Size;
    position?: Vec2;
    fontSize?: number;
    tone?: ToneKey;
  }): Node {
    const tone = opt.tone ?? "primary";
    const fontSize = opt.fontSize ?? T.fontSize.f14;
    const node = UiHelper.createNode(opt.name, opt.position ?? new Vec2(), opt.size);
    node.addComponent(Button).transition = Button.Transition.SCALE;
    // 文字子件先建好再挂组件：`onLoad` 的 `applyLabel` 要用 `labelNode`（挂载前赋值即可）
    const label = UiHelper.createLabel(`${opt.name}_label`, opt.text, buttonTone[tone].text, fontSize, new Vec2(), opt.size);
    node.addChild(label);
    const button = node.addComponent(ToneButton);
    button.tone = tone;
    button.fontSize = fontSize;
    button.text = opt.text;
    button.labelNode = label;
    return node;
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
  /** 文案（#1689：嵌套实例改不到内部的 Label，文案收成 props 由 `onLoad` 写下去） */
  @property
  public text: string = "";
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

  /**
   * 节点重新激活时重画（#2204）：Graphics 在原生 JSB 下 active=false→true 只换材质、不补几何，
   * 缓存复用弹窗（retainDialogOnClose）重开后底板/描边会整块消失。onLoad + 尺寸变化 update 都不覆盖
   * 这条路径，这里补一次幂等 repaint（clear + 重画，与首次同口径）。
   */
  protected onEnable() {
    this.repaint();
  }

  protected onLoad() {
    // Sprite 图片底是正式外观：有 Sprite 就绝不补 Graphics（同节点两个 UIRenderer 会互相盖）
    if (!this.node.getComponent(Sprite) && !this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.applyLabel();
    this.repaint();
  }

  /**
   * 把 `text` / `fontSize` 落到 Label 上（#1689）
   *
   * 嵌套实例只能 override **本组件**的字段 —— 内部的 `TextLabel` 子件是第二层嵌套，
   * 调用方碰不到它的 `_string` / `_fontSize`。所以弹窗只传 props，落笔在这里。
   * `lineHeight` 跟字号走：内联时代的按钮就是 `lineHeight = fontSize`（overflow NONE 单行）。
   */
  private applyLabel(): void {
    const label = this.label;
    if (!label) return;
    if (this.fontSize > 0) {
      label.fontSize = this.fontSize;
      label.lineHeight = this.fontSize;
    }
    if (this.text) label.string = this.text;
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

  /** 写文案（同时更新 `text`：运行时建的按钮与静态实例共用同一份来源） */
  public setText(text: string) {
    this.text = text;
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

  /** 按当前档位与尺寸重画（外观见 `paintTonePlate`，本组件只决定用哪一档） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width: w, height: h } = transform.contentSize;
    if (w <= 0 || h <= 0) return;
    this.lastWidth = w;
    this.lastHeight = h;
    // 禁用态整体换 disabled 档（暗面板底 + 极弱边 + 禁用字），可用态按档位配色
    const tone = this.interactable ? buttonTone[this.tone] : buttonTone.disabled;
    // 正式外观是 prefab 上的 Sprite 图片底：只同步文字色，不画矢量底
    if (this.node.getComponent(Sprite)) {
      if (this.label) this.label.color = tone.text;
      return;
    }
    const graphics = this.node.getComponent(Graphics);
    if (!graphics) return;
    paintTonePlate(graphics, transform.contentSize, tone, this.radius, this.borderWidth);
    if (this.label) this.label.color = tone.text;
  }
}

