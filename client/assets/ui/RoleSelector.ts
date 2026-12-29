import { _decorator, Button, Component, EventTouch, instantiate, isValid, Label, Node, Prefab, ScrollView, UIOpacity } from "cc";
import GameUiHelper from "./helpers/GameUiHelper";
import { occupations } from "../configs/role";
import StorageManager from "./core/StorageManager";
import SceneManager from "./core/SceneManager";
import SoundManager from "./core/SoundManager";
import { OECCUPATION, SEX } from "../types/role";
import { roleSelectorLayout } from "../configs/scenes";
import { TIPS } from "./helpers/parts/tip-fx";
import { getText } from "../configs/texts";
import { RoleApi } from "./utils/net/Api";
import type { RoleSummary } from "./utils/net/Api";
import ApiError, { describeError, ApiErrorKind } from "./utils/net/ApiError";
import { installNetwork, logoutToLogin, returnToLogin } from "./utils/net/NetworkSetup";
import { blockClickThrough } from "./utils/input/UiHit";
import FloatingTextView from "./features/base/FloatingTextView";
import { roleLevelText } from "./core/role-level-text";
import ConfirmDialogBody from "./features/shell/ConfirmDialogBody";
import ToneButton from "./features/base/ToneButton";
import RoleCard from "./features/card/RoleCard";
import RolePreviewView from "./features/role/RolePreviewView";
import CreateRoleDialog from "./features/role/CreateRoleDialog";
const { ccclass, property } = _decorator;

/** 角色卡节点名前缀（prefab 实例按角色改名，便于排查） */
const ROLE_CELL_PREFIX = "role_cell_";

/** 角色立绘（帧动画容器）节点名前缀：选中态切换要按 id 找回它 */
const ROLE_PREVIEW_PREFIX = "role_preview_";

/** 中间大立绘的节点名（选中角色时重建，按名字清理） */
const STAGE_CHAR_PREFIX = "role_stage_preview_";

/**
 * 选角场景（登录后的角色列表 + 创建角色弹窗）
 *
 * **静态界面在场景里，不在代码里**：底栏 / 中间舞台 / 右侧角色面板 / 滚动区网格 /
 * 空状态壳 / 选中角色信息弹窗 / 删除确认框全部烘进 `scenes/RoleSelector.scene`
 * （打开场景即所见即所得，几何 / 配色 / 文案全部由场景与 prefab 决定）。
 * 本组件用 `@property(Node)` 引用场景静态件，只做**接线与回填**（文案、显隐、事件），不拼装任何静态节点。
 *
 * 动态件均由 prefab 实例化（数据驱动 / 开关式内容；#2213 P0 压轴后不再运行时拼装）：
 * 角色卡（`RoleCard.prefab`）、中间立绘（帧动画，按选中角色重建）、创建角色弹窗
 * （`CreateRoleDialog.prefab`，点「创建」才 instantiate）。
 * 选中角色信息弹窗与删除确认框都是场景里静态放好的节点（默认隐藏），只切显隐并写文案，不 instantiate。
 *
 * 角色数据**以服务端为准**：进场景拉一次角色列表（概要），选角色时才拉完整数据写进本地缓存
 * （游戏内各处读角色是同步的，所以必须有一份本地完整数据，见 StorageManager.cacheRole）。
 * 协议见 ui/utils/net —— 本组件不写路径、不拼地址、不管令牌。
 */
@ccclass("RoleSelector")
export class RoleSelector extends Component {
  /**
   * 角色卡 prefab（`ui/features/card/RoleCard.prefab`，静态 UI 由编辑器维护）：
   * 壳、信息区文字与删除按钮全在 prefab，本组件按角色列表 `instantiate` 一份
   * 再调 RoleCard 的 setter 喂数据 —— 不再运行时拼装卡片。
   */
  @property({ type: Prefab })
  roleCardPrefab: Prefab | null = null;

  /**
   * 创建角色弹窗 prefab（`ui/features/role/CreateRoleDialog.prefab`，gen-role-selector-prefabs.cjs 生成）：
   * 面板 / 标题 / 分组小字 / 两行选项胶囊（两态烘死）/ 输入框 / 双按钮全在 prefab，
   * 点「创建角色」才 `instantiate` 一份，调 CreateRoleDialog.apply 接线 —— 不再运行时拼装。
   */
  @property({ type: Prefab })
  createRoleDialogPrefab: Prefab | null = null;

