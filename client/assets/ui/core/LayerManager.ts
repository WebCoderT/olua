import { plainPoint3, engineVec3 } from "../utils/map/MapPointMath";
import { Camera, isValid, Node, screen, Vec2, Vec3 } from "cc";
import { isPointOnUi as uiHitTest, isPointOnWorldInteractive as worldInteractiveHitTest } from "../utils/input/UiHit";
import { DIALOG_CLOSE_EVENT } from "../utils/dialog/DialogEvents";


export enum Layer {
  MAP = 1 << 0,
  DROP = 1 << 1,
  GAME = 1 << 2,
  MONSTER = 1 << 3,
  EFFECT = 1 << 4,
  UI = 1 << 5,
  /**
   * 人物下方的特效（#1656）：地面圈 / 落点标记这类「压在人脚下」的东西
   *
   * 单开一层而不是给 EFFECT 加排序：扣血圈、突进落点必须画在**角色与怪物之下**，
   * 而这层又在掉落物之上（掉落物躺在地上，光圈盖住它才是对的）。层级顺序 =
   * 场景里的兄弟顺序（见 initLayer），不是 z 值。
   */
  EFFECT_UNDER = 1 << 6,
}

/**
 * 图层管理器
 * 负责场景内各渲染图层（地图层/掉落层/怪物层/游戏层/特效层/UI层）的初始化与元素挂载
 *
 * #2296 零豁免：七枚图层容器烘进 `Game.scene/Canvas`（生成器 `gen-game-layer-nodes.cjs`），
 * TS 只按名字取静态节点并设 layer 位掩码；缺件直接 fail-fast，不再运行时 `new Node`。
 */
export default class LayerManager {
  /** 相机（初始化后可用） */
  static camera: Camera | null = null;

  /** 已注册图层继承监听的节点（弱引用，节点销毁后自动回收） */
  private static layerWatchers = new WeakSet<Node>();

  /** 地图层（Game.scene 静态节点，initLayer 注入） */
  static MapLayer: Node = null!;
  /** 地图内动态实体排序层（MapLayer 的子节点，NPC / 主角 / 其他玩家 / 怪物混排） */
  static ActorSortLayer: Node = null!;
  /** 掉落层（怪物死亡掉落物） */
  static DropLayer: Node = null!;
  /** 游戏层 */
  static GameLayer: Node = null!;
  /** 怪物层 */
  static MonsterLayer: Node = null!;
  /** 特效层 */
  static EffectLayer: Node = null!;
  /** 人物下方的特效层（地面圈 / 落点标记；#1656） */
  static EffectUnderLayer: Node = null!;
  /** UI层 */
  static UILayer: Node = null!;

  /**
   * 循环元素下所有元素添加至指定图层
   * 同时为整棵子树注册「新增子节点自动继承图层」监听
   * （引擎新建节点的 layer 恒为 DEFAULT，不在相机 visibility 内，且不会随父节点继承，
   * 挂载图层之后再动态新建的子节点会渲染不出来，例如背包刷新、装备槽换装、属性列表重建）
   */
  static setNodeToLayer(node: Node, layer: Layer) {
    node["layer"] = layer;
    this.watchChildAdded(node, layer);
    node.children.forEach((child) => {
      this.setNodeToLayer(child, layer);
    });
  }

  /**
   * 为节点注册一次「新增子节点自动继承图层」监听（同一节点只注册一次）
   * 节点销毁时监听随之回收，不会残留
   *
   * 弹窗、列表项、飘字、怪物血条这些运行时才挂上来的节点都会经过，一处覆盖所有图层。
   * （字体不在这里管：#1907 起已烘进 TextLabel.prefab 的每个 Label，所见即所得）
   */
  private static watchChildAdded(node: Node, layer: Layer) {
    if (this.layerWatchers.has(node)) return;
    this.layerWatchers.add(node);
    node.on(Node.EventType.CHILD_ADDED, (child: Node) => {
      // 节点已被移出该图层时跳过，避免残留监听把子节点刷回旧图层
      if (!isValid(node) || node.layer !== layer) return;
      this.setNodeToLayer(child, layer);
    });
  }

