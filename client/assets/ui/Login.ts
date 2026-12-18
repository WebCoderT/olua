import { _decorator, Component, EditBox, Label, Node, Prefab, Sprite, sys, UIOpacity, isValid, tween } from "cc";
import GameUiHelper from "./helpers/GameUiHelper";
import UiHelper from "./helpers/UiHelper";
import StorageManager from "./core/StorageManager";
import SceneManager from "./core/SceneManager";
import SoundManager from "./core/SoundManager";
import { loginLayout } from "../configs/scenes";
import { TIPS } from "./helpers/parts/tip-fx";
import { getText } from "../configs/texts";
import { AuthApi, AnnouncementApi, GameConfigApi, ZoneApi } from "./utils/net/Api";
import type { AuthResult, Zone } from "./utils/net/Api";
import type { AnnouncementView } from "../configs/announcement";
import { buildAnnouncementViews } from "../configs/announcement";
import { describeError } from "./utils/net/ApiError";
import { installNetwork } from "./utils/net/NetworkSetup";
import Session from "./utils/net/Session";
import { blockClickThrough } from "./utils/input/UiHit";
import FloatingTextView from "./components/common/FloatingTextView";
import { InputField } from "./components/common/InputField";
import AnnouncementNoticeDialog from "./components/dialogs/AnnouncementNoticeDialog";
import AnnouncementNoticeBody from "./components/dialogs/AnnouncementNoticeBody";
import ZoneSelectDialog from "./components/dialogs/ZoneSelectDialog";
import ZoneSelectBody from "./components/dialogs/ZoneSelectBody";
import ZoneStore from "./core/ZoneStore";
const { ccclass, property } = _decorator;

/** 「记住账号」的本机键（只记账号名，**密码从不落盘**；空 = 不记住） */
const REMEMBERED_ACCOUNT_KEY = "login_remembered_account";

/**
 * 登录逻辑组件（#1815 起界面全部静态化，本文件只接线）
 *
 * 账号体系统一走服务端（见 ui/utils/net）：登录/注册成功后把令牌存进 Session，
 * 请求层随后自动带上它 —— 客户端不再自己造账号，也不再硬编码任何地址。
 * 登录与注册共用一对输入框，submitting 标记防连点重复提交。
 *
 * **界面全部在 prefab 里**（#1815 用户口径：常驻 HUD 不许代码生成）：整个登录页
 * 在 `ui/prefabs/scenes/LoginView.prefab`（挂 Login 组件作根），场景里挂这份 prefab
 * 的实例 —— 编辑器打开 Login 场景直接可见可改（双击实例还能进 prefab 改本体）。
 * 本组件通过 `@property({type: Node})` 引用需要动数据的节点（文字回填 / 显隐 /
 * 两态切换 / 点击接线），实例内部的组件（EditBox / Label / Sprite / ToneButton）
 * 拿不到组件引用，统一按节点 `getComponent` 现取。
 *
 * **运行时只做四类事**：
 * 1. 接线：bindClick（点击音 + 防穿透）与主按钮 TOUCH_END（ToneButton 工厂已带点击音）；
 * 2. 行为配置双保险：EditBox 的 inputMode / inputFlag prefab 里已序列化，这里再显式设一遍，
 *    编辑器手工改 prefab 时不至于悄悄丢掩码；
 * 3. 数据回填：区名 / 状态、公告滚动行、配置版本、记住账号、职业说明文案 —— 全是
 *    `label.string` / `node.active` 这类数据接口，不摆位置不摆尺寸；
 * 4. 弹窗：公告提醒与选服弹窗的本体 prefab 注入（登录场景独有，Game 不在场）。
 *
 * **本页就选好区**（#1009）：面板里那颗「选服」按钮点它开选服弹窗。
 * 登录前没有令牌，所以列表用公共的 `GET /zones`（区名 / 状态 / 推荐）——
 * 拿不到「我在这区有几个角色」，也不需要：进哪个区由玩家定，角色列表进选角场景再拉。
 * 登录成功之后先按这个区落一次 `POST /zones/select`（见 submit → applyZone），
 * 选角页的 `GET /roles` 才是这个区的角色。
 *
 * **真实数据**：区服列表 `GET /zones`、公告栏 `GET /announcements/active`（拉不到或没有
 * 生效中公告就整条隐藏）、顶栏版本 `GET /game-config/version`（拉不到隐藏胶囊）。
 * 「忘记密码 / 游戏修复 / 协议入口」客户端暂无对应功能，先飘字说明（暂时放置，
 * 重开条件：官网账号中心 / 资源校验 / 协议页落地）。
 */
