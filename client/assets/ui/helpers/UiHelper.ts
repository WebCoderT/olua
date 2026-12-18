import {
  assetManager,
  Color,
  EditBox,
  Font,
  Label,
  Node,
  resources,
  SpriteFrame,
  Size,
  UITransform,
  Vec2,
} from "cc";
import { uiTheme } from "../../configs/theme";
import { trackTextInput } from "../utils/input/TextInputState";
import { designResolution } from "../utils/layout/ScreenLayout";

/**
 * UI 基础工具（静态类）· #2291 基础工具收敛
 *
 * 全项目反证调用方后，本文件只保留两类能力：
 *  1. 动态 / 纯逻辑工具（不写静态像素）：loadSprite、getScreenSize、fitCoverNode、
 *     blendOver、keepLabelVisibleWhileEditing / hideDomInputText；
 *  2. 仍有真实调用方、尺寸来自运行时数据的节点树 / 输入工具：createNode、
 *     createGroupNode、createLabel、createInputBox（调用点与判据写在各方法注释里）。
 *
 * 无调用方的静态 UI 工厂（createSprite / createButton / createToggle / createFlex* /
 * createGrid / createProgressBar / createScrollView / paint* 等）已删除，静态几何统一烘进
 * prefab。新增 UI 一律走「prefab 实例化 + View 数据接口」，不在 TS 里画静态像素
 * （#1787 / #1810 / #2213 口径）。
 */
export default class UiHelper {
  //#region 公共基础（内部复用）

  /**
   * 创建带 UITransform 的基础节点，统一处理名称、位置与尺寸
   *
   * 保留判据（#2291）：唯一调用方 monster-parts 用它承载**运行时实体**（怪物身体 /
   * 动画节点 / Tiled 碰撞区），size 来自服务端快照或地图数据，不是静态样式。本方法只做
   * 节点树容器初始化；静态 UI 几何一律进 prefab，不再接受新的静态调用方。
   */
  static createNode(name: string, position: Vec2 = new Vec2(), size?: Size | Vec2) {
    const node = new Node();
    node.name = name;
    node.setPosition(position.x, position.y, 0);
    const uiTransform = node.addComponent(UITransform);
    if (size) uiTransform.setContentSize(size.x, size.y);
    return node;
  }

  /**
   * 创建纯分组节点（不带 UITransform，只做位置与层级组织）
   *
   * 保留判据（#2291）：只是 Node + setPosition，不写任何样式（无 UITransform / 颜色 / 字号），
   * 属「节点树操作」工具；用于 dialog-kit 的弹窗 body 容器与 monster-parts 碰撞调试分组。
   * 用途：承载那些"不希望被父节点 Layout 排列"的子元素——Layout 只排列带 UITransform 的子节点，
   * 纯分组节点因此不会被重排（如挂在 NPC 这类布局容器下的调试显示）
   * @param name 名称
   * @param position 位置，默认原点
   */
  static createGroupNode(name: string, position: Vec2 = new Vec2()) {
    const node = new Node();
    node.name = name;
    node.setPosition(position.x, position.y, 0);
    return node;
  }

  /**
   * 把带透明度的前景色压到不透明背景色上，返回不透明结果色。
   *
   * 保留判据（#2291）：纯颜色合成函数，不 addComponent / 不绘制，属「纯逻辑工具」。
   * 用途：1px 边框用「填两块」画时，半透明边线若直接落在面板最底层，会跟面板**外面**的背景
   * （世界地图那种亮底）混色 —— 稿里的边线是叠在面板底色上的，所以先合成到面板底色再画。
   */
  static blendOver(fg: Color, bg: Color): Color {
    const a = fg.a / 255;
    return new Color(
      Math.round(fg.r * a + bg.r * (1 - a)),
      Math.round(fg.g * a + bg.g * (1 - a)),
      Math.round(fg.b * a + bg.b * (1 - a)),
      255,
    );
  }

  /**
   * 加载 SpriteFrame 资源并回调，统一错误日志
   *
   * 保留判据（#2291）：动态资源加载（换图是数据），全项目 20+ 个 View 在用它填图标槽，
   * 不创建节点、不写静态样式。
   */
  static loadSprite(src: string, onLoad: (spriteFrame: SpriteFrame) => void) {
    resources.load(src + "/spriteFrame", SpriteFrame, (err, sprite) => {
      if (err) {
        console.error(err.message);
        return;
      }
      if (!sprite) return;
      onLoad(sprite);
    });
  }

  /** 屏幕尺寸：单分辨率下就是设计分辨率（唯一来源见 ScreenLayout.designResolution） */
  static getScreenSize() {
    return designResolution;
  }

  //#endregion

  //#region 节点与图片