  /**
   * 初始化所有图层
   * 图层容器是静态节点，上个场景销毁时会被连带销毁，因此这里必须重建，
   * 不能把已销毁的旧容器再挂到新场景（会触发 Node.walk 读取 null children 崩溃）
   */
  static initLayer(scene: Node, camera: Camera) {
    this.camera = camera;
    // 摄像机设置可视图层
    camera.visibility = Layer.UI | Layer.EFFECT | Layer.EFFECT_UNDER | Layer.MAP | Layer.DROP | Layer.GAME | Layer.MONSTER;
    // 重建全部图层容器（顺序 = 绘制顺序：地面圈那层必须排在掉落层之后、角色层之前）
    this.MapLayer = this.requireLayer(scene, "map_layer", Layer.MAP);
    this.ActorSortLayer = this.requireChildLayer(this.MapLayer, "actor_sort_layer", Layer.MAP);
    this.DropLayer = this.requireLayer(scene, "drop_layer", Layer.DROP);
    this.EffectUnderLayer = this.requireLayer(scene, "effect_under_layer", Layer.EFFECT_UNDER);
    this.GameLayer = this.requireLayer(scene, "game_layer", Layer.GAME);
    this.MonsterLayer = this.requireLayer(scene, "monster_layer", Layer.MONSTER);
    this.EffectLayer = this.requireLayer(scene, "effect_layer", Layer.EFFECT);
    this.UILayer = this.requireLayer(scene, "ui_layer", Layer.UI);
    // 六个世界层钉回世界原点：initLayer 的 scene 参数是 **Canvas**（Game 组件就挂在 Canvas 上），
    // 而引擎会把 Canvas 对齐到屏幕中心（1920×1080 下即世界 (960,540)）—— 层容器作为它的子节点，
    // 默认就坐在屏幕中心而不是世界原点。世界侧内容（主角/怪物/NPC/掉落/互见玩家）一律
    // setWorldPosition 按世界坐标落位，不受父偏移影响；唯独地图瓦片（GameMap）按本地 (0,0)
    // 挂进 MapLayer —— 层容器不归零，地图就整体偏差半个设计屏幕（锚点 (0,1) 的地基见 MapPointMath）。
    // 用 setWorldPosition 而不是写死 designResolution/2：可见区中心随窗口/适配策略变，运行时算才稳。
    // UILayer 不在此列：它的子节点按「屏幕中心为原点」的布局常量摆放，且每帧被 move() 跟着主角搬动。
    for (const layer of [this.MapLayer, this.DropLayer, this.EffectUnderLayer, this.GameLayer, this.MonsterLayer, this.EffectLayer]) {
      layer.setWorldPosition(0, 0, 0);
    }
    // 注意：UI 根**没有 UITransform**，绝不能在它上面注册任何鼠标事件——
    // 引擎的 pointer-event-dispatcher 整理鼠标监听节点列表时会读 `trans!.cameraPriority`（非空断言），
    // 没有 UITransform 的节点会让每次鼠标事件都抛「Cannot read properties of null (reading 'cameraPriority')」，
    // 整个预览的鼠标交互全废（详见 utils/input/Pointer.ensureMouseHitTestable 的说明）。
    // 「按压起点」因此改由各个在鼠标通道上有监听的界面元素自己登记（utils/input/Pointer.trackUiPress）。
  }

  /** 取 Game.scene 烘好的静态图层容器；缺件 fail-fast（不在运行时补建） */
  private static requireLayer(scene: Node, name: string, layer: Layer): Node {
    const node = scene.getChildByName(name);
    if (!node || !isValid(node)) {
      throw new Error(`[layer] Game.scene 缺静态图层 ${name}（请先跑 gen-game-layer-nodes.cjs）`);
    }
    // 容器自身与后续动态新增的子节点都对齐到该图层
    this.setNodeToLayer(node, layer);
    return node;
  }

  /** 取地图层下的静态子容器（ActorSortLayer 不随 clearMapLayer 销毁） */
  private static requireChildLayer(parent: Node, name: string, layer: Layer): Node {
    const node = parent.getChildByName(name);
    if (!node || !isValid(node)) {
      throw new Error(`[layer] Game.scene 的 ${parent.name} 缺子图层 ${name}`);
    }
    this.setNodeToLayer(node, layer);
    return node;
  }