@ccclass("Login")
export class Login extends Component {
  /**
   * 登录公告提醒**本体** prefab（#1578）：遮罩 / 底板 / 眉题 / 标题 / 列表槽位 / 条目模板 /
   * 滚动列表 / 「知道了」全在 prefab。这个弹窗只挂在登录场景（`Game` 不在场），所以注入点在本组件。
   * 未绑定时 AnnouncementNoticeDialog 直接抛错（#2213 起不再有手拼兜底）。
   */
  @property({ type: Prefab })
  announcementNoticePrefab: Prefab | null = null;

  /**
   * 选服弹窗**本体** prefab（#1586 批 2c）：遮罩 / 面板 / 标题说明 / 滚动列表 / 取消键 /
   * 行与角标两份模板全在 prefab。与公告同一个理由 —— 这个弹窗只在登录页打开（`Game` 不在场），
   * 注入点在本组件。未绑定时 ZoneSelectDialog 退回代码手拼。
   */
  @property({ type: Prefab })
  zoneSelectDialogPrefab: Prefab | null = null;

  /**
   * 飘字 prefab（#2287）：登录页没有 Game 组件，createTip 的 prefab 注入点只能在本组件。
   * 未绑定时飘字工厂 fail-fast（不留手拼兜底）。
   */
  @property({ type: Prefab })
  floatingTextPrefab: Prefab | null = null;

  /** 账号 / 密码输入框（节点上挂 cc.EditBox） */
  @property({ type: Node })
  accountInputNode: Node | null = null;
  @property({ type: Node })
  passwordInputNode: Node | null = null;

  /** 顶栏：版本胶囊（拉取失败整颗隐藏）+ 版本文字 + 背景音开关 + 喇叭图标 */
  @property({ type: Node })
  versionPillNode: Node | null = null;
  @property({ type: Node })
  versionLabelNode: Node | null = null;
  @property({ type: Node })
  musicButtonNode: Node | null = null;
  @property({ type: Node })
  musicIconNode: Node | null = null;

  /** 职业预览标签容器（数组顺序与 loginLayout.hero.classTabs.classes 一一对应）与说明文字 */
  @property([Node])
  classTabNodes: Node[] = [];
  @property({ type: Node })
  classDescNode: Node | null = null;

  /** 公告栏整条（无公告隐藏）与滚动行文字 */
  @property({ type: Node })
  noticeBarNode: Node | null = null;
  @property({ type: Node })
  noticeLineNode: Node | null = null;

  /** 选服按钮容器与区名 / 状态文字（loadZones 回填） */
  @property({ type: Node })
  serverButtonNode: Node | null = null;
  @property({ type: Node })
  serverNameNode: Node | null = null;
  @property({ type: Node })
  serverStatusNode: Node | null = null;

  /** 记住账号行：勾选框（两态换图）/ 文案；忘记密码入口 */
  @property({ type: Node })
  rememberCheckboxNode: Node | null = null;
  @property({ type: Node })
  rememberLabelNode: Node | null = null;
  @property({ type: Node })
  forgotNode: Node | null = null;

  /** 主按钮 / 注册 / 游戏修复 */
  @property({ type: Node })
  loginButtonNode: Node | null = null;
  @property({ type: Node })
  registerNode: Node | null = null;
  @property({ type: Node })
  repairNode: Node | null = null;

  /** 底部条协议入口（点击飘字说明；顺序同 loginLayout.bottombar.links） */
  @property([Node])
  bottombarLinkNodes: Node[] = [];

