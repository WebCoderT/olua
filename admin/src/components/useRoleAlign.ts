import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ensureRoleAlign, roleAlignOf, roleAlignVersion, subscribeRoleAlign } from "../api";
import type { RoleAlignSex } from "../api";
import type { RoleAlignGeometry } from "./roleAlignGeometry";

/**
 * 裸模几何（#1656）：**库里已保存的**对齐值优先，没调过才用出厂值
 *
 * 四件事，缺一件都会让参考物与游戏对不上：
 *  1. `useSyncExternalStore` 订阅版本 —— 数据比首帧晚到时也要重画，否则整页停在出厂位置；
 *  2. `useMemo` 按版本号缓存 —— `roleAlignOf` 每次都新建数组，不缓存会让下游的 `useMemo`
 *     （画布取景）与 `useCallback`（逐帧 `draw`）每秒重建几十次；
 *  3. 挂载时 `ensureRoleAlign()` —— Layout 登录后已预拉一次，这里是「直接打开这个页面」的兜底
 *     （ensure 幂等，重复调只是一次内存判断）；
 *  4. `roleAlignOf` **同步**读 —— 预览逐帧重画，等不了 Promise；没到手先按出厂值摆。
 */
export function useRoleAlign(sex: RoleAlignSex = "1"): RoleAlignGeometry {
  const version = useSyncExternalStore(subscribeRoleAlign, roleAlignVersion);
  useEffect(() => {
    void ensureRoleAlign();
  }, []);
  return useMemo(() => roleAlignOf(sex), [sex, version]);
}
