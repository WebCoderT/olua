import { useEffect, useState } from "react";
import {
  ANNOUNCEMENT_LEVEL,
  ANNOUNCEMENT_LEVEL_LABELS,
  ANNOUNCEMENT_PLAY_MODE,
  ANNOUNCEMENT_PLAY_MODE_LABELS,
  ANNOUNCEMENT_SCOPE,
  ANNOUNCEMENT_SCOPE_LABELS,
  localInputToMs,
  msToLocalInput,
} from "../api";
import type { Announcement } from "../api";
import { Modal } from "./Modal";
import { Button, Field, Input, Notice, Select } from "./ui";

/** 标题 / 正文的长度上限（与服务端 DTO 的校验一致，仅用于即时提示与输入框限制） */
const TITLE_MAX = 60;
const CONTENT_MAX = 2000;

/**
 * 弹窗提交的值
 *
 * 与 `CreateAnnouncement` / `UpdateAnnouncement` 的字段一一对应，
 * 时间字段统一用「毫秒或 null」表示（界面上是 `datetime-local` 的字符串，
 * 转换走 api/types 里的 `msToLocalInput` / `localInputToMs`，不在这里另写一套）。
 */
export interface AnnouncementFormValue {
  title: string;
  content: string;
  level: string;
  enabled: boolean;
  startsAt: number | null;
  endsAt: number | null;
  /** 投放范围（#963）：`zone` = 只投当前区，`all` = 全服 */
  scope: string;
  /** 跑马灯播放模式（#1955）：off / once / daily */
  playMode: string;
  /** 单次播放时间点（毫秒）；playMode=once 时有值 */
  playAt: number | null;
  /** 每日播放时刻 "HH:MM"；playMode=daily 时有值 */
  playDailyTime: string | null;
}

/**
 * 公告 新建 / 编辑 弹窗
 *
 * 两件事刻意**不做**：
 * 1. 不在这里判断权限 —— 调用方（页面）按 `announcement:write` 决定要不要打开它；
 * 2. 不把时间窗校验当权威 —— 只做「结束早于开始」的即时提示，真正的判据在服务端
 *    （跨字段校验 + 50002），这里只是省一次来回。
 */
