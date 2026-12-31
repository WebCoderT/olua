import { _decorator, Canvas, Component, Label, Node, Prefab, director, isValid } from "cc";
import SceneManager from "./core/SceneManager";
import PreloadManager from "./core/PreloadManager";
import StorageManager from "./core/StorageManager";
import LoadingProgressView from "./features/base/LoadingProgressView";
import FloatingTextView from "./features/base/FloatingTextView";
import ConfirmDialog from "./features/shell/ConfirmDialog";
import ConfirmDialogBody from "./features/shell/ConfirmDialogBody";
import { inheritLayer } from "./helpers/parts/view-bindings";
import { getText } from "../configs/texts";
import { installNetwork, returnToLogin } from "./utils/net/NetworkSetup";
import { loadGameConfig } from "./utils/net/ConfigLoader";
import type { GameConfigLoadResult } from "./utils/net/ConfigLoader";
import { installSiblingSortGuard } from "./utils/node/SiblingSortGuard";

// 引擎坑兜底（#1184）：兄弟重排队列里残留已销毁节点会让 AFTER_UPDATE 抛异常、整页停在 Error 页。
// 必须在本场景第一帧之前装好，所以放在模块顶层而不是 start() 里（见 utils/node/SiblingSortGuard）
installSiblingSortGuard();

const { ccclass, property } = _decorator;

/** 【临时开关】true = 加载完不跳转，停在 Loading 场景 100%（调场景效果用；调完改回 false） */
const STAY_AFTER_LOADED = false;

/**
 * 过渡场景控制器（挂载于 Loading 场景的 loading_ui 树根）
 *
 * 视觉对齐 `design/olua-ui/screens/03-loading.html`：一屏只讲「进度」——
 * 中央大号百分比 + 阶段说明，底部一条最基础的进度条（静态底轨 + 随进度增长的矩形填充）。
 *
 * **界面全部在场景 / prefab 里**（#2142 用户第一硬规则：TS 只允许逻辑和数据，不许参与 UI 样式绘制）：
 * 背景 / 百分比 / 阶段文字 / 底部条烘进 `Loading.scene`；加载失败 / 异常的提示复用通用确认框
 * `ui/features/shell/ConfirmDialog.prefab`（`confirmDialogPrefab` 注入，不另烘专用失败面板）。
 * 本组件通过 `@property({type: Node})` 引用需要写数据的节点，运行时只做三件事：
 * ① 写动态文本（百分比 / 阶段名）；② 把进度交给 `LoadingProgressView.setProgress`（基础进度条填充）；
 * ③ 失败 / 异常时弹 `ConfirmDialog`（标题 + 明细，「确定」重试、「取消 / 关闭」返回登录）。
 * 随进度连续变化的绘制（填充条宽度）收在 `LoadingProgressView`，本文件不画任何 UI。
 *
 * 进度分配：**运营配置快照**（#604，只在进 Game 时拉）→ 目标场景资源 0~50%，进入 Game 前的
 * 游戏资源预加载 50~100%（游戏资源 = 地图信息 + 地图内 NPC/怪物帧动画 + 角色穿戴的帧动画，见 core/PreloadManager）
 *
 * ## 为什么运营配置在这里拉（#604）
 * 预加载要读**快照里的表**（怪物资源行给帧动画目录、NPC 给对话对象、时装给外观图集…）。
 * 以前快照在 `Game.start` 里才拉，而 Loading 的预载排在它之前 —— 那时这些表是空的，
 * 所以「进图前预载完怪物 / NPC 帧动画」实际只对地图与角色生效，其余进图后逐个异步补。
 * 提到这里之后：① 预载真正命中；② 配置是**硬依赖** —— 拉不到就停在 Loading，
 * 而不是进一个「背包空、技能点不出来」的游戏（客户端出厂表已随 #603 全部退场）。
 */
@ccclass("Loading")
export class Loading extends Component {
  /** 场景资源在总进度中的占比上限（其余部分留给游戏资源预加载） */
  private static readonly SCENE_PROGRESS_END = 50;

  /** 中央百分比数字（场景里的 TextLabel 实例，运行时只写 string） */
  @property({ type: Node })
  public percentLabelNode: Node | null = null;
  /** 阶段名（环下方）与明细行（再下一行） */
  @property({ type: Node })
  public phaseTitleNode: Node | null = null;
  @property({ type: Node })
  public phaseDetailNode: Node | null = null;
  /** 绘制载体所在节点（= loading_ui 树根）：只调 LoadingProgressView.setProgress */
  @property({ type: Node })
  public progressViewNode: Node | null = null;

  /**
   * 通用确认框本体 prefab（`ui/features/shell/ConfirmDialog.prefab`）：加载失败 / 异常时弹它
   * 提示原因并让玩家选「重试」或「返回登录」。start 时注入给 ConfirmDialogBody；未绑定直接抛错。
   */
  @property({ type: Prefab })
  public confirmDialogPrefab: Prefab | null = null;

