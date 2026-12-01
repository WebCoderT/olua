import type { ReactNode } from "react";

/**
 * 配置实体卡（#1444）：NPC / 称号 / 战魂 / 军衔四页列表共用的卡片骨架
 *
 * 这四页原来都是多列大表：实体带动画立绘（或阶数），塞在表格行里预览只有 40px、
 * 描述要 truncate，信息层次差。改成卡片网格后每张卡「左侧大预览 + 右侧标题区 +
 * 明细行 + 底部时间与操作」，网格断点由各页自定（`grid gap-3 sm:grid-cols-2 …`）。
 *
 * 抽成骨架而不是各页内联 JSX：四段结构 90% 相同，重复四份会被 jscpd 重复代码扫描盯上；
 * 差异（预览形态 / 徽标 / 明细行）全部走 props 注入。明细行统一 truncate + title 悬停全文。
 */

/** 一行明细（超长截断，title 给悬停全文） */
export type EntityCardDetail = {
  node: ReactNode;
  /** 追加到这一行的类（如 `legend-num font-mono`） */
  className?: string;
  /** 悬停全文（被截断时看得到） */
  title?: string;
};

export function EntityCard({
  preview,
  title,
  subtitle,
  badge,
  details,
  body,
  footer,
  actions,
}: {
  /** 左侧预览（动画 / 阶数占位块）；调用方给定尺寸与「未配置」占位 */
  preview: ReactNode;
  /** 标题（名称） */
  title: string;
  /** 标题下的辅助行（id / 等级 / 阶数，等宽字体） */
  subtitle?: ReactNode;
  /** 标题右侧的徽标（获得渠道 / 大段） */
  badge?: ReactNode;
  /** 中部明细行 */
  details?: EntityCardDetail[];
  /**
   * 明细行之后的自由区（#1733）
   *
   * `details` 每行都是「单行 + truncate」，放不下网格 / 多列对齐的东西 —— 称号卡片要把
   * 八项属性摆成两列对比网格（`AttributeStats`），塞进 `details` 会被截断成一行字。
   * 只有需要网格的页面传它，其余三页维持原样。
   */
  body?: ReactNode;
  /** 底部左侧的脚注（通常是更新时间） */
  footer?: ReactNode;
  /** 底部右侧的操作按钮 */
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-1 p-3 transition hover:border-line-strong hover:bg-surface-2/50">
      <div className="flex items-start gap-3">
        {preview}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="min-w-0 truncate font-medium text-ink-1" title={title}>
              {title}
            </p>
            {badge}
          </div>
          {subtitle !== undefined && subtitle !== null ? (
            <p className="mt-0.5 font-mono text-xs text-ink-4">{subtitle}</p>
          ) : null}
        </div>
      </div>

      {details && details.length > 0 ? (
        <div className="min-w-0 space-y-1 text-xs">
          {details.map((detail, index) => (
            <p
              key={index}
              className={`min-w-0 truncate text-ink-4 ${detail.className ?? ""}`}
              title={detail.title}
            >
              {detail.node}
            </p>
          ))}
        </div>
      ) : null}

      {body !== undefined ? <div className="min-w-0">{body}</div> : null}

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-2">
        <span className="legend-num min-w-0 truncate text-[11px] text-ink-5">{footer}</span>
        <div className="flex shrink-0 gap-1">{actions}</div>
      </div>
    </div>
  );
}