  /** 账号 / 密码输入框的 InputField 组件（#1826 封装件，实例根节点上现取；EditBox 与图标槽都在组件里） */
  private get accountField(): InputField | null {
    return this.accountInputNode?.getComponent(InputField) ?? null;
  }
  private get passwordField(): InputField | null {
    return this.passwordInputNode?.getComponent(InputField) ?? null;
  }

  /** 账号输入框的 EditBox */
  private get accountInput(): EditBox | null {
    return this.accountField?.editBox ?? null;
  }

  /** 密码输入框的 EditBox */
  private get passwordInput(): EditBox | null {
    return this.passwordField?.editBox ?? null;
  }

  /** 是否正在提交（登录与注册互斥） */
  private submitting = false;
  /** 公告提醒弹窗（进登录页时把生效中的重要公告摊开给玩家看，见该类的说明） */
  private announcementNotice = new AnnouncementNoticeDialog();
  /** 选服弹窗（#1009）：点面板里的「选服」按钮才开，不自动弹 */
  private zoneDialog = new ZoneSelectDialog();
  /** 当前选中的区（列表还没拉到 / 拉失败时为 null —— 登录后按服务端记着的区走） */
  private pickedZone: Zone | null = null;
  /** 活区数（≥2 才响应选服按钮；单区服点了也是它） */
  private zoneCount = 0;
  /** 公告栏待轮换的公告标题 */
  private noticeLines: string[] = [];
  private noticeIndex = 0;
  /** 记住账号勾选态 */
  private rememberChecked = false;
  /** 密码显隐：当前状态 */
  private passwordVisible = false;
  start() {
    // 公告提醒弹窗本体 prefab（#1578）：本场景自己注入（Game 不在场）
    AnnouncementNoticeBody.setPrefab(this.announcementNoticePrefab);
    // 选服弹窗本体 prefab（#1586）：同上，登录页专用
    ZoneSelectBody.setPrefab(this.zoneSelectDialogPrefab);
    // 飘字 prefab（#2287）：本场景自己注入，createTip / createErrorTipText 走 prefab + View
    FloatingTextView.setPrefab(this.floatingTextPrefab);
    // 全局接线（幂等）：令牌失效回登录场景、请求失败统一飘字
    installNetwork();
    // 已有登录态（页面被误刷新 / 意外重载）→ 直接回选角，不让人重输账号密码。
    // 令牌若已过期，选角场景的请求会吃 401 → 网络层清会话并送回本场景，过期会话自然兜底
    if (Session.isLoggedIn) {
      SceneManager.loadScene("RoleSelector");
      return;
    }
    // 登录场景背景音（#683）：配置来自公开接口 `GET /game-config/audio`（登录页没有玩家令牌，
    // 快照拉不到），`play` 内部先补配置再播，所以这里不用 await —— 背景音晚半秒起来比登录页
    // 晚半秒出现好。已登录走上面的分支，不会响。
    // #1953：声音开关是全局本机偏好，prefab 烘的是「开」态图标；上次关着时这里要把图标换回来。
    // `play` 内部有同一条闸门，关着自然不出声，不用在这里另判一遍。
    if (!SoundManager.isEnabled()) this.swapIcon(this.musicIconNode, loginLayout.topbar.music.iconOff);
    void SoundManager.play("login_bgm");
    this.configureInputs();
    this.wireClicks();
    // 职业标签默认激活第一颗（战士）：两态底板切 active + 说明文案对齐
    this.selectClass(loginLayout.hero.classTabs.classes[0].key);
    // 走到这里必然没有登录态（上方已拦截直接跳选角）：清掉上个账号的角色缓存与选中标记，
    // 避免换账号时串号 —— 有登录态的刷新不动会话，角色缓存本来就在内存里（#1297），
    // 随刷新清空了，选角页重新拉列表、进游戏经 RoleApi.select 重取完整数据
    StorageManager.clear();
    // 「记住账号」：把上次记住的账号名填回输入框（密码从不落盘，每次都要重输）
    this.restoreRememberedAccount();
    // 公告提醒：拉取「生效中的重要公告」（公共接口，无需令牌），有就弹、没有或拉取失败就静默 ——
    // 不 await：公告不该拖慢登录页的出现，也不阻塞账号密码输入
    void this.announcementNotice.open(this.node);
    // 区服列表（公共接口，无需令牌）：不 await 也不阻塞登录 —— 拉不到就不显示区名，
    // 登录后按服务端记着的区走（角色列表本来也按那个区拉）
    void this.loadZones();
    // 公告栏滚动行（公共接口）：与公告提醒弹窗同一份「生效中公告」，只取标题轮换展示
    void this.loadNoticeLines();
    // 顶栏配置版本（公开接口）：拉不到就隐藏胶囊，不显示编造的版本号
    void this.loadVersionPill();
    // 全局字体（#1636）：弹窗是运行时挂进来的，这里接管后续新增节点（飘字字体已烘进 FloatingText.prefab，#2287）
  }

