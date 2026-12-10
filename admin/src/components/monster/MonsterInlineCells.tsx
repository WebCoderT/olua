import { useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent, ReactNode } from "react";
import { Select } from "../ui";
import { toastError } from "../../store/toast";
import { createEditSession, rangeText, toCount } from "./inline-edit";

/**
 * 怪物列表的「双击就地改」（#2069）
 *
 * ## 为什么要有
 *
 * 列表拆成一项一列之后（#2067），改一个数却仍要走：「编辑」→ 弹窗 → 滚到属性网格 →
 * 改那两个框 → 保存。调平衡时最常见的动作恰恰是「把这只的物攻上调 2 点、那只的魔防加厚」，
 * 一轮下来弹窗开关十几次。
 *
 * ## 交互口径（三条，缺一条就会误写库）
 *
 * 1. **双击进编辑**：单击不触发 —— 表格行本来就要能一眼扫过，点一下就掉进输入框反而碍事。
 * 2. **回车 / 失焦保存，Esc 取消**；值没变就不发请求（PATCH 也是网络 IO）。
 * 3. **同一轮只结算一次**（`createEditSession`）：`Enter` / `Esc` 之后 input 立刻卸载，
 *    而浏览器在元素被移除时仍可能补派一次 `blur` —— 不拦就会「刚按 Esc 取消，结果写进了库」。
 *
 * 校验两边都做，但分工不同：这里只拦「必然被服务端拒」的（区间上下限反了、负数取整），
 * 权威仍在服务端（`0 ≤ min ≤ max`、等级 1~1000、生命 ≥ 1），拒了就把输入留在框里让人改。
 */

/**
 * 「双击进编辑、回车/失焦保存、Esc 取消」的公共状态
 *
 * `commit(save)` 由各单元格自己给：它读自己的草稿、决定要不要留在编辑态 ——
 * 返回 `true` = 留在编辑态（本地拦下了，或服务端拒了要重试），否则关闭。
 *
 * 「同一轮只结算一次」由 `createEditSession()` 管（纯逻辑在 `inline-edit.ts`，那边有单测）：
 * Enter / Esc 让 input 卸载时浏览器可能补派 blur，全靠那道闸挡住第二次提交。
 */
function useInlineEdit(commit: (save: boolean) => Promise<boolean>) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const session = useRef(createEditSession());

  const begin = () => {
    session.current.begin();
    setEditing(true);
  };

  const finish = (save: boolean) => {
    if (!session.current.claim()) return;
    void (async () => {
      setBusy(true);
      try {
        const stay = await commit(save);
        if (!stay) setEditing(false);
      } finally {
        setBusy(false);
      }
    })();
  };

  return { editing, busy, begin, finish };
}

/** 单元格的展示态：整格可双击；无权限时不给「双击修改」的暗示 */
function Display({
  text,
  label,
  disabled,
  onStart,
  stretch = true,
  children,
}: {
  text: string;
  label: string;
  disabled: boolean;
  onStart: () => void;
  /**
   * 是否占满整格（默认 true，给右对齐的数字列）。
   *
   * 「定位」那一格是 `flex` 行里的一枚徽标：占满会把后面的「主动 / 被动」挤出去，
   * 所以那边传 `false`，宽度按内容走。
   */
  stretch?: boolean;
  /** 自定义展示内容（定位列要保留那块带色的 `Badge`，而不是一串纯文字） */
  children?: ReactNode;
}) {
  return (
    <span
      className={`${stretch ? "block w-full" : "inline-block"} truncate ${disabled ? "" : "cursor-text"}`}
      title={disabled ? text : `${text}（双击修改${label}）`}
      onDoubleClick={() => {
        if (!disabled) onStart();
      }}
    >
      {children ?? text}
    </span>
  );
}

/**
 * 表格里的紧凑数字框
 *
 * 为什么不用 `Input`：它的 `py-1.5` 是按表单排版的尺寸，塞进 `td` 会把这一行从 36px 撑到 48px ——
 * 编辑一格整行跳一下。这里只压内边距，**颜色 / 边框 / 聚焦环仍是 `CONTROL_CLASS` 那套 token**，
 * 不另造一套视觉。
 */
const CELL_INPUT =
  "rounded-md border border-line-strong bg-surface-1/70 px-1.5 py-0.5 text-right text-sm text-ink-1 outline-none transition-colors hover:border-gold-dim focus:border-gold focus:ring-1 focus:ring-gold/30 disabled:cursor-not-allowed disabled:opacity-50";

/** Enter 保存 / Esc 取消（两个框共用一套键处理） */
function cellKeys(finish: (save: boolean) => void) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  };
}

