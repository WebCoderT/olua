import { useCallback, useEffect, useMemo, useState } from "react";
import { roleCreateMailApi, PERMISSION } from "../api";
import type { RoleCreateMail } from "../api";
import { PageHeader } from "../components/PageHeader";
import { MailComposeFields, emptyMailCompose, mailAttachmentsOf, mailNumeric } from "../components/MailComposeFields";
import type { MailComposeValue } from "../components/MailComposeFields";
import { entityOptions } from "../components/entity/catalog";
import { gameDataVersion } from "../api/gameData";
import { Badge, Button, Card, Field, Input, Select, Spinner } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/** 表单态与「单发 / 群发」共用 `MailComposeFields`，保存时再转服务端数字形状 */
type FormState = Omit<RoleCreateMail, keyof MailComposeValue> & MailComposeValue;

function fromDto(dto: RoleCreateMail): FormState {
  return {
    ...dto,
    bindGold: String(dto.bindGold),
    exp: String(dto.exp),
  };
}

function emptyForm(): FormState {
  return { enabled: false, ttlDays: 30, updatedAt: 0, ...emptyMailCompose() };
}

/**
 * 建号欢迎邮件（全服单行配置）
 *
 * 新角色创建后由服务端按这份配置自动投递一封收件箱消息（奖励栏）。
 * 附件走领取制：玩家在消息中心点「领取」才入包，`items` 里可以放礼包管理里创建的礼包道具 ——
 * 领到礼包后，玩家在背包里点「使用」，由服务端按 `gift_packs` 清单展开。
 * 保存只影响之后新建的角色，已发出的邮件不会跟着改、也不会给历史角色补发。
 *
 * __UI_CAPTURE__（截图清单 —— 截图工具按 id 逐状态出图，供人眼审）
 *   loading   初始加载：Spinner 可见
 *   empty     未配置：默认停用空白表单
 *   filled    已配置：启用徽标 + 标题正文 + 附件清单
 *   readonly  无 gameConfig:write 权限：纯文本、无保存按钮
 */
export function RoleCreateMailPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const version = gameDataVersion();
  const options = useMemo(() => entityOptions("item"), [version]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setForm(fromDto(await roleCreateMailApi.get()));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!canWrite || saving) return;
    setSaving(true);
    try {
      const saved = await roleCreateMailApi.save({
        enabled: form.enabled,
        title: form.title,
        body: form.body,
        bindGold: mailNumeric(form.bindGold) ?? 0,
        exp: mailNumeric(form.exp) ?? 0,
        items: mailAttachmentsOf(form.items),
        ttlDays: Math.max(0, Math.floor(Number(form.ttlDays) || 0)),
      });
      setForm(fromDto(saved));
      toastSuccess("建号邮件已保存");
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const canSubmit = canWrite && !saving && (!form.enabled || !!form.title.trim()) && form.items.every((item) => !!item.goodId.trim());

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        title="建号邮件"
        description="新角色创建后自动投递一封游戏内消息；附件要玩家点领取才到手，礼包道具领取后可在背包里使用展开。"
        actions={form.enabled ? <Badge tone="jade">已启用</Badge> : <Badge tone="muted">已停用</Badge>}
      />

      <Card className="flex flex-col gap-4 p-5">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="状态" hint="关闭时建号不发任何邮件">
                <Select
                  value={form.enabled ? "1" : "0"}
                  onChange={(event) => setForm((prev) => ({ ...prev, enabled: event.target.value === "1" }))}
                  disabled={!canWrite}
                >
                  <option value="0">停用</option>
                  <option value="1">启用</option>
                </Select>
              </Field>
              <Field label="保质期（天）" hint="0 = 永久；默认 30 天">
                <Input
                  type="number"
                  min={0}
                  value={String(form.ttlDays)}
                  onChange={(event) => setForm((prev) => ({ ...prev, ttlDays: Number(event.target.value) || 0 }))}
                  disabled={!canWrite}
                />
              </Field>
            </div>

            <MailComposeFields
              value={form}
              onChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
              options={options}
              disabled={!canWrite}
              titleHint="启用时必填；最长 60 字"
              titlePlaceholder="新手礼包"
              bodyPlaceholder="写点欢迎说明，玩家在消息中心能看到。"
              attachmentTitle="附件物品 / 礼包（可选）"
              emptyHint="没有物品附件 —— 点「添加物品」挑一件，或点「批量添加」一次勾多件；「礼包管理」创建的礼包在物品选择器的「礼包」组里。"
              pickerHint="挑一件放进建号邮件附件（装备 / 药品 / 材料 / 货币道具 / 卷轴 / 技能书 / 回城石 / 红包 / 礼包）。附件要玩家点「领取」才到手，礼包道具领到后可在背包里点「使用」展开。"
            />

            <div className="flex items-center gap-3">
              {canWrite ? (
                <Button variant="primary" onClick={() => void save()} disabled={!canSubmit}>
                  {saving ? "保存中…" : "保存"}
                </Button>
              ) : (
                <p className="text-xs text-warn">当前管理员角色没有 gameConfig:write 权限点，只能看不能改。</p>
              )}
              {form.updatedAt > 0 ? (
                <span className="text-xs text-ink-5">最近保存：{new Date(form.updatedAt).toLocaleString()}</span>
              ) : null}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
