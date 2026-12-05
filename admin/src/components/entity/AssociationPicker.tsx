import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, Spinner } from "../ui";
import { Modal } from "../Modal";
import { Pagination } from "../Pagination";
import { usePickerStackEntry } from "../pickerStack";
import { toastError } from "../../store/toast";
import { EntityImage } from "./EntityImage";
import type { EntityImage as EntityImageData } from "./catalog";

/**
 * 通用关联选择弹窗（#1964）：给「全局关联、且关联真实生效」的字段用
 *
 * 适用面：贵族档的自动称号 / 自动特效（#1957）、技能的动作 / 目标伴随特效（#1742 / #1752）、
 * 状态的身上特效（#1685）—— 它们都是「存一个 id，游戏里真的会按它表演 / 生效」的关联，
 * 选的时候必须**看得见候选长什么样**，而不是在一串名字里猜。
 *
 * 与 `EntityPicker`（挑游戏实体）的分工：
 * - `EntityPicker` 的候选来自客户端配置字典（`gameData`），一次全量在手，前端过滤分组；
 * - 这里的候选来自**管理端配置表接口**（titles / effects…），服务端翻页 + 关键字，
 *   不再「弹窗打开翻页拉全量填下拉」—— 那既慢又只能给纯文字。
 *
 * 候选可视化由调用方映射成 `AssociationCandidate`：图 / 图集动画都交给 `EntityImage`
 * （特效带 `action` 分组，与客户端 `loadFramesForEffect` 同口径）。
 * 网格一屏二十来个播放器，`EntityImage lazy` 进视口才加载，翻页来回不打网络（素材有缓存）。
 */

/** 关联候选：选择器网格与字段预览共用的最小形状 */
export interface AssociationCandidate {
  id: string;
  label: string;
  /** 副标题：资源路径 / 一句说明（截短，太长会撑破卡片） */
  note?: string;
  /** 预览图 / 动画（不传 = 虚线方块） */
  image?: EntityImageData;
}

/** 服务端分页候选源：`keyword` 已 trim，空串 = 不过滤 */
export type AssociationLoader = (
  page: number,
  size: number,
  keyword: string,
) => Promise<{ list: AssociationCandidate[]; total: number }>;

/** 每页候选数：候选普遍带动画播放器，一屏二十来个是共享节拍器的舒适区 */
const DEFAULT_PAGE_SIZE = 20;

/**
 * 关联选择弹窗：服务端翻页 + 可视化网格
 *
 * - 单选（默认）：点一项即选中并关闭，「清除关联」给可以不关联的字段用；
 * - 多选（`multiple`，#1968）：点候选**切换选中**（不关闭），底部「确定」回传整批候选 ——
 *   给「挂一串关联」的字段用（贵族档的生效状态），超上限当场拦截提示。
 *
 * 外壳复用 `Modal`（Esc / 遮罩关闭 / 内容区滚动统一由它提供），并登记 `pickerStack` ——
 * 选择器叠在编辑弹窗上时，编辑弹窗的 `onClose` 靠 `anyPickerOpen()` 放行。
 * 每次打开都回到第一页并清空关键字（`resetKey`）：上一次的搜索不该带进下一次。
 */