  //#region 交互接线（点击目标全在 prefab 里，这里只登记事件）

  /** 输入框行为双保险：掩码 / 单行 prefab 里已序列化，运行时再显式设一遍（见类注释） */
  private configureInputs(): void {
    const account = this.accountInput;
    if (account) {
      account.inputMode = EditBox.InputMode.SINGLE_LINE;
      account.inputFlag = EditBox.InputFlag.DEFAULT;
      // Web 端编辑期引擎会藏 Label 改用 DOM input，旧运行时工厂的「Label 常显」补救
      // 之前由输入框工厂内部接 —— 界面静态化后由这里显式接（密码框不走这套，
      // 掩码圆点依赖 DOM 显示，见 UiHelper.keepLabelVisibleWhileEditing 注释）
      UiHelper.keepLabelVisibleWhileEditing(this.accountInputNode!, account);
    }
    const password = this.passwordInput;
    if (password) {
      password.inputMode = EditBox.InputMode.SINGLE_LINE;
      password.inputFlag = EditBox.InputFlag.PASSWORD;
    }
  }

  /**
   * 统一的可点元素接线：点击音（#685）+ 鼠标通道拦截（防穿透）+ 触摸响应
   *
   * 与 ZoneSelectDialog 的行同一套口径：blockClickThrough 要在本文件里显式写出来，
   * tools/audit-ui-click-through.cjs 才能在注册点看到鼠标通道登记。
   * 主按钮是例外：ToneButton 实例在工厂里已登记点击音，再走 bindClick 会响两声，
   * 只挂 TOUCH_END。
   */
  private wireClicks(): void {
    this.bindClick(this.musicButtonNode, () => this.toggleMusic());
    this.bindClick(this.passwordField?.suffixNode ?? null, () => this.togglePasswordVisible());
    this.bindClick(this.rememberCheckboxNode, () => this.toggleRemember());
    this.bindClick(this.rememberLabelNode, () => this.toggleRemember());
    this.bindClick(this.forgotNode, () => GameUiHelper.createTip("login_forgot_tip"));
    this.bindClick(this.serverButtonNode, () => void this.openZonePicker());
    this.bindClick(this.registerNode, () => void this.register());
    this.bindClick(this.repairNode, () => GameUiHelper.createTip("login_repair_tip"));
    // 职业标签：数组顺序与 loginLayout.hero.classTabs.classes 一一对应（生成器同序映射）
    this.classTabNodes.forEach((node, index) => {
      const cls = loginLayout.hero.classTabs.classes[index];
      if (cls) this.bindClick(node, () => this.selectClass(cls.key));
    });
    // 底部条协议入口：客户端暂无对应功能，飘字说明（暂时放置，见类注释的重开条件）
    this.bottombarLinkNodes.forEach((node) => this.bindClick(node, () => GameUiHelper.createTip("login_link_todo_tip")));
    if (this.loginButtonNode && isValid(this.loginButtonNode, true)) {
      this.loginButtonNode.on(Node.EventType.TOUCH_END, () => void this.login(), this);
    }
  }

  private bindClick(node: Node | null, onPress: () => void): void {
    if (!node || !isValid(node, true)) return;
    SoundManager.bindClick(node);
    blockClickThrough(node);
    node.on(Node.EventType.TOUCH_END, onPress, this);
  }

