import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  ACQUIRE_CHANNEL,
  ACQUIRE_CHANNEL_LABELS,
  atlasCatalogVersion,
  atlasError,
  atlasKeys,
  refreshAtlasCatalog,
  subscribeAtlasCatalog,
} from "../api";
import type { AtlasKind, ConfigAttributes, IconDisplayInput, Rank, Soul, Title } from "../api";
import { AttributesGrid, crossedRangeKeys } from "./AttributesEditor";
import {
  ItemCostEditor,
  itemCostDraftErrors,
  itemCostDraftsOf,
  toItemCostInputs,
  useItemOptions,
  type ItemCostDraft,
  type ItemCostInput,
} from "./ItemCostEditor";
import { IconSlotAlignEditor, type IconSlotAlignValue } from "./IconSlotAlignEditor";
import { IconField } from "./ImagePicker";
import { Modal } from "./Modal";
import { anyPickerOpen } from "./pickerStack";
import { Button, Field, Input, Notice, Select } from "./ui";

/**
 * 弹窗表单值（channel 仅称号、tier 仅军衔有；不相关的 kind 传过来时忽略）。
 *
 * `level` 只在「新建战魂 / 军衔」时有意义（阶数手填，#1643）；**称号不再填编号**
 * （#1727 起 id 由服务端分配）。编辑时档位由调用方的路径参数决定，提交时原样带回当前值。
 * 价格：称号 / 战魂仍只在成长列表里改（#232/#234）；**军衔的晋升消耗（绑定元宝）与晋升所需
 * 物品道具都在编辑弹窗里直接填**（#2375 / #2377，与转生配置的「转生费用 + 所需道具」同口径）。
 */
export interface GameConfigFormValue {
  /** 阶数（仅战魂 / 军衔新建时用；称号传 0 表示「让服务端分配」） */
  level: number;
  label: string;
  tier: string;
  description: string;
  animation: string;
  animationFrameRate: number;
  acquireChannel: string;
  attributes: ConfigAttributes;
  /** 仅称号：图标在 48×48 槽里的动态/静态、偏移、缩放、帧率 */
  iconDisplay?: IconDisplayInput;
  /** 仅军衔：晋级该阶消耗的绑定元宝（编辑弹窗直接配置，0 = 不消耗） */
  bindGold?: number;
  /** 仅军衔：晋级该阶所需物品道具清单（与转生 costs 同形；空数组 = 无额外道具） */
  costs?: ItemCostInput[];
}

/** 军衔晋升消耗上限（与服务端 `RANK_BIND_GOLD_MAX` 对齐，只做输入框提示 / 即时校验） */
const RANK_BIND_GOLD_MAX = 999_999_999;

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

/** 图标展示配置 → 48×48 对齐编辑器的三件套（没配就是原图居中） */
function iconAlignOf(config?: IconDisplayInput | null): IconSlotAlignValue {
  return {
    offsetX: config?.offsetX ?? 0,
    offsetY: config?.offsetY ?? 0,
    scale: config?.scale ?? 1,
  };
}

