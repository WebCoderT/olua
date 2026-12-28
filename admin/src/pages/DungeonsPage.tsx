import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  chatCommandsApi,
  dungeonsApi,
  ensureMapCatalog,
  formatTime,
  mapCatalogReady,
  mapCatalogVersion,
  mapIds,
  mapSummary,
  mapText,
  PERMISSION,
  subscribeMapCatalog,
} from "../api";
import type { CreateDungeon, Dungeon, DungeonPage, UpdateDungeon } from "../api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { PageHeader } from "../components/PageHeader";
import { DescriptionField, FormFooter, ProblemList, readOnlyHint } from "../components/form-bits";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { entityLabel, useEntityOptions } from "../components/entity/catalog";
import { anyPickerOpen } from "../components/pickerStack";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Select,
  Spinner,
  tableClass,
  tdClass,
  thClass,
  theadClass,
} from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { copyText } from "../store/clipboard";
import { realtimeMonitor, type AdminSnapshot } from "../api/realtimeMonitor";

/** 模式中文（服务端口径：solo 单人 / party 组队） */
const MODE_LABELS: Record<string, string> = { solo: "单人", party: "组队" };

/** 副本地图的地图类型码（与服务端 `MapType.DUNGEON` 对齐） */
const DUNGEON_MAP_TYPE = "3";

/** 通关奖励物品条数上限（与服务端 `DUNGEON_LIMITS.rewardItemsMax` 对齐） */
const REWARD_ITEMS_MAX = 20;

/** 测试进本指令的 key（与服务端 `common/constants/chat-commands.ts` 的 `CHAT_COMMAND_KEYS.TEST_DUNGEON` 对齐） */
const TEST_DUNGEON_COMMAND_KEY = "test_dungeon";

/** 测试进本指令的默认前缀（挂载后从只读接口取权威值，接口不可用时兜底） */
const DEFAULT_TEST_DUNGEON_PREFIX = "#test_dungeon:";

/** 弹窗表单里的一条奖励物品 */
interface RewardItemForm {
  goodId: string;
  count: string;
}

/**
 * 弹窗表单值
 *
 * 时限按**分钟**填（运营说「半小时本」而不是「1800000 毫秒」），提交时换算成 `ttlMs`。
 */
interface DungeonForm {
  label: string;
  description: string;
  sort: string;
  enabled: boolean;
  mode: "solo" | "party";
  mapId: string;
  entryX: string;
  entryY: string;
  originMapId: string;
  ttlMinutes: string;
  minLevel: string;
  dailyLimit: string;
  minPlayers: string;
  maxPlayers: string;
  bindGold: string;
  exp: string;
  rewards: RewardItemForm[];
}

/** 一条副本配置 → 表单 */
function toForm(item: Dungeon): DungeonForm {
  const ttlMinutes = Math.max(1, Math.round((Number(item.ttlMs) || 0) / 60_000));
  return {
    label: item.label,
    description: item.description ?? "",
    sort: String(item.sort ?? 0),
    enabled: item.enabled !== false,
    mode: item.mode === "party" ? "party" : "solo",
    mapId: item.mapId,
    entryX: item.entryX === null || item.entryX === undefined ? "" : String(item.entryX),
    entryY: item.entryY === null || item.entryY === undefined ? "" : String(item.entryY),
    originMapId: item.originMapId ?? "",
    ttlMinutes: String(ttlMinutes),
    minLevel: String(item.minLevel ?? 0),
    dailyLimit: String(item.dailyLimit ?? 0),
    minPlayers: String(item.minPlayers ?? 1),
    maxPlayers: String(item.maxPlayers ?? 1),
    bindGold: String(item.clearRewards?.bindGold ?? 0),
    exp: String(item.clearRewards?.exp ?? 0),
    rewards: (item.clearRewards?.items ?? []).map((entry) => ({ goodId: entry.goodId, count: String(entry.count) })),
  };
}

/** 新建表单初值：单人本、30 分钟、无门槛、不限次数（通关要求固定为清光全场） */
function emptyForm(): DungeonForm {
  return {
    label: "",
    description: "",
    sort: "0",
    enabled: true,
    mode: "solo",
    mapId: "",
    entryX: "",
    entryY: "",
    originMapId: "",
    ttlMinutes: "30",
    minLevel: "0",
    dailyLimit: "0",
    minPlayers: "1",
    maxPlayers: "1",
    bindGold: "0",
    exp: "0",
    rewards: [],
  };
}

