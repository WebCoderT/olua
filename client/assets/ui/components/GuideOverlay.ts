import { Graphics, instantiate, Label, Node, Prefab, UITransform, Vec3 } from "cc";
import UiHelper from "../helpers/UiHelper";
import GameUiHelper from "../helpers/GameUiHelper";
import { guideConfig, guideOverlayStyle, guideStepCount } from "../../configs/guide";
import type { GuideSpot } from "../../types/guide";
import GuideStore from "../core/GuideStore";

/** 屏幕上的矩形（本层局部坐标，原点在屏幕中心） */
interface SpotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 新手引导的遮罩层（#402；#1943 起气泡骨架进 prefab）
 *
 * 一屏四块黑边挖出一个洞罩住当前步骤的目标，旁边挂一条气泡说「做什么」，
 * 气泡上常显「跳过引导」与「下一步」（最后一步变「完成」）。**整层不参与点击**
 * （只有这两个按钮是按钮）：引导绝不锁移动、不拦面板 —— 卡死即事故，
 * 玩家想自己乱点就先让他乱点。
 *
 * ## #1943：静态骨架在 `GuideOverlay.prefab`
 *
 * 气泡（底板 `GuideBubbleBg` 自绘 + 三枚 TextLabel + 三枚 ToneButton）与遮罩/描边的
 * Graphics 载体全部烘在 prefab（几何/配色/字号全来自 `configs/guide.ts`，生成器镜像），
 * 本类收养子件后**按节点名绑定**（名字契约 = `guideOverlayStyle.names`，改一处两处一起坏）。
 * 代码只留三类事：
 * 1. **数据**：`label.string`（步骤文案、进度；按钮文案全在 prefab，代码只切 active）；
 * 2. **动态绘制**：挖洞遮罩与高亮描边（洞位随步骤变化，rect/fill 指令运行时画）；
 * 3. **功能定位**：气泡跟随洞位、按钮贴气泡右缘（`setPosition` 是定位不是样式）。
 *
 * prefab 注入走组合根（`Game.start` 里 `setPrefab`），缺注入直接抛错（#1857 fail-fast 口径：
 * 静态骨架只有 prefab 一份来源，兜底手拼 = 第二份样式，必然漂移）。
 *
 * 目标位置**不写死在配置里**：HUD 是贴边重排的（HUD 位置见 hudLayout 各 position（固定值）），
 * 写死坐标换个窗口宽高比就错位。这里把「语义位」（`GUIDE_SPOT`）交给组合根注册的
 * `spotProvider` 换成真实节点；取不到就只显示气泡（不画洞、不报错）。
 */
export default class GuideOverlay extends Node {
  /** 语义位 → 真实节点（组合根在 HUD 建好之后注册） */
  private static spotProvider: ((spot: GuideSpot) => Node | null) | null = null;

  /** 静态骨架 prefab（组合根注入；唯一来源） */
  private static prefab: Prefab | null = null;

  /** 注册解析器（传 null 摘掉；组合根 onDestroy 时摘） */
  static setSpotProvider(provider: ((spot: GuideSpot) => Node | null) | null): void {
    this.spotProvider = provider;
  }

  /** 注入静态骨架 prefab（组合根 start 时调；传 null 摘除，随 onDestroy 对称） */
  static setPrefab(prefab: Prefab | null): void {
    this.prefab = prefab;
  }

  private mask: Graphics;
  private frame: Graphics;
  private bubble: Node;
  private titleLabel: Label;
  private descLabel: Label;
  private progressLabel: Label;
  private skipButton: Node;
  private nextButton: Node;
  private finishButton: Node;
  private unsubscribe: (() => void) | null = null;