/**
 * 养成配置（称号 / 战魂 / 军衔）编辑弹窗
 *
 * 三份配置的字段几乎同构（称号多获得渠道、战魂/军衔无渠道、军衔无动画只有大段名），
 * 共用一个弹窗，`kind` 只影响：标题文案 + 渠道下拉 / 动画字段是否出现 + 大段名输入是否出现。
 *
 * `mode = "create"`：标题与按钮换成「新建 / 创建」。战魂 / 军衔多一个**可编辑的阶数**；
 * 称号没有这一栏（#1727：行 id 服务端分配，「第几档」只由成长列表决定）。
 * `mode = "edit"`：档位只读（由路径参数决定）。
 *
 * **动画资源是可视化选择器**（#1700，替掉 #1643 的原生下拉）：候选仍由服务端现扫
 * `resources/{title,soul}` 得出（与地图选 TMX、怪物选素材目录同一范式 —— 素材由部署侧放进去，
 * 后台只选、不上传，只列 `.plist` + 同名 `.png` 成对的图集），弹窗里网格铺开、每格循环播 ——
 * 下拉只能看到当前选中的那套动起来，其余全靠选过去试。
 * #1646 起清单走模块缓存（`atlasCatalog`）：登录后预拉，**每次打开弹窗重扫一次**（素材放完重开即可见）。
 * 清单读不到时**退回图片清单 / 手填**，不因为一个只读接口挡住保存。
 *
 * 属性**整份提交、整份替换**（服务端口径），所以表单里八项全部展示、全部回填 ——
 * 没有只改一行的快捷路径，避免「以为只改了攻击结果把防御清零」这类事故。
 *
 * **价格**：称号的升级价格 / 战魂的升级消耗不在这个弹窗里（唯一显示与修改口是成长列表，#232/#234），
 * 提交时原样带回当前值；**军衔例外**（#2375 / #2377）：`kind === "rank"` 时弹窗里直接出现
 * 「晋升消耗（绑定元宝）」与「晋升所需道具」清单，与转生配置的「转生费用 + 所需道具」同口径。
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
  const [bindGold, setBindGold] = useState("0");
  const [costs, setCosts] = useState<ItemCostDraft[]>([]);
  const [iconAnimated, setIconAnimated] = useState(true);
  const [iconAlign, setIconAlign] = useState<IconSlotAlignValue>({ offsetX: 0, offsetY: 0, scale: 1 });
  const [iconFrameRate, setIconFrameRate] = useState("10");
  const [submitting, setSubmitting] = useState(false);

  // 军衔晋升所需道具的候选（后台「物品配置」全量）：只在军衔弹窗打开时拉
  const itemOptions = useItemOptions(open && kind === "rank");

  // 动画图集清单（#1646）：模块缓存 + 登录后预拉，这里**同步读** ——
  // `Layout` 已经在挂载时拉过一次，弹窗第一帧就能出完整可选集，不再有「正在读」态。
  useSyncExternalStore(subscribeAtlasCatalog, atlasCatalogVersion);

  // 每次打开都按当前记录重置（编辑另一条时不残留上一条的内容；新建时是空表单）
  useEffect(() => {
    if (!open) return;
    // 称号没有阶数（#1727：id 服务端分配），只有战魂 / 军衔带 level
    setLevel("level" in (initial ?? {}) ? String((initial as Soul | Rank).level) : "");
    setLabel(initial?.label ?? "");
    setTier("tier" in (initial ?? {}) ? String((initial as Rank).tier) : "");
    setDescription(initial?.description ?? "");
    const source = initial as Partial<Title> | null;
    setAnimation(typeof source?.animation === "string" ? source.animation : "");
    setFrameRate(typeof source?.animationFrameRate === "number" ? String(source.animationFrameRate) : "8");
    setChannel("acquireChannel" in (initial ?? {}) ? String((initial as Title).acquireChannel) : ACQUIRE_CHANNEL.UNAVAILABLE);
    setAttributes(initial?.attributes ? { ...initial.attributes } : zeroAttributes());
    setBindGold("bindGold" in (initial ?? {}) ? String((initial as Rank).bindGold) : "0");
    setCosts(kind === "rank" ? itemCostDraftsOf((initial as Rank | null)?.costs ?? []) : []);
    const iconConfig = kind === "title" ? ((initial as Title | null)?.iconDisplay ?? null) : null;
    // 称号资源本来就是帧图集：没有显式配置时按「动态循环」回显，与服务端缺省一致
    setIconAnimated(iconConfig?.animated ?? true);
    setIconAlign(iconAlignOf(iconConfig));
    setIconFrameRate(
      String(iconConfig?.frameRate ?? (initial as Title | null)?.animationFrameRate ?? 10),
    );
    setSubmitting(false);
  }, [open, initial, kind]);

  /**
   * 每次打开都重扫一遍（服务端现扫 `resources/{title,soul}`，#1700）
   *
   * 运营的典型动作是「往素材目录里放完图，回来挑」—— 缓存住上一次的清单就会看不到新图。
   * 失败静默：选择器会退回图片清单 / 手填，不挡保存。
   */
  useEffect(() => {
    if (!open || kind === "rank") return;
    void refreshAtlasCatalog();
  }, [open, kind]);

  const kindName = kind === "title" ? "称号" : kind === "soul" ? "战魂" : "军衔";
  /** 军衔没有动画资源（外观是头顶一行红字），弹窗不出现动画两栏 */
  const hasAnimation = kind !== "rank";
  /** 清单域（军衔取 title 也不读，`hasAnimation` 已经拦住了两个消费点） */
  const atlasKind: AtlasKind = kind === "soul" ? "soul" : "title";
  /** 当前域的可选 key（`null` = 清单还没落地 → 退回首填；空数组 = 真的一套都没有） */
  const atlasList = hasAnimation ? atlasKeys(atlasKind) : null;

  /** 区间交叉（min > max）的键集合；空 = 合法 */
  const crossedKeys = useMemo(() => (attributes ? crossedRangeKeys(attributes) : []), [attributes]);

  if (!open || !attributes) return null;

  const numbersValid = !hasAnimation || (Number.isInteger(Number(frameRate)) && Number(frameRate) >= 1);
  const animationValid = !hasAnimation || animation.trim().length > 0;
  /** 新建称号不需要编号（服务端分配）；其余新建时阶数手填，必须是 ≥1 的整数 */
  const levelValid = mode !== "create" || kind === "title" || (Number.isInteger(Number(level)) && Number(level) >= 1);
  const iconRateValid =
    kind !== "title" ||
    !iconAnimated ||
    (Number.isInteger(Number(iconFrameRate)) && Number(iconFrameRate) >= 0 && Number(iconFrameRate) <= 60);
  /** 军衔晋升消耗：0 ~ 上限的整数（其余 kind 不显示也不校验） */
  const priceValid =
    kind !== "rank" ||
    (bindGold.trim() !== "" && Number.isInteger(Number(bindGold)) && Number(bindGold) >= 0 && Number(bindGold) <= RANK_BIND_GOLD_MAX);
  /** 军衔晋升所需道具清单：行数 / 空 id / 数量 / 重复（存在性由服务端权威校验） */
  const costErrors = kind === "rank" ? itemCostDraftErrors(costs) : [];
  const canSubmit =
    label.trim().length > 0 &&
    animationValid &&
    numbersValid &&
    levelValid &&
    iconRateValid &&
    priceValid &&
    costErrors.length === 0 &&
    crossedKeys.length === 0 &&
    !submitting;

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({
      // 称号没有编号可填（服务端分配），这里给 0 免得把 NaN 传出去
      level: kind === "title" ? 0 : Number(level),
      label: label.trim(),
      tier: tier.trim(),
      description: description.trim(),
      animation: animation.trim(),
      animationFrameRate: Number(frameRate),
      acquireChannel: channel,
      attributes,
      ...(kind === "rank" ? { bindGold: Number(bindGold), costs: toItemCostInputs(costs) } : {}),
      ...(kind === "title"
        ? {
            iconDisplay: {
              animated: iconAnimated,
              offsetX: iconAlign.offsetX,
              offsetY: iconAlign.offsetY,
              scale: iconAlign.scale,
              // 静态图标不需要帧率，仍带 0 让服务端整份落库
              frameRate: iconAnimated ? Number(iconFrameRate) : 0,
              action: "",
            },
          }
        : {}),
    });
    setSubmitting(false);
    if (!ok) return;
  };

  return (
    <Modal
      open
      size={kind === "rank" ? "lg" : "md"}
      title={mode === "create" ? `新建${kindName}` : `编辑${kindName}${initial?.label ? ` · ${initial.label}` : ""}`}
      hint={
        mode === "create"
          ? kind === "title"
            ? "编号由系统分配，不用填；档位的先后在「称号成长列表」里拖拽决定。"
            : "阶数手填，与已有阶数重复会被服务端拒绝（不会覆盖那一档）。"
          : `档位由运营维护（可新建 / 删除）。属性整份替换：下方八项会一起提交，改错请整行对照。`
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
          {mode === "create" && kind !== "title" ? (
            <Field label="阶数" hint="手填任意正整数；不与现有重复即可">
              <Input type="number" min={1} value={level} onChange={(event) => setLevel(event.target.value)} />
            </Field>
          ) : null}
          <Field label="名称">
            <Input value={label} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          {kind === "title" ? (
            <Field
              label="获得渠道"
              hint="「系统赠送」的发放逻辑暂未实现，仅先记录渠道；「贵族等级赠送」可先标后挂 —— 贵族页关联 titleId 时会校验渠道（#1974）"
            >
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
          {kind === "rank" ? (
            <Field
              label="晋升消耗（绑定元宝）"
              hint={`晋到该阶固定从角色账本扣绑定元宝；0 = 不消耗（最大 ${RANK_BIND_GOLD_MAX.toLocaleString("zh-CN")}）`}
            >
              <Input
                type="number"
                min={0}
                max={RANK_BIND_GOLD_MAX}
                value={bindGold}
                onChange={(event) => setBindGold(event.target.value)}
              />
            </Field>
          ) : null}
        </div>

        {kind === "rank" ? (
          <div className="flex flex-col gap-2">
            <ItemCostEditor subject="晋升" costs={costs} options={itemOptions} onChange={setCosts} />
            {costErrors.length > 0 ? (
              <Notice tone="ember" title="晋升所需道具有误">
                {costErrors.map((error) => (
                  <span key={error} className="block">
                    {error}
                  </span>
                ))}
              </Notice>
            ) : (
              <Notice tone="muted" title="晋升扣减口径">
                绑定元宝与所需道具全部满足才能晋升；元宝从角色账本扣、道具从背包扣，
                任一项不足整单拒绝、不扣任何东西（与转生消耗同口径）。
              </Notice>
            )}
          </div>
        ) : null}

        <Field label="描述">
          <Input value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>

        {hasAnimation ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* 动画资源走图标字段那套可视化选择器（#1700）：网格里每套都在播，挑的时候就能看出
                「动起来长什么样」。候选是服务端现扫的清单（只列 .plist + 同名 .png 成对的图集）。 */}
            <div className="sm:col-span-2">
              <IconField
                label="动画资源"
                hint={
                  atlasList
                    ? `共 ${atlasList.length} 套（服务端现扫 resources/${atlasKind}，.plist + 同名 .png 成对才算一套）`
                    : "清单还没读到 —— 选择器会退回图片清单，也可以直接手填路径（不带扩展名）"
                }
                mode="atlas"
                rootDir={atlasKind}
                atlasKeys={atlasList ?? undefined}
                pickLabel="选择动画"
                tileSize={72}
                placeholder={atlasKind === "soul" ? "soul/13001" : "title/13009"}
                value={animation}
                onChange={setAnimation}
              />
            </div>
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

        {kind === "title" ? (
          <div className="flex flex-col gap-3 rounded-lg border border-line-strong/60 bg-surface-2/40 p-3">
            <div className="flex items-center gap-2">
              <input
                id="title-icon-animated"
                type="checkbox"
                checked={iconAnimated}
                onChange={(event) => setIconAnimated(event.target.checked)}
                className="h-4 w-4 accent-gold"
              />
              <label htmlFor="title-icon-animated" className="text-xs text-ink-2">
                动态图标（48×48 槽内循环播帧；取消勾选按静态单图加载）
              </label>
            </div>
            {iconAnimated ? (
              <Field label="图标帧率" hint="0 = 用客户端缺省；称号动画通常 8~12">
                <Input
                  type="number"
                  min={0}
                  max={60}
                  value={iconFrameRate}
                  onChange={(event) => setIconFrameRate(event.target.value)}
                />
              </Field>
            ) : null}
            <IconSlotAlignEditor
              icon={animation}
              value={iconAlign}
              onChange={setIconAlign}
              animated={iconAnimated}
              frameRate={Number(iconFrameRate) || 10}
              title="称号图标对齐（48×48 · good_icon）"
            />
            {!iconAnimated ? (
              <Notice tone="muted">
                当前资源是图集目录（{animation || "未选择"}），静态模式只有同名单图存在时才会显示。
              </Notice>
            ) : null}
            {!iconRateValid ? <Notice tone="ember">图标帧率要在 0 ~ 60 之间。</Notice> : null}
          </div>
        ) : null}

        {hasAnimation && atlasError(atlasKind) ? (
          <Notice tone="warn">
            服务端动画清单读不到：{atlasError(atlasKind)} —— 选择器会退回图片清单（图在就能选），保存不受影响。
          </Notice>
        ) : null}
        {hasAnimation && atlasList && atlasList.length === 0 ? (
          <Notice tone="muted">
            resources/{atlasKind}/ 里还没有成套图集（.plist + 同名 .png）—— 放好素材后重开这个弹窗（打开即重扫）。
          </Notice>
        ) : null}
        {hasAnimation && atlasList && animation && !atlasList.includes(animation) ? (
          <Notice tone="warn">
            当前值 {animation} 不在清单里（素材被移走或路径手填错了）—— 客户端会跳过不播，请重挑一套。
          </Notice>
        ) : null}

        <AttributesGrid attributes={attributes} onChange={setAttributes} header="属性加成（整份替换）" crossed={crossedKeys} />

        {!levelValid ? <Notice tone="ember">阶数需为 ≥1 的整数。</Notice> : null}
        {!priceValid ? <Notice tone="ember">晋升消耗需为 0 ~ {RANK_BIND_GOLD_MAX.toLocaleString("zh-CN")} 的整数。</Notice> : null}
        {!numbersValid ? <Notice tone="ember">帧率需为 ≥1 的整数。</Notice> : null}
      </div>
    </Modal>
  );
}