  /** 清除地图层：保留排序容器，只清地图实体 */
  static clearMapLayer() {
    if (!isValid(this.MapLayer)) return;
    for (const child of this.MapLayer.children.slice()) {
      if (child === this.ActorSortLayer) continue;
      child.removeFromParent();
      child.destroy();
    }
    if (isValid(this.ActorSortLayer)) this.ActorSortLayer.removeAllChildren();
  }

  /** 添加元素至地图层（插在 ActorSortLayer 之前，保证地图底图不盖住实体） */
  static addToMapLayer(node: Node) {
    this.setNodeToLayer(node, Layer.MAP);
    this.MapLayer.addChild(node);
    // 地图 / 静态点位插在 ActorSortLayer 之前，避免底图盖住动态实体
    if (isValid(this.ActorSortLayer)) node.setSiblingIndex(this.ActorSortLayer.getSiblingIndex());
  }

  /** 添加动态实体至统一 Y 排序层 */
  static addToActorSortLayer(node: Node) {
    this.setNodeToLayer(node, Layer.MAP);
    this.ActorSortLayer.addChild(node);
  }

  /** 添加元素至游戏层 */
  static addToGameLayer(node: Node) {
    this.setNodeToLayer(node, Layer.GAME);
    this.GameLayer.addChild(node);
  }

  /** 清除掉落层 */
  static clearDropLayer() {
    if (isValid(this.DropLayer)) this.DropLayer.removeAllChildren();
  }

  /** 添加元素至掉落层 */
  static addToDropLayer(node: Node) {
    this.setNodeToLayer(node, Layer.DROP);
    this.DropLayer.addChild(node);
  }

  /** 清除怪物层 */
  static clearMonsterLayer() {
    if (isValid(this.MonsterLayer)) this.MonsterLayer.removeAllChildren();
  }

  /** 添加元素至怪物层 */
  static addToMonsterLayer(node: Node) {
    this.setNodeToLayer(node, Layer.MONSTER);
    this.MonsterLayer.addChild(node);
  }

  /** 添加元素至特效层 */
  static addToEffectLayer(node: Node) {
    this.setNodeToLayer(node, Layer.EFFECT);
    this.EffectLayer.addChild(node);
  }

  /** 添加元素至「人物下方」特效层（地面圈 / 落点标记；#1656） */
  static addToEffectUnderLayer(node: Node) {
    this.setNodeToLayer(node, Layer.EFFECT_UNDER);
    this.EffectUnderLayer.addChild(node);
  }

  /** 添加元素至UI层 */
  static addToUILayer(node: Node) {
    this.setNodeToLayer(node, Layer.UI);
    this.UILayer.addChild(node);
  }

  //#region 弹窗层级（点击置顶）

  /**
   * UI 层里的弹窗（按挂载顺序累计）
   *
   * 只有登记进这份清单的节点参与「点击置顶」（见 raiseDialog）—— 飘字提示、悬停物品详情、
   * 死亡遮罩这类**临时层/盖在最上的遮罩**不登记：它们在弹窗之后创建，本就该保持在上层。
   */
  private static dialogNodes: Node[] = [];

  /**
   * 把弹窗挂到 UI 层：比 addToUILayer 多一步登记（同屏多弹窗时点哪个哪个浮到其它弹窗之上，见 raiseDialog）
   * 顺手清掉已销毁的登记项，长时间挂机也不会让清单越积越长
   */
  static addDialogToUILayer(node: Node) {
    this.addToUILayer(node);
    // 关闭时只隐藏、不销毁的缓存弹窗（背包 / 角色 / 商城等 retainDialogOnClose）会被这里重新挂上；
    // 旧的隐藏登记项先清掉，否则 dialogNodes 会反复累积同一个节点（「保留」与「销毁」两条路都走这一入口）。
    this.dialogNodes = this.dialogNodes.filter((item) => isValid(item) && item.active && item !== node);
    this.dialogNodes.push(node);
    // 再次打开必须浮到其它弹窗之上：Cocos 的 addChild 对**已经挂在同一父节点下**的节点是
    // no-op（setParent 里 parent 相同直接 return），不会把隐藏期间被 A 盖住的 B 挪回顶层 ——
    // 快捷键 / 底栏按钮关掉 B 再打开时，B 就一直留在 A 后面。
    // 在登记完成后显式走一次弹窗间置顶；raiseDialog 只在 dialogNodes 之间排序，
    // 不会越过悬停详情 / 飘字 / 确认框这类不登记的临时浮层（见其说明）。
    this.raiseDialog(node);
  }

