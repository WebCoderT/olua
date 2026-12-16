import { _decorator, Color, Component, EditBox, Graphics, isValid, Label, Node, Prefab, ScrollView, Size, UIOpacity, UITransform, Vec2, instantiate } from "cc";
import GameUiHelper from "./helpers/GameUiHelper";
import UiHelper from "./helpers/UiHelper";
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
import Session from "./utils/net/Session";
import ZoneStore from "./core/ZoneStore";
import { blockClickThrough } from "./utils/input/UiHit";
import { roleLevelText } from "./core/role-level-text";
import { T } from "../configs/tokens";
import { createRoundedPanel } from "./components/dialogs/tab-kit";
import ConfirmDialog from "./components/dialogs/ConfirmDialog";
import ConfirmDialogBody from "./components/dialogs/ConfirmDialogBody";
import ToneButton from "./components/common/ToneButton";
import RoleCard from "./components/common/RoleCard";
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
 * **静态界面在场景里，不在代码里**：顶栏 / 底栏 / 左栏 / 中间舞台（底光 / 脚下环 /
 * 名牌）/ 右侧角色面板 / 滚动区网格 / 空状态壳全部由 `tools/gen-role-selector-scene.cjs`
 * 建进 `scenes/RoleSelector.scene`（打开场景即所见即所得，几何 / 配色 / 文案全部来自
 * `configs/scenes.ts`（#1901 自 layout/ 迁入）的 roleSelectorLayout）。本组件用 `@property(Node)` 引用
 * 场景静态件，只做**接线与回填**（文案、显隐、事件），不拼装任何静态节点。
 *
 * 动态件仍归本组件（数据驱动 / 开关式的内容，场景里只有它们的静态容器）：
 * 角色卡（按服务端列表实例化 `RoleCard.prefab` 喂数据）、左栏属性 chips、中间立绘
 * （帧动画）、管理模式提示条、创建角色弹窗（点「创建」才拼出来）。
 *
 * 角色数据**以服务端为准**：进场景拉一次角色列表（概要），选角色时才拉完整数据写进本地缓存
 * （游戏内各处读角色是同步的，所以必须有一份本地完整数据，见 StorageManager.cacheRole）。
 * 协议见 ui/utils/net —— 本组件不写路径、不拼地址、不管令牌。
 */
@ccclass("RoleSelector")
export class RoleSelector extends Component {
  /**
   * 通用确认框**本体** prefab（#1578）：删角色前的确认框。
   * 游戏内那份由 `Game.start` 注入，选角页没有 Game，所以这里也要注入一次。
   * 未绑定时 ConfirmDialog 退回代码手拼（删角色的确认不能不出来）。
   */
  @property({ type: Prefab })
  confirmDialogPrefab: Prefab | null = null;

  /**
   * 角色卡 prefab（`ui/prefabs/dialogs/RoleCard.prefab`，gen-role-card-prefab.cjs 生成）：
   * 壳、底板两态、信息区文字、角标与删除按钮全在 prefab，本组件按角色列表
   * `instantiate` 一份再调 RoleCard 的 setter 喂数据 —— 不再运行时拼装卡片。
   */
  @property({ type: Prefab })
  roleCardPrefab: Prefab | null = null;

  //#region 场景静态件引用（场景形态见 gen-role-selector-scene.cjs；生成器按字段名接线）

