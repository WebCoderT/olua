import type { RoleDerived, RoleDerivedAttributes } from "../api";
import { Card, Notice } from "./ui";

/** 服务端重算里的一项：键 + 中文名 + 它是不是 [下限, 上限] 区间 */
interface AttributeRow {
  key: keyof RoleDerivedAttributes;
  label: string;
  hint?: string;
  range?: boolean;
}

/**
 * 属性面板的展示顺序（不是服务端字段的声明顺序）
 *
 * 与 `role-attributes.ts` 的 `RoleAttributeSummary` 一一对应，但按「看一个人有多强」的
 * 习惯排：存活 → 三条攻击 → 三条防御 → 战斗力。**服务端出口里有什么就显示什么**
 * （含只跟等级走的 `maxMp`），不在前端替服务端决定哪几项才算数。
 *
 * 2026-12-16 起只显示服务端现算的那一份：客户端已经完全不参与属性计算（战斗力除外），
 * 「存档旧值 vs 重算值」的偏差对照不再展示 —— 那个偏差是存档时机/配置漂移造成的，
 * 不是玩家说了算，摆出来只会让人误以为有两套真相。服务端 derived 也不再产出
 * reported / mismatch 字段，从数据源头到界面都只有一个真相。
 */
const ATTRIBUTE_ROWS: AttributeRow[] = [
  { key: "maxHp", label: "最大生命值" },
  { key: "hpRecover", label: "生命回复", hint: "点/秒" },
  { key: "maxMp", label: "最大魔法值" },
  { key: "physicalAttack", label: "物理攻击", range: true },
  { key: "magicAttack", label: "魔法攻击", range: true },
  { key: "taoistAttack", label: "道术攻击", range: true },
  { key: "physicalDefense", label: "物理防御", range: true },
  { key: "magicDefense", label: "魔法防御", range: true },
  { key: "taoistDefense", label: "道术防御", range: true },
  { key: "combat", label: "战斗力" },
];

/** 服务端重算那一栏的文本（区间属性写成 `14 ~ 20`） */
function serverTextOf(attributes: RoleDerivedAttributes, row: AttributeRow): string {
  const value = attributes[row.key];
  if (row.range) return Array.isArray(value) ? `${value[0]} ~ ${value[1]}` : "—";
  return typeof value === "number" ? String(value) : "—";
}

/**
 * 一张属性表（紧凑模式会把 10 行拆成两张并排，所以抽出来）
 */
function AttributeTable({
  rows,
  derived,
  cell,
  dense,
}: {
  rows: AttributeRow[];
  derived: RoleDerived;
  cell: string;
  dense: boolean;
}) {
  const attributes = derived.attributes;
  return (
    <table className={`w-full border-collapse ${dense ? "text-xs" : "min-w-[26rem] text-sm"}`}>
      <thead>
        <tr className="border-b border-line text-left text-xs text-ink-5">
          <th className={`${cell} font-medium`}>属性</th>
          <th className={`${cell} font-medium`}>服务端重算</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="border-b border-line/60 last:border-0">
            <td className={`${cell} text-ink-4`}>
              {row.label}
              {row.hint ? <span className="ml-1 text-xs text-ink-6">（{row.hint}）</span> : null}
            </td>
            <td className={`${cell} font-medium tabular-nums text-ink-1`}>
              {attributes ? serverTextOf(attributes, row) : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 战斗属性卡片：**服务端按当前输入重算的那一份**（只读）
 *
 * 客户端从 #541 起不再计算属性，2026-12-16 起管理端也不再展示「存档旧值」对照 ——
 * 界面上只有服务端现算的一个真相。装备 id 在配置里查不到时仍给出提示：那几件不参与计算，
 * 属性会少算一截，这与偏差对照无关，是真正值得运营看一眼的异常。
 *
 * `dense`：角色详情要「一屏看完」，所以行高压到最紧、10 行拆成两张并排。
 */
export function RoleAttributesCard({
  derived,
  dense = false,
  bare = false,
}: {
  derived: RoleDerived;
  dense?: boolean;
  /** 并进「角色」卡的那一档：只读、竖排紧凑列表（一行一个属性，值靠右） */
  bare?: boolean;
}) {
  const attributes = derived.attributes;
  const { unknownEquipmentIds } = derived;
  const cell = dense ? "py-1 pr-3" : "py-2 pr-4";
  // 紧凑模式拆两半：前 5 行左、后 5 行右（存活 / 三条攻击 在左，防御 / 战斗力 在右）
  const half = Math.ceil(ATTRIBUTE_ROWS.length / 2);
  const columns = dense ? [ATTRIBUTE_ROWS.slice(0, half), ATTRIBUTE_ROWS.slice(half)] : [ATTRIBUTE_ROWS];

  // 只留装备配置异常提示（与「存档 vs 重算」偏差无关）
  const notices = (
    <div className="flex flex-col gap-2">
      {unknownEquipmentIds.length > 0 ? (
        <Notice tone="warn">
          {`有 ${unknownEquipmentIds.length} 件装备的 id 在服务端配置里查不到，这几件不参与计算（属性会少算一截）：${unknownEquipmentIds.join("、")}`}
        </Notice>
      ) : null}
    </div>
  );

  if (bare) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[10px] uppercase tracking-wide text-ink-5">战斗属性（服务端重算 · 只读）</p>
        {notices}
        <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {ATTRIBUTE_ROWS.map((row) => (
            <div key={row.key} className="flex items-baseline justify-between gap-2 rounded px-1 py-0.5">
              <dt className="truncate text-[11px] text-ink-4">
                {row.label}
                {row.hint ? <span className="text-[10px] text-ink-6">（{row.hint}）</span> : null}
              </dt>
              <dd className="shrink-0 text-xs font-medium tabular-nums text-ink-1">
                {attributes ? serverTextOf(attributes, row) : "—"}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  return (
    <Card
      dense={dense}
      title="战斗属性（服务端重算）"
      description={
        dense
          ? "按已保存的存档现算；改完点「保存改动」这里立刻更新。"
          : "按已保存的存档现算（等级 / 装备 / 战魂 / 称号 / 军衔）。上面的字段改完点「保存改动」这里就立刻更新，不用等客户端同步。"
      }
    >
      {notices}
      <div
        className={`${dense ? "mt-2" : "mt-3"} grid grid-cols-1 gap-x-4`}
        // auto-fit 而不是断点：卡片可能被放进窄栏（那里只能单列）、也可能占满右侧一大块（两列更省高度）。
        // 按**可用宽度**决定，不按视口宽度
        style={dense ? { gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" } : undefined}
      >
        {columns.map((rows, index) => (
          <div key={index} className="overflow-x-auto">
            <AttributeTable rows={rows} derived={derived} cell={cell} dense={dense} />
          </div>
        ))}
      </div>
    </Card>
  );
}
