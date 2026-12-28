import { useState } from "react";
import { Modal } from "./Modal";
import { usePickerStackEntry } from "./pickerStack";
import { Input } from "./ui";
import { GroupChip } from "./entity/EntityPickerList";
import type { Npc } from "../api";

/**
 * NPC 点击功能选择弹窗（单选，纯前端静态清单）
 *
 * 为什么不直接复用 `EntityPicker` / `AssociationPicker`：
 * - `EntityPicker` 的候选是**游戏数据字典**里的实体（每项都带图），而功能清单只有 26 个
 *   英文 key + 中文说明，没有图可画；
 * - `AssociationPicker` 的候选走**服务端分页接口**，而这份清单是前端常量（与服务端
 *   `NPC_FEATURES` 经 `gen:api` 生成成联合类型对齐），分页加载反而多一层假异步。
 *
 * 弹窗里要回答的问题是「这个功能配下去玩家点开的是什么」：每行除了动作名（label），
 * 还带「玩家点开后」的界面名（screen）与一句防配错说明（note）——这些正是 #1507 对照表
 * 的三列，选择器与对照表**共用同一份 META**，改一处两边都跟着变。
 *
 * 与 `Modal` / `pickerStack` 的关系同 `EntityPicker`：登记计数，编辑弹窗的 `onClose`
 * 靠 `anyPickerOpen()` 放行，否则「关选择器」会顺手把编辑弹窗一起关掉。
 */

/** 对照表的一条（#1454 起源，#1507 扩成对照表；数据真相在服务端 `NPC_FEATURES`） */
export type NpcFeatureMeta = {
  /** 按钮与对照表里的名字（动作全称，不写系统名 —— 只写系统名分不清「称号升级」和「称号总览」） */
  label: string;
  /** 玩家点它之后看到的界面（= 客户端弹窗标题；对不上界面时先按这列查） */
  screen: string;
  /** 一句话说明：为什么有这个值 / 容易配错在哪 */
  note: string;
  /** 对照表与选择器 chips 的分组（只影响排版） */
  group: NpcFeatureGroup;
};

/** 分组顺序（组内按 META 书写顺序） */
export const NPC_FEATURE_GROUPS = ["对话", "地图与移动", "物品与交易", "成长线", "总览（衣柜）", "社交与玩法", "系统"] as const;
export type NpcFeatureGroup = (typeof NPC_FEATURE_GROUPS)[number];

export const NPC_FEATURE_META: Record<Npc["feature"], NpcFeatureMeta> = {
  "": { label: "无（打开默认对话）", screen: "底部对话条", note: "不配功能时点它弹默认对话；对话类任务进度照常上报", group: "对话" },
  teleport: { label: "地图传送", screen: "大陆传送官", note: "选目的地直接飞，费用由服务端结算", group: "地图与移动" },
  worldmap: { label: "世界地图", screen: "世界地图", note: "总览各图与传送点（快照驱动，不用改客户端）", group: "地图与移动" },
  bag: { label: "背包", screen: "背包", note: "装备 / 使用 / 回收的总入口", group: "物品与交易" },
  warehouse: { label: "仓库", screen: "仓库", note: "存取物品；再点一次关闭（出厂 9100 仓库管理员）", group: "物品与交易" },
  mall: { label: "商城", screen: "商城", note: "买 / 卖；背包满会拦住购买", group: "物品与交易" },
  mail: { label: "邮件", screen: "消息", note: "领附件、删已读；附件没领会拦删除", group: "物品与交易" },
  autoRecycle: { label: "自动回收", screen: "自动回收", note: "挂机时按规则自动卖装备", group: "物品与交易" },
  autoUse: { label: "自动使用", screen: "自动使用", note: "挂机时按规则自动吃药 / 道具", group: "物品与交易" },
  title: { label: "称号升级", screen: "称号", note: "升级链 + 属性增量 + 升级按钮（消耗绑定元宝）；弹窗标题沿用设计稿「称号」，总览另配「称号总览」", group: "成长线" },
  soul: { label: "战魂升级", screen: "战魂", note: "升级链 + 升级按钮；外显由「战魂总览」的佩戴槽管（界面标题「战魂」）", group: "成长线" },
  rank: { label: "军衔晋升", screen: "军衔", note: "100 阶连续晋升；无动画，中栏是军衔徽记（界面标题「军衔」）", group: "成长线" },
  rebirth: { label: "转生", screen: "转生", note: "各转门槛与倍率 + 当前等级/累计等级；点「转 生」再弹确认框（转后掉级、经验清零，不可撤销）", group: "成长线" },
  attr: { label: "属性面板", screen: "属性", note: "打开角色信息看基础属性（加点功能已删除，面板只读）", group: "成长线" },
  skill: { label: "技能", screen: "技能", note: "技能列表 / 升级；点数来自等级与任务", group: "成长线" },
  fashion: { label: "时装", screen: "衣柜", note: "时装衣柜；换装外观即时生效", group: "成长线" },
  titleWardrobe: { label: "称号总览（衣柜）", screen: "称号总览", note: "已获得 / 全部两页签，佩戴槽与属性生效槽分开", group: "总览（衣柜）" },
  soulWardrobe: { label: "战魂总览（衣柜）", screen: "元神总览", note: "战魂的佩戴（外显）与属性生效槽分开；弹窗标题沿用设计稿「元神总览」", group: "总览（衣柜）" },
  achievement: { label: "成就", screen: "成就", note: "成就进度与领取", group: "社交与玩法" },
  leaderboard: { label: "排行榜", screen: "排行榜", note: "等级 / 战力 / 击杀三榜", group: "社交与玩法" },
  quest: { label: "任务", screen: "任务", note: "进行中 / 可接两页签", group: "社交与玩法" },
  party: { label: "队伍", screen: "队伍", note: "成员 / 邀请两页签", group: "社交与玩法" },
  social: { label: "社交（含帮会）", screen: "社交", note: "帮会 / 好友 / 仇人 / 附近 / 黑名单", group: "社交与玩法" },
  openDungeon: {
    label: "打开副本",
    screen: "NPC 对话框 · 打开副本按钮",
    note: "必须同时配置一个副本；点 NPC 弹出对话框，点底部「打开副本」进入副本战斗",
    group: "社交与玩法",
  },
  settings: { label: "设置", screen: "设置", note: "音量、快捷键等本地设置", group: "系统" },
  announcement: { label: "公告板", screen: "公告", note: "左列表右详情；公告内容在「公告」页配", group: "系统" },
};

