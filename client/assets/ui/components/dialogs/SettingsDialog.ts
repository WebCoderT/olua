import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { isValid, Node, Size } from "cc";
import SceneManager from "../../core/SceneManager";
import StorageManager from "../../core/StorageManager";
import LayerManager from "../../core/LayerManager";
import BaseDialog from "./dialog-kit";
import ConfirmDialog from "./ConfirmDialog";
import SettingsDialogBody from "./SettingsDialogBody";
import { getText } from "../../../configs/texts";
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
 * #1582 批 2b 起内容层来自 `ui/prefabs/dialogs/SettingsDialog.prefab`（`SettingsDialogBody`）：
 * 两行的底板 / 文案框 / 按钮几何都在 prefab 里，本类只写文案 + 绑两行按钮的语义。
 * #2213 起 prefab 是唯一真相：未注入或引用不全直接抛错，不再保留代码手拼兜底。
 */
/** 弹窗外壳参数（openFrame 只需 name/title/size；两行几何已烘进本体 prefab） */
const layout = {
  name: "settings_dialog",
  /** 标题与眉题（眉题全中文分区词，与标题不用词重复——标题/眉题去重口径，2026-11-18） */
  title: "设置",
  /** 稿 `.settings`：520×250 */
  size: Size.ZERO.clone().set(520, 250),
};


export default class SettingsDialog extends BaseDialog {
  /** 全站唯一实例：底栏「设置」/ 地图入口条「设置」/ ESC / NPC 共用，避免各入口各弹一扇 */
  private static sharedInstance: SettingsDialog | null = null;

  /** 取共享实例（首次调用时创建） */
  public static shared(): SettingsDialog {
    if (!SettingsDialog.sharedInstance) SettingsDialog.sharedInstance = new SettingsDialog();
    return SettingsDialog.sharedInstance;
  }

  /** 退出登录确认框（全屏模态；同一时刻最多一个） */
  private confirmDialog: ConfirmDialog | null = null;

  /** 打开/关闭弹窗 */
  open() {
    this.openFrame(layout, (dialog) => {
      this.mountPrefab(dialog);
    });
  }

  /**
   * prefab 路径（唯一路径）：实例化本体、写文案、绑两行按钮。
   * 缺 prefab / 缺件直接抛错 —— #2213 起不再有手拼兜底。
   */
  private mountPrefab(dialog: Node): void {
    const prefab = SettingsDialogBody.getPrefab();
    if (!prefab) throw new Error("[settings-dialog] SettingsDialogBody.prefab 未注入（Game.settingsDialogPrefab）");
    const node = mountPrefab(prefab);
    const view = node.getComponent(SettingsDialogBody);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[settings-dialog] SettingsDialogBody @property 引用不全（两行名称/说明/按钮）");
    }
    view.setTexts(
      { name: getText("settings_select_role"), desc: getText("settings_select_role_desc") },
      { name: getText("settings_logout"), desc: getText("settings_logout_desc") },
    );
    // 行内按钮自带鼠标通道拦穿透（ToneButton.onTap），不需要再挂 blockClickThrough
    view.selectButton?.onTap(() => this.selectRole(), this);
    view.logoutButton?.onTap(() => this.confirmLogout(), this);
    dialog.addChild(node);
  }

  /** 关闭弹窗时连确认框一起收（开着的时候点关闭键，不该留下一个盖住全屏的确认框） */
  protected onClose() {
    this.closeConfirm();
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
