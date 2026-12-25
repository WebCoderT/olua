import type { GiftPackItem } from "../api";
import { Field, Input, TextArea } from "./ui";
import { ItemCountList } from "./entity/ItemCountList";
import type { EntityOption } from "./entity/catalog";

/**
 * 游戏内邮件「内容 + 附件」公共表单（单发 / 群发 / 建号欢迎邮件共用）
 *
 * 三页对这五段字段的口径完全一致：标题最长 60 字、纯文本正文最长 1000 字、
 * 绑定元宝与经验可选、附件最多 20 条且走领取制。以前各页各写一份，
 * 建号邮件用数字存元宝、另两页用字符串，附件清单更是三套交互 ——
 * 现在统一到这一份表单态与 `ItemCountList`，视觉和校验一起收敛。
 *
 * 表单态里数量一律按字符串存（输入框允许清空再重打），提交前用
 * `mailNumeric` / `mailAttachmentsOf` 转成服务端要的数字。
 */
export interface MailComposeValue {
  title: string;
  body: string;
  bindGold: string;
  exp: string;
  items: GiftPackItem[];
}

export function emptyMailCompose(): MailComposeValue {
  return { title: "", body: "", bindGold: "", exp: "", items: [] };
}

/** 可选数字字段：空串 = 不传；`min` 区分「元宝/经验可填 0」与「等级从 1 起」 */
export function mailNumeric(text: string, min = 0): number | undefined {
  const trimmed = String(text).trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= min ? Math.floor(value) : undefined;
}

/** 附件清单 → 服务端形状（未挑物品的草稿行直接跳过） */
export function mailAttachmentsOf(items: GiftPackItem[]): GiftPackItem[] {
  return items
    .filter((item) => item.goodId.trim() && item.count >= 1)
    .map((item) => ({ goodId: item.goodId.trim(), count: Math.floor(item.count) }));
}

/** 三页各自不同的提示语走 props，字段结构与视觉由这里一处定死 */
export function MailComposeFields({
  value,
  onChange,
  options,
  disabled = false,
  titleHint = "最长 60 字",
  titlePlaceholder = "补偿发放",
  bodyPlaceholder = "写点说明，玩家在消息中心能看到。",
  attachmentTitle = "附件物品（可选）",
  emptyHint = "没有物品附件 —— 只发绑定元宝 / 经验 / 纯文本也可以。",
  pickerHint,
}: {
  value: MailComposeValue;
  onChange: (patch: Partial<MailComposeValue>) => void;
  options: EntityOption[];
  disabled?: boolean;
  titleHint?: string;
  titlePlaceholder?: string;
  bodyPlaceholder?: string;
  attachmentTitle?: string;
  emptyHint?: string;
  pickerHint?: string;
}) {
  return (
    <>
      <Field label="标题" hint={titleHint}>
        <Input
          value={value.title}
          maxLength={60}
          onChange={(event) => onChange({ title: event.target.value })}
          placeholder={titlePlaceholder}
          disabled={disabled}
        />
      </Field>

      <Field label="正文（可选）" hint="纯文本，最长 1000 字">
        <TextArea
          value={value.body}
          maxLength={1000}
          rows={4}
          onChange={(event) => onChange({ body: event.target.value })}
          placeholder={bodyPlaceholder}
          disabled={disabled}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="附件绑定元宝（可选）">
          <Input
            type="number"
            min={0}
            value={value.bindGold}
            onChange={(event) => onChange({ bindGold: event.target.value })}
            placeholder="不填 = 没有"
            disabled={disabled}
          />
        </Field>
        <Field label="附件经验（可选）">
          <Input
            type="number"
            min={0}
            value={value.exp}
            onChange={(event) => onChange({ exp: event.target.value })}
            placeholder="不填 = 没有"
            disabled={disabled}
          />
        </Field>
      </div>

      <div className="border-t border-line pt-3">
        <ItemCountList
          items={value.items}
          options={options}
          title={attachmentTitle}
          maxItems={20}
          disabled={disabled}
          onChange={(items) => onChange({ items })}
          emptyHint={emptyHint}
          pickerHint={pickerHint}
        />
      </div>
    </>
  );
}