  /**
   * 飘字 prefab（#2287）：加载场景也会 installNetwork，请求失败统一走 createErrorTipText；
   * Loading 场景没有 Game 组件，注入点只能在本组件。未绑定时飘字工厂 fail-fast。
   */
  @property({ type: Prefab })
  public floatingTextPrefab: Prefab | null = null;

  /** 已停在失败态（等玩家在确认框里选「重试」或「返回登录」） */
  private failed = false;
  /** 当前打开的错误提示确认框（同一时刻只留一个） */
  private failureDialog: Node | null = null;
  /** 当前进度（0~100，供失败后重试复位刻度用） */
  private ratio = 0;

  private get progressView(): LoadingProgressView | null {
    return this.progressViewNode?.getComponent(LoadingProgressView) ?? null;
  }

  /** 场景接线完整性：缺一件直接抛错，绝不退回运行时拼装（#2213） */
  private isComplete(): boolean {
    return !!(
      this.progressViewNode?.getComponent(LoadingProgressView) &&
      this.percentLabelNode?.getComponent(Label) &&
      this.phaseTitleNode?.getComponent(Label) &&
      this.phaseDetailNode?.getComponent(Label) &&
      this.confirmDialogPrefab
    );
  }

  start() {
    if (!this.isComplete()) {
      throw new Error("[loading] Loading @property 引用不全：Loading.scene 的进度视图 / 文本 / ConfirmDialog.prefab 接线缺失");
    }
    // 飘字 prefab（#2287）：本场景 installNetwork 的请求失败提示走 prefab + View
    FloatingTextView.setPrefab(this.floatingTextPrefab);
    // 错误提示确认框（通用件）：配置拉取失败 / 资源加载异常都弹它
    ConfirmDialogBody.setPrefab(this.confirmDialogPrefab);
    this.setProgress(0);
    this.load();
  }

  /** 预加载资源，全部完成后进入目标场景 */
  private async load() {
    const scene = SceneManager.pendingScene ?? "Login";
    const startedAt = Date.now();
    try {
      // 运营配置快照（#604）：进 Game 之前拉。失败就停在原地（下面 showConfigFailure），
      // 不构建游戏世界 —— 客户端没有出厂表可回落，带病进图只会看到「背包空、技能点不出来」
      if (scene === "Game") {
        installNetwork();
        this.setProgress(1, getText("progress_config"));
        const config = await loadGameConfig();
        if (!config.ok) {
          this.showConfigFailure(config);
          return;
        }
      }
      // 预加载目标场景资源（0~50）
      await this.timed(`目标场景 ${scene}`, startedAt, () =>
        this.preloadScene(scene, (ratio) => this.setProgress(ratio * Loading.SCENE_PROGRESS_END, getText("progress_stage_scene"))),
      );
      // 进入游戏场景前预加载游戏资源（50~100）：地图信息 → 地图内 NPC/怪物帧动画 → 角色穿戴的帧动画
      if (scene === "Game") {
        const role = StorageManager.findOnlineRole();
        // 地图资源路径由 mapSrcOf 读快照 src（#1401：出厂图按 id，派生图按来源 TMX 目录）；
        // 帧动画来源仍按地图 id / 快照点位（#672：NPC / 刷怪区从服务端快照取，不读 TMX）
        if (role) {
          await this.timed("游戏资源（地图/帧动画）", startedAt, () =>
            PreloadManager.preloadGame(role.onMap, role, (ratio, tip) =>
              this.setProgress(Loading.SCENE_PROGRESS_END + ratio * (100 - Loading.SCENE_PROGRESS_END), tip ?? getText("progress_frames_short")),
            ),
          );
        }
      }
      this.setProgress(100, getText("progress_world"));
      // 【临时】调 Loading 场景效果用：加载完停在 100% 不跳转（pendingScene 也不清，
      // 把上面 STAY_AFTER_LOADED 改回 false 后，下次进 Loading 仍按原目标场景走）
      if (STAY_AFTER_LOADED) {
        console.log(`[Loading] 临时不跳转（STAY_AFTER_LOADED）—— 场景 ${scene} 资源就绪，停在 Loading`);
        return;
      }
      SceneManager.pendingScene = null;
      director.loadScene(scene);
      console.log(`[Loading] 场景 ${scene} 加载总耗时 ${Date.now() - startedAt}ms`);
    } catch (error) {
      console.error("资源加载失败：", error);
      this.failed = true;
      this.setPhase(getText("progress_failed"), "");
      const detail = error instanceof Error ? error.message : String(error);
      this.showFailureDialog(detail || getText("progress_failed"));
    }
  }