/**
 * 检索 + 分组过滤（纯函数，单测直接跑）
 *
 * 关键字对「库里的 key / 动作名 / 界面名 / 说明 / 分组」全量小写包含匹配 ——
 * 运营记得的可能是「传送官」这种界面词，也可能是 autoRecycle 这种 key，都能搜到。
 */
export function filterNpcFeatures(keyword: string, group: NpcFeatureGroup | null): Array<[Npc["feature"], NpcFeatureMeta]> {
  const needle = keyword.trim().toLowerCase();
  return (Object.entries(NPC_FEATURE_META) as Array<[Npc["feature"], NpcFeatureMeta]>).filter(([key, meta]) => {
    if (group && meta.group !== group) return false;
    if (!needle) return true;
    return `${key} ${meta.label} ${meta.screen} ${meta.note} ${meta.group}`.toLowerCase().includes(needle);
  });
}

/** 点击功能选择弹窗：搜索 + 分组 chips + 带说明的单列清单，点一项即选中 */
export function NpcFeaturePicker({
  current,
  onPick,
  onClose,
}: {
  /** 当前已选（高亮用；空串 = 未配置功能） */
  current: Npc["feature"];
  onPick: (feature: Npc["feature"]) => void;
  onClose: () => void;
}) {
  usePickerStackEntry(true);
  const [keyword, setKeyword] = useState("");
  const [group, setGroup] = useState<NpcFeatureGroup | null>(null);
  const rows = filterNpcFeatures(keyword, group);

  return (
    <Modal
      open
      title="选择点击功能"
      hint="搜动作名 / 界面 / 说明都行；点一项即选中。同一功能可挂在多个 NPC 上（不互斥）。"
      size="md"
      onClose={onClose}
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            autoFocus
            value={keyword}
            placeholder="搜功能名 / 界面 / 说明…"
            aria-label="搜索点击功能"
            onChange={(event) => setKeyword(event.target.value)}
          />
          <div className="flex flex-wrap gap-1">
            <GroupChip active={group === null} onClick={() => setGroup(null)}>
              全部 {Object.keys(NPC_FEATURE_META).length}
            </GroupChip>
            {NPC_FEATURE_GROUPS.map((name) => (
              <GroupChip key={name} active={group === name} onClick={() => setGroup(name)}>
                {name}
              </GroupChip>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {rows.length === 0 ? (
            <p className="py-8 text-center text-xs text-ink-5">
              {keyword.trim() ? `没有匹配的功能（关键字「${keyword.trim()}」）` : "没有匹配的功能"}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {rows.map(([key, meta]) => {
                const active = key === current;
                return (
                  <button
                    key={key || "none"}
                    type="button"
                    title={[`${meta.label}（${key || "空串"}）`, meta.screen, meta.note].filter(Boolean).join("\n")}
                    onClick={() => {
                      onPick(key);
                      onClose();
                    }}
                    className={`flex items-center gap-3 rounded-lg border p-2 text-left transition ${
                      active
                        ? "border-gold bg-gold/10"
                        : "border-line bg-surface-2/60 hover:border-line-strong hover:bg-surface-4/60"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs text-ink-1">{meta.label}</span>
                        <span className="shrink-0 font-mono text-[10px] text-gold">{key || "（空串）"}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-ink-5">
                        {meta.screen} · {meta.note}
                      </span>
                    </span>
                    {active ? <span className="shrink-0 text-[10px] text-gold-hi">当前</span> : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <p className="text-[11px] text-ink-6">共 {rows.length} 项</p>
      </div>
    </Modal>
  );
}

/** 点击功能字段：一张「动作名 + 库里的 key」的当前值按钮，点一下开选择弹窗 */
export function NpcFeaturePickField({
  value,
  disabled = false,
  onChange,
}: {
  value: Npc["feature"];
  disabled?: boolean;
  onChange: (feature: Npc["feature"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const meta = NPC_FEATURE_META[value];

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={meta ? `${meta.label}（玩家点开后：${meta.screen}）` : value}
        onClick={() => setOpen(true)}
        className="flex min-w-0 w-full items-center gap-2 rounded-lg border border-line bg-surface-2/60 p-1.5 text-left transition hover:border-line-strong hover:bg-surface-4/60 disabled:opacity-50"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-ink-1">{meta?.label ?? "未登记的功能键"}</span>
          <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-5">
            {value || "（空串 = 默认对话）"}
          </span>
        </span>
        <span className="shrink-0 text-[10px] text-gold">选择</span>
      </button>
      {open ? <NpcFeaturePicker current={value} onPick={onChange} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
