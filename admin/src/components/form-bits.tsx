import { Button, Field, TextArea } from "./ui";

/**
 * 编辑表单的三个公共零件（技能 / 状态 / 任务等「字段多、校验多」的弹窗表单共用）
 *
 * 只收「长得一模一样」的部分；各表单的差异（提示语、可用条件、按钮文案）全部走 props。
 */

/** 描述文案（统一 ≤500 字上限，textarea 样式三处同款） */
export function DescriptionField({
  value,
  onChange,
  hint = "≤500 字",
}: {
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  return (
    <Field label="描述文案" hint={hint}>
      <TextArea
        className="min-h-[80px]"
        maxLength={500}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

/** 校验问题清单（即时提示；权威在服务端）。红色 = 编辑弹窗内嵌，琥珀 = 创建弹窗底部 */
export function ProblemList({ problems, tone = "ember" }: { problems: string[]; tone?: "ember" | "warn" }) {
  if (problems.length === 0) return null;
  return (
    <ul
      className={
        tone === "ember"
          ? "flex flex-col gap-1 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi"
          : "mt-4 space-y-1 rounded-lg border border-warn/20 bg-warn/10 p-3 text-xs text-warn-hi"
      }
    >
      {problems.map((message) => (
        <li key={message}>· {message}</li>
      ))}
    </ul>
  );
}

/**
 * 只读权限提示（卡片 description / 提示条共用）
 *
 * 以前全站同一句话抄了 30 多份，各页偶尔还会漏改「列表 / 本页 / 表单」。
 * 有权限时返回 `undefined`，正好直接塞进 `Card description`。
 */
export function readOnlyHint(
  allowed: boolean,
  permission: string,
  scope: "列表" | "本页" | "表单" | "字段" | "卡片" = "列表",
  suffix = "",
): string | undefined {
  return allowed ? undefined : `当前角色没有「${permission}」权限，${scope}只读${suffix}。`;
}

/** 弹窗底部按钮条：取消 + 提交（文案与可用条件由调用方给） */
export function FormFooter({
  submitting,
  canSubmit,
  onCancel,
  onSubmit,
  label = "保存修改",
}: {
  submitting: boolean;
  canSubmit: boolean;
  onCancel: () => void;
  onSubmit: () => void;
  label?: string;
}) {
  return (
    <div className="mt-6 flex justify-end gap-2">
      <Button variant="outline" disabled={submitting} onClick={onCancel}>
        取消
      </Button>
      <Button disabled={!canSubmit} loading={submitting} onClick={onSubmit}>
        {label}
      </Button>
    </div>
  );
}