/** 数字字段的校验结果（返回 null = 合法） */
function checkNumber(text: string, options: { min: number; max: number; int?: boolean; name: string }): string | null {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value)) return `${options.name}必须是数字`;
  if (options.int && !Number.isInteger(value)) return `${options.name}必须是整数`;
  if (value < options.min) return `${options.name}不能小于 ${options.min}`;
  if (value > options.max) return `${options.name}不能大于 ${options.max}`;
  return null;
}

/** 通关奖励一行的人话（空奖励 = "—"） */
function rewardText(rewards: Dungeon["clearRewards"]): string {
  if (!rewards) return "—";
  const parts: string[] = [];
  if (rewards.bindGold > 0) parts.push(`绑定元宝 ${rewards.bindGold}`);
  if (rewards.exp > 0) parts.push(`经验 ${rewards.exp}`);
  for (const entry of rewards.items) {
    parts.push(`${entityLabel("item", entry.goodId) || entry.goodId}×${entry.count}`);
  }
  return parts.length > 0 ? parts.join("、") : "—";
}

/**
 * 副本配置编辑 / 新建弹窗
 *
 * 一次展示**整条副本定义**：模式（单人 / 组队）、副本地图与落点、时限、等级门槛、每日次数、
 * 人数区间与通关奖励（绑定元宝 / 经验 / 物品）。副本的怪物 / 刷怪区 / 碰撞 / 地形全部读
 * 所选副本地图自己的配置，这里不再配怪；通关要求当前固定为「清光全场」。
 * 部分更新只是协议形态，这里按「整份提交」处理 —— `clearRewards` 传了就整份替换。
 *
 * 校验分工：字段范围（等级 / 次数 / 底图类型 / 物品存在性）服务端权威（`DUNGEON_CONFIG_INVALID`），
 * 这里把明显的错提前说清楚，避免表单填到一半被 400 打回。
 */
