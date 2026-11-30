import { instantiate, Node, Prefab, UITransform, Vec2 } from "cc";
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
  /** 由 Game 场景在 start 时注入（同其它 HUD 固定件口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    Joystick.prefab = prefab;
  }

  /** 手柄节点（拖动时由输入层摆位；初始停在底座正中间） */
  private handle: Node;

  constructor() {
    super("joystick");
    // 主体尺寸与位置是配置固定值，构造时一次设好（窗口变化不重排）；无 prefab 时零件自己拼
    const { size, position, handleSize } = joystickLayout;
    const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform);
    this.setPosition(position.x, position.y, 0);
    const view = Joystick.mount(this, transform);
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

  /** 挂 prefab（优先）；缺注入 / 缺件返回 null，由调用方退回旧拼装 */
  private static mount(host: Node, transform: UITransform): JoystickView | null {
    const prefab = Joystick.prefab;
    if (!prefab) {
      console.warn("[joystick] prefab 未注入：请确认 Game 场景的 joystickPrefab 字段已绑定");
      return null;
    }
    const instance = instantiate(prefab) as Node;
    const view = instance.getComponent(JoystickView);
    if (!view || !view.isComplete()) {
      console.warn("[joystick] prefab 缺 JoystickView 或零件未绑，退回代码绘制");
      instance.destroy();
      return null;
    }
    const prefabSize = instance.getComponent(UITransform)?.contentSize;
    if (prefabSize) transform.setContentSize(prefabSize);
    host.addChild(instance);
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