  /**
   * 把弹窗浮到其它弹窗之上（后绘制在上，改兄弟序号即可）
   *
   * 入参可以是弹窗自身，也可以是弹窗里的任意节点（沿祖先找到所属弹窗）—— 后者给那些
   * **把触摸收住、不让事件冒泡到弹窗根**的手势区域用（如背包网格，见 BagGridView.setupTouchOwnership）。
   *
   * 目标位置 = 当前**已登记弹窗**里最上层的那个所在位置，因此：
   * · 只在弹窗之间排序（不越过飘字提示/悬停详情这类临时层，它们仍盖在弹窗之上）；
   * · 已经在最上层时什么都不做（引擎按 index !== oldIndex 判断，这里提前返回省一次遍历）；
   * · 不在任何弹窗里（HUD、临时层）的节点即使被点到也保持原位。
   *
   * 模态遮挡不受影响：遮罩命中最上层时，事件只在**它自己这条祖先链**上冒泡，
   * 下面的弹窗是兄弟节点、不在冒泡链上（见 utils/input/UiHit / Pointer 的说明），
   * 所以确认框、死亡遮罩打开期间点遮罩不会把下层弹窗提上来。
   */
  static raiseDialog(node: Node) {
    const dialog = this.findDialog(node);
    if (!dialog) return;
    const parent = dialog.parent;
    if (!parent || !isValid(parent)) return;
    const index = dialog.getSiblingIndex();
    let topIndex = -1;
    for (const item of this.dialogNodes) {
      if (item === dialog || !isValid(item) || !item.active || item.parent !== parent) continue;
      topIndex = Math.max(topIndex, item.getSiblingIndex());
    }
    if (topIndex <= index) return;
    dialog["setSiblingIndex"](topIndex);
  }

  /**
   * 把「临时浮层」浮到 UI 层最上方（#2145）
   *
   * 物品详情这类**全局复用**的悬停浮层只在首次创建时 addToUILayer 一次，之后打开的
   * 弹窗（addDialogToUILayer）会排在它之后、把它盖住。浮层每次重新显示前调一次这里，
   * 把它挪到 UILayer 子节点末尾（后绘制在上）。
   *
   * 与 raiseDialog 的区别：那个只在**已登记弹窗之间**排序、不越过临时层；这个专门给
   * 悬停详情这类不登记的临时浮层用，无条件置顶到最上。只动兄弟序号，不动 layer /
   * watchChildAdded / dialogNodes 登记。
   */
  static bringOverlayToFront(node: Node) {
    if (!isValid(node) || !isValid(this.UILayer)) return;
    if (node.parent !== this.UILayer) return;
    const last = this.UILayer.children.length - 1;
    if (node.getSiblingIndex() !== last) node["setSiblingIndex"](last);
  }

  /** 取节点所在的弹窗：自身是弹窗就返回自身，否则沿祖先找最近的一个已登记弹窗，都没有返回 null */
  private static findDialog(node: Node): Node | null {
    let current: Node | null = node;
    while (current && isValid(current)) {
      if (this.dialogNodes.indexOf(current) !== -1) return current;
      current = current.parent;
    }
    return null;
  }

  //#endregion

  //#region ESC 关闭（#1408）

  /** 是否有还活着的已登记弹窗开着（ESC 快捷键据此让位：有弹窗时按键归「关窗」，见 BottomNavButton） */
  static hasOpenDialog(): boolean {
    return this.dialogNodes.some((item) => isValid(item) && item.active);
  }