  constructor() {
    super(guideOverlayStyle.names.overlay);
    if (!GuideOverlay.prefab) {
      throw new Error("[guide-overlay] prefab 未注入：Game.start 里 GuideOverlay.setPrefab(...) 缺失（#1857 fail-fast）");
    }
    const screen = UiHelper.getScreenSize();
    this.addComponent(UITransform).setContentSize(screen.width, screen.height);
    // 实例化静态骨架并收养子件到本节点（this 就是根，addToUILayer 契约不变；#1829 口径）
    const body = instantiate(GuideOverlay.prefab);
    const children = body.children.slice();
    for (const child of children) child.setParent(this);
    body.destroy();

    // 按节点名绑定（名字契约 = guideOverlayStyle.names；缺节点 fail-fast —— 静态骨架不全就是坏包）
    // Cocos 3.8.7 的 getChildByName 只查直接子节点；三枚 Label / 两枚按钮都在 guide_bubble 子树里，
    // 所以这里自己递归找名，避免「prefab 明明齐全却报缺节点」。
    const findNamed = (node: Node, name: string): Node | null => {
      if (node.name === name) return node;
      for (const child of node.children) {
        const found = findNamed(child, name);
        if (found) return found;
      }
      return null;
    };
    const required = (name: string): Node => {
      const found = findNamed(this, name);
      if (!found) throw new Error(`[guide-overlay] prefab 缺节点: ${name}`);
      return found;
    };
    const graphicsOf = (name: string): Graphics => {
      const g = required(name).getComponent(Graphics);
      if (!g) throw new Error(`[guide-overlay] prefab 节点缺 Graphics: ${name}`);
      return g;
    };
    const labelOf = (name: string): Label => {
      const l = required(name).getComponent(Label);
      if (!l) throw new Error(`[guide-overlay] prefab 节点缺 Label: ${name}`);
      return l;
    };
    this.mask = graphicsOf(guideOverlayStyle.names.mask);
    this.frame = graphicsOf(guideOverlayStyle.names.frame);
    this.bubble = required(guideOverlayStyle.names.bubble);
    this.titleLabel = labelOf(guideOverlayStyle.names.title);
    this.descLabel = labelOf(guideOverlayStyle.names.desc);
    this.progressLabel = labelOf(guideOverlayStyle.names.progress);
    this.skipButton = required(guideOverlayStyle.names.skip);
    this.nextButton = required(guideOverlayStyle.names.next);
    this.finishButton = required(guideOverlayStyle.names.finish);
    // 按钮接线（外观/文案在 prefab；这里只绑事件与切 active）
    this.skipButton.on(Node.EventType.TOUCH_END, () => this.onSkip(), this);
    this.nextButton.on(Node.EventType.TOUCH_END, () => this.onNext(), this);
    this.finishButton.on(Node.EventType.TOUCH_END, () => this.onNext(), this);
    this.active = false;
  }

  /** 打开（订阅进度变化） */
  open(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = GuideStore.onChange(() => this.render());
    this.active = true;
    this.render();
  }

  /** 关闭（退订；节点留着复用，不销毁） */
  close(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.active = false;
  }

  /** 重画遮罩与气泡（屏幕尺寸是常量，打开 / 换步骤时调） */
  refresh(): void {
    if (this.active) this.render();
  }

  /** 按当前步骤重绘；没有步骤可显示时自己关掉 */
  private render(): void {
    const step = GuideStore.currentStep();
    const progress = GuideStore.current();
    if (!step || !progress) {
      // 走完最后一步 → 飘一句「引导结束」；跳过的那句在按钮里发（两条路不一样）
      if (this.active && progress && progress.done) GameUiHelper.createTipText(guideConfig.texts.finished);
      this.close();
      return;
    }
    const screen = UiHelper.getScreenSize();
    const spot = GuideOverlay.spotProvider ? GuideOverlay.spotProvider(step.spot) : null;
    const hole = spot ? this.spotRect(spot) : null;
    this.drawMask(screen.width, screen.height, hole);
    this.drawFrame(hole);
    this.titleLabel.string = step.title;
    this.descLabel.string = step.desc;
    // 进度文案只在配置里写一处（`{index}` / `{total}` 两个占位）
    this.progressLabel.string = guideConfig.texts.progress.split("{index}").join(`${progress.step + 1}`).split("{total}").join(`${guideStepCount()}`);
    this.layoutBubble(screen.width, screen.height, hole);
    this.layoutButtons();
  }

  /**
   * 目标节点的屏幕矩形（转成本层局部坐标）
   *
   * 取两个对角点分别转换再算宽高，而不是「中心 + 世界宽高」—— 万一父层带缩放，
   * 后者算出来的宽高会偏，而这层是给贴边 HUD 挖的洞，偏一点就露出黑边。
   */
  private spotRect(spot: Node): SpotRect {
    const self = this.getComponent(UITransform);
    const target = spot.getComponent(UITransform);
    const pad = guideConfig.layout.spotPadding;
    if (!self || !target) return { x: 0, y: 0, width: 0, height: 0 };
    const box = target.getBoundingBoxToWorld();
    const topLeft = self.convertToNodeSpaceAR(Vec3.ZERO.clone().set(box.x, box.y + box.height, 0));
    const bottomRight = self.convertToNodeSpaceAR(Vec3.ZERO.clone().set(box.x + box.width, box.y, 0));
    return {
      x: (topLeft.x + bottomRight.x) / 2,
      y: (topLeft.y + bottomRight.y) / 2,
      width: Math.abs(bottomRight.x - topLeft.x) + pad * 2,
      height: Math.abs(topLeft.y - bottomRight.y) + pad * 2,
    };
  }