  /** 职业预览：换选中态与说明文案（两态 = 两枚底板实例切 active，运行时零重画） */
  private selectClass(key: string): void {
    const { palette, hero } = loginLayout;
    hero.classTabs.classes.forEach((cls, index) => {
      const node = this.classTabNodes[index];
      if (!node || !isValid(node, true)) return;
      const active = cls.key === key;
      // 两态底板（#1788 模式）：plate_idle / plate_active 同处一个容器，切 active 即换态
      const idle = node.getChildByName("plate_idle");
      const activePlate = node.getChildByName("plate_active");
      if (idle) idle.active = !active;
      if (activePlate) activePlate.active = active;
      // 文字与图标跟两态走（烘的是全亮骨白图标，未选中 tint 到 58%，与文字同一套）
      const labelNode = node.getChildByName(`login_class_tab_${cls.key}_label`);
      if (labelNode) labelNode.getComponent(Label)["color"] = active ? palette.ink : palette.muted;
      const iconNode = node.getChildByName(`login_class_tab_${cls.key}_icon`);
      if (iconNode) {
        const icon = iconNode.getComponent(Sprite);
        if (icon) icon["color"] = active ? palette.ink : palette.muted;
      }
    });
    const descKey = loginLayout.hero.classTabs.classes.find((cls) => cls.key === key)?.descKey;
    const descNode = this.classDescNode;
    if (descKey && descNode && isValid(descNode, true)) descNode.getComponent(Label).string = getText(descKey);
  }

  /** 密码显隐：切换掩码并换眼睛图（睁眼 = 亮金那张） */
  private togglePasswordVisible(): void {
    this.passwordVisible = !this.passwordVisible;
    const editBox = this.passwordInput;
    if (editBox) editBox.inputFlag = this.passwordVisible ? EditBox.InputFlag.DEFAULT : EditBox.InputFlag.PASSWORD;
    this.swapIcon(this.passwordField?.suffixNode ?? null, this.passwordVisible ? loginLayout.panel.eye.iconOn : loginLayout.panel.eye.icon);
  }

  /** 记住账号：切勾选态并换勾选框图（真正落盘在登录成功之后，见 persistRememberedAccount） */
  private toggleRemember(): void {
    this.rememberChecked = !this.rememberChecked;
    const checkbox = loginLayout.panel.remember.checkbox;
    this.swapIcon(this.rememberCheckboxNode, this.rememberChecked ? checkbox.iconChecked : checkbox.icon);
  }

  /**
   * 背景音开关（#1953：与小地图「声音」按钮共用一条全局真相）
   *
   * 关：`SoundManager.setEnabled(false)` 自己停掉正在播的登录曲；
   * 开：闸门解除但不会补播，所以这里显式再起一次本场景的背景音。
   * 图标与提示都按翻转后的状态走，不再有只属于本页的 `muted`。
   */
  private toggleMusic(): void {
    const enabled = SoundManager.toggleEnabled();
    if (enabled) void SoundManager.play("login_bgm");
    this.swapIcon(this.musicIconNode, enabled ? loginLayout.topbar.music.icon : loginLayout.topbar.music.iconOff);
    GameUiHelper.createTip(enabled ? "login_music_on_tip" : "login_music_off_tip");
  }

  /** 两态换图：加载目标 PNG 后替换 spriteFrame（加载失败保持原图，不闪白） */
  private swapIcon(node: Node | null, src: string): void {
    const sprite = node?.getComponent(Sprite);
    if (!sprite || !isValid(sprite, true)) return;
    UiHelper.loadSprite(src, (frame) => {
      if (isValid(sprite, true)) sprite["spriteFrame"] = frame;
    });
  }

  /** 「记住账号」回填：把上次记住的账号名填进输入框并勾上勾选框 */
  private restoreRememberedAccount(): void {
    const remembered = sys.localStorage.getItem(REMEMBERED_ACCOUNT_KEY);
    if (!remembered) return;
    this.rememberChecked = true;
    this.swapIcon(this.rememberCheckboxNode, loginLayout.panel.remember.checkbox.iconChecked);
    const editBox = this.accountInput;
    if (editBox && isValid(editBox.node, true)) editBox.string = remembered;
  }

