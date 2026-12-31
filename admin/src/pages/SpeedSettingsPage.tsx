import { useCallback, useEffect, useMemo, useState } from "react";
import { formatTime, MONSTER_ACTION_LABELS, PERMISSION, ROLE_ACTION_LABELS, speedSettingsApi } from "../api";
import type { SpeedSettings, UpdateSpeedSettings } from "../api";
import { Button, Card, Field, Input, Spinner } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import {
  ACTION_SPEED_MAX,
  ACTION_SPEED_MIN,
  ROLE_SPEED_RATE_ACTIONS,
  MONSTER_SPEED_RATE_ACTIONS,
  RUN_SPEED_MAX,
  RUN_SPEED_MIN,
  WALK_SPEED_MAX,
  WALK_SPEED_MIN,
  type RoleSpeedRateAction,
  type MonsterSpeedRateAction,
} from "../../../server/src/common/constants/speed-settings";

/**
 * 动作速度（#2391）
 *
 * 全服所有速度类数值的唯一配置处（`speed_settings` 单行表）：
 * - 角色各动作的基础倍率（每秒循环几次）；
 * - 怪物各动作的默认倍率；
 * - 走 / 跑移动速度（像素/秒）。
 *
 * ## 本页是**兜底默认**，别处的更具体配置优先
 * - 技能页按等级配的 `actionSpeeds` 优先于角色动作倍率（未配 / 0 的动作继承这里）；
 * - 怪物页逐怪的 `speed_rate` 优先于怪物默认倍率（缺键继承这里）；
 * - 走 / 跑速度只在这里配，后续技能移速加成在客户端于它之上叠加。
 *
 * ## 为什么走 / 跑也并进这一页（而不是留在「运行时参数」）
 * 技能移速加成要作用在「基础走跑速度」上：基础值和动作速度放同一处，改一个移速体系
 * 只有一张表（`runtime_params.auto_battle` 里的两个旧键已退役）。
 *
 * ## 数字先按字符串收
 * 与运行时参数页同一手法：`Number("")` 是 0、`Number("1.")` 是 1，边输边转会把半截输入
 * 变成 0 存进草稿。保存时统一 parse + 校验（上限 / 下限与服务端 DTO 同源常量）。
 */