/** 单值属性（生命 / 等级）：双击出一个数字框 */
export function InlineNumber({
  value,
  label,
  disabled,
  onCommit,
}: {
  value: number;
  label: string;
  disabled: boolean;
  /** 返回 `false` = 写库失败（错误已由请求层提示），输入留在框里可重试 */
  onCommit: (next: number) => Promise<boolean | void>;
}) {
  const [text, setText] = useState(String(value));
  const { editing, busy, begin, finish } = useInlineEdit(async (save) => {
    if (!save) return false;
    const next = toCount(text);
    if (next === value) return false;
    return (await onCommit(next)) === false;
  });

  if (!editing) {
    return (
      <Display
        text={String(value)}
        label={label}
        disabled={disabled}
        onStart={() => {
          setText(String(value));
          begin();
        }}
      />
    );
  }

  return (
    <input
      type="number"
      min={0}
      autoFocus
      disabled={busy}
      aria-label={label}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={cellKeys(finish)}
      className={`w-20 ${CELL_INPUT}`}
    />
  );
}

/** 区间属性（六项攻防）：双击出两个数字框，`min > max` 当场拦下 */
export function InlineRange({
  range,
  label,
  disabled,
  onCommit,
}: {
  range: { min: number; max: number };
  label: string;
  disabled: boolean;
  onCommit: (next: { min: number; max: number }) => Promise<boolean | void>;
}) {
  const [minText, setMinText] = useState(String(range.min));
  const [maxText, setMaxText] = useState(String(range.max));
  const group = useRef<HTMLSpanElement>(null);
  const { editing, busy, begin, finish } = useInlineEdit(async (save) => {
    if (!save) return false;
    const min = toCount(minText);
    const max = toCount(maxText);
    // 服务端必然 400（40000「属性下限不能大于上限」），本地先拦，省一次往返
    if (min > max) {
      toastError(`${label}下限不能大于上限`);
      return true;
    }
    if (min === range.min && max === range.max) return false;
    return (await onCommit({ min, max })) === false;
  });

  /**
   * 失焦保存要区分「离开这一格」和「在格内换框」
   *
   * 两个框算**一个**单元格：改完下限按 Tab 去上限时必须还留在编辑态，
   * 不然下限一改完就被当成「失焦保存」，上限再也没法改。
   */
  const blurGroup = (event: FocusEvent<HTMLInputElement>) => {
    if (group.current?.contains(event.relatedTarget as Node | null)) return;
    finish(true);
  };

  if (!editing) {
    return (
      <Display
        text={rangeText(range)}
        label={label}
        disabled={disabled}
        onStart={() => {
          setMinText(String(range.min));
          setMaxText(String(range.max));
          begin();
        }}
      />
    );
  }

  return (
    <span ref={group} className="flex items-center justify-end gap-1">
      <input
        type="number"
        min={0}
        autoFocus
        disabled={busy}
        aria-label={`${label}下限`}
        value={minText}
        onChange={(event) => setMinText(event.target.value)}
        onBlur={blurGroup}
        onKeyDown={cellKeys(finish)}
        className={`w-16 ${CELL_INPUT}`}
      />
      <span className="text-xs text-ink-6">~</span>
      <input
        type="number"
        min={0}
        disabled={busy}
        aria-label={`${label}上限`}
        value={maxText}
        onChange={(event) => setMaxText(event.target.value)}
        onBlur={blurGroup}
        onKeyDown={cellKeys(finish)}
        className={`w-16 ${CELL_INPUT}`}
      />
    </span>
  );
}

/** 定位（普通 / 精英 / BOSS）：双击变下拉，选完即提交 */
export function InlineTier({
  tier,
  options,
  labels,
  disabled,
  onCommit,
  renderDisplay,
}: {
  tier: string;
  options: readonly string[];
  labels: Record<string, string>;
  disabled: boolean;
  onCommit: (next: string) => Promise<boolean | void>;
  /** 展示态的渲染（列表里是一枚带色的 `Badge`；不传就写纯文字） */
  renderDisplay?: (tier: string) => ReactNode;
}) {
  const [editing, setEditing] = useState(false);

  if (!editing) {
    return (
      <Display
        text={labels[tier] ?? tier}
        label="定位"
        disabled={disabled}
        stretch={false}
        onStart={() => setEditing(true)}
      >
        {renderDisplay ? renderDisplay(tier) : undefined}
      </Display>
    );
  }

  return (
    <Select
      className="w-24"
      autoFocus
      aria-label="定位"
      value={tier}
      onChange={(event) => {
        const next = event.target.value;
        setEditing(false);
        if (next !== tier) void onCommit(next);
      }}
      onBlur={() => setEditing(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          setEditing(false);
        }
      }}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {labels[option] ?? option}
        </option>
      ))}
    </Select>
  );
}