function DungeonDialog({
  open,
  creating,
  initial,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  /** true = 新建（id 由服务端分配），false = 编辑（id 是行身份，不可改） */
  creating: boolean;
  initial: Dungeon | null;
  onCancel: () => void;
  onSubmit: (value: UpdateDungeon | CreateDungeon) => Promise<boolean>;
}) {
  // 地图名录异步来：订阅版本号，读完后重渲（底图下拉与名字提示跟着出来）
  useSyncExternalStore(subscribeMapCatalog, mapCatalogVersion);
  const allMapIds = mapIds();
  const dungeonMapIds = allMapIds.filter((id) => mapSummary(id)?.type === DUNGEON_MAP_TYPE);
  const originMapIds = allMapIds.filter((id) => mapSummary(id)?.type !== DUNGEON_MAP_TYPE);
  const rewardOptions = useEntityOptions("item");

  const [form, setForm] = useState<DungeonForm | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(creating ? emptyForm() : initial ? toForm(initial) : null);
    setSubmitting(false);
  }, [open, creating, initial]);

  if (!open || !form) return null;

  const set = <K extends keyof DungeonForm>(key: K, value: DungeonForm[K]) => setForm({ ...form, [key]: value });

  const setReward = (index: number, patch: Partial<RewardItemForm>) => {
    setForm({
      ...form,
      rewards: form.rewards.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)),
    });
  };

  /** 切模式：单人本的 1/1 是服务端强制的，切回组队时给一个能用的默认值 */
  const switchMode = (next: "solo" | "party") => {
    setForm({
      ...form,
      mode: next,
      ...(next === "solo" ? { minPlayers: "1", maxPlayers: "1" } : {}),
      ...(next === "party" && form.maxPlayers === "1" ? { maxPlayers: "6" } : {}),
    });
  };

  /** 全部校验项（空数组 = 可提交） */
  const problems: string[] = [];
  if (!form.label.trim()) problems.push("名称不能为空");
  if (form.label.trim().length > 24) problems.push("名称最长 24 个字");
  if (!form.mapId) problems.push("必须选一张副本地图");
  if (form.entryX.trim() !== "" && !Number.isFinite(Number(form.entryX))) problems.push("落点 X 必须是数字");
  if (form.entryY.trim() !== "" && !Number.isFinite(Number(form.entryY))) problems.push("落点 Y 必须是数字");
  for (const message of [
    checkNumber(form.sort, { name: "排序值", min: 0, max: 9999, int: true }),
    checkNumber(form.ttlMinutes, { name: "时限（分钟）", min: 1, max: 1440, int: true }),
    checkNumber(form.minLevel, { name: "等级门槛", min: 0, max: 700, int: true }),
    checkNumber(form.dailyLimit, { name: "每日次数", min: 0, max: 999, int: true }),
    checkNumber(form.bindGold, { name: "绑定元宝奖励", min: 0, max: 100_000_000, int: true }),
    checkNumber(form.exp, { name: "经验奖励", min: 0, max: 100_000_000, int: true }),
  ]) {
    if (message) problems.push(message);
  }
  if (form.mode === "party") {
    const minPlayers = checkNumber(form.minPlayers, { name: "最少人数", min: 1, max: 100, int: true });
    const maxPlayers = checkNumber(form.maxPlayers, { name: "最多人数", min: 1, max: 100, int: true });
    if (minPlayers) problems.push(minPlayers);
    if (maxPlayers) problems.push(maxPlayers);
    if (!minPlayers && !maxPlayers && Number(form.minPlayers) > Number(form.maxPlayers)) {
      problems.push("最少人数不能大于最多人数");
    }
  }
  form.rewards.forEach((entry, index) => {
    if (!entry.goodId) problems.push(`第 ${index + 1} 条奖励物品没选物品`);
    const message = checkNumber(entry.count, { name: `第 ${index + 1} 条奖励数量`, min: 1, max: 9999, int: true });
    if (message) problems.push(message);
  });

  const canSubmit = problems.length === 0 && !submitting;

  const submit = async () => {
    setSubmitting(true);
    const entryX = form.entryX.trim() === "" ? null : Number(form.entryX);
    const entryY = form.entryY.trim() === "" ? null : Number(form.entryY);
    const solo = form.mode === "solo";
    const payload: UpdateDungeon = {
      label: form.label.trim(),
      description: form.description.trim(),
      sort: Number(form.sort),
      enabled: form.enabled,
      mode: form.mode,
      mapId: form.mapId,
      entryX,
      entryY,
      originMapId: form.originMapId,
      ttlMs: Math.round(Number(form.ttlMinutes) * 60_000),
      minLevel: Number(form.minLevel),
      dailyLimit: Number(form.dailyLimit),
      minPlayers: solo ? 1 : Number(form.minPlayers),
      maxPlayers: solo ? 1 : Number(form.maxPlayers),
      clearConditions: [{ type: "clear_all" }],
      clearRewards: {
        bindGold: Number(form.bindGold),
        exp: Number(form.exp),
        items: form.rewards.map((entry) => ({ goodId: entry.goodId, count: Number(entry.count) })),
      },
    };
    await onSubmit(payload);
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title={creating ? "新建副本" : `编辑副本 · ${initial?.label ?? ""}`}
      hint={
        creating
          ? "副本 id 由服务端自动分配（不用填）。建好后随配置快照下发，客户端按它显示入口；玩家点入口时服务端现开 / 复用一场，不改客户端包。"
          : "id 是行身份，不可改。保存后随配置快照下发；已经开出去的场次不受影响（通关条件 / 奖励在进本那一刻读取）。"
      }
      size="lg"
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={<FormFooter submitting={submitting} canSubmit={canSubmit} onCancel={onCancel} onSubmit={() => void submit()} label={creating ? "创建" : "保存修改"} />}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="名称" hint="≤24 字">
          <Input value={form.label} maxLength={24} onChange={(event) => set("label", event.target.value)} />
        </Field>
        <Field label="排序值" hint="越小越靠前（0~9999）">
          <Input type="number" min={0} max={9999} value={form.sort} onChange={(event) => set("sort", event.target.value)} />
        </Field>
        {creating ? null : (
          <Field label="副本 id" hint="服务端分配，不可改">
            <Input value={String(initial?.id ?? "")} disabled />
          </Field>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="模式" hint="单人本每人各开一场；组队本一队共享一场">
          <Select value={form.mode} onChange={(event) => switchMode(event.target.value === "party" ? "party" : "solo")}>
            <option value="solo">单人副本</option>
            <option value="party">组队副本</option>
          </Select>
        </Field>
        <Field label="上架" hint="下架后客户端不显示入口（已开的场次不受影响）">
          <Select value={form.enabled ? "true" : "false"} onChange={(event) => set("enabled", event.target.value === "true")}>
            <option value="true">上架</option>
            <option value="false">下架</option>
          </Select>
        </Field>
        <Field label="副本地图" hint="只能选地图类型为「副本地图」的图（怪物等读这张图自己的配置）">
          {allMapIds.length === 0 ? (
            <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4">
              {mapCatalogReady() ? "地图名录为空 —— 先去「地图管理」建一张图。" : "正在读取地图名录…"}
            </p>
          ) : dungeonMapIds.length === 0 ? (
            <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4">
              还没有「副本地图」类型的地图 —— 先去「地图管理」把一张地图的类型改成「副本地图」并配置刷怪区。
            </p>
          ) : (
            <Select value={form.mapId} onChange={(event) => set("mapId", event.target.value)}>
              <option value="">挑一张副本地图…</option>
              {dungeonMapIds.map((mapId) => (
                <option key={mapId} value={mapId}>
                  #{mapId} {mapText(mapId)}
                </option>
              ))}
              {form.mapId && !dungeonMapIds.includes(form.mapId) ? (
                <option value={form.mapId}>#{form.mapId} {mapText(form.mapId)}（非副本地图）</option>
              ) : null}
            </Select>
          )}
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="散场回图" hint="配了 = 收场后一律直接传送回这张图（不留副本内）；留空 = 进本前那张图">
          <Select value={form.originMapId} onChange={(event) => set("originMapId", event.target.value)}>
            <option value="">进本前那张图</option>
            {originMapIds.map((mapId) => (
              <option key={mapId} value={mapId}>
                #{mapId} {mapText(mapId)}
              </option>
            ))}
            {form.originMapId && !originMapIds.includes(form.originMapId) ? (
              <option value={form.originMapId}>#{form.originMapId}（非普通地图或名录里没有）</option>
            ) : null}
          </Select>
        </Field>
        <Field label="时限（分钟）" hint="1~1440；到期未通关按失败收场">
          <Input type="number" min={1} max={1440} value={form.ttlMinutes} onChange={(event) => set("ttlMinutes", event.target.value)} />
        </Field>
        <Field label="等级门槛" hint="角色累计等级（含转生加成）低于它进不去">
          <Input type="number" min={0} max={700} value={form.minLevel} onChange={(event) => set("minLevel", event.target.value)} />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="每日次数" hint="每人每天 0 = 不限；进本即扣（05:00 切日）">
          <Input type="number" min={0} max={999} value={form.dailyLimit} onChange={(event) => set("dailyLimit", event.target.value)} />
        </Field>
        {form.mode === "party" ? (
          <>
            <Field label="最少人数" hint="1~100；开局时校验队伍人数">
              <Input type="number" min={1} max={100} value={form.minPlayers} onChange={(event) => set("minPlayers", event.target.value)} />
            </Field>
            <Field label="最多人数" hint="1~100">
              <Input type="number" min={1} max={100} value={form.maxPlayers} onChange={(event) => set("maxPlayers", event.target.value)} />
            </Field>
          </>
        ) : (
          <Field label="人数" hint="单人副本固定 1 人（不用填）">
            <Input value="1" disabled />
          </Field>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="落点 X" hint="留空 = 用底图出生点">
          <Input value={form.entryX} placeholder="留空" onChange={(event) => set("entryX", event.target.value)} />
        </Field>
        <Field label="落点 Y" hint="留空 = 用底图出生点">
          <Input value={form.entryY} placeholder="留空" onChange={(event) => set("entryY", event.target.value)} />
        </Field>
      </div>

      <div>
        <span className="mb-2 block text-xs font-medium text-ink-4">通关要求</span>
        <div className="mt-2 rounded-xl border border-line bg-surface-0/40 p-4 text-xs text-ink-5">
          <span className="font-medium text-ink-3">清光全场</span>
          ：击杀数达到进本那一刻本场的怪物总数即通关（怪物按副本地图配置的刷怪区生成，数量固定、不刷新不重生）。
        </div>
      </div>

      <div>
        <span className="mb-2 block text-xs font-medium text-ink-4">通关奖励（通关时每人一份；背包满整份转邮件）</span>
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-0/40 p-4 sm:grid-cols-2">
          <Field label="绑定元宝">
            <Input type="number" min={0} value={form.bindGold} onChange={(event) => set("bindGold", event.target.value)} />
          </Field>
          <Field label="经验">
            <Input type="number" min={0} value={form.exp} onChange={(event) => set("exp", event.target.value)} />
          </Field>
        </div>

        <div className="mt-2 flex items-center justify-between">
          <span className="text-xs text-ink-5">奖励物品（最多 {REWARD_ITEMS_MAX} 条）</span>
          <Button
            size="xs"
            variant="outline"
            disabled={form.rewards.length >= REWARD_ITEMS_MAX}
            onClick={() => set("rewards", [...form.rewards, { goodId: "", count: "1" }])}
          >
            加一条
          </Button>
        </div>
        <div className="mt-2 flex flex-col gap-2 rounded-xl border border-line bg-surface-0/40 p-4">
          {form.rewards.length === 0 ? <p className="text-xs text-ink-5">没有物品奖励：只发绑定元宝与经验。</p> : null}
          {form.rewards.map((entry, index) => (
            <div key={index} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <EntityPickButton
                  value={entry.goodId}
                  options={rewardOptions}
                  kind="item"
                  pickerTitle={`选择第 ${index + 1} 条通关奖励物品`}
                  hint="装备 / 药品 / 材料都在这里。"
                  onChange={(goodId) => setReward(index, { goodId })}
                />
              </div>
              <span className="text-xs text-ink-6">×</span>
              <div className="w-24">
                <Input
                  type="number"
                  min={1}
                  max={9999}
                  aria-label={`第 ${index + 1} 条奖励数量`}
                  value={entry.count}
                  onChange={(event) => setReward(index, { count: event.target.value })}
                />
              </div>
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs text-ember-hi"
                onClick={() => set("rewards", form.rewards.filter((_, i) => i !== index))}
              >
                删除
              </Button>
            </div>
          ))}
        </div>
      </div>

      <DescriptionField value={form.description} onChange={(value) => set("description", value)} hint="随配置下发，客户端副本入口可用它做说明；≤200 字" />
      <ProblemList problems={problems} />
    </Modal>
  );
}

/** 截断过长的说明文字（列表里不撑破表格） */
function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 副本配置（dungeons）
 *
 * 管理端定义「有哪些副本、单人还是组队、多久、几次、什么条件算通关、通关给什么」；
 * **开局 / 判条件 / 发奖全在服务端**：
 * - 玩家侧从配置快照拿到 `dungeons` 段画入口，点入口发 WS `dungeonEnter`；
 * - 服务端按需开一场（`map_instances` 加 `dungeon_id` / `party_id`）—— 单人本每人各开一场、
 *   组队本一队共享一场（校验人数）、已有未收场场次就复用，进本即扣每日次数；
 * - 通关要求按击杀事件累计，（实时进程）满足即发奖并收场；超时 / 空房 / 强制散场不发奖。
 *
 * 删除：还有没打完的场次时服务端拒删（`DUNGEON_IN_USE`），先收场或下架再删。
 */
export function DungeonsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  useSyncExternalStore(subscribeMapCatalog, mapCatalogVersion);

  const [draftKeyword, setDraftKeyword] = useState("");
  const [keyword, setKeyword] = useState("");
  const [modeFilter, setModeFilter] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<DungeonPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Dungeon | null>(null);
  const [removing, setRemoving] = useState<Dungeon | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [testCommandPrefix, setTestCommandPrefix] = useState(DEFAULT_TEST_DUNGEON_PREFIX);

  useEffect(() => {
    void ensureMapCatalog();
  }, []);

  // 测试脚本前缀与服务端匹配侧同源（GET /admin/chat-commands）；接口失败沿用默认前缀
  useEffect(() => {
    void chatCommandsApi
      .list()
      .then((result) => {
        const command = result.list.find((entry) => entry.key === TEST_DUNGEON_COMMAND_KEY);
        if (command?.prefix) setTestCommandPrefix(command.prefix);
      })
      .catch(() => {
        /* 沿用默认前缀，不打断副本列表 */
      });
  }, []);

  /** 某一行的测试脚本：粘贴到游戏聊天框发送即可进本（测试模式不扣每日次数） */
  const testScriptOf = (dungeonId: string): string => `${testCommandPrefix}${dungeonId}`;

  // 实时副本房间数：走管理端实时监控的同一条观察者连接（adminSnapshot 推 dungeonRooms）
  useEffect(() => realtimeMonitor.onSnapshot(setSnapshot), []);
  useEffect(() => realtimeMonitor.onConnection(setLiveConnected), []);
  useEffect(() => {
    realtimeMonitor.start();
    return () => realtimeMonitor.stop();
  }, []);

  const dungeonRooms = snapshot?.dungeonRooms ?? { total: 0, byDungeon: [] };
  const roomsOf = (dungeonId: string): number =>
    dungeonRooms.byDungeon.find((entry) => entry.dungeonId === dungeonId)?.rooms ?? 0;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await dungeonsApi.list({
          page,
          size,
          keyword: keyword || undefined,
          mode: modeFilter || undefined,
        }),
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword, modeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setKeyword(draftKeyword.trim());
  };

  const resetSearch = () => {
    setDraftKeyword("");
    setKeyword("");
    setModeFilter("");
    setPage(1);
  };

  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  const submitDialog = async (value: UpdateDungeon | CreateDungeon): Promise<boolean> => {
    try {
      if (creating) {
        const created = await dungeonsApi.create(value as CreateDungeon);
        toastSuccess(`副本「${created.label}」已创建，随配置快照下发客户端`);
      } else {
        if (!editing) return false;
        const updated = await dungeonsApi.update(String(editing.id), value as UpdateDungeon);
        toastSuccess(`副本「${updated.label}」已更新`);
      }
      setDialogOpen(false);
      setEditing(null);
      setCreating(false);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  const submitRemove = async () => {
    if (!removing) return;
    setRemovingBusy(true);
    try {
      const result = await dungeonsApi.delete(String(removing.id));
      toastSuccess(result.removed > 0 ? `已删除「${removing.label}」` : "这条刚被别人删掉了");
      setRemoving(null);
      await load();
    } catch {
      /* 失败保持确认框，请求层已统一提示（还有未收场场次会 409） */
    } finally {
      setRemovingBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="副本配置"
        description={
          <>
            配置副本入口：单人 / 组队、副本地图与落点、时限、等级门槛、每人每日次数与通关奖励。
            副本底图只能选「副本地图」类型的图 —— 怪物 / 刷怪区 / 碰撞 / 地形全用这张图自己的配置
            （副本房创建时按地图刷怪区一次生成、不刷新不重生，副本地图平时不预加载、也不能直接进）；
            玩家点入口时服务端按需开局（单人本各开一场、组队本一队共享一场），进本即扣次数；
            通关要求当前为「清光全场」（击杀数达到进本那一刻本场怪物总数即通关），通关即发奖（背包满整份转邮件）。改完即时生效。
          </>
        }
        actions={
          <Button
            disabled={!canWrite}
            onClick={() => {
              setCreating(true);
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            新建副本
          </Button>
        }
      />

      <Card
        title="实时副本房间"
        description="当前已创建且未收场的副本房间数（WebSocket 实时推送：进本 / 收场即时变化）"
        actions={liveConnected ? <Badge tone="jade">实时连接中</Badge> : <Badge tone="warn">连接中…</Badge>}
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold text-ink-1">{dungeonRooms.total}</span>
            <span className="text-xs text-ink-5">间进行中的副本房间</span>
          </div>
          {dungeonRooms.byDungeon.length === 0 ? (
            <span className="text-xs text-ink-5">当前没有进行中的副本房间</span>
          ) : (
            <div className="flex flex-wrap gap-2">
              {dungeonRooms.byDungeon.map((entry) => (
                <Badge key={entry.dungeonId} tone="gold">
                  {entry.label} · {entry.rooms} 间
                </Badge>
              ))}
            </div>
          )}
        </div>
      </Card>

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
        <Field width="w-56" label="id / 名称 / 描述 / 底图">
          <Input
            value={draftKeyword}
            placeholder="支持模糊匹配"
            onChange={(event) => setDraftKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitSearch();
            }}
          />
        </Field>
        <Field width="w-44" label="模式">
          <Select
            value={modeFilter}
            onChange={(event) => {
              setModeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">全部模式</option>
            <option value="solo">单人副本</option>
            <option value="party">组队副本</option>
          </Select>
        </Field>
      </FilterBar>

      <Card
        title="副本列表"
        actions={loading ? <Spinner /> : null}
        description={
          readOnlyHint(canWrite, "修改养成配置") ??
          "「测试脚本」列可一键复制，粘贴到游戏聊天框发送即可进本测试（测试模式不扣每日次数）。"
        }
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>id</th>
                <th className={thClass}>名称 / 描述</th>
                <th className={thClass}>模式</th>
                <th className={thClass}>副本地图</th>
                <th className={thClass}>人数</th>
                <th className={thClass}>时限</th>
                <th className={thClass}>门槛</th>
                <th className={thClass}>每日</th>
                <th className={thClass}>通关要求</th>
                <th className={thClass}>通关奖励</th>
                <th className={thClass}>上架</th>
                <th className={thClass}>进行中</th>
                <th className={thClass}>更新时间</th>
                <th className={thClass}>测试脚本</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                  <td className={tdClass}>
                    <span className="block font-medium text-ink-1">{item.label}</span>
                    <span className="mt-0.5 block max-w-[260px] truncate text-xs text-ink-5" title={item.description ?? ""}>
                      {item.description || "—"}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <Badge tone={item.mode === "party" ? "warn" : "gold"}>{MODE_LABELS[item.mode] ?? item.mode}</Badge>
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>
                    #{item.mapId} {mapText(item.mapId)}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>
                    {item.mode === "party" ? `${item.minPlayers}~${item.maxPlayers} 人` : "单人"}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{Math.max(1, Math.round(item.ttlMs / 60_000))} 分钟</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>Lv.{item.minLevel}</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>
                    {item.dailyLimit > 0 ? `${item.dailyLimit} 次/人` : "不限"}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>
                    {item.clearConditions.length > 0 ? "清光全场" : "—"}
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{truncate(rewardText(item.clearRewards), 60)}</td>
                  <td className={tdClass}>
                    <Badge tone={item.enabled ? "jade" : "muted"}>{item.enabled ? "上架" : "下架"}</Badge>
                  </td>
                  <td className={tdClass}>
                    <Badge tone={roomsOf(item.id) > 0 ? "gold" : "muted"}>{roomsOf(item.id)} 间</Badge>
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-2">
                      <code
                        className="max-w-[210px] truncate font-mono text-[11px] text-ink-4"
                        title={testScriptOf(item.id)}
                      >
                        {testScriptOf(item.id)}
                      </code>
                      <Button
                        size="xs"
                        variant="outline"
                        title="复制测试脚本，粘贴到游戏聊天框发送即可进本测试"
                        onClick={() => void copyText(testScriptOf(item.id), "已复制测试脚本，粘贴到游戏聊天框发送")}
                      >
                        复制
                      </Button>
                    </div>
                  </td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!canWrite}
                        onClick={() => {
                          setEditing(item);
                          setCreating(false);
                          setDialogOpen(true);
                        }}
                      >
                        编辑
                      </Button>
                      <Button size="xs" variant="danger" disabled={!canWrite} onClick={() => setRemoving(item)}>
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? (
          <EmptyState
            title="还没有副本配置"
            description={
              mapCatalogReady() && mapIds().length === 0
                ? "地图名录为空 —— 先去「地图管理」建一张图并设为「副本地图」，再回来建副本。"
                : "点右上角「新建副本」：选一张副本地图、填好奖励，上架后客户端就能看到入口。"
            }
          />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <DungeonDialog
        open={dialogOpen}
        creating={creating}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
          setCreating(false);
        }}
        onSubmit={submitDialog}
      />

      <ConfirmDialog
        open={removing !== null}
        title="删除副本配置"
        description={
          removing
            ? `确定删除「${removing.label}」（#${removing.id}）？还有没打完的场次时会被拒绝（先把那些场次收场或改成下架）；删除后客户端入口消失，历史场次记录仍保留。`
            : undefined
        }
        confirmText="删除"
        loading={removingBusy}
        onConfirm={() => void submitRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
