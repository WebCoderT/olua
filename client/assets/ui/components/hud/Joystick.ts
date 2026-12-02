import { Node, UITransform, Vec2 } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import { joystickLayout, uiImages } from "../../../configs/hudLayout";
import JoystickView from "./JoystickView";

/**
 * 操作摇杆（左下角常驻 HUD）
 *
 * 自身只负责组装零件（底座底图 + 可拖动手柄）与定位，不含任何「手感」逻辑：
 * 拖动判定、手柄位移与走/跑解释都在 components/input/RoleJoystickInput，由组合根（ui/Game）
 * 把底座与手柄两个节点交给主角组件 —— 摇杆是**屏幕常驻 HUD**、坐标以屏幕中心为原点且贴屏幕左下角，
 * 不属于角色子树，所以不能像键盘/鼠标操控那样在主角组件里自建（那两个输入的宿主就是角色节点）。
 *
 * 版式只有一份在 `ui/prefabs/hud/Joystick.prefab`（#1632 批 3）：底座 / 手柄的尺寸与摆位在 prefab，
 * 两张图按 configs 的路径在 `JoystickView.onLoad` 里填帧。缺注入或缺件时退回旧的「构造函数现拼」路径。
 *
 * 尺寸/手柄尺寸见 configs/hudLayout.joystickLayout，图片来源见 uiImages。
 */
export default class Joystick extends Node {
  /** 手柄节点（拖动时由输入层摆位；初始停在底座正中间） */
  private handle: Node;

  constructor(joystickNode: Node) {
    super("joystick");
    // 主体尺寸与位置是配置固定值，构造时一次设好（窗口变化不重排）；prefab 实例在场景里
    // 缺省隐藏（#1829 起不再运行时 instantiate）—— 只有触屏设备才会走到这里把它点亮
    const { size, position, handleSize } = joystickLayout;
    const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform);
    this.setPosition(position.x, position.y, 0);
    const view = Joystick.mount(this, transform, joystickNode);
    if (view) {
      this.handle = view.handle!.node;
      return;
    }
    transform.setContentSize(size);
    this.addChild(GameUiHelper.createImage("joystick_bg", uiImages.joystickBackground, new Vec2(), size));
    // 手柄初始停在正中间（拖动位移由输入层写入；锚点在自身中心，位移即相对底座中心）
    // **必须挂上来**：只 new 不 setParent 的话手柄根本不渲染（#1632 批 3 顺手修）
    this.handle = GameUiHelper.createImage("joystick_handle", uiImages.joystickHandle, new Vec2(), handleSize);
    this.addChild(this.handle);
  }

  /** 挂场景里的 prefab 实例（优先）；缺注入 / 缺件返回 null，由调用方退回旧拼装 */
  private static mount(host: Node, transform: UITransform, joystickNode: Node): JoystickView | null {
    if (!joystickNode) {
      console.warn("[joystick] 场景节点未注入：请确认 Game 场景的 joystickNode 字段已绑定");
      return null;
    }
    const view = joystickNode.getComponent(JoystickView);
    if (!view || !view.isComplete()) {
      console.warn("[joystick] prefab 缺 JoystickView 或零件未绑，退回代码绘制");
      joystickNode.destroy();
      return null;
    }
    // 触屏设备才走到这里：把场景里缺省隐藏的实例点亮
    joystickNode.active = true;
    host.addChild(joystickNode);
    const prefabSize = joystickNode.getComponent(UITransform)?.contentSize;
    if (prefabSize) transform.setContentSize(prefabSize);
    return view;
  }

  /** 摇杆主体节点（触摸命中的范围，交给输入层当宿主） */
  get stickNode(): Node {
    return this;
  }

  /** 手柄节点（交给输入层摆位） */
  get handleNode(): Node {
    return this.handle;
  }
}