  /**
   * 角色立绘 prefab（`ui/features/role/RolePreview.prefab`）：站立 / 展示 / 脚下特效三态烘死，
   * 这里只实例化并调 RolePreviewView 的动画与选中态接口（#2276）。
   */
  @property({ type: Prefab })
  rolePreviewPrefab: Prefab | null = null;

  /**
   * 飘字 prefab（#2287）：选角页没有 Game 组件，createTip 的 prefab 注入点只能在本组件。
   * 未绑定时飘字工厂 fail-fast（不留手拼兜底）。
   */
  @property({ type: Prefab })
  floatingTextPrefab: Prefab | null = null;

  //#region 场景静态件引用（场景形态见 gen-role-selector-prefabs.cjs；生成器按字段名接线）

  /**
   * 删除角色用的全屏确认框（场景里静态放好的 `ConfirmDialog` 实例，缺省隐藏）：
   * 标题 / 正文 / 确定 / 取消 / 关闭键都在它的 `ConfirmDialogBody` 组件里，本组件只切显隐与写文案。
   */
  @property({ type: Node })
  confirmDialogNode: Node | null = null;
  /** 退出登录（ghost 档） */
  @property({ type: Node })
  logoutButtonNode: Node | null = null;
  /** 底部主行动按钮：进入游戏（主档） */
  @property({ type: Node })
  beginGameButtonNode: Node | null = null;
  /** 中间：立绘容器 */
  @property({ type: Node })
  stageCharNode: Node | null = null;

  /**
   * 选中角色信息弹窗（场景里的 `selected_role` 节点，缺省隐藏）：
   * 选中角色后回填下面三个字段并显示它；点弹窗右上角关闭键 = 取消选中。
   */
  @property({ type: Node })
  selectedRoleDialogNode: Node | null = null;
  /** 选中弹窗三行内容的值（对应「名称：/ 职业：/ 等级：」，只写 string） */
  @property({ type: Node })
  selectedRoleNameNode: Node | null = null;
  @property({ type: Node })
  selectedRoleClassNode: Node | null = null;
  @property({ type: Node })
  selectedRoleLevelNode: Node | null = null;
  /** 选中弹窗右上角关闭键（场景里的 `DialogCloseButton`，点击即取消选中） */
  @property({ type: Node })
  selectedRoleCloseButtonNode: Node | null = null;
  /** 右面板：管理按钮 / 滚动区 / 固定「创建角色」按钮 / 空状态壳 */
  @property({ type: Node })
  manageButtonNode: Node | null = null;
  @property({ type: Node })
  roleScrollViewNode: Node | null = null;
  @property({ type: Node })
  createRoleButtonNode: Node | null = null;
  @property({ type: Node })
  rosterEmptyNode: Node | null = null;

  //#endregion

  /** 选中弹窗三行内容的 Label 快捷取法（引用落点都是真节点，场景断言守着） */
  private get selectedRoleName(): Label | null { return this.selectedRoleNameNode?.getComponent(Label) ?? null; }
  private get selectedRoleClass(): Label | null { return this.selectedRoleClassNode?.getComponent(Label) ?? null; }
  private get selectedRoleLevel(): Label | null { return this.selectedRoleLevelNode?.getComponent(Label) ?? null; }

  /** 创建角色弹窗：prefab 实例化后的组件句柄（点「创建」才建，取消 / 建号成功即销毁） */
  private createView: CreateRoleDialog | null = null;
  private ownerRoleSelectedId: string | null = null;
  /** 角色卡：角色 id → prefab 实例（节点 + RoleCard 数据接口 + 卡内立绘；列表重建时整表换新） */
  private cards: Map<string, RoleCardEntry> = new Map<string, RoleCardEntry>();
  /** 角色滚动网格的内容容器（start 时从 ScrollView 组件取 —— 跨 prefab 的节点引用只能经组件交出） */
  private roleScrollContent: Node | null = null;
  /** 是否处于管理模式（「管理」按钮开关，开启后各角色卡中央出现删除按钮） */
  private manageMode = false;
  /** 当前删除确认框正在询问的角色 id（null = 确认框未开） */
  private pendingDeleteRoleId: string | null = null;
  /** 服务端返回的角色列表（本场景的展示来源；本地角色缓存只在进游戏时才写） */
  private roleSummaries: RoleSummary[] = [];
  /** 是否有请求在途（创建 / 进游戏），避免连点重复提交 */
  private busy = false;