  /** 登录成功后按勾选态落盘（只记账号名，密码从不落盘） */
  private persistRememberedAccount(username: string): void {
    if (this.rememberChecked) sys.localStorage.setItem(REMEMBERED_ACCOUNT_KEY, username);
    else sys.localStorage.removeItem(REMEMBERED_ACCOUNT_KEY);
  }

  /** 主按钮压暗 / 恢复（提交期间禁止视觉上的重复点击） */
  private setLoginButtonDimmed(dimmed: boolean): void {
    const node = this.loginButtonNode;
    if (!node || !isValid(node, true)) return;
    const opacity = node.getComponent(UIOpacity) ?? node["addComponent"](UIOpacity);
    opacity["opacity"] = dimmed ? 140 : 255;
  }

  //#endregion

  //#region 真实数据（区服 / 公告 / 版本）

  /**
   * 拉一次活区列表，选默认区并刷新选服按钮（#1009）
   *
   * 默认区优先级：
   * 1. **本机记着的那个区**（`ZoneStore`，还开放）—— 玩家上次自己选的，最该被尊重；
   * 2. **运营推荐区**（`recommended`，还开放）—— 新玩家 / 记录失效时的落点，运营想让新人
   *    去哪个区用这个标志表达，不靠客户端猜；
   * 3. **最新的开放区**（id 最大 = 最后建的）。
   *
   * 拉不到列表只提示一句、不阻塞登录：这时按钮上不显示区名，登录后按服务端记着的区继续。
   */
  private async loadZones(): Promise<void> {
    let zones: Zone[];
    try {
      zones = await ZoneApi.list();
    } catch (error) {
      console.warn(`[Login] 区服列表加载失败（登录后按服务端记着的区进入）：${describeError(error)}`);
      GameUiHelper.createTip("zone_load_failed_tip");
      return;
    }
    if (!isValid(this.node)) return;
    this.zoneCount = zones.length;
    const target = this.pickDefaultZone(zones);
    if (!target) return;
    this.pickedZone = target;
    // 记在本机：按钮文案与游戏内（榜单 / 帮会标题）都要用区名
    ZoneStore.set(target.id, target.name);
    this.renderServerButton();
  }

  /** 默认区（优先级见 loadZones 的注释）；一个开放区都没有时返回 null */
  private pickDefaultZone(zones: Zone[]): Zone | null {
    const open = zones.filter((zone) => zone.status === "open");
    const remembered = ZoneStore.get();
    const rememberedHit = remembered ? open.find((zone) => zone.id === remembered.id) : undefined;
    if (rememberedHit) return rememberedHit;
    const recommended = open.find((zone) => zone.recommended);
    if (recommended) return recommended;
    // 最新的开放区：id 自增，最大 = 最后建的
    return open.length > 0 ? open.reduce((newest, zone) => (zone.id > newest.id ? zone : newest)) : null;
  }

  /**
   * 刷新选服按钮文案
   *
   * 区名还没拿到时保持「正在获取…」占位；选好区显示区名 + 开放状态。
   * 多区才响应点击（单区服弹出来也只有它自己，见 openZonePicker）。
   */
  private renderServerButton(): void {
    const nameNode = this.serverNameNode;
    if (!nameNode || !isValid(nameNode, true)) return;
    if (!this.pickedZone) return;
    nameNode.getComponent(Label).string = this.pickedZone.name;
    const statusNode = this.serverStatusNode;
    if (statusNode && isValid(statusNode, true)) {
      statusNode.getComponent(Label).string =
        this.pickedZone.status === "open" ? getText("zone_status_open") : getText("zone_status_maintenance");
    }
  }

  /** 打开选服弹窗（单区服不响应：弹出来也只有它自己） */
  private async openZonePicker(): Promise<void> {
    if (this.zoneCount < 2) return;
    await this.zoneDialog.open(this.node, this.pickedZone?.id ?? null, (zone) => this.onZonePicked(zone));
  }

  /** 选好区之后：只刷新按钮文案（落服务端在登录成功之后，见 applyZone） */
  private onZonePicked(zone: Zone): void {
    this.pickedZone = zone;
    this.renderServerButton();
  }

