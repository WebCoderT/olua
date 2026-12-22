import { useEffect, useMemo, useState } from "react";
import type { AdminSnapshot, AdminRoleRealtime } from "../api/realtimeMonitor";
import { realtimeMonitor } from "../api/realtimeMonitor";
import type { RoleDerived, RoleDerivedAttributes } from "../api";
import { Modal } from "./Modal";
import { Badge } from "./ui";

/**
 * 角色详情里的「属性明细」弹窗（2026-12-23）
 *
 * 两列口径严格分开，前端零计算：
 * - **服务端属性** = 管理端接口返回的 `derived.attributes`，按存档输入现算（等级 / 装备 /
 *   战魂 / 称号 / 军衔 / 时装 / 卡片），**不含状态倍率**；
 * - **实时属性** = 实时进程推的 `adminSnapshot.attributes`，与 roleUpdate 同源，
 *   走 `summarizeOnlineAttributes`，**含当前技能状态的倍率**。
 *
 * 「计算顺序」逐项写出这条属性从等级曲线一路加到面板、再乘状态的顺序，
 * 让「为什么客户端显示 163%」这类问题能在这一张表里直接查到源头。
 */
type AttrKey = keyof RoleDerivedAttributes;

interface AttributeRow {
  key: AttrKey;
  label: string;
  /** [下限, 上限] 区间属性 */
  range?: boolean;
  /** 0~1 比例按百分比显示 */
  percent?: boolean;
  /** 从输入到面板、再到实时的计算顺序 */
  order: string;
}

const FULL_SOURCE = "① 等级曲线（累计等级）→ ② +装备 → ③ +战魂 → ④ +称号 → ⑤ +军衔 → ⑥ +时装 → ⑦ +卡片";
const RANGE_SOURCE = "① 等级曲线 [下限, 上限] → ② +装备（两端分别加）→ ③ +战魂 / 称号 / 军衔 / 时装 / 卡片（两端分别加）";

const ATTRIBUTE_ROWS: AttributeRow[] = [
  { key: "maxHp", label: "最大生命值", order: `${FULL_SOURCE} → ⑧ 实时：×状态倍率(maxHp)` },
  { key: "hpRecover", label: "生命回复", order: `${FULL_SOURCE} → ⑧ 实时：×状态倍率(hpRecover)` },
  {
    key: "maxMp",
    label: "最大魔法值",
    order: "① 等级曲线（装备 / 战魂 / 称号 / 军衔 / 时装 / 卡片都不参与）→ ② 实时：×状态倍率(maxMp)",
  },
  { key: "physicalAttack", label: "物理攻击", range: true, order: `${RANGE_SOURCE} → ④ 实时：两端各×状态倍率` },
  { key: "magicAttack", label: "魔法攻击", range: true, order: `${RANGE_SOURCE} → ④ 实时：两端各×状态倍率` },
  { key: "taoistAttack", label: "道术攻击", range: true, order: `${RANGE_SOURCE} → ④ 实时：两端各×状态倍率` },
  { key: "physicalDefense", label: "物理防御", range: true, order: `${RANGE_SOURCE} → ④ 实时：两端各×状态倍率` },
  { key: "magicDefense", label: "魔法防御", range: true, order: `${RANGE_SOURCE} → ④ 实时：两端各×状态倍率` },
  { key: "taoistDefense", label: "道术防御", range: true, order: `${RANGE_SOURCE} → ④ 实时：两端各×状态倍率` },
  {
    key: "critRate",
    label: "暴击率",
    percent: true,
    order: "① 卡片暴击率百分点 ÷100 → ② 夹到 0~1 → ③ 实时：×状态倍率(critRate)后再夹 0~1",
  },
  {
    key: "critDamage",
    label: "暴击倍率",
    percent: true,
    order: "① 卡片暴伤百分点 ÷100 → ② 取 max(1, …) → ③ 实时：×状态倍率(critDamage)后再取 ≥1",
  },
  {
    key: "defIgnore",
    label: "破甲比例",
    percent: true,
    order: "① 卡片破防百分点 ÷100 → ② 夹到 0~1 → ③ 实时：不随状态倍率变化",
  },
  {
    key: "combat",
    label: "战斗力",
    order: "① 九项面板按权重表加权求和（服务端存档那份）→ ② 实时：按状态放大后的面板重算",
  },
];

function formatValue(row: AttributeRow, value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (row.range) {
    return Array.isArray(value) ? `${value[0]} ~ ${value[1]}` : String(value);
  }
  if (row.percent && typeof value === "number") return `${+(value * 100).toFixed(2)}%`;
  return typeof value === "number" || typeof value === "string" ? String(value) : "—";
}

export function RoleAttributeBreakdown({
  open,
  onClose,
  roleId,
  online,
  derived,
}: {
  open: boolean;
  onClose: () => void;
  roleId: string;
  online: boolean;
  derived: RoleDerived;
}) {
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  useEffect(() => realtimeMonitor.onSnapshot(setSnapshot), []);
  // 弹窗打开且角色在线才订阅实时快照；单例 start 幂等，与 RoleRealtimeCard 共用一条连接。
  useEffect(() => {
    if (open && online) realtimeMonitor.start();
  }, [open, online]);

  const live = useMemo<AdminRoleRealtime["attributes"] | null>(
    () => snapshot?.roles.find((role) => role.roleId === roleId)?.attributes ?? null,
    [snapshot, roleId],
  );
  const server = derived.attributes;
  const unknownIds = derived.unknownEquipmentIds;

  return (
    <Modal
      open={open}
      title="属性明细与计算顺序"
      hint="服务端属性 = 按存档现算（不含状态）；实时属性 = 在线快照（含状态倍率）。逐项列出从等级曲线到最终面板的计算顺序。"
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-4">
        <Badge tone="jade">服务端：{server ? "已现算" : "等级不在曲线中"}</Badge>
        <Badge tone={online && live ? "jade" : undefined}>实时：{online ? (live ? "已连接" : "等待快照") : "角色离线"}</Badge>
        {unknownIds.length > 0 ? (
          <span className="text-warn">{unknownIds.length} 件装备 id 查不到属性，未参与计算：{unknownIds.join("、")}</span>
        ) : null}
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="text-ink-4">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 text-left font-medium">属性</th>
              <th className="py-2 pr-3 text-left font-medium">服务端属性</th>
              <th className="py-2 pr-3 text-left font-medium">实时属性</th>
              <th className="py-2 text-left font-medium">计算顺序</th>
            </tr>
          </thead>
          <tbody>
            {ATTRIBUTE_ROWS.map((row) => (
              <tr key={row.key} className="border-b border-line/60 last:border-0 align-top">
                <td className="py-1.5 pr-3 whitespace-nowrap text-ink-2">{row.label}</td>
                <td className="py-1.5 pr-3 whitespace-nowrap font-medium tabular-nums text-ink-1">
                  {formatValue(row, (server as Record<string, unknown> | null)?.[row.key])}
                </td>
                <td className="py-1.5 pr-3 whitespace-nowrap font-medium tabular-nums text-ink-1">
                  {live ? formatValue(row, (live as Record<string, unknown>)[row.key]) : "—"}
                </td>
                <td className="py-1.5 leading-relaxed text-ink-4">{row.order}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