  /**
   * 关掉当前最上层的已登记弹窗（ESC；没有开着弹窗时返回 false）
   *
   * 「最上层」与 raiseDialog 同一口径：已登记弹窗里兄弟序号最大的那个。关闭不是直接 destroy ——
   * 先在弹窗根上广播 DIALOG_CLOSE_EVENT，监听方（BaseDialog）先跑 onClose 钩子（退订/清定时器）。
   * 默认监听方接着自毁；缓存复用型弹窗（背包）只隐藏，这里看到仍 active 才兜底销毁。
   *
   * 刻意不进 ESC 范围的层（照旧走 addToUILayer，不在登记清单里）：ConfirmDialog 模态确认框
   * （要求明确选择，见其文件头）、死亡遮罩、悬停物品详情、飘字提示。
   */
  static closeTopDialog(): boolean {
    this.dialogNodes = this.dialogNodes.filter((item) => isValid(item) && item.active);
    let top: Node | null = null;
    let topIndex = -1;
    for (const item of this.dialogNodes) {
      const index = item.getSiblingIndex();
      if (index > topIndex) {
        topIndex = index;
        top = item;
      }
    }
    if (!top) return false;
    top.emit(DIALOG_CLOSE_EVENT);
    // 监听方可以选择只隐藏（缓存复用弹窗）；仍 active 才说明没人接管，这里兜底销毁。
    if (isValid(top) && top.active) top.destroy();
    return true;
  }

  //#endregion

  /** 地图与UI层跟随角色移动 */
  static move(position: Vec3) {
    // 场景切换过程中容器可能已销毁，校验后再使用
    if (isValid(this.UILayer)) this.UILayer.setWorldPosition(position);
    if (!this.camera || !isValid(this.camera.node)) return;
    const cameraPosition = this.camera.node.getWorldPosition();
    this.camera.node.setWorldPosition(position.x, position.y, cameraPosition.z);
  }

  /**
   * 屏幕坐标点是否落在 UI 层元素上
   * 用途：世界点击（选中怪物/拾取掉落物）据此忽略 UI 上的点击，避免点界面时打断角色正在进行的操作
   * 判定细节见 utils/input/UiHit
   * @param screenPoint 屏幕坐标点（EventMouse.getLocation()）
   */
  static isPointOnUi(screenPoint: Vec2): boolean {
    return uiHitTest(this.UILayer, screenPoint);
  }

  /**
   * 屏幕坐标点是否落在「世界侧可交互对象」上（NPC 这类：不在 UI 层，点一下有自己的反应）
   * 用途：· 按下这类对象属于交互（点开对话/传送），世界侧不接管成「按住走路」；
   *      · 点它也不改变世界侧的选中目标、不打断正在进行的战斗
   * 判定细节见 utils/input/UiHit（标记见 markWorldInteractive）
   * @param screenPoint 屏幕坐标点（EventMouse.getLocation()）
   */
  static isPointOnWorldInteractive(screenPoint: Vec2): boolean {
    return worldInteractiveHitTest(this.MapLayer, screenPoint);
  }

  /**
   * 世界坐标点是否落在当前相机可视范围内（左下角为原点的物理像素口径）
   *
   * 用途：选中目标离开视野后自动取消（与死亡/移除同级）。相机还没就绪时保守返回 true ——
   * 宁可晚一帧再判，也不能在刚进图、相机尚未跟随主角时把刚选中的怪物误清掉。
   *
   * 这里只判目标锚点是否出屏：怪物锚点在脚下，整体出屏之前不会被误清；
   * 与 worldToScreen / screen.windowSize 同为物理像素口径，不受窗口缩放影响。
   */
  static isWorldPointVisible(position: Vec3): boolean {
    const camera = this.camera;
    if (!camera || !isValid(camera.node)) return true;
    const screenPoint = camera.worldToScreen(engineVec3(plainPoint3(position.x, position.y, position.z)), engineVec3(plainPoint3()));
    const size = screen.windowSize;
    return screenPoint.x >= 0 && screenPoint.x <= size.width && screenPoint.y >= 0 && screenPoint.y <= size.height;
  }
}