export function AnnouncementDialog({
  open,
  initial,
  currentZoneName,
  canPublishAll,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  /** 传入 = 编辑该条；null = 新建 */
  initial: Announcement | null;
  /** 当前区名（顶栏选的那个区）——「当前区」这个选项要说清是哪个区 */
  currentZoneName: string;
  /** 有没有 `announcement:publish-all`：没有就把「全服」置灰（权威判定在服务端） */
  canPublishAll: boolean;
  onCancel: () => void;
  /** 提交；返回是否成功（失败时请求层已统一弹过提示） */
  onSubmit: (value: AnnouncementFormValue) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [level, setLevel] = useState<string>(ANNOUNCEMENT_LEVEL.NORMAL);
  const [enabled, setEnabled] = useState(true);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [scope, setScope] = useState<string>(ANNOUNCEMENT_SCOPE.ZONE);
  const [playMode, setPlayMode] = useState<string>(ANNOUNCEMENT_PLAY_MODE.OFF);
  // 时间输入用字符串承载；onSubmit 时才换算成毫秒 / null（与生效时间窗同一口径）
  const [playAt, setPlayAt] = useState("");
  const [playDailyTime, setPlayDailyTime] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // 每次打开都按当前记录重置表单（关掉再打开另一条时不该残留上一条的内容）
  useEffect(() => {
    if (!open) return;
    setTitle(initial?.title ?? "");
    setContent(initial?.content ?? "");
    setLevel(initial?.level ?? ANNOUNCEMENT_LEVEL.NORMAL);
    setEnabled(initial?.enabled ?? true);
    setStartsAt(msToLocalInput(initial?.startsAt ?? null));
    setEndsAt(msToLocalInput(initial?.endsAt ?? null));
    // 存量公告的 zoneId 为 null = 全服（老数据都是全服公告）
    setScope(initial ? (initial.zoneId === null ? ANNOUNCEMENT_SCOPE.ALL : ANNOUNCEMENT_SCOPE.ZONE) : ANNOUNCEMENT_SCOPE.ZONE);
    setPlayMode(initial?.playMode ?? ANNOUNCEMENT_PLAY_MODE.OFF);
    setPlayAt(msToLocalInput(initial?.playAt ?? null));
    setPlayDailyTime(initial?.playDailyTime ?? "");
    setSubmitting(false);
  }, [open, initial]);

  if (!open) return null;

  const startMs = startsAt ? localInputToMs(startsAt) ?? null : null;
  const endMs = endsAt ? localInputToMs(endsAt) ?? null : null;
  const rangeInvalid = startMs !== null && endMs !== null && endMs <= startMs;
  const playAtMs = playAt ? localInputToMs(playAt) ?? null : null;
  // 即时提示：single 模式缺时间点 / daily 模式缺时刻时不让提交（服务端也会再校验一次）
  const playbackInvalid =
    (playMode === ANNOUNCEMENT_PLAY_MODE.ONCE && playAtMs === null) ||
    (playMode === ANNOUNCEMENT_PLAY_MODE.DAILY && !/^([01]\d|2[0-3]):[0-5]\d$/.test(playDailyTime));
  const canSubmit =
    title.trim().length > 0 && content.trim().length > 0 && !rangeInvalid && !playbackInvalid && !submitting;

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({
      title: title.trim(),
      content: content.trim(),
      level,
      enabled,
      startsAt: startMs,
      endsAt: endMs,
      scope,
      playMode,
      playAt: playMode === ANNOUNCEMENT_PLAY_MODE.ONCE ? playAtMs : null,
      playDailyTime: playMode === ANNOUNCEMENT_PLAY_MODE.DAILY ? playDailyTime : null,
    });
    setSubmitting(false);
    if (!ok) return;
  };

  return (
    <Modal
      open
      size="md"
      title={initial ? "编辑公告" : "发布公告"}
      hint="时间窗留空表示「立即生效 / 不设截止」—— 不要为了「长期有效」编一个很远的结束时间，它总会在某天真的到期。"
      onClose={onCancel}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            {initial ? "保存修改" : "发布"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="标题">
          <Input value={title} maxLength={TITLE_MAX} placeholder="例如：例行维护公告" onChange={(event) => setTitle(event.target.value)} />
        </Field>

        <Field label="正文" hint={`最多 ${CONTENT_MAX} 字，纯文本`}>
          <textarea
            className="min-h-[140px] w-full resize-y rounded-lg border border-line-strong bg-surface-0/60 px-2.5 py-1.5 text-sm text-ink-1 outline-none transition placeholder:text-ink-6 focus:border-gold/70"
            value={content}
            maxLength={CONTENT_MAX}
            placeholder="正文内容，换行会原样保留"
            onChange={(event) => setContent(event.target.value)}
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="级别">
            <Select value={level} onChange={(event) => setLevel(event.target.value)}>
              {Object.entries(ANNOUNCEMENT_LEVEL_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="生效开始" hint="留空 = 立即生效">
            <Input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
          </Field>
          <Field label="生效结束" hint="留空 = 不设截止">
            <Input type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} />
          </Field>
        </div>

        <Field
          label="投放范围"
          hint={canPublishAll ? undefined : "「全服」需要超级管理员权限；你现在发的是本区公告"}
        >
          <Select value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value={ANNOUNCEMENT_SCOPE.ZONE}>
              {ANNOUNCEMENT_SCOPE_LABELS[ANNOUNCEMENT_SCOPE.ZONE]}（{currentZoneName}）
            </option>
            <option value={ANNOUNCEMENT_SCOPE.ALL} disabled={!canPublishAll}>
              {ANNOUNCEMENT_SCOPE_LABELS[ANNOUNCEMENT_SCOPE.ALL]}（所有区都能看到）
            </option>
          </Select>
        </Field>

        {scope === ANNOUNCEMENT_SCOPE.ALL ? (
          <Notice tone="warn">
            这条会打到所有区：游戏内每个区的玩家都会看到，登录页也会显示（登录页只显示全服公告）。
          </Notice>
        ) : (
          <Notice tone="muted">
            只投给 {currentZoneName}：登录页与其它区的玩家都看不到它 —— 停机维护这类要所有人都知道的
            消息，请选「全服」。
          </Notice>
        )}

        <div className="border-t border-line-1 pt-3">
          <div className="mb-2 text-sm font-medium text-ink-2">跑马灯定时播放（#1955）</div>
          <p className="mb-2 text-xs text-ink-5">
            配置后到点会把「标题：正文全文」推到游戏界面上方横向滚动一次。不定时也可以随时点列表里的「播放」手动触发；
            客户端不保存任何信息，全部由服务端动态推送。
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="播放模式">
              <Select value={playMode} onChange={(event) => setPlayMode(event.target.value)}>
                {Object.entries(ANNOUNCEMENT_PLAY_MODE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </Select>
            </Field>
            <Field label="单次时间点" hint="模式=单次时填写">
              <Input
                type="datetime-local"
                value={playAt}
                disabled={playMode !== ANNOUNCEMENT_PLAY_MODE.ONCE}
                onChange={(event) => setPlayAt(event.target.value)}
              />
            </Field>
            <Field label="每日时刻" hint="模式=每日时填写，如 12:00">
              <Input
                type="time"
                value={playDailyTime}
                disabled={playMode !== ANNOUNCEMENT_PLAY_MODE.DAILY}
                onChange={(event) => setPlayDailyTime(event.target.value)}
              />
            </Field>
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm text-ink-3">
          <input type="checkbox" className="h-4 w-4 accent-gold" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          启用（停用后玩家立刻看不到，但记录与时间窗都还在）
        </label>

        {rangeInvalid ? <Notice tone="ember">生效结束时间必须晚于开始时间。</Notice> : null}
        {playbackInvalid ? <Notice tone="ember">单次模式请填播放时间点；每日模式请填 HH:MM 格式的时刻。</Notice> : null}
      </div>
    </Modal>
  );
}