  start() {
    // 飘字 prefab（#2287）：本场景自己注入，createTip 走 prefab + View
    FloatingTextView.setPrefab(this.floatingTextPrefab);
    // 全局接线（幂等）：令牌失效回登录场景、请求失败统一飘字
    installNetwork();
    this.bindStaticView();
    // 角色列表（#1009）：区在登录页就定好了（Login.applyZone 已经 POST /zones/select），
    // 这里直接按服务端记着的当前浏览区拉 —— 不再自己对齐区
    void this.loadRoles();
    // 全局字体（#1636）：选角页不走 LayerManager，角色卡片是 loadRoles() 异步回填的，
    // 所以除了当前整树刷一遍，还要让之后挂上来的卡片自动跟着刷
  }

  /** 场景卸载：关掉还挂着的删除确认弹窗 */
  onDestroy() {
    this.closeDeleteConfirm();
  }

  /** 接线场景静态件：事件绑定 + 动态容器就位（界面本体已在场景里，这里只接电） */
  private bindStaticView(): void {
    // 退出登录（先吊销令牌再回登录）
    this.logoutButtonNode?.on(Node.EventType.TOUCH_END, () => logoutToLogin(), this);
    this.beginGameButtonNode?.on(Node.EventType.TOUCH_END, () => this.beginGame(), this);
    this.setBeginGameEnabled(false);
    this.manageButtonNode?.on(Node.EventType.TOUCH_END, () => this.toggleManageRole(), this);
    this.createRoleButtonNode?.on(Node.EventType.TOUCH_END, () => this.createRoleUI(), this);
    // 滚动网格的内容容器（角色卡都挂它下面，Layout GRID 排布口径已烘进场景实例）
    this.roleScrollContent = this.roleScrollViewNode?.getComponent(ScrollView)?.content ?? null;
    this.bindSelectedRoleDialog();
    this.bindConfirmDialog();
  }

  /** 「开始游戏」：把选中角色同步到服务端（成为该账号的在线角色）并拉完整数据，然后进游戏场景 */
  beginGame() {
    if (this.ownerRoleSelectedId) void this.enterGame(this.ownerRoleSelectedId);
  }

  /**
   * 拉取角色列表（服务端为准）
   *
   * 成功时顺手清掉本地缓存里服务端已经没有的角色（例如换账号登录、或在别处被删过），
   * 避免进游戏时读到一个已不存在的角色；失败时**不清缓存**（网络抖动不该毁本地存档）。
   */
  private async loadRoles() {
    let summaries: RoleSummary[];
    try {
      summaries = await RoleApi.list();
    } catch (error) {
      console.warn(`[RoleSelector] 角色列表加载失败：${describeError(error)}`);
      this.roleSummaries = [];
      this.showOwnerRolesUI();
      // 连不上服务器：飘字走完后清登录信息回登录页（选角没有服务端什么都做不了）
      this.backToLoginWhenUnreachable(error);
      return;
    }
    this.roleSummaries = summaries;
    const ids = summaries.map((item) => item.id);
    StorageManager.getRoles().forEach((role) => {
      if (ids.indexOf(role.id) === -1) StorageManager.deleteRole(role.id);
    });
    this.showOwnerRolesUI();
  }

