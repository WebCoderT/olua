import { instantiate, isValid, Label, Node, Size, Vec2 } from "cc";
import { T } from "../../../configs/layout/tokens";
import SceneManager from "../../core/SceneManager";
import StorageManager from "../../core/StorageManager";
import UiHelper from "../../helpers/UiHelper";
import GameUiHelper from "../../helpers/GameUiHelper";
import LayerManager from "../../core/LayerManager";
import BaseDialog from "./dialog-kit";
import ConfirmDialog from "./ConfirmDialog";
import SettingsDialogBody from "./SettingsDialogBody";
import { getText } from "../../../configs/texts";
import type { ToneKey } from "../../../configs/layout/sizes";
import { logoutToLogin } from "../../utils/net/NetworkSetup";

/**
 * 设置弹窗（稿 21-settings；底部导航「设置」入口 / ESC 打开）
 *
 * 两行动作（2026-11-18 用户拍板的确认口径）：
 * - **选择角色**：直接执行 —— 清本地的在线角色标记并回选角场景（与被踢下线的兜底同一条路径，
 *   见 RoleSync.onKicked）；角色进度在 Game 场景卸载时由 RoleSync.flush 统一推给服务端，不丢。
 * - **退出登录**：先弹确认框，确认后走 `logoutToLogin()`（先吊销服务端令牌，再清本地会话回登录）。
 *
 * 同一时间只保留一个实例（重复打开先关旧的）；确认框挂 UI 层顶层（全屏模态）。
 *
 * #1582 批 2b 起内容层优先来自 `ui/prefabs/dialogs/SettingsDialog.prefab`（`SettingsDialogBody`）：
 * 两行的底板 / 文案框 / 按钮几何都在 prefab 里，本类只写文案 + 绑两行按钮的语义。
 * prefab 未注入或引用不全时退回原来的「代码手拼」路径（`createActionRow`）。
 */
/** 弹窗布局（#1893 自 configs/layout/dialogs/system.ts 迁入），单组件独享就地内联 */
const layout = {
  name: "settings_dialog",
  /** 标题与眉题（眉题全中文分区词，与标题不用词重复——标题/眉题去重口径，2026-11-18） */
  title: "设置",
  /** 稿 `.settings`：520×250 */
  size: new Size(520, 250),
  /** 两行动作的公共几何：行底板 478×64、中心 x=0、第一行中心 y=16、行间距（中心距）72 */
  rows: {
    /** 选择角色行（按钮 = 金键：常规主动作；点击直接执行，不二次确认——2026-11-18 用户拍板） */
    select: {
      name: "settings_select_row",
      y: 16,
      button: { name: "settings_select_button", tone: "gold" as const },
    },
    /** 退出登录行（按钮 = 危险档：暗朱底；点击弹确认框再执行） */
    logout: {
      name: "settings_logout_row",
      y: -56,
      button: { name: "settings_logout_button", tone: "danger" as const },
    },
    /** 行底板尺寸与两侧内距（名称/说明左对齐起点、按钮右对齐终点） */
    width: 478,
    height: 64,
    /** 名称列 / 说明列：左对齐文本框（中心 x、宽）与上下偏移 */
    name: { x: -95, width: 260, height: 20, offsetY: 12, fontSize: T.fontSize.f14, color: T.text[1] },
    desc: { x: -89, width: 272, height: 16, offsetY: -11, fontSize: T.fontSize.f11, color: T.text[3] },
    /** 行内按钮（右侧）：100×32，中心距行右缘 66（行宽 400 → 按钮 x = 134） */
    buttonSize: new Size(100, 32),
    buttonFontSize: T.fontSize.f12,
    buttonX: 173,
  },
};


