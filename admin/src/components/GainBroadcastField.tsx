import { Badge, Field, Select } from "./ui";

/**
 * 九类可入包物品编辑页共用的「获取时播报」开关
 *
 * 九张物品表各有自己的编辑弹窗，但这一项语义完全相同：勾上后，任何人通过任何途径
 * 获得该物品时，服务端统一入包算子按本次途径套公告模板（管理端公告模块配置），
 * 写一条跑马灯指令 + 一条聊天框「系统」消息。外观与「掉落强制绑定」同一套 Field/Select。
 */
export function GainBroadcastField({
  value,
  onChange,
  disabled = false,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Field
      label="获取时播报"
      hint="勾上后任何人通过任何途径获得该物品，按公告模块的途径模板全服播报 + 聊天框系统消息"
    >
      <Select
        value={value ? "true" : "false"}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value === "true")}
      >
        <option value="false">不播报</option>
        <option value="true">获取时播报</option>
      </Select>
    </Field>
  );
}

/** 列表里的播报状态徽标（与「强制绑定」同款口径） */
export function GainBroadcastBadge({ value }: { value: boolean }) {
  return value ? <Badge tone="gold">获取播报</Badge> : <Badge tone="muted">—</Badge>;
}