  /**
   * 公告栏滚动行：拉「生效中的公告」（公共接口，silent —— 拉不到整条隐藏，与公告提醒弹窗同口径），
   * 取标题做轮换文案；一条都没有时整条隐藏，不摆空架子
   */
  private async loadNoticeLines(): Promise<void> {
    let views: AnnouncementView[] = [];
    try {
      const list = await AnnouncementApi.active({ silent: true });
      // 已读记录不参与（登录页的公告栏只是展示，不影响游戏内的已读角标）
      views = buildAnnouncementViews(list, []);
    } catch (error) {
      console.warn(`[Login] 公告栏拉取失败（整条隐藏）：${describeError(error)}`);
      return;
    }
    if (!isValid(this.node)) return;
    this.noticeLines = views.map((view) => view.title);
    const bar = this.noticeBarNode;
    if (!bar || !isValid(bar, true)) return;
    if (this.noticeLines.length === 0) {
      bar.active = false;
      return;
    }
    this.noticeIndex = 0;
    this.renderNoticeLine();
    this.scheduleNoticeRoll();
  }

  /** 渲染当前轮到的那条公告标题 */
  private renderNoticeLine(): void {
    const lineNode = this.noticeLineNode;
    if (!lineNode || !isValid(lineNode, true)) return;
    lineNode.getComponent(Label).string = this.noticeLines[this.noticeIndex] ?? "";
  }

  /** 到点轮换下一条（淡出 → 换文案 → 淡入 → 再排下一次）；只有一条公告时不轮换 */
  private scheduleNoticeRoll(): void {
    if (this.noticeLines.length < 2) return;
    this.scheduleOnce(() => this.rollNoticeLine(), loginLayout.hero.notice.rollMs / 1000);
  }

  private rollNoticeLine(): void {
    const lineNode = this.noticeLineNode;
    if (!lineNode || !isValid(lineNode, true)) return;
    const fade = loginLayout.hero.notice.fadeMs / 1000;
    const opacity = lineNode.getComponent(UIOpacity) ?? lineNode["addComponent"](UIOpacity);
    tween(opacity)
      .to(fade, { opacity: 0 })
      .call(() => {
        this.noticeIndex = (this.noticeIndex + 1) % this.noticeLines.length;
        this.renderNoticeLine();
      })
      .to(fade, { opacity: 255 })
      .call(() => this.scheduleNoticeRoll())
      .start();
  }

  /** 顶栏配置版本（公开接口）：拉取成功回填文字，失败整颗隐藏 */
  private async loadVersionPill(): Promise<void> {
    try {
      const result = await GameConfigApi.version({ auth: false });
      const labelNode = this.versionLabelNode;
      if (labelNode && isValid(labelNode, true)) {
        labelNode.getComponent(Label).string = getText(loginLayout.topbar.version.textKey, { version: result.version });
      }
    } catch (error) {
      console.warn(`[Login] 配置版本拉取失败（隐藏版本胶囊）：${describeError(error)}`);
      const pill = this.versionPillNode;
      if (pill && isValid(pill, true)) pill.active = false;
    }
  }

  //#endregion

  //#region 登录 / 注册（逻辑与整版改版前一致）

  /** 登录 */
  async login() {
    const credentials = this.readCredentials();
    if (!credentials) return;
    this.setLoginButtonDimmed(true);
    try {
      await this.submit(() => AuthApi.login({ username: credentials.username, password: credentials.password }));
    } finally {
      this.setLoginButtonDimmed(false);
    }
  }

  /** 注册（成功后直接进选角场景，无需再登录一次） */
  async register() {
    const credentials = this.readCredentials();
    if (!credentials) return;
    // 注册只建账号：区是角色的属性，建角落在登录页选好的那个区（#1009）
    await this.submit(() => AuthApi.register({ username: credentials.username, password: credentials.password }));
  }

  /** 读输入框（为空时提示并返回 null） */
  private readCredentials(): { username: string; password: string } | null {
    const username = this.readUsername();
    const password = this.passwordInput?.string ?? "";
    if (!username || !password) {
      GameUiHelper.createTip("login_input_empty_tip");
      return null;
    }
    return { username, password };
  }

