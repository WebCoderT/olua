import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { gameMailsApi, PERMISSION } from "../api";
import type { MailView } from "../api";
import { PageHeader } from "../components/PageHeader";
import { MailComposeFields, emptyMailCompose, mailAttachmentsOf, mailNumeric } from "../components/MailComposeFields";
import type { MailComposeValue } from "../components/MailComposeFields";
import { entityOptions } from "../components/entity/catalog";
import type { EntityOption } from "../components/entity/catalog";
import { Button, Card, Field, Input, Select } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 人工补发允许的两个频道（与服务端 ADMIN_SEND_CHANNELS 同口径；social / combat 是系统事实记录） */
const CHANNEL_OPTIONS = [
  { value: "system", label: "系统（system）" },
  { value: "reward", label: "奖励（reward）" },
] as const;

/**
 * 附件候选：物品总表（装备 + 药品 + 材料）+ 时装
 *
 * 服务端领取时才校验存在性（`gameMail` 发放走背包入包那条路），所以这里给的是**客户端的
 * 全部可入包物**；时装不在物品总表里（它走 `fashions` 表 + 单独穿戴），单独并进来。
 */
function attachOptions(): EntityOption[] {
  return [...entityOptions("item"), ...entityOptions("fashion")];
}

/**
 * 发消息（#437：管理端消息补发入口，单发）
 *
 * 落库走服务端 `adminGameMail.send` → `GameMailService.send`（与成就兜底 / 好友申请同一个
 * 落库口子），所以这里只管把表单收集成服务端认的形状：
 * - 频道只给 system / reward 两项（social / combat 是系统自动产生的事实记录）；
 * - 附件是「预告」：玩家在消息中心点领取才真的到手；
 * - 收件人不要求在线 —— 邮件本来就是异步的。
 *
 * 权限点 `gameMail:send`：界面按权限显隐只是体验，服务端守卫才是权威。
 * 从角色运营台点「发消息」跳过来时 URL 会带上 `?roleId=…`，直接预填。
 */
export function MailSendPage() {
  const canSend = hasPermission(PERMISSION.GAME_MAIL_SEND);
  const [params] = useSearchParams();
  const options = useMemo(attachOptions, []);

  const [roleId, setRoleId] = useState(params.get("roleId") ?? "");
  const [channel, setChannel] = useState<string>("system");
  const [compose, setCompose] = useState<MailComposeValue>(emptyMailCompose);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<MailView | null>(null);

  /** 收集成服务端入参：空串一律不传，「没填」与「填了 0」在这里就是一个意思 */
  const buildBody = () => ({
    channel: channel as "system" | "reward",
    title: compose.title.trim(),
    body: compose.body.trim() || undefined,
    bindGold: mailNumeric(compose.bindGold),
    exp: mailNumeric(compose.exp),
    items: mailAttachmentsOf(compose.items),
  });

  const submit = async () => {
    const target = roleId.trim();
    if (!target || !compose.title.trim()) return;
    setSending(true);
    try {
      const mail = await gameMailsApi.send(target, buildBody());
      setSent(mail);
      toastSuccess(`已发进角色 ${target} 的收件箱`);
      // 发完清空内容但保留收件人：连续给同一个号补发是常态
      setCompose(emptyMailCompose());
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSending(false);
    }
  };

  const canSubmit = canSend && !!roleId.trim() && !!compose.title.trim() && !sending;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        title="发消息"
        description="给指定角色补发一封游戏内消息（收件箱「系统 / 奖励」两栏）。附件要玩家点领取才真的到手；收件人不需要在线。"
      />

      <Card className="flex flex-col gap-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="收件角色 id" hint="角色运营台 → 详情页 → 「发消息」可自动带上">
            <Input value={roleId} onChange={(event) => setRoleId(event.target.value)} placeholder="role_xxx" disabled={!canSend} />
          </Field>
          <Field label="频道" hint="social / combat 是系统事实记录，不开放人工发送">
            <Select value={channel} onChange={(event) => setChannel(event.target.value)} disabled={!canSend}>
              {CHANNEL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <MailComposeFields
          value={compose}
          onChange={(patch) => setCompose((prev) => ({ ...prev, ...patch }))}
          options={options}
          disabled={!canSend}
          pickerHint="物品（装备 / 药品 / 材料）与时装都在这里；玩家在消息中心点领取才真的到手。"
        />

        <div className="flex items-center gap-3">
          <Button variant="primary" onClick={submit} disabled={!canSubmit}>
            {sending ? "发送中…" : "发送"}
          </Button>
          {!canSend ? <p className="text-xs text-warn">当前管理员角色没有 gameMail:send 权限点，只能看不能发。</p> : null}
        </div>
      </Card>

      {sent ? (
        <Card className="flex flex-col gap-1 p-5">
          <p className="text-sm font-medium text-jade">已落进收件箱</p>
          <p className="text-xs text-ink-4">
            邮件 id <span className="font-mono text-ink-2">{sent.id}</span> · 频道 {sent.channel} · 标题「{sent.title}」
            {sent.bindGold > 0 || sent.exp > 0 || sent.attachments.length > 0 ? " · 附件待玩家领取" : " · 纯文本通知"}
          </p>
        </Card>
      ) : null}
    </div>
  );
}