  /**
   * 按素材尺寸把节点铺满整个屏幕（cover；本作只有一个分辨率，见 ScreenLayout）
   *
   * 保留判据（#2291）：动态定位工具 —— 缩放系数由**运行时加载到的素材像素**决定，
   * 不是静态几何；与 fit.ts 的 contain 口径互补，不改节点的静态样式。
   * @param node 目标节点（需带 UITransform）
   * @param textureSize 素材原始像素尺寸
   */
  static fitCoverNode(node: Node, textureSize: Size) {
    const transform = node.getComponent(UITransform);
    if (!transform || !textureSize.width || !textureSize.height) return;
    // 取两轴较大的缩放系数：短边刚好铺满，长边溢出屏外（由画布裁掉）—— 等比，永不变形
    const scale = Math.max(designResolution.width / textureSize.width, designResolution.height / textureSize.height);
    transform.setContentSize(textureSize.width * scale, textureSize.height * scale);
  }

  //#endregion

  //#region 文本与输入

  /**
   * 创建一个文本标签
   *
   * 保留判据（#2291）：唯一调用方 monster-parts 的**碰撞范围调试标注**
   * （debugConfig.colliderRange 默认关闭，不参与正常游戏画面）；字号 / 尺寸 / 颜色全部来自
   * debugConfig.rangeStyle 并由调用方传入，属数据驱动。常规 UI 文字一律走 TextLabel.prefab，
   * 不再接受新的静态调用方。
   * @param name 元素名称
   * @param text 文本内容
   * @param color 文字颜色
   * @param fontSize 字号
   * @param position 位置
   * @param size 尺寸
   * @param horizontalAlign 水平对齐（默认居中）
   * @param verticalAlign 垂直对齐（默认居中）
   */
  static createLabel(
    name: string,
    text: string,
    color: Color = Color.WHITE,
    fontSize: number = 24,
    position: Vec2 = new Vec2(),
    size: Size = new Size(),
    horizontalAlign?: Label["horizontalAlign"],
    verticalAlign?: Label["verticalAlign"],
  ) {
    const node = this.createNode(name, position, size);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = fontSize;
    label.lineHeight = size.y;
    label.overflow = Label.Overflow.CLAMP;
    label.horizontalAlign = horizontalAlign ?? Label.HorizontalAlign.CENTER;
    label.verticalAlign = verticalAlign ?? Label.VerticalAlign.CENTER;
    label.color = color;
    label.enableWrapText = false;
    const font = this.getGlobalFont();
    if (font) label.font = font;
    return node;
  }

  //#region 全局默认字体（#1907 静态烘入）

  /** global.ttf 的资源 uuid（与 TextLabel.prefab 烘进去的 _font 同一份） */
  private static readonly GLOBAL_FONT_UUID = "621fa594-849f-483b-b60c-702eb27c17e2";

  /**
   * 给「代码 new 出来的 Label」同步挂上 global 字体。
   *
   * #1679 起全项目文字统一走 TextLabel.prefab，字体已烘进每个 Label 的 `_font`，
   * 由引擎随 prefab 加载进 assetManager 缓存 —— **prefab 里的文字不需要本方法**。
   * 这里只服务上面保留的 createLabel（碰撞调试标注）：它运行时 addComponent(Label)，
   * 没有 prefab 可烘，创建时同步从缓存取一次字体即可。
   *
   * 绝不再遍历整树覆盖 prefab Label：旧版 applyDefaultFont 用异步 `resources.load`
   * 拿回 Font 再写 `label.font`，会把 prefab 里烘好的字体覆盖成系统字体 —— 正是
   * 原生包字体失效的根因。取不到字体时返回 null，调用方让 Label 保持系统字体即可。
   */
  static getGlobalFont(): Font | null {
    const font = assetManager.assets.get(this.GLOBAL_FONT_UUID) as Font | null;
    return font ?? null;
  }

  //#endregion

  /**
   * 创建一个输入框（EditBox 裸框）
   *
   * 保留判据（#2291）：唯一调用方 ReportDialogBody 受引擎 EditBox 的 Web DOM 覆盖层限制
   * —— prefab 内自建的 Label 会在 beginEditing 时被引擎隐藏（见 keepLabelVisibleWhileEditing
   * 的说明），举报弹窗只能运行时建这一个框；登录页 / 创角 / 社交 / 帮会等输入框已全部走
   * InputField.prefab。不接新调用方，新输入框一律用 InputField 基础件。
   * @param name 元素名称
   * @param placeholder 占位符文本
   * @param position 位置
   * @param size 尺寸
   * @param isPassword 是否密码输入
   * @param fontSize 文字与占位符字号（默认 24）
   */
  static createInputBox(name: string, placeholder: string, position: Vec2, size: Vec2, isPassword: boolean = false, fontSize: number = 24) {
    const node = this.createNode(name, position, size);
    const editBox = node.addComponent(EditBox);
    editBox.inputMode = EditBox.InputMode.SINGLE_LINE;
    // 登记编辑态（#2041）：输入框打字期间全局快捷键 / 技能一律让路，见 TextInputState
    trackTextInput(editBox);
    // 如果是密码输入框，则设置输入标志为密码模式
    if (isPassword) {
      editBox.inputFlag = EditBox.InputFlag.PASSWORD;
    } else {
      this.keepLabelVisibleWhileEditing(node, editBox);
    }
    editBox.textLabel.fontSize = fontSize;
    editBox.placeholderLabel.fontSize = fontSize;
    editBox.placeholderLabel.color = uiTheme.inputPlaceholderColor;
    editBox.placeholderLabel.string = placeholder;
    this.setupEditBoxLabel(editBox.textLabel, size);
    this.setupEditBoxLabel(editBox.placeholderLabel, size);
    return node;
  }