  /** 取账号输入框的账号名（落「记住账号」用；已去首尾空白） */
  private readUsername(): string {
    return this.accountInput?.string.trim() ?? "";
  }

  /**
   * 提交登录 / 注册
   * 成功后存会话、按登录页选的区落一次，再进选角场景；失败由网络层统一飘字
   * （服务端文案如「账号或密码错误」直接展示）
   */
  private async submit(action: () => Promise<AuthResult>) {
    if (this.submitting) return;
    this.submitting = true;
    // 点击音不在这里（#685 移到 SoundManager.bindClick）：可点元素的点击音都在 wireClicks 里
    // 登记好了；在这里再播一次会响两声
    try {
      const result = await action();
      Session.save(result.token, result.account);
      this.persistRememberedAccount(this.readUsername());
      // 区必须在进选角页之前落地：GET /roles 按「当前浏览区」过滤，晚一步拉到的就是另一个区
      const fellBack = await this.applyZone();
      // 兜底换过区就先等飘字走完：飘字挂在本场景的 Canvas 上，立刻换场景会把它一起销毁
      // （与 RoleSelector.backToLoginWhenUnreachable 同一个坑）
      if (fellBack) await this.waitTipGone();
      SceneManager.loadScene("RoleSelector");
    } catch (error) {
      console.warn(`[Login] 提交失败：${describeError(error)}`);
    } finally {
      this.submitting = false;
    }
  }

  /** 等一条飘字「上浮 + 淡出」走完（时长见 TIPS，与 createTip 用的是同一组数） */
  private waitTipGone(): Promise<void> {
    const duration = TIPS.messageMoveDuration + TIPS.messageFadeDuration;
    return new Promise((resolve) => this.scheduleOnce(() => resolve(), duration));
  }

  /**
   * 把登录页选的区落到服务端（#1009）
   *
   * 登录前没有令牌，只能记在本机；拿到令牌后立刻 `POST /zones/select` ——
   * 之后选角页的 `GET /roles` 拉到的就是这个区的角色（选角页不再自己对齐区）。
   *
   * **失败不挡进游戏**：网络层已经飘过服务端文案（维护 / 关闭 / 已合并）。这时重拉一次
   * 区列表，若这个区确实进不去，就换一个还能进的并飘字说明；换不了就按服务端记着的区继续 ——
   * 区服系统出问题不该让人卡在登录页。
   *
   * @returns 是否换了兜底区（调用方据此决定要不要等飘字走完再换场景）
   */
  private async applyZone(): Promise<boolean> {
    const zone = this.pickedZone;
    if (!zone) return false;
    try {
      await ZoneApi.select({ zoneId: zone.id });
      return false;
    } catch (error) {
      console.warn(`[Login] 选定区服切换失败：${describeError(error)}`);
    }
    const fallback = await this.pickFallbackZone(zone.id);
    if (!fallback) return false;
    try {
      await ZoneApi.select({ zoneId: fallback.id });
      ZoneStore.set(fallback.id, fallback.name);
      GameUiHelper.createTip("zone_fallback_tip", { from: zone.name, to: fallback.name });
      return true;
    } catch (error) {
      console.warn(`[Login] 兜底区服切换失败（按服务端记着的区继续）：${describeError(error)}`);
      return false;
    }
  }

  /**
   * 换一个还能进的区（推荐 → 最新开放区）
   *
   * 两个前提：这个区**确实进不去了**（不在列表里 / 已不是开放状态），而且还有别的开放区。
   * 区还在开放就返回 null —— 那次失败多半是网络抖动，不能因为一次抖动把玩家换到别的区。
   */
  private async pickFallbackZone(failedId: number): Promise<Zone | null> {
    let zones: Zone[];
    try {
      zones = await ZoneApi.list();
    } catch {
      return null;
    }
    const failed = zones.find((zone) => zone.id === failedId);
    if (failed && failed.status === "open") return null;
    const open = zones.filter((zone) => zone.status === "open");
    if (open.length === 0) return null;
    const recommended = open.find((zone) => zone.recommended);
    return recommended ?? open.reduce((newest, zone) => (zone.id > newest.id ? zone : newest));
  }

  //#endregion
}