  /**
   * 配置没拉下来（#604）：停在 Loading，弹确认框写明原因，等玩家选「重试」或「返回登录」
   *
   * 两类失败都停在原地：`network`（服务端没起 / 断网）与 `contract`（服务端漏发段）。
   * 区别只在明细文案 —— 前者「重试大概率就好」，后者要按 key 去服务端补段，
   * 所以明细用的是 `缺少「技能配置」（skills）：整段缺失` 这种能直接对代码的措辞。
   */
  private showConfigFailure(result: GameConfigLoadResult): void {
    this.failed = true;
    this.setPhase(getText("progress_config_failed"), "");
    console.error(`[Loading] ${result.reason === "contract" ? "配置契约不满足" : "配置拉取失败"}：${result.message ?? ""}`, result.problems ?? []);
    this.showFailureDialog(result.message ?? getText("progress_config_failed"));
  }

  /**
   * 弹加载失败确认框（ConfirmDialog.prefab）：标题 + 失败明细，「确定」= 重试，「取消 / 关闭」= 返回登录
   *
   * 复用通用确认框，不再维护 Loading 专用失败面板：遮罩 / 底板 / 文案 / 双按钮都在
   * `ConfirmDialog.prefab` 里，这里只给文案与两个回调；ConfirmDialog 自带的遮罩独占输入。
   * 同一时刻只留一个确认框（重试会先收掉旧的）。
   */
  private showFailureDialog(message: string): void {
    this.closeFailureDialog();
    const dialog = new ConfirmDialog({
      title: getText("progress_failed_title"),
      message: truncate(message, 200),
      confirmText: getText("progress_config_retry"),
      cancelText: getText("progress_back_login"),
      onConfirm: () => {
        this.failureDialog = null;
        this.retryIfFailed();
      },
      onCancel: () => {
        this.failureDialog = null;
        this.backToLogin();
      },
    });
    // Loading 场景没有 LayerManager 的 UI 图层容器（那是 Game 场景的），与飘字同一判据挂 Canvas
    const scene = director.getScene();
    if (!scene || !isValid(scene)) {
      dialog.destroy();
      return;
    }
    const host = scene.children.find((child) => !!child.getComponent(Canvas)) ?? scene;
    inheritLayer(dialog, host);
    host.addChild(dialog);
    this.failureDialog = dialog;
  }

  /** 收掉当前确认框（重试 / 返回登录前；ConfirmDialog 自己会先销毁再回调，幂等） */
  private closeFailureDialog(): void {
    if (this.failureDialog && isValid(this.failureDialog)) this.failureDialog.destroy();
    this.failureDialog = null;
  }

  /** 点「重试」= 从头再走一遍加载（配置是最前面那一步，会重拉快照） */
  private retryIfFailed(): void {
    if (!this.failed) return;
    this.failed = false;
    this.closeFailureDialog();
    this.setProgress(0);
    void this.load();
  }

  /** 点「取消 / 关闭」= 清会话回登录场景（与令牌失效 / 主动退出同一出口） */
  private backToLogin(): void {
    this.failed = false;
    this.closeFailureDialog();
    returnToLogin();
  }

  /** 记录阶段耗时（量化加载瓶颈，与 PreloadManager 的阶段耗时日志配套看） */
  private async timed<T>(name: string, startedAt: number, task: () => Promise<T>): Promise<T> {
    const begin = Date.now();
    const result = await task();
    console.log(`[Loading] ${name}加载耗时 ${Date.now() - begin}ms（自开始加载起 ${Date.now() - startedAt}ms）`);
    return result;
  }

  /** 更新进度（ratio 0~100）：基础进度条交给 view，本组件只写文本（严守 TS 不画 UI） */
  private setProgress(ratio: number, tip?: string) {
    this.ratio = Math.max(0, Math.min(100, ratio));
    const percent = Math.floor(this.ratio);
    this.progressView?.setProgress(this.ratio);
    const percentLabel = this.percentLabelNode?.getComponent(Label);
    if (percentLabel) percentLabel.string = String(percent);
    this.setPhase(tip ?? getText("progress_stage_scene"), getText("progress_loading", { percent }));
  }

  /** 阶段名 + 明细行（失败态复用同一处，明细留空） */
  private setPhase(title: string, detail: string) {
    const titleLabel = this.phaseTitleNode?.getComponent(Label);
    const detailLabel = this.phaseDetailNode?.getComponent(Label);
    if (titleLabel) titleLabel.string = title;
    if (detailLabel) detailLabel.string = detail;
  }

  /** 预加载场景资源 */
  private preloadScene(sceneName: string, onProgress: (ratio: number) => void) {
    return new Promise<void>((resolve, reject) => {
      director.preloadScene(
        sceneName,
        (completedCount: number, totalCount: number) => onProgress(totalCount ? completedCount / totalCount : 1),
        (error) => (error ? reject(error) : resolve()),
      );
    });
  }
}

/** 截断长文案（失败明细可能是十几段的问题清单，屏幕上只留开头，全文在控制台） */
function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…（完整清单见控制台）` : text;
}
