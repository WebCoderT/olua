import { useCallback, useEffect, useMemo, useState } from "react";
import { equipmentsApi, formatTime, hasLegacyStandAtlas, isAnimatedEquipmentIcon, OCCUPATION_LABELS, PERMISSION, SEX_LABELS, slotLabel, WEAPON_TYPES } from "../api";
import type {
  ConfigAttributes,
  CreateEquipment,
  Equipment,
  EquipmentListItem,
  EquipmentSlotSummary,
  PageResult,
} from "../api";
import { AttributesGrid, crossedRangeKeys } from "../components/AttributesEditor";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { useEntityOptions } from "../components/entity/catalog";
import { EquipmentCard } from "../components/EquipmentCard";
import { EquipmentInShowPreview } from "../components/EquipmentInShowPreview";
import { EquipmentOutShowPreview } from "../components/EquipmentOutShowPreview";
import { loadSavedAligns, type SavedAligns } from "../components/equipmentPreview";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { equipmentAssetField } from "./equipmentAssetRoot";
import { FrameAnimation } from "../components/FrameAnimation";
import { GameIcon } from "../components/GameImage";
import { IconSlotAlignEditor, type IconSlotAlignValue } from "../components/IconSlotAlignEditor";
import { IconField } from "../components/ImagePicker";
import { anyPickerOpen } from "../components/pickerStack";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, tableClass, tdClass, TextArea, thClass, theadClass } from "../components/ui";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";
import { GainBroadcastBadge, GainBroadcastField } from "../components/GainBroadcastField";

/** summary 还没到时的职业胶囊占位（件数待加载，标签照样可见） */
const OCCUPATION_COUNT_FALLBACK = Object.keys(OCCUPATION_LABELS).map((occupation) => ({
  occupation,
  count: undefined as number | undefined,
}));

/** 属性摘要（两行报全八项 + 回血；编辑弹窗里可逐项改） */
function attributeSummary(item: Equipment): [string, string] {
  const a = item.attributes;
  return [
    `生命 ${a.maxHp} · 回血 ${a.hpRecover} · 物攻 ${a.physicalAttack.min}~${a.physicalAttack.max} · 物防 ${a.physicalDefense.min}~${a.physicalDefense.max}`,
    `魔攻 ${a.magicAttack.min}~${a.magicAttack.max} · 魔防 ${a.magicDefense.min}~${a.magicDefense.max} · 道攻 ${a.taoistAttack.min}~${a.taoistAttack.max} · 道防 ${a.taoistDefense.min}~${a.taoistDefense.max}`,
  ];
}

/**
 * 部位页签（#773：列表按部位拆开，页签上的件数来自 `GET admin/equipments/summary`）
 *
 * 顺序就是服务端 `equipment_slots.sort_order` —— 与角色弹窗的槽位排列、背包「一键整理」
 * 的部位序同一份，管理端不另排。件数为 0 的部位照样出现（页签上显示 0）：那是「这里
 * 还空着、可以在这一栏新建」，凭空少一个部位只会让人以为漏了。
 */
