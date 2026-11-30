import { useEffect, useMemo, useState } from "react";
import { ACQUIRE_CHANNEL, ACQUIRE_CHANNEL_LABELS, soulsApi, titlesApi } from "../api";
import type { ConfigAttributes, Rank, Soul, Title } from "../api";
import { AttributesGrid, crossedRangeKeys } from "./AttributesEditor";
import { Modal } from "./Modal";
import { GameFrame } from "./GameImage";
import { anyPickerOpen } from "./pickerStack";
import { Button, Field, Input, Notice, Select } from "./ui";

/**
 * 弹窗表单值（channel 仅称号、tier 仅军衔有；不相关的 kind 传过来时忽略）。
 *
 * `level` 只在「新建」时有意义（等级号手填，#1643）；编辑时等级由调用方的路径参数决定，
 * 提交时原样带回当前值。价格不在这里 —— 唯一修改口在成长列表（#232/#234/#250）。
 */
export interface GameConfigFormValue {
  level: number;
  label: string;
  tier: string;
  description: string;
  animation: string;
  animationFrameRate: number;
  acquireChannel: string;
  attributes: ConfigAttributes;
}

/** 新建时的空属性：八项全 0（不继承上一档 —— 那是猜） */
function zeroAttributes(): ConfigAttributes {
  const range = () => ({ min: 0, max: 0 });
  return {
    maxHp: 0,
    hpRecover: 0,
    physicalAttack: range(),
    magicAttack: range(),
    taoistAttack: range(),
    physicalDefense: range(),
    magicDefense: range(),
    taoistDefense: range(),
  };
}

/**
 * 养成配置（称号 / 战魂 / 军衔）编辑弹窗
 *
 * 三份配置的字段几乎同构（称号多获得渠道、战魂/军衔无渠道、军衔无动画只有大段名），
 * 共用一个弹窗，`kind` 只影响：标题文案 + 渠道下拉 / 动画字段是否出现 + 大段名输入是否出现。
 *
 * `mode = "create"`（#1643）：多一个**可编辑的等级号**，标题与按钮换成「新建 / 创建」；
 * `mode = "edit"`：等级号只读（由路径参数决定），行为与 #1643 之前一致。
 *
 * **动画资源是下拉清单**（#1643）：清单来自 `GET /admin/{titles,souls}/animations` 的现扫结果，
 * 与地图选 TMX、怪物选素材目录同一范式 —— 素材由部署侧放进 resources，后台只选、不上传。
 * 清单拉不到时**退回手填**（Input），不因为一个只读接口挡住保存。
 *
 * 属性**整份提交、整份替换**（服务端口径），所以表单里八项全部展示、全部回填 ——
 * 没有只改一行的快捷路径，避免「以为只改了攻击结果把防御清零」这类事故。
 *
 * **价格（升级价格 / 升级消耗 / 晋升消耗）不在这个弹窗里**：唯一显示与修改口是各自的
 * 成长列表（#232/#234/#250），提交时原样带回当前值，绝不因弹窗保存而改动价格。
 *
 * 校验分工：必填与 min ≤ max 在这里做**即时提示**（省一次来回），权威在服务端
 * （DTO 校验 + 50010/50011/50015/50057/50058/40000）。
 */