  /** 顶栏「区服 · 账号」标签（运行时按 ZoneStore / Session 回填） */
  @property({ type: Node })
  whoLabelNode: Node | null = null;
  /** 顶栏退出登录（ghost 档） */
  @property({ type: Node })
  logoutButtonNode: Node | null = null;
  /** 左栏：角色名 / 说明 / 属性 chips 容器 */
  @property({ type: Node })
  heroNameNode: Node | null = null;
  @property({ type: Node })
  heroSubNode: Node | null = null;
  @property({ type: Node })
  chipsNode: Node | null = null;
  /** 左栏行动按钮：开始游戏（主档）+ 返回登录（ghost 档） */
  @property({ type: Node })
  beginGameButtonNode: Node | null = null;
  @property({ type: Node })
  backToLoginButtonNode: Node | null = null;
  /** 中间：立绘容器 + 脚下名牌（名牌缺省隐藏，选中角色时显隐与回填） */
  @property({ type: Node })
  stageCharNode: Node | null = null;
  @property({ type: Node })
  stagePlateNode: Node | null = null;
  @property({ type: Node })
  stagePlateNameNode: Node | null = null;
  @property({ type: Node })
  stagePlateLevelNode: Node | null = null;
  /** 右面板：数量标签 / 管理按钮 / 滚动区 / 固定「创建角色」按钮 / 空状态壳 */
  @property({ type: Node })
  rosterCountNode: Node | null = null;
  @property({ type: Node })
  manageButtonNode: Node | null = null;
  @property({ type: Node })
  roleScrollViewNode: Node | null = null;
  @property({ type: Node })
  createRoleButtonNode: Node | null = null;
  @property({ type: Node })
  rosterEmptyNode: Node | null = null;
  /** 空状态里的建号按钮（空状态整块替掉卡片网格时唯一可点入口） */
  @property({ type: Node })
  emptyCreateButtonNode: Node | null = null;

  //#endregion

  /** 静态件的 Label 快捷取法（引用落点都是真节点，场景断言守着） */
  private get whoLabel(): Label | null { return this.whoLabelNode?.getComponent(Label) ?? null; }
  private get heroName(): Label | null { return this.heroNameNode?.getComponent(Label) ?? null; }
  private get heroSub(): Label | null { return this.heroSubNode?.getComponent(Label) ?? null; }
  private get rosterCount(): Label | null { return this.rosterCountNode?.getComponent(Label) ?? null; }
  private get stagePlateName(): Label | null { return this.stagePlateNameNode?.getComponent(Label) ?? null; }
  private get stagePlateLevel(): Label | null { return this.stagePlateLevelNode?.getComponent(Label) ?? null; }

  private createView: RoleSelectorCreateView | null = null;
  /** 场景烘死的主角占位文案（清空选中态时恢复，不再从 configs/scenes 读） */
  private heroNameBase = "";
  private heroSubBase = "";
  private ownerRoleSelectedId: string | null = null;
  /** 角色卡：角色 id → prefab 实例（节点 + RoleCard 数据接口 + 卡内立绘；列表重建时整表换新） */
  private cards: Map<string, RoleCardEntry> = new Map<string, RoleCardEntry>();
  /** 角色滚动网格的内容容器（start 时从 ScrollView 组件取 —— 跨 prefab 的节点引用只能经组件交出） */
  private roleScrollContent: Node | null = null;
  /** 是否处于管理模式（「管理」按钮开关，开启后各角色卡中央出现删除按钮） */
  private manageMode = false;
  /** 管理模式的临时节点（提示条）：退出管理模式或刷新列表时统一销毁（删除按钮是卡片 prefab 自带的，只切显隐） */
  private manageNodes: Node[] = [];
  /** 删除角色的确认弹窗（同一时刻只留一个；见 onDeleteRoleClick） */
  private deleteConfirmDialog: ConfirmDialog | null = null;
  /** 服务端返回的角色列表（本场景的展示来源；本地角色缓存只在进游戏时才写） */
  private roleSummaries: RoleSummary[] = [];
  /** 是否有请求在途（创建 / 进游戏），避免连点重复提交 */
  private busy = false;