  /**
   * 编辑期间保持自绘 Label 常显（覆盖引擎 Web 端「隐藏 Label、改用 DOM input 显示文字」的默认行为）
   *
   * 引擎 Web 端 EditBox（edit-box-impl.ts）在 beginEditing 时会 `_hideLabels` 并把文字画进一个
   * 绝对定位的 DOM `<input>` 覆盖层（位置由 `_updateMatrix` 按节点世界矩阵算）。本项目 Game 场景是
   * 「UILayer 每帧跟着主角搬 + 相机跟随」的非常规结构，实测该覆盖层落位不可靠：打字看不见、
   * 中文输入法组词也不可见，按回车（失焦恢复 Label）文字才出现（2026-11-18 用户实测）。
   *
   * 反着来：文字显示一律走自绘 Label —— 引擎每次输入都会触发 `text-changed` 并同步 `string`，
   * 本就是实时的，我们只需在编辑期间把被引擎藏掉的 Label 重新点亮；DOM input 退化为纯键盘/输入法
   * 载体，其文字设为透明、仅保留光标，避免与 Label 叠出双份文字。输入法组词期间引擎不上报内容，
   * 这里额外把 DOM 草稿同步进 Label 让组词预览可见（仅改显示层，不动 EditBox.string，提交后引擎自己会同步）。
   * 密码框不走这套：登录页的掩码圆点依赖 DOM 显示。
   *
   * 保留判据（#2291）：纯事件监听 / active 切换，不创建节点、不写静态几何；Login 与
   * ChatInputView 在 prefab 的 EditBox 上显式接它（#1819），InputField.prefab 同理。
   */
  // Login.ts（#1819）也接这套（登录界面静态化后不再走 createInputBox 工厂，双保险由调用方显式接）
  static keepLabelVisibleWhileEditing(node: Node, editBox: EditBox) {
    node.on(EditBox.EventType.EDITING_DID_BEGAN, () => {
      // 引擎的事件在 _showDom（藏 Label）之前发出，延一拍等引擎藏完再点亮，否则会被盖回去
      setTimeout(() => {
        editBox.textLabel.node.active = editBox.string !== "";
        this.hideDomInputText(editBox);
      }, 0);
    });
    // 每次输入引擎都会先同步 string 再发事件，这里把 Label 点回来即可（组词期间引擎不同步，由 DOM 预览监听补）
    node.on(EditBox.EventType.TEXT_CHANGED, () => {
      editBox.textLabel.node.active = true;
    });
  }

  /** 已装过「组词预览」监听的 DOM input（同一元素只装一次，元素随 EditBox 销毁一起回收） */
  private static domPreviewAttached = new WeakSet<object>();

  /**
   * 把正在编辑的 DOM input 文字藏成透明（只留光标），并装上「组词预览」监听。
   * 保留判据（#2291）：只改 DOM 输入层（浏览器），不碰 Cocos 静态样式；由
   * keepLabelVisibleWhileEditing 内部调用。
   * 引擎每次 beginEditing 都会按 Label 颜色重设 DOM 文字色，因此每个编辑会话都要重新藏一次。
   */
  static hideDomInputText(editBox: EditBox) {
    const domDocument: Document | undefined = (globalThis as { document?: Document }).document;
    if (!domDocument) return;
    const element = domDocument.activeElement as (HTMLInputElement & { dataset?: DOMStringMap }) | null;
    if (!element) return;
    const tag = element.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA") return;
    element.style.color = "transparent";
    element.style.caretColor = editBox.textLabel.color.toCSS();
    if (!this.domPreviewAttached.has(element)) {
      this.domPreviewAttached.add(element);
      // 组词（composition）期间引擎锁输入不上报：把 DOM 草稿直接写进显示层 Label，
      // 预览内容只改 textLabel.string 不动 EditBox.string，选字提交后引擎会用正式文本覆盖
      element.addEventListener("input", () => {
        const draft = element.value;
        if (draft === editBox.string) return;
        editBox.textLabel.string = draft;
        editBox.textLabel.node.active = draft !== "";
      });
    }
  }

  /** 统一设置 EditBox 内部 Label 的对齐与锚点（仅供上面保留的 createInputBox 使用） */
  private static setupEditBoxLabel(label: Label, size: Vec2) {
    label.horizontalAlign = Label.HorizontalAlign.LEFT;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    label.overflow = Label.Overflow.CLAMP;
    label.getComponent(UITransform).setContentSize(size.x, size.y);
    label.getComponent(UITransform).setAnchorPoint(0, 1);
  }

  //#endregion
}