export function GameConfigDialog({
  kind,
  mode = "edit",
  open,
  initial,
  onCancel,
  onSubmit,
}: {
  kind: "title" | "soul" | "rank";
  /** create = 新建（等级号可填）；edit = 编辑（默认，等级号只读） */
  mode?: "create" | "edit";
  open: boolean;
  initial: Title | Soul | Rank | null;
  onCancel: () => void;
  /** 提交；返回是否成功（失败时请求层已统一弹过提示，弹窗保持打开） */
  onSubmit: (value: GameConfigFormValue) => Promise<boolean>;
}) {
  const [level, setLevel] = useState("");
  const [label, setLabel] = useState("");
  const [tier, setTier] = useState("");
  const [description, setDescription] = useState("");
  const [animation, setAnimation] = useState("");
  const [frameRate, setFrameRate] = useState("8");
  const [channel, setChannel] = useState<string>(ACQUIRE_CHANNEL.UNAVAILABLE);
  const [attributes, setAttributes] = useState<ConfigAttributes | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /** 动画清单（null = 还没拿到 / 读不到 → 退回手填） */
  const [atlasKeys, setAtlasKeys] = useState<string[] | null>(null);
  const [atlasDir, setAtlasDir] = useState("");
  const [atlasLoading, setAtlasLoading] = useState(false);
  const [atlasError, setAtlasError] = useState("");

  // 每次打开都按当前记录重置（编辑另一条时不残留上一条的内容；新建时是空表单）
  useEffect(() => {
    if (!open) return;
    setLevel(initial?.level != null ? String(initial.level) : "");
    setLabel(initial?.label ?? "");
    setTier("tier" in (initial ?? {}) ? String((initial as Rank).tier) : "");
    setDescription(initial?.description ?? "");
    const source = initial as Partial<Title> | null;
    setAnimation(typeof source?.animation === "string" ? source.animation : "");
    setFrameRate(typeof source?.animationFrameRate === "number" ? String(source.animationFrameRate) : "8");
    setChannel("acquireChannel" in (initial ?? {}) ? String((initial as Title).acquireChannel) : ACQUIRE_CHANNEL.UNAVAILABLE);
    setAttributes(initial?.attributes ? { ...initial.attributes } : zeroAttributes());
    setSubmitting(false);
  }, [open, initial]);

  // 动画清单：每次打开都重新拉（运营的典型动作是「往 resources 里放完素材，回来就选」）
  useEffect(() => {
    if (!open || kind === "rank") return;
    let cancelled = false;
    setAtlasLoading(true);
    setAtlasError("");
    const api = kind === "soul" ? soulsApi : titlesApi;
    api
      .animations()
      .then((result) => {
        if (cancelled) return;
        setAtlasKeys(result.keys ?? []);
        setAtlasDir(result.dir);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        // 清单接口挂了不能连累保存：退回手填，并把原因摆在字段下面
        setAtlasKeys(null);
        setAtlasError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!cancelled) setAtlasLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, kind]);

  const unit = kind === "title" ? "级" : "阶";
  const kindName = kind === "title" ? "称号" : kind === "soul" ? "战魂" : "军衔";
  /** 军衔没有动画资源（外观是头顶一行红字），弹窗不出现动画两栏 */
  const hasAnimation = kind !== "rank";

  /** 区间交叉（min > max）的键集合；空 = 合法 */
  const crossedKeys = useMemo(() => (attributes ? crossedRangeKeys(attributes) : []), [attributes]);

  if (!open || !attributes) return null;

  const numbersValid = !hasAnimation || (Number.isInteger(Number(frameRate)) && Number(frameRate) >= 1);
  const animationValid = !hasAnimation || animation.trim().length > 0;
  /** 新建时等级号手填：必须是 ≥1 的整数（撞已有等级由服务端判 409） */
  const levelValid = mode !== "create" || (Number.isInteger(Number(level)) && Number(level) >= 1);
  const canSubmit =
    label.trim().length > 0 && animationValid && numbersValid && levelValid && crossedKeys.length === 0 && !submitting;

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({
      level: Number(level),
      label: label.trim(),
      tier: tier.trim(),
      description: description.trim(),
      animation: animation.trim(),
      animationFrameRate: Number(frameRate),
      acquireChannel: channel,
      attributes,
    });
    setSubmitting(false);
    if (!ok) return;
  };

  return (
    <Modal
      open
      size="md"
      title={mode === "create" ? `新建${kindName}` : `编辑${kindName} · ${level} ${unit}`}
      hint={
        mode === "create"
          ? `${unit === "级" ? "等级号" : "阶数"}手填，与已有${unit === "级" ? "等级" : "阶数"}重复会被服务端拒绝（不会覆盖那一档）。`
          : `等级序列由运营维护（可新建 / 删除）。属性整份替换：下方八项会一起提交，改错请整行对照。`
      }
      /* Esc 先到编辑弹窗：图片选择器开着时不能让弹窗一起关（改了一半的内容会丢） */
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            {mode === "create" ? "创建" : "保存修改"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {mode === "create" ? (
            <Field label={unit === "级" ? "等级号" : "阶数"} hint="手填任意正整数；不与现有重复即可">
              <Input type="number" min={1} value={level} onChange={(event) => setLevel(event.target.value)} />
            </Field>
          ) : null}
          <Field label="名称">
            <Input value={label} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          {kind === "title" ? (
            <Field label="获得渠道" hint="「系统赠送」的发放逻辑暂未实现，仅先记录渠道">
              <Select value={channel} onChange={(event) => setChannel(event.target.value)}>
                {Object.entries(ACQUIRE_CHANNEL_LABELS).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {kind === "rank" ? (
            <Field label="大段名" hint="军衔 10 大段的段名（如「校尉」），弹窗列表与徽记展示用">
              <Input value={tier} onChange={(event) => setTier(event.target.value)} />
            </Field>
          ) : null}
        </div>

        <Field label="描述">
          <Input value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>

        {hasAnimation ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label="动画资源"
              hint={
                atlasKeys
                  ? `素材目录里的 ${atlasKeys.length} 套图集（${atlasDir}）；放完素材重开本弹窗即可刷新`
                  : atlasLoading
                    ? "正在读素材清单…"
                    : "清单读不到，已退回首填：填 resources 相对路径、不带扩展名"
              }
            >
              <div className="flex items-center gap-2">
                <div className="shrink-0">
                  <GameFrame atlas={animation} alt="动画首帧" size={36} zoomable={false} />
                </div>
                {atlasKeys ? (
                  <div className="min-w-0 flex-1">
                    <Select value={animation} onChange={(event) => setAnimation(event.target.value)}>
                      {!animation ? <option value="">选择一套动画…</option> : null}
                      {/* 已配置但不在清单里（素材被移走 / 老值）：照实列出来，别静默改成第一项 */}
                      {animation && !atlasKeys.includes(animation) ? (
                        <option value={animation}>{animation}（不在清单里）</option>
                      ) : null}
                      {atlasKeys.map((key) => (
                        <option key={key} value={key}>
                          {key}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : (
                  <Input
                    className="flex-1"
                    value={animation}
                    placeholder={kind === "soul" ? "soul/13001" : "title/13009"}
                    disabled={atlasLoading}
                    onChange={(event) => setAnimation(event.target.value)}
                  />
                )}
              </div>
            </Field>
            <Field label="动画帧率">
              <Input
                type="number"
                min={1}
                value={frameRate}
                onChange={(event) => setFrameRate(event.target.value)}
              />
            </Field>
          </div>
        ) : null}

        {atlasError ? (
          <Notice tone="warn">
            动画清单读不到（{atlasError}）—— 已退回首填；确认部署侧把客户端 resources 挂进了服务端容器。
          </Notice>
        ) : null}
        {atlasKeys && atlasKeys.length === 0 ? (
          <Notice tone="muted">
            {kind === "soul" ? "soul/" : "title/"} 目录里没有「.plist + 同名 .png」的图集对 —— 先把素材放进去，再重开本弹窗。
          </Notice>
        ) : null}

        <AttributesGrid attributes={attributes} onChange={setAttributes} header="属性加成（整份替换）" crossed={crossedKeys} />

        {!levelValid ? <Notice tone="ember">等级号需为 ≥1 的整数。</Notice> : null}
        {!numbersValid ? <Notice tone="ember">帧率需为 ≥1 的整数。</Notice> : null}
      </div>
    </Modal>
  );
}
