import SoundManager from "../SoundManager";
import RoleUIManager from "../RoleUIManager";
import { Role } from "../../../entities/Role";
import { BagCell } from "../../../types/good";
import { tidyBagGrid } from "../../../configs/items";
import { RoleApi } from "../../utils/net/Api";
import type { WarehouseOp, WarehouseOpResult } from "../../utils/net/ApiModels";
import GameUiHelper from "../../helpers/GameUiHelper";
import RoleCache from "./role-cache";

/**
 * 仓库服务（#1410）：存入 / 取出 / 整理三个写动作都经 runWarehouseOp 走服务端权威。
 *
 * 与背包（bag-service）同一套纪律，只是形状更小：
 * - **落点由服务端找**：存入放进仓库第一个空格、取出放进背包第一个空格 —— 客户端不自己
 *   找空格（「别再自己找空格」的口径与 unequipToBag 相同）；
 * - **整理只发排布**：排序算法复用纯函数 `configs/items.tidyBagGrid`（网格形状来自入参，
 *   背包仓库通用），服务端只验守恒；
 * - **成功整份抄回** `bag + warehouse + revision`：存取必然同时动两个容器，只抄一半
 *   就会出现「背包少了一件、仓库没多出来」的中间态；
 * - 失败提示由请求层弹（服务端 message 优先），这里只区分「有没有变动」。
 */
class WarehouseService {
  /**
   * 仓库操作的统一出口（#1410）：发出 `role.warehouseOp` 并把服务端那份结果抄回本地
   *
   * `bag` / `warehouse` 都是服务端独占字段（见服务端 role-authority 的 SERVER_INVENTORY_FIELDS）：
   * 本地改完会被下一次存档回填成库里的值 —— 三个动作都必须经过这里。
   * 不在这里刷界面：调用方各自收尾（两边网格都要刷新），由它们接 refresh。
   *
   * @returns 服务端结果；失败（含乐观锁、被踢、校验拒绝）返回 null，提示已由请求层弹过
   */
  private static async runWarehouseOp(role: Role, body: Omit<WarehouseOp, "revision">): Promise<WarehouseOpResult | null> {
    let result: WarehouseOpResult;
    try {
      result = await RoleApi.warehouseOp(role.id, { ...body, revision: role.revision });
    } catch {
      return null; // 失败提示已由请求层弹过（非 silent 请求）
    }
    const data = result.data as Record<string, unknown>;
    if (Array.isArray(data.bag)) role.bag = data.bag as typeof role.bag;
    if (Array.isArray(data.warehouse)) role.warehouse = data.warehouse as typeof role.warehouse;
    role.revision = result.revision;
    return result;
  }

  /** 仓库内容转成接口要的**稀疏格子**（整理提交用：空格不报；与 bag-service.sparseBagCells 同一形状） */
  private static sparseWarehouseCells(warehouse: BagCell[][]): Array<{ row: number; col: number; id: string; count: number }> {
    const cells: Array<{ row: number; col: number; id: string; count: number }> = [];
    warehouse.forEach((line, row) =>
      line.forEach((cell, col) => {
        if (cell) cells.push({ row, col, id: cell.id, count: Math.max(1, cell.count) });
      }),
    );
    return cells;
  }

  /**
   * 把背包某一格存入仓库（当前在线角色；落点 = 仓库第一个空格，由服务端决定）
   *
   * @param row 背包行
   * @param col 背包列
   * @returns 是否存入成功（空格子 / 仓库满 / 请求失败返回 false，失败原因已由请求层弹出）
   */
  static async depositToWarehouse(row: number, col: number): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role || !role.bag[row]?.[col]) return false;
    const result = await WarehouseService.runWarehouseOp(role, { action: "deposit", row, col });
    if (!result) return false;
    RoleCache.updateOnlineRole(role);
    // 存取同时动背包与仓库两个容器，两边一起刷（仓库没开时 refresh 自己会忽略）
    RoleUIManager.refreshBag();
    RoleUIManager.refreshWarehouse();
    // 搬格音（#685）：与背包拖动同一个 key —— 玩家听到的是「东西挪好了」；服务端接受之后才响
    void SoundManager.play("bag_resort");
    return true;
  }

  /**
   * 把仓库某一格取出到背包（当前在线角色；落点 = 背包第一个空格，由服务端决定）
   *
   * @param row 仓库行
   * @param col 仓库列
   * @returns 是否取出成功（空格子 / 背包满 / 请求失败返回 false，失败原因已由请求层弹出）
   */
  static async withdrawFromWarehouse(row: number, col: number): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role || !role.warehouse[row]?.[col]) return false;
    const result = await WarehouseService.runWarehouseOp(role, { action: "withdraw", row, col });
    if (!result) return false;
    RoleCache.updateOnlineRole(role);
    RoleUIManager.refreshBag();
    RoleUIManager.refreshWarehouse();
    void SoundManager.play("bag_resort");
    return true;
  }

  /**
   * 一键整理仓库（当前在线角色）
   *
   * 排序算法复用 `configs/items.tidyBagGrid`（合并同类可叠加物 → 按等级/部位排序 → 从第一格铺满；
   * 网格形状来自入参，28×11 的仓库照用）。本地先算一遍「没变动就不发请求」，与背包同一口径。
   * @returns 是否有变动（无角色/仓库为空/整理前后一致/请求失败时返回 false）
   */
  static async tidyWarehouse(): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    if (WarehouseService.warehouseIsEmpty(role.warehouse)) return false;
    const before = WarehouseService.warehouseSignature(role.warehouse);
    const arranged = tidyBagGrid(role.warehouse);
    if (WarehouseService.warehouseSignature(arranged) === before) return false;
    if (!(await WarehouseService.runWarehouseOp(role, { action: "tidy", cells: WarehouseService.sparseWarehouseCells(arranged) }))) {
      return false;
    }
    RoleCache.updateOnlineRole(role);
    RoleUIManager.refreshWarehouse();
    GameUiHelper.createTip("bag_tidy_tip");
    void SoundManager.play("bag_resort");
    return true;
  }

  /** 仓库是否一件东西都没有（空仓库没什么可整理的） */
  private static warehouseIsEmpty(warehouse: BagCell[][]): boolean {
    return !warehouse.some((row) => row.some((cell) => !!cell));
  }

  /**
   * 仓库内容指纹（整理前后比对用）：与 bag-service.bagSignature 同一规则 ——
   * 空格也占一位（`·`），否则「只是散着放」的仓库会被误判成「已经很整齐」
   */
  private static warehouseSignature(warehouse: BagCell[][]): string {
    let signature = "";
    warehouse.forEach((row) =>
      row.forEach((cell) => {
        signature += cell ? `${cell.id}x${cell.count},` : "·";
      }),
    );
    return signature;
  }
}

export default WarehouseService;