  /** 四块矩形拼遮罩；没有洞时整屏一块（目标还没创建出来就是这种情况）。fillColor 已烘在 prefab */
  private drawMask(screenWidth: number, screenHeight: number, hole: SpotRect | null): void {
    const g = this.mask;
    g.clear();
    const left = -screenWidth / 2;
    const bottom = -screenHeight / 2;
    const right = left + screenWidth;
    const top = bottom + screenHeight;
    if (!hole) {
      g.rect(left, bottom, screenWidth, screenHeight);
      g.fill();
      return;
    }
    const holeLeft = hole.x - hole.width / 2;
    const holeRight = hole.x + hole.width / 2;
    const holeBottom = hole.y - hole.height / 2;
    const holeTop = hole.y + hole.height / 2;
    // 上 / 下 / 左 / 右：四块拼起来只剩中间的洞
    g.rect(left, holeTop, screenWidth, top - holeTop);
    g.rect(left, bottom, screenWidth, holeBottom - bottom);
    g.rect(left, holeBottom, holeLeft - left, hole.height);
    g.rect(holeRight, holeBottom, right - holeRight, hole.height);
    g.fill();
  }

  /** 洞的金色描边（没有洞就不画）。lineWidth / strokeColor 已烘在 prefab */
  private drawFrame(hole: SpotRect | null): void {
    const g = this.frame;
    g.clear();
    if (!hole) return;
    g.rect(hole.x - hole.width / 2, hole.y - hole.height / 2, hole.width, hole.height);
    g.stroke();
  }

  /**
   * 气泡位置：洞在上半屏 → 气泡放洞下面；洞在下半屏 → 气泡放洞上面
   *
   * 四个边界都夹一下（`screenMargin` + 气泡自身尺寸），否则底部功能栏那几步的
   * 气泡会被屏幕切掉一半 —— 而底部功能栏恰好是最后三步的高亮目标。
   */
  private layoutBubble(screenWidth: number, screenHeight: number, hole: SpotRect | null): void {
    const layout = guideConfig.layout;
    const transform = this.bubble.getComponent(UITransform);
    const height = transform ? transform.height : 0;
    const width = transform ? transform.width : 0;
    const margin = layout.screenMargin;
    const limitY = screenHeight / 2 - margin - height / 2;
    const limitX = screenWidth / 2 - margin - width / 2;
    if (!hole) {
      this.bubble.setPosition(0, -limitY, 0);
      return;
    }
    const above = hole.y + hole.height / 2 + layout.bubbleGap + height / 2;
    const below = hole.y - hole.height / 2 - layout.bubbleGap - height / 2;
    const preferred = hole.y > 0 ? below : above;
    const y = Math.max(-limitY, Math.min(limitY, preferred));
    const x = Math.max(-limitX, Math.min(limitX, hole.x));
    this.bubble.setPosition(x, y, 0);
  }

  /**
   * 气泡底部那一行：跳过（左）+ 下一步（右），右对齐贴气泡右缘
   *
   * 按钮尺寸一律取各自的 `UITransform`，不在这里猜；进度文字在左下角，两者共处底部一行，
   * 水平方向互不重叠（守点在 test-guide-overlay-prefab 的排版区）。
   */
  private layoutButtons(): void {
    const layout = guideConfig.layout;
    const bubble = this.bubble.getComponent(UITransform);
    if (!bubble) return;
    const nextTransform = this.nextButton.getComponent(UITransform);
    const nextWidth = nextTransform ? nextTransform.width : 0;
    const nextHeight = nextTransform ? nextTransform.height : 0;
    const right = bubble.width / 2 - layout.bubblePadding;
    const y = -bubble.height / 2 + layout.bubblePadding + nextHeight / 2;
    const nextX = right - nextWidth / 2;
    this.nextButton.setPosition(nextX, y, 0);
    // 完成态按钮与下一步同位（两枚都是 prefab 静态件，靠 active 二选一）
    this.finishButton.setPosition(nextX, y, 0);
    const skipTransform = this.skipButton.getComponent(UITransform);
    const skipWidth = skipTransform ? skipTransform.width : 0;
    this.skipButton.setPosition(right - nextWidth - layout.buttonGap - skipWidth / 2, y, 0);
    this.paintNextButton();
  }

  /**
   * 下一步 / 完成两态切换：文案都烘在 GuideOverlay.prefab，代码只按步数切 active
   *
   * 走完那一步之后点它就该结束，写「下一步」会让人以为后面还有内容。
   */
  private paintNextButton(): void {
    const progress = GuideStore.current();
    if (!progress) return;
    const finished = progress.step >= guideStepCount() - 1;
    this.nextButton.active = !finished;
    this.finishButton.active = finished;
  }

  /** 点跳过：落存档 + 飘一句（跳过与走完是两条不同的路，提示分开） */
  private onSkip(): void {
    GuideStore.skip();
    GameUiHelper.createTipText(guideConfig.texts.skipped);
  }

  /** 点下一步：不看触发事件直接前进；走完那一步的飘字由 render 统一发 */
  private onNext(): void {
    GuideStore.next();
  }
}