export default class SettingsDialog extends BaseDialog {
  /** 退出登录确认框（全屏模态；同一时刻最多一个） */
  private confirmDialog: ConfirmDialog | null = null;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(layout, (dialog) => {
      if (this.mountPrefab(dialog)) return;
      dialog.addChild(
        this.createActionRow(layout.rows.select, getText("settings_select_role"), getText("settings_select_role_desc"), () => this.selectRole()),
      );
      dialog.addChild(this.createActionRow(layout.rows.logout, getText("settings_logout"), getText("settings_logout_desc"), () => this.confirmLogout()));
    });
  }

  /**
   * prefab 路径：实例化本体、写文案、绑两行按钮
   *
   * @returns 成功 true；prefab 未注入 / 引用不全时 false（调用方退回手拼）
   */
  private mountPrefab(dialog: Node): boolean {
    const prefab = SettingsDialogBody.getPrefab();
    if (!prefab) {
      console.warn("SettingsDialog: settingsDialogPrefab 未注入（Game.settingsDialogPrefab），退回代码手拼（#1582）");
      return false;
    }
    const node = instantiate(prefab);
    const view = node.getComponent(SettingsDialogBody);
    if (!view || !view.isComplete()) {
      console.warn("SettingsDialog: prefab @property 引用不全，退回代码手拼（#1582）");
      node.destroy();
      return false;
    }
    view.setTexts(
      { name: getText("settings_select_role"), desc: getText("settings_select_role_desc") },
      { name: getText("settings_logout"), desc: getText("settings_logout_desc") },
    );
    // 行内按钮自带鼠标通道拦穿透（ToneButton.onTap），不需要再挂 blockClickThrough
    view.selectButton?.onTap(() => this.selectRole(), this);
    view.logoutButton?.onTap(() => this.confirmLogout(), this);
    dialog.addChild(node);
    return true;
  }

  /** 关闭弹窗时连确认框一起收（开着的时候点关闭键，不该留下一个盖住全屏的确认框） */
  protected onClose() {
    this.closeConfirm();
  }

  /** 一行动作（代码手拼路径）：玻璃底板 + 名称/说明（左，左对齐）+ 行内按钮（右） */
  private createActionRow(row: (typeof layout.rows)["select"] | (typeof layout.rows)["logout"], nameText: string, descText: string, onTap: () => void) {
    const size = new Size(layout.rows.width, layout.rows.height);
    const node = UiHelper.createNode(row.name, new Vec2(0, row.y), size);
    // 行底板：HUD 常驻件同款玻璃底（半透明暖褐 + 一圈弱金线；弹窗里要暗一档，不抢标题）
    node.addChild(GameUiHelper.createGlassPlate(`${row.name}_plate`, size, 0));
    const { name, desc, buttonSize, buttonFontSize, buttonX } = layout.rows;
    node.addChild(
      UiHelper.createLabel(`${row.name}_name`, nameText, name.color, name.fontSize, new Vec2(name.x, name.offsetY), new Size(name.width, name.height), Label.HorizontalAlign.LEFT),
    );
    node.addChild(
      UiHelper.createLabel(`${row.name}_desc`, descText, desc.color, desc.fontSize, new Vec2(desc.x, desc.offsetY), new Size(desc.width, desc.height), Label.HorizontalAlign.LEFT),
    );
    const tone: ToneKey = row.button.tone === "gold" ? "gold" : "danger";
    const button = GameUiHelper.createToneButton(row.button.name, nameText, new Vec2(buttonX, 0), buttonSize, buttonFontSize, tone);
    button.on(Node.EventType.TOUCH_END, onTap, this);
    node.addChild(button);
    return node;
  }

  /** 选择角色：清在线角色标记并回选角场景（进度由 Game 场景卸载时的 RoleSync.flush 收尾） */
  private selectRole() {
    this.close();
    StorageManager.clearOnlineRole();
    SceneManager.loadScene("RoleSelector");
  }

  /** 退出登录：弹确认框（2026-11-18 用户拍板只给退出加确认），确认后吊销令牌回登录 */
  private confirmLogout() {
    if (this.confirmDialog && isValid(this.confirmDialog)) return;
    const confirm = new ConfirmDialog({
      title: getText("settings_logout_confirm_title"),
      message: getText("settings_logout_confirm_text"),
      confirmText: getText("settings_logout"),
      cancelText: getText("label_confirm_cancel"),
      // ConfirmDialog 先关自己再回调；这里再收掉引用与设置弹窗（人都要走登录了，弹窗不必留）
      onConfirm: () => {
        this.confirmDialog = null;
        this.close();
        logoutToLogin();
      },
      onCancel: () => {
        this.confirmDialog = null;
      },
    });
    this.confirmDialog = confirm;
    LayerManager.addDialogToUILayer(confirm);
  }

  /** 收掉确认框（没开着时什么也不做） */
  private closeConfirm() {
    if (this.confirmDialog && isValid(this.confirmDialog)) this.confirmDialog.destroy();
    this.confirmDialog = null;
  }
}