export function AssociationPicker({
  open,
  title,
  hint,
  loader,
  current,
  multiple = false,
  selected = [],
  selectedCandidates,
  maxSelected,
  pageSize = DEFAULT_PAGE_SIZE,
  emptyHint = "没有匹配的候选",
  onSelect,
  onConfirm,
  onClear,
  onClose,
}: {
  open: boolean;
  title: string;
  hint?: string;
  loader: AssociationLoader;
  /** 当前已关联的 id（高亮用；空串 = 还没关联）。单选模式专用 */
  current?: string;
  /** 多选模式：点候选切换选中、底部确定回传整批（不传 = 单选） */
  multiple?: boolean;
  /** 多选模式：打开时已选中的 id 清单（顺序 = 回传顺序） */
  selected?: string[];
  /** 多选模式：与 `selected` 对齐的已选候选（预览卡直接可用，不必等 resolve） */
  selectedCandidates?: AssociationCandidate[];
  /** 多选模式：选中数上限（超出当场拦，提示文案由这里出） */
  maxSelected?: number;
  pageSize?: number;
  emptyHint?: string;
  /** 单选：点一项即选中并关闭；「清除」回传空串。带出整个候选：字段预览不必再查一遍 */
  onSelect?: (id: string, candidate: AssociationCandidate) => void;
  /** 多选：点「确定」回传整批候选（顺序 = 勾选顺序，含打开前已选中的） */
  onConfirm?: (picked: AssociationCandidate[]) => void;
  /** 传了才出现「清除关联」：给「可以不关联」的字段用（单选模式） */
  onClear?: () => void;
  onClose: () => void;
}) {
  usePickerStackEntry(open);
  const [keyword, setKeyword] = useState("");
  const [applied, setApplied] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSize);
  const [rows, setRows] = useState<AssociationCandidate[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** 多选草稿：勾选顺序即回传顺序；打开时从已选候选铺底 */
  const [draft, setDraft] = useState<AssociationCandidate[]>([]);
  /** 只对「本轮已应用的搜索串」发请求；输入框每敲一个字不触发查询 */
  const appliedRef = useRef("");
  appliedRef.current = applied;

  useEffect(() => {
    if (!open) return;
    setKeyword("");
    setApplied("");
    setPage(1);
    setSize(pageSize);
    if (multiple) {
      setDraft(selectedCandidates ?? selected.map((id) => ({ id, label: `#${id}` })));
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    loader(page, size, applied)
      .then((result) => {
        if (cancelled) return;
        setRows(result.list);
        setTotal(result.total);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loader, page, size, applied]);

  const submitSearch = useCallback(() => {
    const next = keyword.trim();
    if (next === appliedRef.current) return;
    setApplied(next);
    setPage(1);
  }, [keyword]);

  /** 多选：点候选切换选中（不关闭）；超上限当场拦，不悄悄吞 */
  const toggleDraft = (candidate: AssociationCandidate) => {
    setDraft((previous) => {
      const has = previous.some((item) => item.id === candidate.id);
      if (has) return previous.filter((item) => item.id !== candidate.id);
      if (maxSelected !== undefined && previous.length >= maxSelected) {
        toastError(`最多选 ${maxSelected} 个，先取消一个再挑`);
        return previous;
      }
      return [...previous, candidate];
    });
  };

  const activeIds = multiple ? new Set(draft.map((item) => item.id)) : null;

  return (
    <Modal
      open={open}
      title={title}
      hint={
        hint ??
        (multiple
          ? "点候选切换选中，底部「确定」回传；候选按服务端分页返回，搜关键字缩小范围。"
          : "点一项即选中并关闭；候选按服务端分页返回，搜关键字缩小范围。")
      }
      size="lg"
      onClose={onClose}
      footer={
        multiple ? (
          <>
            <span className="mr-auto text-[11px] text-ink-5">
              {maxSelected !== undefined ? `已选 ${draft.length}/${maxSelected}` : `已选 ${draft.length}`}
            </span>
            <Button variant="outline" disabled={draft.length === 0} onClick={() => setDraft([])}>
              清空
            </Button>
            <Button onClick={() => { onConfirm?.(draft); onClose(); }}>确定</Button>
          </>
        ) : (
          <>
            <span className="mr-auto text-[11px] text-ink-5">
              {current ? `当前关联：#${current}` : "当前未关联"}
            </span>
            {onClear ? (
              <Button variant="outline" disabled={!current} title={current ? "解除这条关联" : "还没有关联"} onClick={() => { onClear(); onClose(); }}>
                清除关联
              </Button>
            ) : null}
            <Button variant="outline" onClick={onClose}>
              取消
            </Button>
          </>
        )
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        {/* 搜索是服务端口径：Enter / 点查询才发请求，避免每个键一页请求 */}
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            value={keyword}
            placeholder="搜 id 或名字…"
            aria-label="搜索候选"
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitSearch();
            }}
          />
          <Button onClick={submitSearch}>查询</Button>
          {loading ? <Spinner /> : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {failed ? (
            <p className="py-8 text-center text-xs text-ember-hi">候选清单读取失败 —— 稍后重试，或先检查「特效管理」等来源页是否可用。</p>
          ) : rows === null ? (
            <p className="py-8 text-center text-xs text-ink-5">正在加载候选…</p>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-xs text-ink-5">{applied ? `${emptyHint}（关键字「${applied}」）` : emptyHint}</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {rows.map((row) => {
                const active = multiple ? (activeIds?.has(row.id) ?? false) : current === row.id;
                return (
                  <button
                    key={row.id}
                    type="button"
                    title={[`${row.label}（#${row.id}）`, row.note].filter(Boolean).join("\n")}
                    onClick={() => {
                      if (multiple) {
                        toggleDraft(row);
                      } else {
                        onSelect?.(row.id, row);
                        onClose();
                      }
                    }}
                    className={`flex items-center gap-3 rounded-lg border p-2 text-left transition ${
                      active ? "border-gold bg-gold/10" : "border-line bg-surface-2/60 hover:border-line-strong hover:bg-surface-4/60"
                    }`}
                  >
                    <EntityImage image={row.image ?? {}} alt={row.label} size={56} lazy />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-ink-1">{row.label}</span>
                      {row.note ? <span className="block truncate text-[10px] text-ink-5">{row.note}</span> : null}
                      <span className="mt-0.5 block font-mono text-[10px] text-ink-6">#{row.id}</span>
                    </span>
                    {active ? <span className="shrink-0 text-[10px] text-gold-hi">{multiple ? "已选" : "当前"}</span> : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!failed && rows !== null ? (
          <Pagination page={page} size={size} total={total} onChange={setPage} onSizeChange={(next) => { setSize(next); setPage(1); }} />
        ) : null}
      </div>
    </Modal>
  );
}

/**
 * 关联字段：一张「动画 + 名字 + id」的当前值卡片，点一下开关联选择弹窗
 *
 * 页面里不再写 `<select>` 纯文字下拉（背编号）也不写弹窗 —— 与 `EntityPickButton`
 * 的分工一致：那个挑**客户端字典**里的游戏实体，这个挑**管理端配置表**里的关联行。
 *
 * 当前值的名字 / 预览由 `resolve` 给出（调用方最清楚去哪查：贵族行自带内嵌
 * `title` / `effect`，特效走 `effect-library` 的页面级缓存）。查不到**不装作没值**：
 * 照实显示 id 并标黄，让运营知道该重挑一个，而不是以为字段是空的。
 */
export function AssociationField({
  value,
  loader,
  resolve,
  pickerTitle,
  pickerHint,
  placeholder = "点这里挑一条关联",
  emptyHint,
  disabled = false,
  onChange,
}: {
  /** 当前关联的行 id（空串 = 未关联） */
  value: string;
  loader: AssociationLoader;
  /** 把当前 id 解析成可显示的候选（返回 null = 清单里查不到）；不给就只显示 id */
  resolve?: (id: string) => AssociationCandidate | null | Promise<AssociationCandidate | null>;
  pickerTitle: string;
  pickerHint?: string;
  placeholder?: string;
  emptyHint?: string;
  disabled?: boolean;
  /** 选中回传 id；「清除关联」回传空串 */
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [resolved, setResolved] = useState<AssociationCandidate | null>(null);
  const [resolving, setResolving] = useState(false);
  /** 刚在本会话里挑过的候选：`resolve`（走列表 / 内嵌行）未必查得到刚选中的那条 */
  const [picked, setPicked] = useState<AssociationCandidate | null>(null);

  useEffect(() => {
    if (!value || !resolve) {
      setResolved(null);
      return;
    }
    let cancelled = false;
    setResolving(true);
    Promise.resolve(resolve(value))
      .then((candidate) => {
        if (!cancelled) setResolved(candidate ?? null);
      })
      .catch(() => {
        if (!cancelled) setResolved(null);
      })
      .finally(() => {
        if (!cancelled) setResolving(false);
      });
    return () => {
      cancelled = true;
    };
  }, [value, resolve]);

  // 换了值（或被清除）就丢掉上一次的挑选记录，不能让旧预览跟着新 id 走
  useEffect(() => {
    setPicked((previous) => (previous && previous.id === value ? previous : null));
  }, [value]);

  const unknown = !!value && !resolving && !resolved && !picked;
  const label = resolved?.label ?? picked?.label ?? (value ? `#${value}` : "");
  const note = resolved?.note ?? picked?.note ?? (unknown ? `清单里查不到 #${value}，建议重挑一条` : "");
  const image = resolved?.image ?? picked?.image;

  const handleSelect = (id: string, candidate: AssociationCandidate) => {
    setPicked(candidate);
    onChange(id);
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={value ? `${label}（#${value}）` : placeholder}
        onClick={() => setOpen(true)}
        className={`flex min-w-0 w-full items-center gap-2 rounded-lg border p-1.5 text-left transition disabled:opacity-50 ${
          unknown ? "border-warn/30 bg-warn/5 hover:border-warn/50" : "border-line bg-surface-2/60 hover:border-line-strong hover:bg-surface-4/60"
        }`}
      >
        {resolving ? (
          <span className="flex h-14 w-14 shrink-0 items-center justify-center">
            <Spinner />
          </span>
        ) : (
          <EntityImage image={image ?? {}} alt={label} size={56} />
        )}
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-xs ${value ? "text-ink-1" : "text-ink-5"}`}>{value ? label : placeholder}</span>
          <span className={`block truncate text-[10px] ${unknown ? "text-warn-hi/90" : "text-ink-5"}`}>
            {note || (value ? `#${value}` : "点一下可视化挑")}
          </span>
        </span>
      </button>
      {open ? (
        <AssociationPicker
          open
          title={pickerTitle}
          hint={pickerHint}
          loader={loader}
          current={value}
          emptyHint={emptyHint}
          onSelect={handleSelect}
          onClear={() => onChange("")}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/**
 * 多选关联字段（#1968）：已选关联逐张「动画 + 名字 + id」卡片、可单独移除，入口开多选弹窗
 *
 * 给「挂一串关联」的字段用（贵族档的生效状态）—— 原来的纯文字复选框既看不见状态长什么样，
 * 状态一多也难找。弹窗里点候选**切换选中**，点「确定」整批回传；
 * 打开前已选中的候选由字段这边 `resolve` 出来铺底（预览不必等弹窗再查一遍）。
 *
 * 候选缓存放在字段里（id → 候选）：弹窗回传整批候选直接入缓存，
 * `resolve` 只补「打开前就保存过」的 id —— 同一个 id 不反复请求。
 */
export function AssociationMultiField({
  values,
  loader,
  resolve,
  max,
  pickerTitle,
  pickerHint,
  addLabel = "添加关联",
  emptyPlaceholder = "还没有关联，点「添加」挑一批",
  onChange,
}: {
  /** 当前关联的行 id 清单（顺序 = 展示顺序） */
  values: string[];
  loader: AssociationLoader;
  /** 把已保存的 id 解析成候选（查不到只显示 id，不装作没值） */
  resolve?: (id: string) => AssociationCandidate | null | Promise<AssociationCandidate | null>;
  /** 选中数上限（超出在弹窗里当场拦）；不传 = 不限 */
  max?: number;
  pickerTitle: string;
  pickerHint?: string;
  addLabel?: string;
  emptyPlaceholder?: string;
  /** 「确定」整批回传（顺序 = 勾选顺序）；卡片移除单个也走这里 */
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  /** id → 候选：resolve 补过的 + 弹窗回传的，都攒在这里 */
  const [candidates, setCandidates] = useState<Record<string, AssociationCandidate>>({});

  // 打开前就保存过的 id：逐个 resolve 成候选（查不到的只显示 id）
  useEffect(() => {
    if (!resolve) return;
    let cancelled = false;
    const missing = values.filter((id) => candidates[id] === undefined);
    if (missing.length === 0) return;
    (async () => {
      const found: Record<string, AssociationCandidate> = {};
      for (const id of missing) {
        try {
          const candidate = await resolve(id);
          if (candidate) found[id] = candidate;
        } catch {
          /* 查不到就只显示 id，不阻塞其余候选 */
        }
      }
      if (!cancelled && Object.keys(found).length > 0) {
        setCandidates((previous) => ({ ...previous, ...found }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [values, resolve]);

  /** 弹窗确定：整批候选入缓存 + 回传 id 清单（顺序 = 勾选顺序） */
  const handleConfirm = (picked: AssociationCandidate[]) => {
    setCandidates((previous) => {
      const next = { ...previous };
      for (const candidate of picked) next[candidate.id] = candidate;
      return next;
    });
    onChange(picked.map((candidate) => candidate.id));
  };

  const remove = (id: string) => {
    onChange(values.filter((value) => value !== id));
  };

  return (
    <>
      {values.length === 0 ? (
        <button
          type="button"
          title={emptyPlaceholder}
          onClick={() => setOpen(true)}
          className="flex min-w-0 w-full items-center rounded-lg border border-line bg-surface-2/60 p-3 text-left text-xs text-ink-5 transition hover:border-line-strong hover:bg-surface-4/60"
        >
          {emptyPlaceholder}
        </button>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {values.map((id) => {
            const candidate = candidates[id];
            const label = candidate?.label ?? `#${id}`;
            return (
              <div
                key={id}
                title={[`${label}（#${id}）`, candidate?.note].filter(Boolean).join("\n")}
                className={`flex items-center gap-3 rounded-lg border p-2 ${
                  candidate ? "border-line bg-surface-2/60" : "border-warn/30 bg-warn/5"
                }`}
              >
                <EntityImage image={candidate?.image ?? {}} alt={label} size={48} lazy />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-ink-1">{label}</span>
                  {candidate?.note ? <span className="block truncate text-[10px] text-ink-5">{candidate.note}</span> : null}
                  <span className="mt-0.5 block font-mono text-[10px] text-ink-6">#{id}</span>
                </span>
                <button
                  type="button"
                  title="移除这条关联"
                  onClick={() => remove(id)}
                  className="shrink-0 rounded px-2 py-1 text-[10px] text-ember-hi transition hover:bg-ember/10"
                >
                  移除
                </button>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button variant="outline" className="px-2.5 py-1 text-xs" onClick={() => setOpen(true)}>
          {addLabel}
          {max !== undefined ? `（${values.length}/${max}）` : ""}
        </Button>
      </div>
      {open ? (
        <AssociationPicker
          open
          multiple
          title={pickerTitle}
          hint={pickerHint}
          loader={loader}
          selected={values}
          selectedCandidates={values.map((id) => candidates[id]).filter((candidate) => candidate !== undefined)}
          maxSelected={max}
          onConfirm={handleConfirm}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
