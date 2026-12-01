import type { ConfigAttributes } from "../api";
import { RANGE_FIELDS, SCALAR_ROWS } from "./AttributesEditor";
import type { RangeKey, ScalarKey } from "./AttributesEditor";

/**
 * 八项属性的**只读对比网格**（#1733）
 *
 * 为什么要有这个东西：称号 / 战魂配置列表是卡片网格，原来的做法是 `attributeSummary()`
 * 拼一句「生命 1200 · 物攻 10~20 · 物防 5~9」—— 只报三项。运营要判断「哪个称号更值」
 * 就得逐个点开编辑弹窗，而弹窗是**整份替换的编辑态**、一次只能看一个，正是最不适合对比的形态。
 * 被省掉的那几项恰好就是对比重心：法师的魔攻魔防、道士的道攻道防，以及 `hpRecover`
 * （它和 `maxHp` 是两回事，只露 `maxHp` 会让人以为回血项没配）。
 *
 * 三条取舍：
 *
 * 1. **八项全显示，0 也显示**。「这一项没配」本身就是对比信息 —— 藏掉 0 之后，
 *    两张卡看起来一样长，实际一个有魔攻一个没有，反而更难比。
 * 2. **短名 + 悬停全称**（`SCALAR_ROWS.short` / `RANGE_FIELDS.full`），标签与表单同源定义，
 *    这里不另写一份字典 —— 否则改名时两处会漂移。
 * 3. **两列按属性族分组**，列内 value 右对齐、等宽数字：横向扫一行是「同一个人两项」，
 *    纵向扫一列是「同类属性」，两边都能比。列顺序 = 生存 / 三攻 ‖ 回血 / 三防。
 */

/** 网格里的一格 */
type StatRow = {
  key: ScalarKey | RangeKey;
  /** 格子里的短名 */
  short: string;
  /** 悬停全称 */
  full: string;
  range: boolean;
};

function scalarRow(key: ScalarKey): StatRow {
  const row = SCALAR_ROWS.find((item) => item.key === key);
  return { key, short: row?.short ?? key, full: row?.label ?? key, range: false };
}

function rangeRow(key: RangeKey): StatRow {
  const row = RANGE_FIELDS.find((item) => item.key === key);
  return { key, short: row?.label ?? key, full: row?.full ?? key, range: true };
}

/**
 * 网格顺序（`grid-flow-col` + 4 行 → 前四项落左列、后四项落右列）
 *
 * 与编辑表单的顺序不同**是故意的**：表单从上往下填，按「先单值后区间」最顺；
 * 卡片是拿来看的，左列「活多久 + 打多疼」、右列「回多少 + 挨多疼」才是对比时的读法。
 */
const STAT_ROWS: readonly StatRow[] = [
  scalarRow("maxHp"),
  rangeRow("physicalAttack"),
  rangeRow("magicAttack"),
  rangeRow("taoistAttack"),
  scalarRow("hpRecover"),
  rangeRow("physicalDefense"),
  rangeRow("magicDefense"),
  rangeRow("taoistDefense"),
];

/** 一格的文本：区间写成 `10~20`，两端相等（含 0~0）只写一个数 */
function statText(attributes: ConfigAttributes, row: StatRow): { text: string; blank: boolean } {
  if (!row.range) {
    const value = attributes[row.key as ScalarKey] ?? 0;
    return { text: String(value), blank: value === 0 };
  }
  const range = attributes[row.key as RangeKey] ?? { min: 0, max: 0 };
  const blank = range.min === 0 && range.max === 0;
  return { text: range.min === range.max ? String(range.min) : `${range.min}~${range.max}`, blank };
}

export function AttributeStats({
  attributes,
  className,
}: {
  /** 八项属性（称号 / 战魂 / 军衔的配置行都长这样） */
  attributes: ConfigAttributes;
  /** 只追加纵向间距（`gap-y-*`）；横向槽距归这里定，别再传 `gap-x-*`（同属性会打架） */
  className?: string;
}) {
  return (
    <dl className={`grid grid-flow-col grid-rows-4 gap-x-6 ${className ?? ""}`}>
      {STAT_ROWS.map((row) => {
        const { text, blank } = statText(attributes, row);
        return (
          // 标签与数值都定宽：**组内**只有 6px、**组间**24px，扫一眼就知道哪两个数是一对。
          // 靠 `justify-between` 撑满列宽是反的 —— 数值贴到列尾，就和右边的标签挨上了。
          <div key={row.key} className="flex items-baseline gap-1.5">
            <dt className="w-7 shrink-0 text-[11px] text-ink-5" title={row.full}>
              {row.short}
            </dt>
            {/* 有值的提亮、0 值压到最弱：扫一眼就知道这一项到底配没配 */}
            <dd
              className={`legend-num w-14 shrink-0 truncate text-right text-[11px] ${blank ? "text-ink-6" : "text-ink-1"}`}
              title={`${row.full}：${text}`}
            >
              {text}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