export function SpeedSettingsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [row, setRow] = useState<SpeedSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await speedSettingsApi.get();
      setRow(data);
      setDraft(toDraft(data));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setRateField = (kind: "role" | "monster", key: string, value: string) => {
    setDraft((current) => (current ? { ...current, [kind]: { ...current[kind], [key]: value } } : current));
  };

  const setSpeedField = (key: "walkSpeed" | "runSpeed", value: string) => {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  };

  const problems = useMemo(() => (draft ? draftProblems(draft) : []), [draft]);

  const save = async () => {
    if (!draft) return;
    const payload = buildPayload(draft);
    if (!payload) return;
    setSaving(true);
    try {
      const next = await speedSettingsApi.update(payload);
      setRow(next);
      setDraft(toDraft(next));
      toastSuccess("动作速度已保存（玩家下次进游戏拉配置快照后生效）");
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="动作速度"
        description={
          <>
            全服所有速度类数值的兜底默认：角色 / 怪物各动作倍率与走跑移动速度。技能等级动作速度、逐怪速度覆盖优先于本页；
            技能移速加成将在走跑速度之上叠加。改完玩家下次进游戏拉配置快照后生效。
            {row ? <span className="ml-1 text-ink-5">上次修改：{formatTime(row.updatedAt)}</span> : null}
          </>
        }
        actions={
          loading ? (
            <Spinner />
          ) : canWrite ? (
            <Button disabled={!draft || saving || problems.length > 0} loading={saving} onClick={() => void save()}>
              保存全部
            </Button>
          ) : null
        }
      />

      <Card
        title="角色动作速度（兜底默认）"
        description={
          <>
            单位：每秒循环几次（4 = 0.25 秒一轮）。技能页里按等级配的 `actionSpeeds` 优先；未配 / 0 的动作继承这里。
            所有玩家共用这一份（不再按角色存档配置）。
          </>
        }
      >
        {draft ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {ROLE_ACTION_FIELDS.map((field) => (
              <Field key={field.key} label={`${ROLE_ACTION_LABELS[field.key] ?? field.key}（${field.key}）`} hint={field.hint}>
                <Input
                  type="number"
                  min={ACTION_SPEED_MIN}
                  max={ACTION_SPEED_MAX}
                  step={0.1}
                  value={draft.role[field.key] ?? ""}
                  disabled={!canWrite}
                  onChange={(event) => setRateField("role", field.key, event.target.value)}
                />
              </Field>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-5">正在读取…</p>
        )}
      </Card>

      <Card
        title="怪物默认动作速度（兜底默认）"
        description="单位同上。怪物页逐怪的 `speed_rate` 覆盖优先，未覆盖的动作键继承这里的倍率。"
      >
        {draft ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {MONSTER_ACTION_FIELDS.map((field) => (
              <Field key={field.key} label={`${MONSTER_ACTION_LABELS[field.key] ?? field.key}（${field.key}）`} hint={field.hint}>
                <Input
                  type="number"
                  min={ACTION_SPEED_MIN}
                  max={ACTION_SPEED_MAX}
                  step={0.1}
                  value={draft.monster[field.key] ?? ""}
                  disabled={!canWrite}
                  onChange={(event) => setRateField("monster", field.key, event.target.value)}
                />
              </Field>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-5">正在读取…</p>
        )}
      </Card>

      <Card
        title="走 / 跑移动速度"
        description={`单位：像素/秒（走 ${WALK_SPEED_MIN}~${WALK_SPEED_MAX}，跑 ${RUN_SPEED_MIN}~${RUN_SPEED_MAX}，上限与服务端移动校验同尺）。这是唯一配置处，技能移速加将在它之上叠加。`}
      >
        {draft ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="走路速度（像素/秒）" hint="左键 / WASD / 摇杆轻推 / 自动寻路走路档共用">
              <Input
                type="number"
                min={WALK_SPEED_MIN}
                max={WALK_SPEED_MAX}
                value={draft.walkSpeed}
                disabled={!canWrite}
                onChange={(event) => setSpeedField("walkSpeed", event.target.value)}
              />
            </Field>
            <Field label="跑步速度（像素/秒）" hint="右键 / Shift / 摇杆推满 / 自动寻路跑步档共用">
              <Input
                type="number"
                min={RUN_SPEED_MIN}
                max={RUN_SPEED_MAX}
                value={draft.runSpeed}
                disabled={!canWrite}
                onChange={(event) => setSpeedField("runSpeed", event.target.value)}
              />
            </Field>
          </div>
        ) : (
          <p className="text-sm text-ink-5">正在读取…</p>
        )}
        {canWrite ? null : <p className="mt-3 text-xs text-ink-5">{readOnlyHint(canWrite, "修改养成配置", "本页")}</p>}
      </Card>

      {problems.length > 0 ? (
        <ul className="flex flex-col gap-1 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
          {problems.map((message) => (
            <li key={message}>· {message}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

//#region 字段与草稿

type ActionField<K extends string> = { key: K; hint: string };

/**
 * 角色与怪物各自一套动作键 / 中文名 / 帧段顺序（服务端 `role-actions.ts` / `monster-actions.ts` 唯一权威）
 * 中文名在渲染时从 `ROLE_ACTION_LABELS` / `MONSTER_ACTION_LABELS` 读（快照到达后原地覆写）。
 */
const ROLE_HINTS: Record<RoleSpeedRateAction, string> = {
  stand: "待机循环",
  walk: "步行循环",
  run: "角色奔跑（怪物不用）",
  other: "其他（每方向 1 帧）",
  attack_crit: "近战挥砍（普通攻击段）",
  attack_normal: "普通攻击段（帧 264-325）",
  attack_jump: "跳跃攻击段（帧 328-391）",
  attack_remote: "远程攻击段（帧 392-453）",
  crouch: "蹲下段（帧 456-471）",
  injured: "受击 / 后仰循环",
  die: "倒地循环",
};

const MONSTER_HINTS: Record<MonsterSpeedRateAction, string> = {
  stand: "待机循环",
  walk: "行走循环",
  attack: "攻击段（普攻与施法统一播它）",
  injured: "受击循环",
  die: "死亡循环",
};

const ROLE_ACTION_FIELDS: ActionField<RoleSpeedRateAction>[] = ROLE_SPEED_RATE_ACTIONS.map((key) => ({ key, hint: ROLE_HINTS[key] }));
const MONSTER_ACTION_FIELDS: ActionField<MonsterSpeedRateAction>[] = MONSTER_SPEED_RATE_ACTIONS.map((key) => ({ key, hint: MONSTER_HINTS[key] }));

interface Draft {
  role: Record<string, string>;
  monster: Record<string, string>;
  walkSpeed: string;
  runSpeed: string;
}

function toDraft(row: SpeedSettings): Draft {
  const role: Record<string, string> = {};
  const monster: Record<string, string> = {};
  for (const action of ROLE_SPEED_RATE_ACTIONS) {
    const roleValue = row.roleSpeedRate?.[action];
    role[action] = roleValue ? String(roleValue) : "";
  }
  for (const action of MONSTER_SPEED_RATE_ACTIONS) {
    const monsterValue = row.monsterSpeedRate?.[action];
    monster[action] = monsterValue ? String(monsterValue) : "";
  }
  return {
    role,
    monster,
    walkSpeed: row.walkSpeed ? String(row.walkSpeed) : "",
    runSpeed: row.runSpeed ? String(row.runSpeed) : "",
  };
}

/**
 * 草稿 → 问题清单（空 = 可提交）
 *
 * 逐字段与服务端 DTO 同源上下限校验：管理端先拦住，避免「保存成功才看到 40000」。
 */
function draftProblems(draft: Draft): string[] {
  const problems: string[] = [];
  const checkRate = (label: string, values: Record<string, string>, fields: readonly { key: string }[], labels: Record<string, string>) => {
    for (const { key } of fields) {
      const raw = (values[key] ?? "").trim();
      const value = Number(raw);
      if (raw === "" || !Number.isFinite(value) || value < ACTION_SPEED_MIN || value > ACTION_SPEED_MAX) {
        problems.push(`${label}·${labels[key] ?? key}需在 ${ACTION_SPEED_MIN} ~ ${ACTION_SPEED_MAX} 之间`);
      }
    }
  };
  checkRate("角色动作速度", draft.role, ROLE_ACTION_FIELDS, ROLE_ACTION_LABELS);
  checkRate("怪物默认动作速度", draft.monster, MONSTER_ACTION_FIELDS, MONSTER_ACTION_LABELS);
  const walk = Number((draft.walkSpeed ?? "").trim());
  if (!Number.isFinite(walk) || walk < WALK_SPEED_MIN || walk > WALK_SPEED_MAX) {
    problems.push(`走路速度需在 ${WALK_SPEED_MIN} ~ ${WALK_SPEED_MAX} 像素/秒之间`);
  }
  const run = Number((draft.runSpeed ?? "").trim());
  if (!Number.isFinite(run) || run < RUN_SPEED_MIN || run > RUN_SPEED_MAX) {
    problems.push(`跑步速度需在 ${RUN_SPEED_MIN} ~ ${RUN_SPEED_MAX} 像素/秒之间`);
  }
  return problems;
}

/** 草稿 → 提交体（逐字段显式构造；有问题返回 null，按钮本来就是 disabled 状态） */
function buildPayload(draft: Draft): UpdateSpeedSettings | null {
  if (draftProblems(draft).length > 0) return null;
  const role: Record<string, number> = {};
  const monster: Record<string, number> = {};
  for (const { key } of ROLE_ACTION_FIELDS) role[key] = Number(draft.role[key]);
  for (const { key } of MONSTER_ACTION_FIELDS) monster[key] = Number(draft.monster[key]);
  return {
    roleSpeedRate: role as UpdateSpeedSettings["roleSpeedRate"],
    monsterSpeedRate: monster as UpdateSpeedSettings["monsterSpeedRate"],
    walkSpeed: Number(draft.walkSpeed),
    runSpeed: Number(draft.runSpeed),
  };
}

//#endregion
