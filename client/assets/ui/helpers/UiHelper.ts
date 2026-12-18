/**
 * UI 基础工具（纯逻辑 / 资源加载，#2295 零豁免清理）
 *
 * #2295 起本文件只保留三类能力，全部不写任何 UI 样式：
 *  1. 动态资源加载（loadSprite）—— 换图是数据，节点与样式由 prefab 持有；
 *  2. 屏幕尺寸查询（getScreenSize）—— 只读设计分辨率；
 *  3. EditBox 编辑态显隐 / DOM 覆盖层处理（keepLabelVisibleWhileEditing / hideDomInputText）
 *     —— 只切 active / 改 DOM 输入层，不碰 Cocos 静态样式。
 *
 * 旧版创建节点的工厂（createNode / createGroupNode / createLabel / createInputBox 等）
 * 与纯几何 / 颜色工具（blendOver / fitCoverNode / getGlobalFont / setupEditBoxLabel）
 * 已全部删除：运行时节点一律走 prefab 模板实例化，几何 / 配色 / 文字烘进 prefab。
 * 新增 UI 一律走「prefab 实例化 + View 数据接口」，不在 TS 里画静态像素
 * （#1787 / #1810 / #2213 / #2291 / #2295 口径）。
 */
import { EditBox, Node, SpriteFrame, resources } from "cc";
import { designResolution } from "../utils/layout/ScreenLayout";

export default class UiHelper {
  /**
   * 加载 SpriteFrame 资源并回调，统一错误日志
   *
   * 动态资源加载（换图是数据），不创建节点、不写静态样式。
   */
  static loadSprite(src: string, onLoad: (frame: SpriteFrame) => void) {
    resources.load(src + "/spriteFrame", SpriteFrame, (err, loaded) => {
      if (err) {
        console.error(err.message);
        return;
      }
      if (!loaded) return;
      onLoad(loaded);
    });
  }

  /** 屏幕尺寸：单分辨率下就是设计分辨率（唯一来源见 ScreenLayout.designResolution） */
  static getScreenSize() {
    return designResolution;
  }

  /**
   * 编辑期间保持自绘 Label 常显（覆盖引擎 Web 端「隐藏 Label、改用 DOM input 显示文字」的默认行为）
   *
   * 引擎 Web 端 EditBox 在 beginEditing 时会隐藏 Label 并把文字画进一个绝对定位的 DOM `<input>`
   * 覆盖层。本项目 Game 场景是「UILayer 每帧跟着主角搬 + 相机跟随」的非常规结构，实测该覆盖层
   * 落位不可靠：打字看不见、中文输入法组词也不可见。
   *
   * 反着来：文字显示一律走自绘 Label —— 引擎每次输入都会同步 `string`；DOM input 退化为纯
   * 键盘/输入法载体，其文字设为透明、仅保留光标；组词期间引擎不上报内容，这里把 DOM 草稿
   * 同步进 Label 让组词预览可见（仅改显示层，不动 EditBox.string）。密码框不走这套。
   *
   * 只切 active / 绑事件，不创建节点、不写静态几何；Login 与 ChatInputView 在 prefab 的 EditBox 上
   * 显式接它（#1819），InputField.prefab 同理。
   */
  static keepLabelVisibleWhileEditing(node: Node, editBox: EditBox) {
    node.on(EditBox.EventType.EDITING_DID_BEGAN, () => {
      // 引擎的事件在隐藏 Label 之前发出，延一拍等引擎藏完再点亮，否则会被盖回去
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
   * 只改 DOM 输入层（浏览器），不碰 Cocos 静态样式；由 keepLabelVisibleWhileEditing 内部调用。
   * 引擎每次 beginEditing 都会按 Label 颜色重设 DOM 文字色，因此每个编辑会话都要重新藏一次。
   */
  static hideDomInputText(editBox: EditBox) {
    const domDocument: Document | undefined = (globalThis as { document?: Document }).document;
    if (!domDocument) return;
    const element = domDocument.activeElement as (HTMLInputElement & { dataset?: DOMStringMap }) | null;
    if (!element) return;
    const tag = element.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA") return;
    element.style.setProperty("color", "transparent");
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
}