  start() {
    // 确认框本体 prefab（#1578）：删角色的二次确认在选角页，本场景自己注入（Game 不在场）
    ConfirmDialogBody.setPrefab(this.confirmDialogPrefab);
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

  /** 接线场景静态件：文案回填 + 事件绑定 + 动态容器就位（界面本体已在场景里，这里只接电） */
  private bindStaticView(): void {
    const zoneName = ZoneStore.get()?.name ?? "";
    const account = Session.account?.username ?? "";
    this.heroNameBase = this.heroName?.string ?? "";
    this.heroSubBase = this.heroSub?.string ?? "";
    if (this.whoLabel) this.whoLabel.string = getText("role_select_who", { zone: zoneName, account });
    // 退出登录（两处：顶栏 + 左栏返回，先吊销令牌再回登录 —— 同一条终点）
    this.logoutButtonNode?.on(Node.EventType.TOUCH_END, () => logoutToLogin(), this);
    this.backToLoginButtonNode?.on(Node.EventType.TOUCH_END, () => logoutToLogin(), this);
    this.drawBackArrow();
    this.beginGameButtonNode?.on(Node.EventType.TOUCH_END, () => this.beginGame(), this);
    this.setBeginGameEnabled(false);
    this.manageButtonNode?.on(Node.EventType.TOUCH_END, () => this.toggleManageRole(), this);
    this.createRoleButtonNode?.on(Node.EventType.TOUCH_END, () => this.createRoleUI(), this);
    this.emptyCreateButtonNode?.on(Node.EventType.TOUCH_END, () => this.createRoleUI(), this);
    // 滚动网格的内容容器（角色卡都挂它下面，Layout GRID 排布口径已烘进场景实例）
    this.roleScrollContent = this.roleScrollViewNode?.getComponent(ScrollView)?.content ?? null;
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
    // 空状态自带的建号按钮顶掉了固定按钮，避免页面上出现两颗「创建角色」
    if (this.createRoleButtonNode) this.createRoleButtonNode.active = !isEmpty;
    if (this.rosterCount) this.rosterCount.string = getText("role_select_count", { count: this.roleSummaries.length });
    if (!isEmpty) {
      this.roleSummaries.forEach((role) => {
        const entry = this.createRoleCard(role);
        content.addChild(entry.node);
        this.cards.set(role.id, entry);
      });
    }
    // 管理模式下列表变了（如刚删掉一个角色）→ 删除按钮按新列表重建
    if (this.manageMode) this.refreshManageControls();
    // 选中态挂在卡片里，重建列表时随节点一起销毁了 → 选中的角色还在列表就重新亮起来
    if (this.ownerRoleSelectedId) this.selectRole(this.ownerRoleSelectedId);
    else this.clearSelectedRole();
  }

  /**
   * 实例化一张角色卡（`RoleCard.prefab`）并喂数据：立绘缩略（帧动画）+ 名字 + 职业/等级
   *
   * 壳 / 底板两态 / 角标 / 删除按钮全在 prefab，这里只填数据与接线：往 preview 槽挂
   * 帧动画、绑整卡点击选中与删除按钮点击（stopPropagation 免得连带选中）。
   */
  private createRoleCard(role: RoleSummary): RoleCardEntry {
    const cardLayout = roleSelectorLayout.roster.card;
    const node = instantiate(this.roleCardPrefab!);
    node.name = `${ROLE_CELL_PREFIX}${role.id}`;
    const card = node.getComponent(RoleCard)!;
    card.setName(role.name);
    // 职业：色点（职业色运行时覆盖 prefab 缺省）+ 职业名
    card.setClassName(occupations.get(role.occupation as OECCUPATION)?.name ?? "");
    card.setDotColor(this.classColor(role.occupation));
    card.setLevel(roleLevelText(role));
    card.setSelected(false);
    card.setDeleteVisible(false);
    // 立绘缩略（帧动画；槽位在 prefab 里，偏移已由槽位节点承担，这里传零位）
    let preview: Node | null = null;
    if (card.previewSlot) {
      preview = GameUiHelper.createRolePreview(`${ROLE_PREVIEW_PREFIX}${role.id}`, 1, role.occupation, role.sex, new Vec2(), cardLayout.preview.size);
      preview.setScale(cardLayout.preview.scale, cardLayout.preview.scale, 1);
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

  /** 职业色（芯片 / 卡片色点共用） */
  private classColor(occupation: string): Color {
    if (occupation === OECCUPATION.FA) return T.classColor.mage;
    if (occupation === OECCUPATION.DAO) return T.classColor.taoist;
    return T.classColor.warrior;
  }

  /** 返回登录按钮上的左向箭头（贴在文字左侧；没有直线 / 折线 lib 零件，唯一豁免的运行时自绘） */
  private drawBackArrow(): void {
    const button = this.backToLoginButtonNode;
    if (!button) return;
    const width = roleSelectorLayout.hero.cta.back.arrowWidth;
    const arrow = UiHelper.createNode(`${button.name}_arrow`, new Vec2(-width * 2 - 12, 0), new Size(width, width));
    const graphics = arrow.addComponent(Graphics);
    graphics.lineWidth = 1.5;
    graphics.strokeColor = T.text[3];
    const half = width / 2;
    graphics.moveTo(-half, 0);
    graphics.lineTo(half, 0);
    graphics.moveTo(-half + 4, 4);
    graphics.lineTo(-half, 0);
    graphics.lineTo(-half + 4, -4);
    graphics.stroke();
    button.addChild(arrow);
  }

  /** 进游戏按钮可用 / 置灰（矢量按钮没有 Sprite，用半透明表达不可用） */
  private setBeginGameEnabled(enabled: boolean): void {
    const button = this.beginGameButtonNode;
    if (!button || !isValid(button, true)) return;
    const opacity = button.getComponent(UIOpacity) ?? button.addComponent(UIOpacity);
    opacity.opacity = enabled ? 255 : 150;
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
    GameUiHelper.setRolePreviewSelected(preview, selected, summary.occupation, summary.sex);
  }

  /** 按角色 id 取卡片里的立绘节点（选中态切换用） */
  private rolePreview(roleId: string): Node | null {
    return this.cards.get(roleId)?.preview ?? null;
  }

  /** 点选角色：刷新左栏文案 / chips / 中间立绘 / 卡片选中态 */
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
   * 一个入口管全部视觉：左栏（名字 / 说明 / chips）、中间立绘与名牌、卡片的金边与角标、进游戏按钮。
   * 重复调用同一个 id 是幂等的（showOwnerRolesUI 重建列表后也走这里补状态）。
   */
  private selectRole(roleId: string): void {
    const summary = this.roleSummaries.find((item) => item.id === roleId);
    if (!summary) return;
    this.ownerRoleSelectedId = roleId;
    const hero = roleSelectorLayout.hero;
    if (this.heroName) this.heroName.string = summary.name;
    if (this.heroSub) this.heroSub.string = getText(hero.sub.textKey, { level: summary.level });
    this.renderChips(summary);
    this.renderStageChar(summary);
    this.cards.forEach((entry, id) => {
      const selected = id === roleId;
      entry.card.setSelected(selected);
    });
    this.setBeginGameEnabled(true);
  }

  /** 左栏属性 chips：职业（带色点）/ 性别 / 等级（按配置的顺序横排） */
  private renderChips(role: RoleSummary | null): void {
    const chipsLayout = roleSelectorLayout.hero.chips;
    const container = this.chipsNode;
    if (!container) return;
    container.removeAllChildren();
    const items: Array<{ text: string; color?: Color; dot?: Color }> = [];
    if (!role) {
      items.push({ text: getText(chipsLayout.emptyKey) });
    } else {
      items.push({ text: occupations.get(role.occupation as OECCUPATION)?.name ?? "", dot: this.classColor(role.occupation) });
      items.push({ text: getText("role_select_chip_sex", { sex: getText(role.sex === SEX.GRIL ? "label_sex_girl" : "label_sex_boy") }) });
      items.push({ text: getText("role_select_chip_level", { level: role.level }) });
    }
    // chips 容器以「左栏正文中心」为原点，所以从左边缘的局部坐标 = -hero.width / 2
    let cursor = -roleSelectorLayout.hero.width / 2;
    items.forEach((item, index) => {
      const itemLayout = chipsLayout.items[index];
      const size = itemLayout?.size ?? new Size(140, chipsLayout.height);
      const centerX = cursor + size.width / 2;
      const chip = UiHelper.createNode(`role_chip_${itemLayout?.key ?? "empty"}`, new Vec2(centerX, 0), size);
      const graphics = chip.addComponent(Graphics);
      // 1px 级 stroke 实机不渲染：走「填外框 → 内缩填主体」
      UiHelper.paintRoundedPanel(graphics, size, T.radius.r2, T.surface.sunken, role ? T.line[2] : T.line[1]);
      let textX = 0;
      if (item.dot) {
        const dotSize = chipsLayout.dot;
        graphics.fillColor = item.dot;
        graphics.circle(-size.width / 2 + T.spacing.sp7 + dotSize / 2, 0, dotSize / 2);
        graphics.fill();
        textX = (dotSize + T.spacing.sp3) / 2;
      }
      const label = UiHelper.createLabel(`role_chip_${itemLayout?.key ?? "empty"}_label`, item.text, role ? T.text[2] : T.text[4], chipsLayout.fontSize, new Vec2(textX, 0), new Size(size.width - 28, size.height));
      chip.addChild(label);
      container.addChild(chip);
      cursor += size.width + chipsLayout.gap;
    });
  }

  /** 中间立绘：按选中角色重建（脚下特效随展示帧一起播） */
  private renderStageChar(role: RoleSummary | null): void {
    const layout = roleSelectorLayout.stageChar;
    const container = this.stageCharNode;
    if (!container) return;
    container.removeAllChildren();
    if (!role) {
      if (this.stagePlateNode) this.stagePlateNode.active = false;
      return;
    }
    // 舞台大立绘是纯展示（选角在右侧卡片上点）：不绑点击命中，否则放大后的透明命中区
    // 会独占左栏按钮右半边的 TOUCH_START，进游戏按钮点不动也没有缩放反馈
    const preview = GameUiHelper.createRolePreview(
      `${STAGE_CHAR_PREFIX}${role.id}`,
      1,
      role.occupation,
      role.sex,
      new Vec2(),
      layout.size,
      false,
    );
    preview.setScale(layout.scale, layout.scale, 1);
    container.addChild(preview);
    GameUiHelper.setRolePreviewSelected(preview, true, role.occupation, role.sex);
    if (this.stagePlateNode) this.stagePlateNode.active = true;
    if (this.stagePlateName) this.stagePlateName.string = role.name;
    if (this.stagePlateLevel) this.stagePlateLevel.string = roleLevelText(role);
  }

  /** 复位角色选中态：左栏回占位、chips 回空、立绘与名牌隐藏、进游戏按钮置灰（选中角色被删除后调用） */
  clearSelectedRole() {
    if (this.ownerRoleSelectedId) this.setRoleSelected(this.ownerRoleSelectedId, false);
    this.ownerRoleSelectedId = null;
    if (this.heroName) this.heroName.string = this.heroNameBase;
    if (this.heroSub) this.heroSub.string = this.heroSubBase;
    this.renderChips(null);
    this.renderStageChar(null);
    this.cards.forEach((entry) => {
      entry.card.setSelected(false);
    });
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
      this.clearManageNodes();
      this.cards.forEach((entry) => entry.card.setDeleteVisible(false));
      return;
    }
    this.refreshManageControls();
  }

  /** 按当前角色列表重建管理模式的提示条并点亮各卡的删除按钮（进入管理模式、删除角色后刷新列表时调用） */
  private refreshManageControls() {
    this.clearManageNodes();
    if (!this.manageMode) return;
    const hintLayout = roleSelectorLayout.manageHint;
    const hint = UiHelper.createNode(hintLayout.name, hintLayout.position, hintLayout.size);
    const hintGraphics = hint.addComponent(Graphics);
    // 琥珀提示胶囊：填外框 → 内缩填主体（1px 级 stroke 实机不渲染）
    UiHelper.paintRoundedPanel(hintGraphics, hintLayout.size, hintLayout.size.height / 2, T.surface[3], T.amber, T.border.width);
    hint.addChild(UiHelper.createLabel(`${hintLayout.name}_label`, getText(hintLayout.textKey), T.amber, hintLayout.fontSize, new Vec2(), hintLayout.size));
    this.node.addChild(hint);
    this.manageNodes.push(hint);
    // 删除按钮是每张卡 prefab 自带的（缺省隐藏）：这里只按当前列表点亮；点击在 createRoleCard 里已绑
    this.roleSummaries.forEach((role) => {
      this.cards.get(role.id)?.card.setDeleteVisible(true);
    });
  }

  /** 销毁管理模式的临时节点（提示条 + 删除按钮） */
  private clearManageNodes() {
    this.manageNodes.forEach((node) => {
      if (isValid(node)) node.destroy();
    });
    this.manageNodes.length = 0;
  }

  /**
   * 删除按钮点击：弹确认框（通用 ConfirmDialog，全屏模态）
   *
   * 删除角色不可恢复，不让一次点击就生效：确认框写明角色名与后果，点「确定」才真删；
   * 「取消」或点其它删除按钮（旧框先关）都不动数据。场景卸载 / 退出管理模式时也会收框。
   */
  private onDeleteRoleClick(roleId: string) {
    const summary = this.roleSummaries.find((item) => item.id === roleId);
    if (!summary) {
      GameUiHelper.createTip("role_delete_missing_tip");
      this.refreshManageControls();
      return;
    }
    // 保险：上一颗确认框还挂着（连点别的删除按钮）先收掉，同一时刻只留一个
    this.closeDeleteConfirm();
    const confirm = new ConfirmDialog({
      title: getText("role_delete_confirm_title"),
      message: getText("role_delete_confirm_text", { name: summary.name }),
      confirmText: getText("label_role_delete"),
      cancelText: getText("label_confirm_cancel"),
      // 确定：真的删除（ConfirmDialog 先关自己再回调，这里只管清引用与发请求）
      onConfirm: () => {
        this.deleteConfirmDialog = null;
        void this.confirmDeleteRole(roleId);
      },
      onCancel: () => {
        this.deleteConfirmDialog = null;
      },
    });
    this.deleteConfirmDialog = confirm;
    // 确认框自身是全屏模态（盖住整个屏幕并独占输入，见 ConfirmDialog）：挂在树根最后 = 全屏最上层
    this.node.addChild(confirm);
  }

  /** 关掉删除确认弹窗（退出管理模式 / 场景卸载 / 重复弹出前调用；没开着时什么也不做） */
  private closeDeleteConfirm() {
    this.deleteConfirmDialog?.destroy();
    this.deleteConfirmDialog = null;
  }

  /** 真删：服务端成功 → 本地缓存与列表同步更新；失败则列表保持原样（提示由网络层给出） */
  private async confirmDeleteRole(roleId: string) {
    const roleName = this.roleSummaries.find((item) => item.id === roleId)?.name ?? "";
    try {
      await RoleApi.remove(roleId);
    } catch (error) {
      console.warn(`[RoleSelector] 删除角色失败：${describeError(error)}`);
      this.refreshManageControls();
      return;
    }
    StorageManager.deleteRole(roleId);
    // 删掉的正是当前选中的角色 → 名称/等级与「开始游戏」按钮一起复位，否则留下一个打不开的选中态
    if (this.ownerRoleSelectedId === roleId) this.clearSelectedRole();
    GameUiHelper.createTip("role_delete_done_tip", { name: roleName });
    await this.loadRoles();
  }

  //#endregion

  createRoleUI() {
    if (this.createView) return;
    this.createView = this.createCreateRoleView();
  }

  /** 拼装创建角色弹窗视图（动态弹窗：点「创建角色」才建；几何见 roleSelectorLayout.createDialog） */
  private createCreateRoleView(): RoleSelectorCreateView {
    const layout = roleSelectorLayout.createDialog;
    // 弹窗主体：矢量面板（与右侧角色面板同一套底板，不再用整图背景）
    const dialog = GameUiHelper.createDialogPanel(layout.name, layout.size);
    dialog.setPosition(layout.position.x, layout.position.y, 0);
    this.node.addChild(dialog);
    // 标题（文字）+ 金色下划线
    dialog.addChild(UiHelper.createLabel(`${layout.name}_title`, getText(layout.title.textKey), T.text[1], layout.title.fontSize, layout.title.position, layout.title.size));
    const underline = UiHelper.createNode(`${layout.name}_title_line`, layout.titleUnderline.position, layout.titleUnderline.size);
    const underlineGraphics = underline.addComponent(Graphics);
    underlineGraphics.fillColor = T.gold[3];
    underlineGraphics.rect(-layout.titleUnderline.size.width / 2, -layout.titleUnderline.size.height / 2, layout.titleUnderline.size.width, layout.titleUnderline.size.height);
    underlineGraphics.fill();
    dialog.addChild(underline);
    // 分组小字：性别 / 职业（左对齐，起点 = 面板左缘 + 18）
    dialog.addChild(UiHelper.createLabel(`${layout.name}_gender_label`, getText(layout.genderLabel.textKey), T.text[3], layout.genderLabel.fontSize, layout.genderLabel.position, layout.genderLabel.size, Label.HorizontalAlign.LEFT));
    dialog.addChild(UiHelper.createLabel(`${layout.name}_occupation_label`, getText(layout.occupationLabel.textKey), T.text[3], layout.occupationLabel.fontSize, layout.occupationLabel.position, layout.occupationLabel.size, Label.HorizontalAlign.LEFT));
    // 性别文字胶囊（node.name = SEX 枚举值；显示名复用 label_sex_boy / label_sex_girl）
    const sexKeys = [SEX.BOY, SEX.GRIL];
    const sexOptionNodes = this.createTextOptionRow(
      `${layout.name}_sex`,
      sexKeys,
      (key) => getText(key === SEX.BOY ? "label_sex_boy" : "label_sex_girl"),
      layout.genderOptions,
    );
    dialog.addChild(sexOptionNodes.row);
    // 职业文字胶囊（显示名取 configs/role.occupations 的 name：战士 / 魔法师 / 道士）
    const occupationKeys = [OECCUPATION.ZHAN, OECCUPATION.FA, OECCUPATION.DAO];
    const occupationOptionNodes = this.createTextOptionRow(
      `${layout.name}_occupation`,
      occupationKeys,
      (key) => occupations.get(key as OECCUPATION)!.name,
      layout.occupationOptions,
    );
    dialog.addChild(occupationOptionNodes.row);
    // 名称分组小字 + 输入框（与登录页账号 / 密码同一套矢量底，UiHelper.createVectorInputField）
    dialog.addChild(UiHelper.createLabel(`${layout.name}_name_label`, getText(layout.nameInputLabel.textKey), T.text[3], layout.nameInputLabel.fontSize, layout.nameInputLabel.position, layout.nameInputLabel.size, Label.HorizontalAlign.LEFT));
    const nameInput = UiHelper.createVectorInputField(layout.nameInput.placeholder, layout.nameInput.position, layout.nameInput.size);
    dialog.addChild(nameInput.node);
    // 创建按钮（矢量朱红主按钮；默认压暗，输入名称后恢复）+ 取消按钮（ghost，关闭弹窗）
    const createLayout = layout.createButton;
    const createButton = GameUiHelper.createToneButton(createLayout.name, getText("label_role_create"), createLayout.position, createLayout.size, createLayout.fontSize, "primary");
    createButton.on(Node.EventType.TOUCH_END, () => void this.createRole());
    dialog.addChild(createButton);
    const cancelLayout = layout.cancelButton;
    const cancelButton = GameUiHelper.createToneButton(cancelLayout.name, getText("label_confirm_cancel"), cancelLayout.position, cancelLayout.size, cancelLayout.fontSize, "ghost");
    cancelButton.on(Node.EventType.TOUCH_END, () => this.cancelCreateRoleUI());
    dialog.addChild(cancelButton);

    const view: RoleSelectorCreateView = {
      dialog,
      nameInput: nameInput.input,
      sexOptionNodes: sexOptionNodes.pills,
      occupationOptionNodes: occupationOptionNodes.pills,
      selectedSex: SEX.BOY,
      selectedOccupation: OECCUPATION.ZHAN,
      createButton,
      cancelButton,
    };
    // 点胶囊换选中值并重画两态（不弹说明图、不播预览动画）
    sexOptionNodes.pills.forEach((pill) => {
      pill.on(Node.EventType.TOUCH_END, () => {
        view.selectedSex = pill.name;
        this.refreshTextOptions(sexOptionNodes.pills, view.selectedSex);
      }, this);
    });
    occupationOptionNodes.pills.forEach((pill) => {
      pill.on(Node.EventType.TOUCH_END, () => {
        view.selectedOccupation = pill.name;
        this.refreshTextOptions(occupationOptionNodes.pills, view.selectedOccupation);
      }, this);
    });
    // 默认选中第一颗（男 / 战士）：显式刷一遍两态
    this.refreshTextOptions(view.sexOptionNodes, view.selectedSex);
    this.refreshTextOptions(view.occupationOptionNodes, view.selectedOccupation);
    return view;
  }

  /**
   * 一行文字选项胶囊：横排居中，node.name = 枚举 key（点选后由 refreshTextOptions 重画）
   *
   * 胶囊名**必须是纯枚举值**：refreshTextOptions 按它比对选中态，createRole() 也直接拿它当
   * SEX / OECCUPATION 提交（曾错带 baseName 前缀，默认「男 / 战士」因此永远匹配不上）。
   * 胶囊底是 createRoundedPanel 的 Graphics，两态重画直接清了重画（与登录页职业标签同一套视觉：
   * 选中 = 面板底 + 金描边 + 亮字，未选中 = 透明底 + 弱线 + 灰字）。
   */
  private createTextOptionRow(
    baseName: string,
    keys: string[],
    labelFor: (key: string) => string,
    options: { positionY: number; pillSize: Size; spacing: number },
  ): { row: Node; pills: Node[] } {
    const row = new Node(`${baseName}_options`);
    row.setPosition(0, options.positionY, 0);
    const pills = keys.map((key, index) => {
      const pill = createRoundedPanel(key, options.pillSize, T.overlay.transparent, T.line[2], options.pillSize.height / 2);
      pill.setPosition((index - (keys.length - 1) / 2) * (options.pillSize.width + options.spacing), 0, 0);
      pill.addChild(UiHelper.createLabel(`${key}_label`, labelFor(key), T.text[3], T.fontSize.f14, new Vec2(), options.pillSize));
      SoundManager.bindClick(pill);
      blockClickThrough(pill);
      row.addChild(pill);
      return pill;
    });
    return { row, pills };
  }

  /** 整行选项的两态重画：选中 = 面板底 + 金描边 + 亮字，未选中 = 透明底 + 弱线 + 灰字 */
  private refreshTextOptions(pills: Node[], selectedKey: string): void {
    pills.forEach((pill) => {
      const active = pill.name === selectedKey;
      const size = pill.getComponent(UITransform)!.contentSize;
      const graphics = pill.getComponent(Graphics)!;
      graphics.clear();
      // 未选中补暗底（稿的胶囊是暗底描边；纯透明底会让 1px 描边无处落、实机也不渲染）
      UiHelper.paintRoundedPanel(graphics, size, size.height / 2, active ? T.surface[3] : T.surface[2], active ? T.gold[3] : T.line[2]);
      const label = pill.getChildByName(`${pill.name}_label`)!.getComponent(Label)!;
      label.color = active ? T.text[1] : T.text[3];
    });
  }

  cancelCreateRoleUI() {
    if (!this.createView) return;
    this.createView.dialog.destroy();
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
    // 读取表单（名字来自输入框；职业与性别是视图上记着的选中枚举值）
    const occupation = (this.createView.selectedOccupation || OECCUPATION.ZHAN) as OECCUPATION;
    const sex = (this.createView.selectedSex || SEX.BOY) as SEX;
    const name = this.createView.nameInput.getComponent(EditBox).string.trim();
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
    const hasName = Boolean(this.createView.nameInput.getComponent(EditBox).string.trim());
    const opacity = this.createView.createButton.getComponent(UIOpacity) ?? this.createView.createButton.addComponent(UIOpacity);
    opacity.opacity = hasName ? 255 : 140;
  }
}

/** 角色卡实例引用：prefab 实例节点 + RoleCard 数据接口 + 卡内立绘（选中态切换用） */
interface RoleCardEntry {
  node: Node;
  card: RoleCard;
  preview: Node | null;
}

/** 创建角色弹窗视图引用（本组件拼装并持有；选项为文字胶囊，选中值记在视图上） */
interface RoleSelectorCreateView {
  dialog: Node;
  nameInput: Node;
  /** 性别 / 职业文字胶囊节点（node.name = SEX / OECCUPATION 枚举值） */
  sexOptionNodes: Node[];
  occupationOptionNodes: Node[];
  /** 当前选中的性别 / 职业（枚举值；默认男 / 战士） */
  selectedSex: string;
  selectedOccupation: string;
  createButton: Node;
  cancelButton: Node;
}
