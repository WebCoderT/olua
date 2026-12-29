import { mountPrefab } from "../../helpers/parts/dialog-primitives";
import { _decorator, Component, Node, Prefab, instantiate, isValid } from "cc";
import MenuRow from "../base/MenuRow";
import type { ContextMenuItem } from "../../../configs/context-menu";

const { ccclass, property } = _decorator;

/**
 * 通用右键菜单**本体**组件（#2058 建，#2061 按可用项渲染，2026-12-29 根即菜单）
 *
 * 本体是 `ui/features/shell/ContextMenuDialog.prefab`，由场景的 `contextMenuPrefab`
 * 字段静态注入（`Game.start` 注入一次）。根即菜单：九宫格底板挂根节点、纵向
 * `Layout`（VERTICAL + CONTAINER）按可见行自动收拢高度，不再有嵌套 Panel / 静态行骨架。
 *
 * 本组件**不建节点、不写几何、不写配色**（#1810 / #2265）：只从 `rowPrefab`
 * （`MenuRow.prefab`）按 `items` 实例化行、填动态文案、报完整性；行点击语义由
 * `ContextMenu` 决定（它拿 `itemRow(i)` 绑回调）。缺件 fail fast，不退回代码拼 UI。
 */
@ccclass("ContextMenuBody")
export default class ContextMenuBody extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ContextMenuBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ContextMenuBody.prefab;
  }

  /** 菜单行模板（`MenuRow.prefab`，编辑器拖入） */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /** 本次渲染的行实例（顺序 = items 顺序） */
  private rows: MenuRow[] = [];

  /** 契约字段名单（fail-fast 文案用） */
  public static readonly contractFields = ["rowPrefab"] as const;

  /** 缺失的 @property 名单（只报真正没拖入的那几件） */
  public missingRefs(): string[] {
    return ContextMenuBody.contractFields.filter((key) => !this[key]);
  }

  /** 引用齐全才用（缺一项就 fail fast，不打第二套菜单） */
  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }

  /** 实例化 prefab + 校验引用 + 按可用项铺行（控制器唯一入口；失败返回 null 由调用方抛错） */
  public static mount(items: ContextMenuItem[]): { node: Node; body: ContextMenuBody } | null {
    const prefab = ContextMenuBody.prefab;
    if (!prefab) return null;
    const node = mountPrefab(prefab);
    const body = node.getComponent(ContextMenuBody);
    const missing = body ? body.missingRefs() : ContextMenuBody.contractFields.slice();
    if (!body || missing.length > 0) {
      node.destroy();
      return null;
    }
    body.apply(items);
    return { node, body };
  }

  /** 按配置表写动态数据（文案 / danger）；几何全部由根节点 Layout 负责 */
  public apply(items: ContextMenuItem[]): void {
    for (const row of this.rows) {
      if (isValid(row.node)) row.node.destroy();
    }
    this.rows = [];
    if (!this.rowPrefab) {
      throw new Error("[context-menu] ContextMenuBody.rowPrefab 未绑定（请拖入 MenuRow.prefab）");
    }
    for (const item of items) {
      const node = instantiate(this.rowPrefab);
      this.node.addChild(node);
      const row = node.getComponent(MenuRow);
      if (!row || !row.isComplete()) {
        node.destroy();
        throw new Error("[context-menu] MenuRow.prefab 引用不全（请补拖 labelNode）");
      }
      row.setRow(item.label, item.danger);
      this.rows.push(row);
    }
  }

  /** 取某项的行组件（绑点击用） */
  public itemRow(index: number): MenuRow | null {
    return this.rows[index] ?? null;
  }
}