  /**
   * 连不上服务器（网络层失败 / 超时）：**等错误飘字走完**再清登录信息回登录页。
   *
   * 全局失败观察者已经飘了错误提示（见 NetworkSetup），而飘字挂在本场景的 Canvas 上 ——
   * 立刻换场景会把它一起销毁，玩家只见页面闪一下、提示一个字没看到（与登录页 401 重载同坑）。
   * 所以等「上浮 + 淡出」走完（时长见 TIPS）再 returnToLogin。
   *
   * 只认连接层失败：业务失败说明服务端还活着（比如角色重名），提示或重试就够了，
   * 不该把人踢回登录；会话类失败（令牌过期 / 被封禁）由网络层按业务码先走一步，到不了这里。
   */
  private backToLoginWhenUnreachable(error: unknown) {
    const unreachable = error instanceof ApiError && (error.kind === ApiErrorKind.Network || error.kind === ApiErrorKind.Timeout);
    if (!unreachable) return;
    this.scheduleOnce(() => returnToLogin(), TIPS.errorMoveDuration + TIPS.errorFadeDuration);
  }

  /**
   * 进入游戏
   *
   * 一次请求做两件事：服务端把该角色记为该账号的在线角色，并返回**完整角色数据**；
   * 把完整数据写进本地缓存后，游戏内所有同步读取（findOnlineRole/getRoles）照常可用。
   */
  private async enterGame(roleId: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      const detail = await RoleApi.select(roleId);
      // 服务端返回的完整数据（含修订号）写进本地缓存；数据不完整就停在选角界面，别进一个没有角色的游戏
      if (!StorageManager.cacheServerRole(detail)) return;
      StorageManager.onlineRole(roleId);
      SceneManager.loadScene("Game");
    } catch (error) {
      console.warn(`[RoleSelector] 进入角色失败：${describeError(error)}`);
    } finally {
      this.busy = false;
    }
  }

  //#region 动态件（角色卡 / chips / 立绘 —— 数据驱动的内容，静态容器在场景里）

  /** 按服务端角色列表重建右面板卡片（列表变化：进场景 / 新建 / 删除后调用） */
  showOwnerRolesUI() {
    this.cards.forEach((entry) => {
      if (isValid(entry.node)) entry.node.destroy();
    });
    this.cards.clear();
    const content = this.roleScrollContent;
    if (!content) return;
    content.removeAllChildren();
    const isEmpty = this.roleSummaries.length === 0;
    if (this.roleScrollViewNode) this.roleScrollViewNode.active = !isEmpty;
    if (this.rosterEmptyNode) this.rosterEmptyNode.active = isEmpty;
    if (!isEmpty) {
      this.roleSummaries.forEach((role) => {
        const entry = this.createRoleCard(role);
        content.addChild(entry.node);
        this.cards.set(role.id, entry);
      });
    }
    // 管理模式下列表变了（如刚删掉一个角色）→ 删除按钮按新列表重建
    if (this.manageMode) this.refreshDeleteButtons();
    // 选中态挂在卡片里，重建列表时随节点一起销毁了 → 选中的角色还在列表就重新亮起来
    if (this.ownerRoleSelectedId) this.selectRole(this.ownerRoleSelectedId);
    else this.clearSelectedRole();
  }

  /** 实例化一份立绘（三态与几何都在 prefab；缺 prefab / 缺 View 子件直接 fail-fast） */
  private instantiateRolePreview(name: string, occupation: string, sex: string, interactive: boolean, scale: number): Node {
    const prefab = this.rolePreviewPrefab;
    if (!prefab) throw new Error("[role-selector] RolePreview.prefab 未注入");
    const node = instantiate(prefab);
    const view = node.getComponent(RolePreviewView);
    if (!view || !view.isComplete() || !view.hasSprites()) {
      throw new Error("[role-selector] RolePreviewView @property 引用不全（站立 / 展示 / 特效 / Sprite）");
    }
    node.name = name;
    view.apply(occupation, sex, interactive);
    node["setScale"](scale, scale, 1);
    return node;
  }

  /**
   * 实例化一张角色卡（`RoleCard.prefab`）并喂数据：立绘缩略（帧动画）+ 名字 + 职业/等级
   *
   * 壳 / 文字 / 删除按钮全在 prefab，这里只填数据与接线：往 preview 槽挂
   * 帧动画、绑整卡点击选中与删除按钮点击（stopPropagation 免得连带选中）。
   */
  private createRoleCard(role: RoleSummary): RoleCardEntry {
    const cardLayout = roleSelectorLayout.roster.card;
    const node = instantiate(this.roleCardPrefab!);
    node.name = `${ROLE_CELL_PREFIX}${role.id}`;
    const card = node.getComponent(RoleCard)!;
    card.setName(role.name);
    card.setClassName(occupations.get(role.occupation as OECCUPATION)?.name ?? "");
    card.setLevel(roleLevelText(role));
    card.setDeleteVisible(false);
    // 立绘缩略（帧动画；槽位在 prefab 里，偏移已由槽位节点承担）
    let preview: Node | null = null;
    if (card.previewSlot) {
      preview = this.instantiateRolePreview(`${ROLE_PREVIEW_PREFIX}${role.id}`, role.occupation, role.sex, true, cardLayout.preview.scale);
      card.previewSlot.addChild(preview);
    }
    SoundManager.bindClick(node);
    blockClickThrough(node);
    node.on(Node.EventType.TOUCH_END, () => {
      if (!this.manageMode) this.onlineRole(role.id);
    }, this);
    // 删除按钮（prefab 自带，缺省隐藏）：管理模式点亮；点击不冒泡到整卡选中
    card.deleteButton?.on(Node.EventType.TOUCH_END, (event: { propagationStopped: boolean }) => {
      event.propagationStopped = true;
      this.onDeleteRoleClick(role.id);
    }, this);
    return { node, card, preview };
  }

  /** 进游戏按钮可用 / 置灰（矢量按钮没有 Sprite，用半透明表达不可用） */
  private setBeginGameEnabled(enabled: boolean): void {
    const button = this.beginGameButtonNode;
    if (!button || !isValid(button, true)) return;
    const opacity = button.getComponent(UIOpacity) ?? button["addComponent"](UIOpacity);
    opacity["opacity"] = enabled ? 255 : 150;
  }

  //#endregion

  //#region 选中态

  /**
   * 切换某个角色立绘的选中态（站立帧 ↔ 展示帧 + 脚下 select_player 特效）
   * 节点可能已随列表重建销毁（新建 / 删除角色后），找不到就跳过 —— 重建后由 showOwnerRolesUI 补回
   */
  private setRoleSelected(roleId: string, selected: boolean) {
    const summary = this.roleSummaries.find((item) => item.id === roleId);
    const preview = this.rolePreview(roleId);
    if (!summary || !preview) return;
    const view = preview.getComponent(RolePreviewView);
    if (!view || !view.isComplete()) throw new Error("[role-selector] 角色立绘缺 RolePreviewView 子件引用");
    view.setSelected(selected, summary.occupation, summary.sex);
  }

  /** 按角色 id 取卡片里的立绘节点（选中态切换用） */
  private rolePreview(roleId: string): Node | null {
    return this.cards.get(roleId)?.preview ?? null;
  }

  /** 点选角色：回填选中弹窗 / 中间立绘 / 卡片选中态，并显示弹窗 */
  private onlineRole(roleId: string) {
    const previous = this.ownerRoleSelectedId;
    const summary = this.roleSummaries.find((item) => item.id === roleId);
    if (!summary) return;
    // 换人选中：先把上一个换回站立帧
    if (previous && previous !== roleId) this.setRoleSelected(previous, false);
    this.selectRole(roleId);
    this.setRoleSelected(roleId, true);
  }

  /**
   * 把某个角色设成「当前选中」并刷新界面（不碰帧动画，帧动画由 onlineRole / showOwnerRolesUI 负责）
   *
   * 一个入口管全部视觉：选中弹窗的名称 / 职业 / 等级、中间立绘、进游戏按钮。
   * 重复调用同一个 id 是幂等的（showOwnerRolesUI 重建列表后也走这里补状态）。
   */
  private selectRole(roleId: string): void {
    const summary = this.roleSummaries.find((item) => item.id === roleId);
    if (!summary) return;
    this.ownerRoleSelectedId = roleId;
    this.fillSelectedRoleDialog(summary);
    this.renderStageChar(summary);
    this.setBeginGameEnabled(true);
  }

  /** 选中弹窗：只改三个字段的值 + 切显隐（几何与文案标签都烘在场景里） */
  private fillSelectedRoleDialog(role: RoleSummary | null): void {
    if (this.selectedRoleName) this.selectedRoleName.string = role?.name ?? "";
    if (this.selectedRoleClass) this.selectedRoleClass.string = role ? (occupations.get(role.occupation as OECCUPATION)?.name ?? "") : "";
    if (this.selectedRoleLevel) this.selectedRoleLevel.string = role ? roleLevelText(role) : "";
    const dialog = this.selectedRoleDialogNode;
    if (dialog && isValid(dialog, true)) dialog.active = !!role;
  }

  /** 中间立绘：按选中角色重建（脚下特效随展示帧一起播） */
  private renderStageChar(role: RoleSummary | null): void {
    const layout = roleSelectorLayout.stageChar;
    const container = this.stageCharNode;
    if (!container) return;
    container.removeAllChildren();
    if (!role) return;
    // 舞台大立绘是纯展示（选角在右侧卡片上点）：不绑点击命中，否则放大后的透明命中区
    // 会独占左栏按钮右半边的 TOUCH_START，进游戏按钮点不动也没有缩放反馈
    const preview = this.instantiateRolePreview(`${STAGE_CHAR_PREFIX}${role.id}`, role.occupation, role.sex, false, layout.scale);
    container.addChild(preview);
    const view = preview.getComponent(RolePreviewView)!;
    view.setSelected(true, role.occupation, role.sex);
  }

  /** 复位角色选中态：收起选中弹窗并清空字段、立绘回空、进游戏按钮置灰（关弹窗 / 选中角色被删除后调用） */
  clearSelectedRole() {
    if (this.ownerRoleSelectedId) this.setRoleSelected(this.ownerRoleSelectedId, false);
    this.ownerRoleSelectedId = null;
    this.fillSelectedRoleDialog(null);
    this.renderStageChar(null);
    this.setBeginGameEnabled(false);
  }

  //#endregion

  //#region 角色管理（删除）

  /** 「管理」按钮：进入 / 退出管理模式（卡片中央出现删除按钮） */
  private toggleManageRole() {
    this.manageMode = !this.manageMode;
    this.manageButtonNode?.getComponent(ToneButton)?.setText(getText(this.manageMode ? "role_select_manage_done" : "role_select_manage"));
    if (!this.manageMode) {
      this.closeDeleteConfirm();
      this.cards.forEach((entry) => entry.card.setDeleteVisible(false));
      return;
    }
    this.refreshDeleteButtons();
  }

  /**
   * 按当前角色列表点亮各卡的删除按钮（进入管理模式 / 删除角色后刷新列表时调用）
   *
   * 删除按钮是每张卡 prefab 自带的（缺省隐藏）：这里只按当前列表切显隐；点击在 createRoleCard 里已绑。
   */
  private refreshDeleteButtons() {
    if (!this.manageMode) return;
    this.roleSummaries.forEach((role) => {
      this.cards.get(role.id)?.card.setDeleteVisible(true);
    });
  }

  /**
   * 选中角色弹窗一次性接线：点右上角关闭键 = 取消选中
   *
   * 弹窗本体与关闭键都由编辑器拖入（不按节点名/路径查找）；
   * 面板停触摸冒泡 + blockClickThrough 防止点击穿透到下层角色卡。
   */
  private bindSelectedRoleDialog(): void {
    const node = this.selectedRoleDialogNode;
    if (!node || !isValid(node, true)) {
      console.warn("[role-selector] 场景选中角色弹窗未绑定");
      return;
    }
    blockClickThrough(node);
    node.on(Node.EventType.TOUCH_START, this.stopSelectedDialogTouchBubble, this);
    node.on(Node.EventType.TOUCH_MOVE, this.stopSelectedDialogTouchBubble, this);
    node.on(Node.EventType.TOUCH_END, this.stopSelectedDialogTouchBubble, this);
    node.on(Node.EventType.TOUCH_CANCEL, this.stopSelectedDialogTouchBubble, this);
    const close = this.selectedRoleCloseButtonNode;
    if (close && isValid(close, true)) {
      const button = close.getComponent(Button);
      if (!button) {
        throw new Error("[role-selector] selectedRoleCloseButtonNode 缺 cc.Button（请挂 DialogCloseButton.prefab 并拖入）");
      }
      SoundManager.bindClick(close);
      blockClickThrough(close);
      close.on(Button.EventType.CLICK, () => this.clearSelectedRole(), this);
    } else {
      console.warn("[role-selector] 场景选中角色弹窗关闭键未绑定");
    }
  }

  /** 停住弹窗这次触摸的冒泡（不再传给下层的角色卡与按钮） */
  private stopSelectedDialogTouchBubble(event: EventTouch): void {
    event.propagationStopped = true;
  }

  /**
   * 场景静态确认框一次性接线（标题 / 正文 / 双按钮 / 关闭键全在 ConfirmDialogBody 里）
   *
   * 全屏遮罩独占输入：触摸通道停冒泡 + 鼠标通道 blockClickThrough（与 ConfirmDialog 同口径），
   * 按钮监听只挂一次，靠 pendingDeleteRoleId 记住当前询问的角色。
   */
  private bindConfirmDialog(): void {
    const node = this.confirmDialogNode;
    if (!node || !isValid(node, true)) {
      console.warn("[role-selector] 场景 ConfirmDialog 节点未绑定：删角色时无法弹确认框");
      return;
    }
    const view = node.getComponent(ConfirmDialogBody);
    if (!view || !view.title || !view.message || !view.confirmButton || !view.cancelButton) {
      throw new Error("[role-selector] 场景 ConfirmDialogBody 引用不全（标题 / 正文 / 确定 / 取消）");
    }
    blockClickThrough(node);
    node.on(Node.EventType.TOUCH_START, this.stopConfirmTouchBubble, this);
    node.on(Node.EventType.TOUCH_MOVE, this.stopConfirmTouchBubble, this);
    node.on(Node.EventType.TOUCH_END, this.stopConfirmTouchBubble, this);
    node.on(Node.EventType.TOUCH_CANCEL, this.stopConfirmTouchBubble, this);
    const finish = (confirmed: boolean) => {
      const roleId = this.pendingDeleteRoleId;
      this.closeDeleteConfirm();
      if (confirmed && roleId) void this.confirmDeleteRole(roleId);
    };
    view.confirmButton.onTap(() => finish(true), this);
    view.cancelButton.onTap(() => finish(false), this);
    view.closeButton?.onTap(() => finish(false), this);
  }

  /** 停住这次触摸的冒泡（不再传给下层的角色卡与按钮） */
  private stopConfirmTouchBubble(event: EventTouch): void {
    event.propagationStopped = true;
  }

  /**
   * 删除按钮点击：显示场景里的 ConfirmDialog（全屏模态）
   *
   * 删除角色不可恢复，不让一次点击就生效：确认框写明角色名与后果，点「确定」才真删；
   * 「取消」/ 关闭键 / 点其它删除按钮（旧框先关）都不动数据。场景卸载 / 退出管理模式时也会收框。
   */
  private onDeleteRoleClick(roleId: string) {
    const summary = this.roleSummaries.find((item) => item.id === roleId);
    if (!summary) {
      GameUiHelper.createTip("role_delete_missing_tip");
      this.refreshDeleteButtons();
      return;
    }
    const node = this.confirmDialogNode;
    const view = node?.getComponent(ConfirmDialogBody);
    if (!node || !view || !view.title || !view.message || !view.confirmButton || !view.cancelButton) {
      throw new Error("[role-selector] 场景 ConfirmDialog 未绑定或 ConfirmDialogBody 引用不全");
    }
    // 保险：上一颗确认框还挂着（连点别的删除按钮）先收掉，同一时刻只留一个
    this.closeDeleteConfirm();
    view.setTexts({
      title: getText("role_delete_confirm_title"),
      message: getText("role_delete_confirm_text", { name: summary.name }),
      confirm: getText("label_role_delete"),
      cancel: getText("label_confirm_cancel"),
    });
    this.pendingDeleteRoleId = roleId;
    node.active = true;
  }

  /** 关掉删除确认弹窗（退出管理模式 / 场景卸载 / 重复弹出前调用；只收起，不销毁场景静态节点） */
  private closeDeleteConfirm() {
    this.pendingDeleteRoleId = null;
    const node = this.confirmDialogNode;
    if (node && isValid(node, true)) node.active = false;
  }

  /** 真删：服务端成功 → 本地缓存与列表同步更新；失败则列表保持原样（提示由网络层给出） */
  private async confirmDeleteRole(roleId: string) {
    const roleName = this.roleSummaries.find((item) => item.id === roleId)?.name ?? "";
    try {
      await RoleApi.remove(roleId);
    } catch (error) {
      console.warn(`[RoleSelector] 删除角色失败：${describeError(error)}`);
      this.refreshDeleteButtons();
      return;
    }
    StorageManager.deleteRole(roleId);
    // 删掉的正是当前选中的角色 → 名称/等级与「开始游戏」按钮一起复位，否则留下一个打不开的选中态
    if (this.ownerRoleSelectedId === roleId) this.clearSelectedRole();
    GameUiHelper.createTip("role_delete_done_tip", { name: roleName });
    await this.loadRoles();
  }

  //#endregion

  /** 点「创建角色」实例化弹窗 prefab（点一次才建，重开先收旧的）；缺 prefab / 缺件 fail-fast，不留手拼兜底 */
  createRoleUI() {
    if (this.createView) return;
    const prefab = this.createRoleDialogPrefab;
    if (!prefab) throw new Error("[role-selector] CreateRoleDialog.prefab 未注入");
    const node = instantiate(prefab);
    const view = node.getComponent(CreateRoleDialog);
    if (!view || !view.isComplete()) throw new Error("[role-selector] CreateRoleDialog @property 引用不全（页签 / 输入框 / 按钮）");
    this.createView = view;
    this.node.addChild(node);
    view.apply(() => void this.createRole(), () => this.cancelCreateRoleUI());
  }

  cancelCreateRoleUI() {
    if (!this.createView) return;
    this.createView.node.destroy();
    this.createView = null;
  }

  /**
   * 创建角色（#597：建号职责在服务端）
   *
   * 客户端只传它自己才知道的三样 —— 输入框的名字、选中的职业与性别；
   * 初始数据（背包 / 装备 / 货币 / 技能 / 引导…）由服务端构造（背包装备货币全空、
   * 技能全解锁 1 级），返回的完整存档才是本地缓存的基线 —— 客户端不再 `new Role(...)`。
   */
  async createRole() {
    if (!this.createView || this.busy) return;
    // 读取表单（名字来自 prefab 输入框组件；职业与性别是组件切好的选中枚举值）
    const occupation = (this.createView.selectedOccupation || OECCUPATION.ZHAN) as OECCUPATION;
    const sex = (this.createView.selectedSex || SEX.BOY) as SEX;
    const name = this.createView.nameInput?.string.trim() ?? "";
    if (!name) return;
    this.busy = true;
    try {
      const detail = await RoleApi.create({ name, occupation, sex });
      StorageManager.cacheServerRole(detail);
      GameUiHelper.createTip("role_create_success_tip");
      this.cancelCreateRoleUI();
      await this.loadRoles();
      // 新建完直接选中它：否则玩家会看着自己刚建的角色站在列表里，左栏还是「选择角色」、进游戏按不动
      this.onlineRole(detail.id);
    } catch (error) {
      console.warn(`[RoleSelector] 创建角色失败：${describeError(error)}`);
    } finally {
      this.busy = false;
    }
  }

  update() {
    // 名称输入同步创建按钮可用状态（矢量按钮没有 Sprite，用半透明表达不可用）
    if (!this.createView) return;
    const hasName = Boolean(this.createView.nameInput?.string.trim());
    const button = this.createView.createButton;
    if (!button) return;
    const opacity = button.getComponent(UIOpacity) ?? button["addComponent"](UIOpacity);
    opacity["opacity"] = hasName ? 255 : 140;
  }
}

/** 角色卡实例引用：prefab 实例节点 + RoleCard 数据接口 + 卡内立绘（选中态切换用） */
interface RoleCardEntry {
  node: Node;
  card: RoleCard;
  preview: Node | null;
}