function SlotTabs({
  summary,
  active,
  onChange,
}: {
  summary: EquipmentSlotSummary | null;
  active: string;
  onChange: (slot: string) => void;
}) {
  const tabs = [{ slot: "", label: "全部", count: summary?.total ?? 0 }, ...(summary?.slots ?? [])];
  return (
    <div className="flex flex-wrap gap-1.5">
      {tabs.map((tab) => {
        const selected = tab.slot === active;
        return (
          <button
            key={tab.slot || "all"}
            type="button"
            onClick={() => onChange(tab.slot)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              selected
                ? "border-gold/60 bg-gold/15 text-gold-hi"
                : "border-line-strong text-ink-3 hover:border-line-strong hover:bg-surface-4/60"
            }`}
          >
            {tab.label}
            <span className={selected ? "text-gold/80" : "text-ink-5"}>{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 新建装备弹窗（#773）
 *
 * 只收「身份 + 基础数值」：资源细节（缩放 / 旋转 / 锚点 / 8 向位置）与八项属性一律从
 * **模板**（同部位的一件现成装备）复制 —— 让运营手抄 8 个方向的位置是折磨，抄错还会把
 * 新装备画到屏幕外。建完在「编辑」弹窗里逐项改。
 *
 * `id` 留空由服务端按 `部位_序号` 生成（该部位最大序号 + 1），不填就对了；要固定 id
 *（比如资源目录名已经按它起好）才手填。
 *
 * **等级 / 售价留空 = 跟模板**（#777）：这两格一旦有值就会盖掉模板的值，所以空串按
 * 「不传」处理。以前是「加载模板后把第一件的等级售价填进输入框」，看起来像跟模板，
 * 其实换了模板也不刷新 —— 改一个部位就得手动改两次。
 */
function EquipmentCreateDialog({
  open,
  slots,
  defaultSlot,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  slots: Array<{ slot: string; label: string; count: number }>;
  defaultSlot: string;
  onCancel: () => void;
  onSubmit: (value: CreateEquipment) => Promise<boolean>;
}) {
  const [slot, setSlot] = useState(defaultSlot);
  const [templateId, setTemplateId] = useState("");
  const [label, setLabel] = useState("");
  // 空串 = 跟模板（服务端 `dto.level ?? template.level`）；填了才覆盖
  const [level, setLevel] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const [occupation, setOccupation] = useState("4");
  const [sex, setSex] = useState("3");
  const [bindOnDrop, setBindOnDrop] = useState(false);
  const [broadcastOnGain, setBroadcastOnGain] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSlot(defaultSlot || slots[0]?.slot || "");
    setLabel("");
    setLevel("");
    setSellPrice("");
    setOccupation("4");
    setSex("3");
    setBindOnDrop(false);
    setBroadcastOnGain(false);
    setSubmitting(false);
  }, [open, defaultSlot, slots]);

  /**
   * 模板候选 = 选中部位的全部装备。
   *
   * 走 `catalog` 而不是拉接口：一个部位已经有 100+ 件（戒指 136），列表接口的 `size`
   * 上限就是 100 —— 拉不全，而且下拉里翻 130 项找一件装备本身也没法用。选择器自带
   * 关键字搜索与分组，正好。
   *
   * `useEntityOptions` 订阅字典版本（#1555）：字典没到时算出的空清单会在落地后重算，
   * 不能用 `useMemo(() => entityOptions(…), [slot, slots])` 锁死。
   */
  const allEquipment = useEntityOptions("equipment");
  const templateOptions = useMemo(() => {
    const group = slots.find((row) => row.slot === slot)?.label ?? slotLabel(slot);
    return allEquipment.filter((option) => option.group === group);
  }, [slot, slots, allEquipment]);

  /**
   * 换部位就把模板换成该部位第一件（图标 / 图集 / 几何都靠它带出来）。
   *
   * 只在**部位真的变了**时动 `templateId` —— 用 `templateSlot` 记住上次为哪个部位挑过，
   * 这样运营手动选「空白」之后不会被下一帧又塞回第一件。
   *
   * 候选为空时**不记账**（#1555）：字典还没落地 / 这个部位真没装备，这时把 `templateSlot`
   * 记成「已挑过」，字典到了也不会再挑，模板就永远空着。
   */
  const [templateSlot, setTemplateSlot] = useState("");
  useEffect(() => {
    if (!open || templateSlot === slot || templateOptions.length === 0) return;
    setTemplateSlot(slot);
    setTemplateId(templateOptions[0].id);
  }, [open, slot, templateOptions, templateSlot]);

  if (!open) return null;

  // 空串 = 跟模板，所以「空」是合法值；填了才校验
  const levelValid = level.trim() === "" || (Number.isInteger(Number(level)) && Number(level) >= 1);
  const priceValid = sellPrice.trim() === "" || (Number.isInteger(Number(sellPrice)) && Number(sellPrice) >= 0);
  const canSubmit = label.trim().length > 0 && levelValid && priceValid && slot !== "" && !submitting;

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({
      // 空串一律当「不传」：服务端补等级售价，比传空串 / 0 语义清楚（id 也由服务端分配 UUID）
      slot,
      label: label.trim(),
      templateId: templateId || undefined,
      level: level.trim() ? Number(level) : undefined,
      sellPrice: sellPrice.trim() ? Number(sellPrice) : undefined,
      occupation,
      sex,
      bindOnDrop,
      broadcastOnGain,
    });
    setSubmitting(false);
    return ok;
  };

  return (
    <Modal
      open
      title="新建装备"
      hint="部位与名称是身份；id 由服务端分配（UUID）。资源与八项属性从模板复制，建完在「编辑」里逐项改。"
      size="md"
      onClose={onCancel}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            新建
          </Button>
        </>
      }
    >
      <div className="mt-5 flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="部位" hint="决定角色弹窗里的槽位；部位清单归「装备槽位」表">
            <Select value={slot} onChange={(event) => setSlot(event.target.value)}>
              {slots.map((row) => (
                <option key={row.slot} value={row.slot}>
                  {row.label}（{row.count}）
                </option>
              ))}
            </Select>
          </Field>
          <Field label="模板" hint="复制图标 / 图集 / 几何 / 职业性别 / 描述 / 八项属性；选「空白」就是白纸（客户端看不到外观）">
            <EntityPickButton
              value={templateId}
              options={templateOptions}
              onChange={setTemplateId}
              kind="equipment"
              pickerTitle={`选择模板（${slots.find((row) => row.slot === slot)?.label ?? slot}）`}
              hint="只列这个部位的装备；模板决定新装备长什么样"
              emptyHint="这个部位还没有装备 —— 先建一件，或用「空白」建个不带外观的"
              placeholder="空白（复制默认值）"
            />
          </Field>
          <Field label="名称" hint="≤50 字；前后缀由客户端拼在名字前后">
            <Input value={label} placeholder="如 玄铁重甲" onChange={(event) => setLabel(event.target.value)} />
          </Field>
          <Field label="穿戴需求等级" hint="留空 = 跟模板；装备定强的锚点">
            <Input
              type="number"
              min={1}
              value={level}
              placeholder="跟模板"
              onChange={(event) => setLevel(event.target.value)}
            />
          </Field>
          <Field label="售卖价" hint="留空 = 跟模板；0 = 不可售卖（商城售价归「商城」页）">
            <Input
              type="number"
              min={0}
              value={sellPrice}
              placeholder="跟模板"
              onChange={(event) => setSellPrice(event.target.value)}
            />
          </Field>
          <Field label="职业限制">
            <Select value={occupation} onChange={(event) => setOccupation(event.target.value)}>
              {Object.entries(OCCUPATION_LABELS).map(([code, text]) => (
                <option key={code} value={code}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="性别限制">
            <Select value={sex} onChange={(event) => setSex(event.target.value)}>
              {Object.entries(SEX_LABELS).map(([code, text]) => (
                <option key={code} value={code}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="掉落绑定" hint="掉落时强制绑定角色（绑定后不可交易）；不强制时由怪物标记 / 掉落参数随机决定">
            <Select value={bindOnDrop ? "true" : "false"} onChange={(event) => setBindOnDrop(event.target.value === "true")}>
              <option value="false">不强制（按掉落参数随机）</option>
              <option value="true">强制绑定</option>
            </Select>
          </Field>
          <GainBroadcastField value={broadcastOnGain} onChange={setBroadcastOnGain} />
        </div>
        {!levelValid || !priceValid ? (
          <p className="rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
            等级需为 ≥1 的整数，售卖价需为 ≥0 的整数。
          </p>
        ) : null}
        <p className="text-xs text-ink-5">
          新建的就是装备本身；装备不再生成变体，掉落只会得到最基础的前后缀（普通的 / 人级）。
          前后缀档位（倍率 / 文案 / 颜色）保留给以后的强化与洗炼使用。
        </p>
      </div>
    </Modal>
  );
}

/**
 * 装备基础件编辑弹窗（#252 起；#603 第九域扩到「全部显示字段」）
 *
 * 三段：
 * 1. **文案与限制** —— 名称 / 描述 / 职业 / 性别 / 等级 / 售卖价；
 * 2. **资源与物品槽对齐** —— 图标 / 内观图集 / 外观图集 / 标签 / 48×48 格中 good_icon 的偏移与缩放；
 * 3. **八项基础属性** —— 整份提交、整份替换。
 *
 * 内外观几何（缩放 / 锚点 / 旋转 / 8 向位置）只属于武器衣服与时装，由「装备对齐 / 内观对齐 /
 * 装备外观」独立工作台维护，这里不显示也不覆盖。
 *
 * 校验分工：可解析性（数字 / min ≤ max）在这里做即时提示，权威在服务端
 * （DTO 校验 + 400 错误码）。资源路径只校验「非空 / 长度」，**不校验文件是否存在** ——
 * 素材归属远程发布包，管理端不该按本地文件判存在性。
 */
type EquipmentDraft = {
  label: string;
  description: string;
  occupation: string;
  sex: string;
  weaponType: string;
  level: string;
  sellPrice: string;
  icon: string;
  inAtlas: string;
  outAtlas: string;
  tags: string;
  iconOffsetX: string;
  iconOffsetY: string;
  iconScale: string;
  attributes: ConfigAttributes;
  /** 掉落时强制绑定角色（绑定后不可交易）；不勾则由怪物标记 / 掉落参数随机决定 */
  bindOnDrop: boolean;
  broadcastOnGain: boolean;
};

function toDraft(item: Equipment): EquipmentDraft {
  return {
    label: item.label,
    description: item.description ?? "",
    occupation: item.occupation,
    sex: item.sex,
    weaponType: item.weaponType ?? "",
    level: String(item.level),
    sellPrice: String(item.sellPrice),
    icon: item.icon ?? "",
    inAtlas: item.inAtlas ?? "",
    outAtlas: item.outAtlas ?? "",
    tags: (item.tags ?? []).join("、"),
    iconOffsetX: String(item.iconOffsetX ?? 0),
    iconOffsetY: String(item.iconOffsetY ?? 0),
    iconScale: String(item.iconScale ?? 1),
    attributes: { ...item.attributes },
    bindOnDrop: item.bindOnDrop === true,
    broadcastOnGain: item.broadcastOnGain === true,
  };
}

/** 数字输入统一按「空 = 0」以外的语义处理：非数字算非法，避免静默写 0 */
const isNumber = (value: string): boolean => value.trim() !== "" && Number.isFinite(Number(value));

function EquipmentEditDialog({
  open,
  initial,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  initial: Equipment | null;
  onCancel: () => void;
  onSubmit: (value: {
    label: string;
    description: string;
    occupation: string;
    sex: string;
    weaponType: string;
    icon: string;
    inAtlas: string;
    outAtlas: string;
    tags: string[];
    iconOffsetX: number;
    iconOffsetY: number;
    iconScale: number;
    level: number;
    sellPrice: number;
    attributes: ConfigAttributes;
    bindOnDrop: boolean;
    broadcastOnGain: boolean;
  }) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<EquipmentDraft | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !initial) return;
    setDraft(toDraft(initial));
    setSubmitting(false);
  }, [open, initial]);

  /** 区间交叉（min > max）的键集合；空 = 合法 */
  const crossedKeys = useMemo(() => (draft ? crossedRangeKeys(draft.attributes) : []), [draft]);

  if (!open || !draft || !initial) return null;

  const patch = (next: Partial<EquipmentDraft>) => setDraft({ ...draft, ...next });
  /** 素材根与布局跟着部位走（#1594）：部位在编辑态不可改，所以这里是稳定的 */
  const iconField = equipmentAssetField(initial.slot, "icon");
  const inField = equipmentAssetField(initial.slot, "in");
  const outField = equipmentAssetField(initial.slot, "out");
  const numbers = [draft.level, draft.sellPrice, draft.iconOffsetX, draft.iconOffsetY, draft.iconScale];
  const levelValid = Number.isInteger(Number(draft.level)) && Number(draft.level) >= 1;
  const priceValid = Number.isInteger(Number(draft.sellPrice)) && Number(draft.sellPrice) >= 0;
  const alignValid = Number(draft.iconScale) >= 0.1 && Number(draft.iconScale) <= 5;
  const canSubmit = numbers.every(isNumber) && alignValid && levelValid && priceValid && crossedKeys.length === 0 && !submitting;
  const iconAlign: IconSlotAlignValue = {
    offsetX: Number(draft.iconOffsetX) || 0,
    offsetY: Number(draft.iconOffsetY) || 0,
    scale: Number(draft.iconScale) || 1,
  };

  const submit = async () => {
    setSubmitting(true);
    const ok = await onSubmit({
      label: draft.label.trim(),
      description: draft.description.trim(),
      occupation: draft.occupation,
      sex: draft.sex,
      weaponType: draft.weaponType,
      icon: draft.icon.trim(),
      inAtlas: draft.inAtlas.trim(),
      outAtlas: draft.outAtlas.trim(),
      // 标签用顿号 / 逗号 / 空格分隔都收（运营从表格里粘过来常见半角逗号）
      tags: draft.tags
        .split(/[、,，\s]+/)
        .map((tag) => tag.trim())
        .filter(Boolean),
      iconOffsetX: iconAlign.offsetX,
      iconOffsetY: iconAlign.offsetY,
      iconScale: iconAlign.scale,
      level: Number(draft.level),
      sellPrice: Number(draft.sellPrice),
      attributes: draft.attributes,
      bindOnDrop: draft.bindOnDrop,
      broadcastOnGain: draft.broadcastOnGain,
    });
    setSubmitting(false);
    if (!ok) return;
  };

  return (
    <Modal
      open
      title={<>编辑装备 · {initial.id}</>}
      hint={
        <>
          部位 {slotLabel(initial.slot)}（不可改）· 这里是装备的基础属性与物品槽图标对齐；内外观几何只属于武器衣服与时装，请在「装备对齐 / 内观对齐 / 装备外观」独立工作台调整。
        </>
      }
      size="lg"
      /* Esc 先到编辑弹窗：图片选择器开着时不能让编辑弹窗一起关（改了一半的内容会丢） */
      onClose={() => {
        if (!anyPickerOpen()) onCancel();
      }}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            保存修改
          </Button>
        </>
      }
    >
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-4">文案与限制</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="名称" hint="≤50 字；前后缀由客户端拼在名字前后">
            <Input value={draft.label} onChange={(event) => patch({ label: event.target.value })} />
          </Field>
          <Field label="标签" hint="顿号或逗号分隔，最多 8 个（如「第一大陆」）；详情弹窗展示，无逻辑含义">
            <Input value={draft.tags} onChange={(event) => patch({ tags: event.target.value })} />
          </Field>
          <Field label="职业限制">
            <Select value={draft.occupation} onChange={(event) => patch({ occupation: event.target.value })}>
              {Object.entries(OCCUPATION_LABELS).map(([code, text]) => (
                <option key={code} value={code}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="性别限制">
            <Select value={draft.sex} onChange={(event) => patch({ sex: event.target.value })}>
              {Object.entries(SEX_LABELS).map(([code, text]) => (
                <option key={code} value={code}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          {initial.slot === "weapon" ? (
            <Field label="武器类型" hint="按外形区分刀 / 剑 / 杖 / 扇 / 斧等，与职业无关">
              <Select value={draft.weaponType} onChange={(event) => patch({ weaponType: event.target.value })}>
                <option value="">未分类</option>
                {WEAPON_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label="穿戴需求等级" hint="装备定强的锚点；属性是存档值，改等级不会自动重算">
            <Input type="number" min={1} value={draft.level} onChange={(event) => patch({ level: event.target.value })} />
          </Field>
          <Field label="售卖价" hint="0 = 不可售卖；商城售价归「商城定价」管理，不在这里">
            <Input type="number" min={0} value={draft.sellPrice} onChange={(event) => patch({ sellPrice: event.target.value })} />
          </Field>
          <Field label="掉落绑定" hint="掉落时强制绑定角色（绑定后不可交易）—— 与怪物侧的「掉落整体强制绑定」是「或」的关系">
            <Select value={draft.bindOnDrop ? "true" : "false"} onChange={(event) => patch({ bindOnDrop: event.target.value === "true" })}>
              <option value="false">不强制（按掉落参数随机）</option>
              <option value="true">强制绑定</option>
            </Select>
          </Field>
          <GainBroadcastField
            value={draft.broadcastOnGain === true}
            onChange={(value) => patch({ broadcastOnGain: value })}
          />
        </div>
        <Field label="描述" hint="≤500 字；空 = 清空（详情弹窗正文）">
          <TextArea rows={3} value={draft.description} onChange={(event) => patch({ description: event.target.value })} />
        </Field>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-4">资源与物品槽对齐</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <IconField
            label="图标"
            hint={`resources 相对路径（不含扩展名），如 ${iconField.placeholder}`}
            placeholder={iconField.placeholder}
            rootDir={iconField.rootDir}
            leafName={iconField.leafName}
            value={draft.icon}
            onChange={(path) => patch({ icon: path })}
          />
          <IconField
            label="内观图片"
            hint={`角色弹窗里穿在身上的一张静态图片（.png，无帧动画），如 ${inField.placeholder}`}
            rootDir={inField.rootDir}
            leafName={inField.leafName}
            placeholder={inField.placeholder}
            value={draft.inAtlas}
            onChange={(path) => patch({ inAtlas: path })}
          />
          <IconField
            label="外观图集"
            hint={`场景里跟着角色走的那套，如 ${outField.placeholder}（.png + .plist）`}
            mode="atlas"
            rootDir={outField.rootDir}
            leafName={outField.leafName}
            placeholder={outField.placeholder}
            value={draft.outAtlas}
            onChange={(path) => patch({ outAtlas: path })}
          />
        </div>
        <IconSlotAlignEditor
          icon={draft.icon.trim()}
          value={iconAlign}
          onChange={(next) => patch({ iconOffsetX: String(next.offsetX), iconOffsetY: String(next.offsetY), iconScale: String(next.scale) })}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-4">基础属性（整份替换）</h3>
        <AttributesGrid
          attributes={draft.attributes}
          onChange={(attributes) => patch({ attributes })}
          header=""
          crossed={crossedKeys}
        />
      </section>
      {!levelValid || !priceValid || !alignValid || !numbers.every(isNumber) ? (
        <p className="rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
          等级需为 ≥1 的整数、售卖价需为 ≥0 的整数；物品槽偏移与缩放需为数字，缩放在 0.1 ~ 5 之间。
        </p>
      ) : null}
    </Modal>
  );
}

/**
 * 装备配置管理（#252 只能改；#773 起可新建 / 删除，列表按部位拆页签）
 *
 * **只收装备本身**（如 `cloth_1`）：装备不再有变体概念，前后缀档位（倍率 / 文案 / 颜色）留作
 * 以后强化、洗炼使用，当前掉落与获取一律只出最基础的前后缀。
 *
 * 三件事：
 * - **页签**按部位切（`summary` 给的件数），顺序 = 槽位表 `sort_order`；
 * - **新建**：只填身份 + 基础数值，资源与属性从同部位的模板复制；
 * - **删除**：连带删工作台几何；商城还在架就拒绝（先下架），玩家身上的引用会失效
 *   （确认弹窗讲清这条）。
 *
 * 商城售价不在这里（唯一写入口归「商城」页）。写操作要 `gameConfig:write`。
 */
export function EquipmentsPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  /** 页签：空串 = 全部部位 */
  const [activeSlot, setActiveSlot] = useState("");
  const [summary, setSummary] = useState<EquipmentSlotSummary | null>(null);
  const [draft, setDraft] = useState({ keyword: "", occupation: "", sex: "", weaponType: "", minLevel: "", maxLevel: "" });
  const [query, setQuery] = useState({ keyword: "", occupation: "", sex: "", weaponType: "", minLevel: "", maxLevel: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<EquipmentListItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Equipment | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Equipment | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [previewing, setPreviewing] = useState<EquipmentListItem | null>(null);
  const [previewingOut, setPreviewingOut] = useState<EquipmentListItem | null>(null);
  const [savedAligns, setSavedAligns] = useState<SavedAligns>({ in: {}, out: {} });
  /** 卡片 / 表格视图：衣服与武器默认卡片；手动切换后记账，切页签再回到该部位默认形态 */
  const [viewOverride, setViewOverride] = useState<"" | "card" | "table">("");
  const showCards = viewOverride ? viewOverride === "card" : activeSlot === "cloth" || activeSlot === "weapon";

  /** 内观 / 外观已保存几何：卡片与放大弹窗共用一份，一页只拉一次 */
  useEffect(() => {
    let cancelled = false;
    loadSavedAligns()
      .then((result) => {
        if (!cancelled) setSavedAligns(result);
      })
      .catch(() => {
        /* 读不到覆写就退回装备行出厂几何；错误已由请求层统一提示 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** 页签件数（新建 / 删除后要重拉，否则页签上的数会落后于列表） */
  const loadSummary = useCallback(async () => {
    try {
      setSummary(await equipmentsApi.summary());
    } catch {
      /* 错误已由请求层统一提示；页签会退回只有「全部」一档 */
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await equipmentsApi.list({
          page,
          size,
          keyword: query.keyword || undefined,
          slot: activeSlot || undefined,
          occupation: query.occupation || undefined,
          sex: query.sex || undefined,
          weaponType: query.weaponType || undefined,
          minLevel: query.minLevel === "" ? undefined : Number(query.minLevel),
          maxLevel: query.maxLevel === "" ? undefined : Number(query.maxLevel),
        }),
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [activeSlot, page, size, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setQuery({
      keyword: draft.keyword.trim(),
      occupation: draft.occupation,
      sex: draft.sex,
      weaponType: draft.weaponType,
      minLevel: draft.minLevel.trim(),
      maxLevel: draft.maxLevel.trim(),
    });
  };

  const resetSearch = () => {
    setDraft({ keyword: "", occupation: "", sex: "", weaponType: "", minLevel: "", maxLevel: "" });
    setActiveSlot("");
    setPage(1);
    setQuery({ keyword: "", occupation: "", sex: "", weaponType: "", minLevel: "", maxLevel: "" });
  };

  /** 切页签：筛选条不动（关键字 / 等级段是叠加条件），只回到第一页 —— 页码换了语义 */
  const switchSlot = (slot: string) => {
    setActiveSlot(slot);
    setViewOverride("");
    setPage(1);
  };

  /** 卡片上直接改职业 / 性别（PATCH 部分更新，不动其它字段；改职业同步刷新职业武器数量） */
  const changeOccupation = async (item: EquipmentListItem, occupation: string): Promise<void> => {
    try {
      await equipmentsApi.update(item.id, { occupation });
      toastSuccess(`「${item.label}」职业已改为 ${OCCUPATION_LABELS[occupation] ?? occupation}`);
      await Promise.all([load(), loadSummary()]);
    } catch {
      /* 失败保持原值，错误已由请求层统一提示 */
    }
  };

  const changeSex = async (item: EquipmentListItem, sex: string): Promise<void> => {
    try {
      await equipmentsApi.update(item.id, { sex });
      toastSuccess(`「${item.label}」性别已改为 ${SEX_LABELS[sex] ?? sex}`);
      await load();
    } catch {
      /* 失败保持原值，错误已由请求层统一提示 */
    }
  };

  /** 点武器 / 衣服页签搜索栏右侧的类型 / 职业胶囊：即点即筛，再点一次取消，与下拉保持同一份状态 */
  const pickWeaponType = (type: string) => {
    const next = draft.weaponType === type ? "" : type;
    setDraft({ ...draft, weaponType: next });
    setQuery((current) => ({ ...current, weaponType: next }));
    setPage(1);
  };

  const pickOccupation = (occupation: string) => {
    const next = draft.occupation === occupation ? "" : occupation;
    setDraft({ ...draft, occupation: next });
    setQuery((current) => ({ ...current, occupation: next }));
    setPage(1);
  };

  /** 卡片上直接改武器外形种类（PATCH 部分更新；同步刷新类型总览计数） */
  const changeWeaponType = async (item: EquipmentListItem, weaponType: string): Promise<void> => {
    try {
      await equipmentsApi.update(item.id, { weaponType });
      toastSuccess(`「${item.label}」武器类型已改为 ${weaponType || "未分类"}`);
      await Promise.all([load(), loadSummary()]);
    } catch {
      /* 失败保持原值，错误已由请求层统一提示 */
    }
  };

  /** 卡片上保存名称 / 等级 / 八项属性（属性整份替换，PATCH 部分更新） */
  const saveCard = async (
    item: EquipmentListItem,
    patch: { label: string; level: number; attributes: ConfigAttributes },
  ): Promise<void> => {
    try {
      await equipmentsApi.update(item.id, patch);
      toastSuccess(`「${patch.label}」已保存`);
      await load();
    } catch {
      /* 失败保留卡片草稿，错误已由请求层统一提示 */
    }
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /** 编辑弹窗提交（整份提交：弹窗里所有显示字段 + 属性；服务端逐字段校验） */
  const submitDialog = async (value: {
    label: string;
    description: string;
    occupation: string;
    sex: string;
    weaponType: string;
    icon: string;
    inAtlas: string;
    outAtlas: string;
    tags: string[];
    iconOffsetX: number;
    iconOffsetY: number;
    iconScale: number;
    level: number;
    sellPrice: number;
    attributes: ConfigAttributes;
    bindOnDrop: boolean;
    broadcastOnGain: boolean;
  }): Promise<boolean> => {
    if (!editing) return false;
    try {
      await equipmentsApi.update(editing.id, value);
      toastSuccess(`装备「${editing.label}」已更新`);
      setDialogOpen(false);
      setEditing(null);
      await Promise.all([load(), loadSummary()]);
      return true;
    } catch {
      return false;
    }
  };

  /** 新建（#773）：建完切到该部位的页签，否则新装备会被当前筛选藏起来 */
  const submitCreate = async (value: CreateEquipment): Promise<boolean> => {
    try {
      const result = await equipmentsApi.create(value);
      toastSuccess(`装备「${result.equipment.label}」已新建`);
      setCreating(false);
      setActiveSlot(result.equipment.slot);
      setPage(1);
      await Promise.all([load(), loadSummary()]);
      return true;
    } catch {
      /* 失败保持弹窗打开（错误已由请求层统一提示） */
      return false;
    }
  };

  /** 删除（#773）：连带删工作台几何；商城还在架会 409（请求层把服务端文案弹出来） */
  const submitDelete = async () => {
    if (!deleting) return;
    setDeletingBusy(true);
    try {
      await equipmentsApi.delete(deleting.id);
      toastSuccess(`已删除装备「${deleting.label}」`);
      setDeleting(null);
      // 删空的页签会变成 0 件：留在原页签没意义，回「全部」看全景
      setActiveSlot((current) => {
        const remain = summary?.slots.find((row) => row.slot === current);
        return remain && remain.count <= 1 ? "" : current;
      });
      await Promise.all([load(), loadSummary()]);
    } catch {
      /* 失败保持弹窗打开 */
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="装备配置"
        actions={
          canWrite ? (
            <Button onClick={() => setCreating(true)}>新建装备</Button>
          ) : null
        }
        description={<>装备不再有变体：列表只收装备本身（如 cloth_1），掉落与获取一律只出最基础的前后缀
            （普通的 / 人级）。前后缀档位（倍率 / 文案 / 颜色）保留给以后的强化与洗炼使用。列表按部位分页签，
            可按职业、性别与武器类型检索（武器分类下搜索栏右侧第一行列出全部武器类型及件数、
            第二行列出各职业武器数量；衣服分类下同样列出各职业衣服数量，点标签即筛）；
            卡片上可直接改名称 / 等级 / 职业 / 性别 / 武器类型 / 八项属性
            （职业、性别、武器类型即改即存，其余点「保存」）。删除会连带删工作台几何（商城还在架时不许删，先下架）。其余字段在编辑弹窗里，
            内外观几何归独立对齐工作台，商城售价归「商城」页。</>}
      />

      <Card>
        <div className="flex flex-col gap-3">
          <SlotTabs summary={summary} active={activeSlot} onChange={switchSlot} />
          <div className="flex flex-wrap items-end gap-2">
            <Field width="w-56" label="id / 名称">
              <Input
                value={draft.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
            <Field width="w-28" label="职业">
              <Select aria-label="按职业检索" value={draft.occupation} onChange={(event) => setDraft({ ...draft, occupation: event.target.value })}>
                <option value="">全部职业</option>
                {Object.entries(OCCUPATION_LABELS).map(([code, text]) => (
                  <option key={code} value={code}>{text}</option>
                ))}
              </Select>
            </Field>
            <Field width="w-24" label="性别">
              <Select aria-label="按性别检索" value={draft.sex} onChange={(event) => setDraft({ ...draft, sex: event.target.value })}>
                <option value="">全部性别</option>
                {Object.entries(SEX_LABELS).map(([code, text]) => (
                  <option key={code} value={code}>{text}</option>
                ))}
              </Select>
            </Field>
            <Field width="w-28" label="武器类型">
              <Select aria-label="按武器类型检索" value={draft.weaponType} onChange={(event) => setDraft({ ...draft, weaponType: event.target.value })}>
                <option value="">全部类型</option>
                {WEAPON_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </Select>
            </Field>
            <Field width="w-28" label="等级 ≥">
              <Input
                type="number"
                min={1}
                value={draft.minLevel}
                onChange={(event) => setDraft({ ...draft, minLevel: event.target.value })}
              />
            </Field>
            <Field width="w-28" label="等级 ≤">
              <Input
                type="number"
                min={1}
                value={draft.maxLevel}
                onChange={(event) => setDraft({ ...draft, maxLevel: event.target.value })}
              />
            </Field>
            <Button onClick={submitSearch}>查询</Button>
            <Button variant="outline" onClick={resetSearch}>
              重置
            </Button>
            {activeSlot === "weapon" || activeSlot === "cloth" ? (
              <div className="basis-full flex flex-col items-end gap-1.5 border-t border-line pt-2">
                {activeSlot === "weapon" ? (
                  <div
                    className="flex flex-wrap items-center justify-end gap-1"
                    title="全部武器类型及件数（点击即按该类型检索，再点一次取消）"
                  >
                    <span className="mr-1 text-[11px] text-ink-5">
                      武器类型 {summary?.weaponTypes?.length ?? WEAPON_TYPES.length} 种
                    </span>
                    {(summary?.weaponTypes ?? WEAPON_TYPES.map((type) => ({ type, count: undefined as number | undefined }))).map(
                      ({ type, count }) => {
                        const active = draft.weaponType === type;
                        return (
                          <button
                            key={type}
                            type="button"
                            aria-pressed={active}
                            title={`按「${type}」检索${count === undefined ? "" : `（${count} 条）`}`}
                            onClick={() => pickWeaponType(type)}
                            className={`inline-flex items-center rounded-sm px-1.5 py-px text-[11px] font-medium ring-1 ring-inset transition-colors ${
                              active
                                ? "bg-gold/18 text-gold ring-gold/50"
                                : "bg-ink-5/12 text-ink-3 ring-ink-5/30 hover:text-ink-1"
                            }`}
                          >
                            {type}
                            {count === undefined ? null : <span className="ml-1 opacity-70">{count}</span>}
                          </button>
                        );
                      },
                    )}
                  </div>
                ) : null}
                <div
                  className="flex flex-wrap items-center justify-end gap-1"
                  title={`各职业${activeSlot === "cloth" ? "衣服" : "武器"}件数（点击即按该职业检索，再点一次取消）`}
                >
                  <span className="mr-1 text-[11px] text-ink-5">
                    {activeSlot === "cloth" ? "职业衣服数量" : "职业武器数量"}
                  </span>
                  {((activeSlot === "cloth" ? summary?.clothOccupations : summary?.weaponOccupations) ?? OCCUPATION_COUNT_FALLBACK).map(
                    ({ occupation, count }) => {
                      const active = draft.occupation === occupation;
                      const label = OCCUPATION_LABELS[occupation] ?? occupation;
                      return (
                        <button
                          key={occupation}
                          type="button"
                          aria-pressed={active}
                          title={`按「${label}」检索${activeSlot === "cloth" ? "衣服" : "武器"}${count === undefined ? "" : `（${count} 条）`}`}
                          onClick={() => pickOccupation(occupation)}
                          className={`inline-flex items-center rounded-sm px-1.5 py-px text-[11px] font-medium ring-1 ring-inset transition-colors ${
                            active
                              ? "bg-gold/18 text-gold ring-gold/50"
                              : "bg-ink-5/12 text-ink-3 ring-ink-5/30 hover:text-ink-1"
                          }`}
                        >
                          {label}
                          {count === undefined ? null : <span className="ml-1 opacity-70">{count}</span>}
                        </button>
                      );
                    },
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </Card>

      <Card
        title={showCards ? "装备基础件卡片" : "装备基础件列表"}
        actions={
          <>
            <Button size="xs" variant="outline" onClick={() => setViewOverride(showCards ? "table" : "card")}>
              {showCards ? "表格视图" : "卡片视图"}
            </Button>
            {loading ? <Spinner /> : null}
          </>
        }
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        {showCards ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {data?.list.map((item) => (
              <EquipmentCard
                key={item.id}
                item={item}
                canWrite={canWrite}
                saved={savedAligns}
                onOccupationChange={changeOccupation}
                onSexChange={changeSex}
                onWeaponTypeChange={changeWeaponType}
                onSave={saveCard}
                onShowIn={setPreviewing}
                onShowOut={setPreviewingOut}
                onEdit={(row) => {
                  setEditing(row);
                  setDialogOpen(true);
                }}
                onDelete={setDeleting}
              />
            ))}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>图</th>
                <th className={thClass}>id</th>
                <th className={thClass}>部位</th>
                <th className={thClass}>名称</th>
                <th className={thClass}>等级</th>
                <th className={thClass}>职业</th>
                <th className={thClass}>性别</th>
                <th className={thClass}>武器类型</th>
                <th className={thClass}>售卖价</th>
                <th className={thClass}>属性摘要</th>
                <th className={thClass}>内观 / 外观</th>
                <th className={thClass}>掉落绑定</th>
                <th className={thClass}>获取播报</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
                const [attrLine1, attrLine2] = attributeSummary(item);
                return (
                <tr key={item.id} className="transition hover:bg-surface-4/30">
                  <td className={tdClass}>
                    {hasLegacyStandAtlas(item.outAtlas) ? (
                      // 老布局外观站立动画筛 d0（8 方向挤一张表）；新套装整表 / 没配外观的装备退回静态 icon
                      <FrameAnimation atlas={`${item.outAtlas}/stand`} alt={item.label} framePrefix="d0" />
                    ) : isAnimatedEquipmentIcon(item.icon) ? (
                      // 首饰盒装备：icon 本身就是图集动画，按帧循环播（不是把整张拼图当图标）
                      <FrameAnimation atlas={item.icon!} alt={item.label} lazy />
                    ) : (
                      <GameIcon path={item.icon ?? ""} alt={item.label} />
                    )}
                  </td>
                  <td className={`${tdClass} font-mono text-xs text-ink-3`}>{item.id}</td>
                  <td className={tdClass}>
                    <Badge tone="muted">{slotLabel(item.slot)}</Badge>
                  </td>
                  <td className={`${tdClass} font-medium text-ink-1`}>{item.label}</td>
                  <td className={tdClass}>{item.level}</td>
                  <td className={tdClass}>
                    <Badge tone="muted">{OCCUPATION_LABELS[item.occupation] ?? item.occupation}</Badge>
                  </td>
                  <td className={tdClass}>
                    <Badge tone="muted">{SEX_LABELS[item.sex] ?? item.sex}</Badge>
                  </td>
                  <td className={tdClass}>{item.weaponType ? <Badge tone="muted">{item.weaponType}</Badge> : "—"}</td>
                  <td className={tdClass}>{item.sellPrice}</td>
                  <td className={`${tdClass} text-xs text-ink-4`}>
                    <div>{attrLine1}</div>
                    <div className="mt-0.5">{attrLine2}</div>
                  </td>
                  <td className={`${tdClass} text-[11px] text-ink-5`}>
                    <div title={item.inAtlas || undefined}>内观 {item.inAtlas || "—"}</div>
                    <div className="mt-0.5" title={item.outAtlas || undefined}>外观 {item.outAtlas || "—"}</div>
                  </td>
                  <td className={tdClass}>
                    <Badge tone={item.bindOnDrop ? "warn" : "muted"}>{item.bindOnDrop ? "强制绑定" : "—"}</Badge>
                  </td>
                  <td className={tdClass}>
                    <GainBroadcastBadge value={item.broadcastOnGain === true} />
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    {(item.slot === "cloth" || item.slot === "weapon") ? (
                      <>
                        <Button size="xs" variant="outline" onClick={() => setPreviewing(item)}>
                          内观
                        </Button>
                        <Button size="xs" className="ml-1" variant="outline" onClick={() => setPreviewingOut(item)}>
                          外观
                        </Button>
                      </>
                    ) : null}
                    <Button size="xs" className="ml-1"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => {
                        setEditing(item);
                        setDialogOpen(true);
                      }}
                    >
                      编辑
                    </Button>
                    <Button size="xs" className="ml-1 text-ember-hi hover:bg-ember/10"
 variant="ghost"
 
 disabled={!canWrite}
 onClick={() => setDeleting(item)}
                    >
                      删除
                    </Button>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}

        {!loading && data && data.list.length === 0 ? (
          <EmptyState
            title={activeSlot ? `「${slotLabel(activeSlot)}」下还没有装备` : "没有匹配的装备"}
            description={activeSlot ? "点右上角「新建装备」，部位已按当前页签预选" : "换个筛选条件试试"}
          />
        ) : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <EquipmentEditDialog
        open={dialogOpen}
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

      <EquipmentCreateDialog
        open={creating}
        slots={summary?.slots ?? []}
        defaultSlot={activeSlot}
        onCancel={() => setCreating(false)}
        onSubmit={submitCreate}
      />

      <EquipmentInShowPreview item={previewing} onClose={() => setPreviewing(null)} />

      <EquipmentOutShowPreview item={previewingOut} saved={savedAligns} onClose={() => setPreviewingOut(null)} />

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `删除装备「${deleting.label}」？` : "删除装备？"}
        description={
          deleting
            ? `会连带删除「装备对齐 / 内观对齐」工作台里指向 ${deleting.id} 的几何。` +
              "背包或身上还引用这件装备的角色，那些格子会变成认不出的路径（属性不再生效）—— 删之前先确认没人穿着。" +
              "商城还在架时服务端会拒绝，先去「商城」页下架。"
            : undefined
        }
        confirmText="删除"
        loading={deletingBusy}
        onConfirm={() => void submitDelete()}
        onCancel={() => setDeleting(null)}
      />

    </div>
  );
}
