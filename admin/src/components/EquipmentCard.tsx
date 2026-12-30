import { useEffect, useRef, useState } from "react";
import type { ConfigAttributes, EquipmentListItem } from "../api";
import { OCCUPATION_LABELS, SEX_LABELS, slotLabel, WEAPON_TYPES } from "../api";
import {
  cachedAtlas,
  cachedImage,
  drawInLayer,
  drawOutFrame,
  framesForOut,
  IN_SLOT_HEIGHT,
  IN_SLOT_WIDTH,
  inGeometryOf,
  outGeometryOf,
  previewSexOf,
  roleOf,
  subscribeAnimation,
  type SavedAligns,
} from "./equipmentPreview";
import { AttributeStats } from "./AttributeStats";
import { crossedRangeKeys, RANGE_FIELDS, SCALAR_ROWS, toCount } from "./AttributesEditor";
import { GameIcon } from "./GameImage";
import { Card } from "./ui";
import { Badge, Button, Field, Input, Select, Spinner } from "./ui";

/**
 * 衣服 / 武器卡片（装备配置页一行两个）
 *
 * 一张卡同时给出三块可视化，方便一眼判断「图标、内观、外观是不是这件装备」：
 *   - **图标**：48×48 物品槽原图（64px 展示），与编辑弹窗同一路径；
 *   - **内观**：角色弹窗 200×260 真实几何的裸模 + 衣服/武器静态图叠加；
 *   - **外观**：客户端 40×70 基准框 + `out` 站立正面帧循环播放（含已保存对齐覆写）。
 *
 * 三块的几何 / 帧序 / 绘制均来自 `equipmentPreview.ts`，与放大弹窗及游戏内一致。
 * 职业与性别下拉即改即存；名称 / 等级 / 八项属性在卡片内编辑，点「保存」整份提交属性（PATCH 部分更新）。
 * 只读账号显示纯文本与只读属性网格，不渲染灰输入框。
 */
const IN_SCALE = 0.6;
const OUT_CANVAS_W = 168;
const OUT_CANVAS_H = 156;
const OUT_K = 1.4;
const OUT_ORIGIN: [number, number] = [65, 124];

type CardDraft = { label: string; level: string; attributes: ConfigAttributes };

function tail(path: string): string {
  if (!path) return "—";
  const parts = path.split("/");
  return parts.slice(-2).join("/");
}

function toCardDraft(item: EquipmentListItem): CardDraft {
  return { label: item.label, level: String(item.level), attributes: { ...item.attributes } };
}

/** 卡片内紧凑版八项属性编辑：字段名与数值口径复用 `AttributesEditor` 的唯一定义 */
function CardAttributesEditor({
  attributes,
  crossed,
  onChange,
}: {
  attributes: ConfigAttributes;
  crossed: string[];
  onChange: (next: ConfigAttributes) => void;
}) {
  const setRange = (key: (typeof RANGE_FIELDS)[number]["key"], side: "min" | "max", value: string) => {
    onChange({ ...attributes, [key]: { ...attributes[key], [side]: toCount(value) } });
  };
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded border border-line bg-surface-0/40 px-2.5 py-2">
      {SCALAR_ROWS.map(({ key, short, label }) => (
        <div key={key} className="flex items-center gap-1.5" title={label}>
          <span className="w-8 shrink-0 text-[11px] text-ink-4">{short}</span>
          <div className="w-24">
            <Input
              type="number"
              min={0}
              aria-label={label}
              value={attributes[key] ?? 0}
              onChange={(event) => onChange({ ...attributes, [key]: toCount(event.target.value) })}
            />
          </div>
        </div>
      ))}
      {RANGE_FIELDS.map(({ key, label, full }) => (
        <div key={key} className="flex items-center gap-1" title={full}>
          <span className="w-8 shrink-0 text-[11px] text-ink-4">{label}</span>
          <div className="w-16">
            <Input type="number" min={0} aria-label={`${full}下限`} value={attributes[key].min}
              onChange={(event) => setRange(key, "min", event.target.value)} />
          </div>
          <span className="text-[11px] text-ink-6">~</span>
          <div className="w-16">
            <Input type="number" min={0} aria-label={`${full}上限`} value={attributes[key].max}
              onChange={(event) => setRange(key, "max", event.target.value)} />
          </div>
        </div>
      ))}
      {crossed.length > 0 ? (
        <p className="col-span-2 text-[11px] text-ember-hi">下限不能大于上限：{crossed.join("、")}</p>
      ) : null}
    </div>
  );
}

export function EquipmentCard({
  item,
  canWrite,
  saved,
  onOccupationChange,
  onSexChange,
  onWeaponTypeChange,
  onSave,
  onShowIn,
  onShowOut,
  onEdit,
  onDelete,
}: {
  item: EquipmentListItem;
  canWrite: boolean;
  saved: SavedAligns;
  onOccupationChange: (item: EquipmentListItem, occupation: string) => Promise<void>;
  onSexChange: (item: EquipmentListItem, sex: string) => Promise<void>;
  onWeaponTypeChange: (item: EquipmentListItem, weaponType: string) => Promise<void>;
  onSave: (item: EquipmentListItem, patch: { label: string; level: number; attributes: ConfigAttributes }) => Promise<void>;
  onShowIn: (item: EquipmentListItem, sex: "1" | "2") => void;
  onShowOut: (item: EquipmentListItem, sex: "1" | "2") => void;
  onEdit: (item: EquipmentListItem) => void;
  onDelete: (item: EquipmentListItem) => void;
}) {
  const inCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const outCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [bodyImage, setBodyImage] = useState<HTMLImageElement | null>(null);
  const [itemImage, setItemImage] = useState<HTMLImageElement | null>(null);
  const [outAtlas, setOutAtlas] = useState<Awaited<ReturnType<typeof cachedAtlas>>>(null);
  const [savingField, setSavingField] = useState<"" | "occupation" | "sex" | "weaponType">("");
  const [draft, setDraft] = useState<CardDraft>(() => toCardDraft(item));
  const [draftBase, setDraftBase] = useState("");
  const [savingCard, setSavingCard] = useState(false);

  /** 服务端行上的名称 / 等级 / 属性变了才回填草稿；改职业性别引发的刷新不冲掉正在编辑的内容 */
  const baseKey = JSON.stringify([item.id, item.label, item.level, item.attributes]);
  useEffect(() => {
    if (draftBase !== baseKey) {
      setDraft(toCardDraft(item));
      setDraftBase(baseKey);
    }
  }, [baseKey, draftBase, item]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(toCardDraft(item));
  const levelValid = Number.isInteger(Number(draft.level)) && Number(draft.level) >= 1;
  const labelValid = draft.label.trim().length > 0 && draft.label.trim().length <= 50;
  const crossed = crossedRangeKeys(draft.attributes);
  const canSave = dirty && labelValid && levelValid && crossed.length === 0 && !savingCard && savingField === "";

  /** 与衣服同口径：sex=2 走女裸模与 +600 女款帧，其余走男裸模与 0 起男款帧 */
  const previewSex = previewSexOf(item.sex);
  const role = roleOf(previewSex);
  const inGeo = inGeometryOf(item, saved, role);
  const outGeo = outGeometryOf(item, saved, role);
  const outFrames = outAtlas ? framesForOut(outAtlas, "stand", 4, previewSex) : [];

  /** 内观：裸模 + 本件静态图 */
  useEffect(() => {
    let cancelled = false;
    setBodyImage(null);
    setItemImage(null);
    void Promise.all([cachedImage(role.in), cachedImage(item.inAtlas)]).then(([body, cloth]) => {
      if (cancelled) return;
      setBodyImage(body);
      setItemImage(cloth);
    });
    return () => {
      cancelled = true;
    };
  }, [role.in, item.inAtlas]);

  useEffect(() => {
    const canvas = inCanvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = IN_SLOT_WIDTH * IN_SCALE;
    canvas.height = IN_SLOT_HEIGHT * IN_SCALE;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (bodyImage) drawInLayer(ctx, bodyImage, inGeo.roleGeo, IN_SCALE);
    if (itemImage) drawInLayer(ctx, itemImage, inGeo.itemGeo, IN_SCALE);
  }, [bodyImage, itemImage, inGeo]);

  /** 外观：站立正面帧循环（共享节拍器，直接画 canvas，不触发 React 重渲染） */
  useEffect(() => {
    let cancelled = false;
    setOutAtlas(null);
    if (!outGeo.path) return;
    void cachedAtlas(outGeo.path).then((atlas) => {
      if (!cancelled) setOutAtlas(atlas);
    });
    return () => {
      cancelled = true;
    };
  }, [outGeo.path]);

  useEffect(() => {
    const canvas = outCanvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = OUT_CANVAS_W;
    canvas.height = OUT_CANVAS_H;
    ctx.imageSmoothingEnabled = false;
    const draw = (now: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!outAtlas || outFrames.length === 0) return;
      const index = Math.floor(now / 100) % outFrames.length;
      drawOutFrame(ctx, outAtlas, outFrames[index], outGeo.geo, 4, OUT_ORIGIN, OUT_K);
    };
    draw(Date.now());
    if (outFrames.length <= 1) return;
    return subscribeAnimation(draw);
  }, [outAtlas, outFrames, outGeo]);

  const changeField = async (field: "occupation" | "sex" | "weaponType", next: string) => {
    const current = field === "weaponType" ? item.weaponType : item[field];
    if (next === current || savingField) return;
    setSavingField(field);
    try {
      if (field === "occupation") await onOccupationChange(item, next);
      else if (field === "sex") await onSexChange(item, next);
      else await onWeaponTypeChange(item, next);
    } finally {
      setSavingField("");
    }
  };

  const save = async () => {
    if (!canSave) return;
    setSavingCard(true);
    try {
      await onSave(item, {
        label: draft.label.trim(),
        level: Number(draft.level),
        attributes: draft.attributes,
      });
    } finally {
      setSavingCard(false);
    }
  };

  return (
    <Card dense>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <GameIcon path={item.icon} alt={item.label} size={56} />
          <div className="min-w-0 flex-1">
            <Field label="名称">
              {canWrite ? (
                <Input
                  aria-label={`${item.label} 名称`}
                  maxLength={50}
                  value={draft.label}
                  onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                />
              ) : (
                <div className="truncate text-sm text-ink-1">{item.label}</div>
              )}
            </Field>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge tone="muted">{slotLabel(item.slot)}</Badge>
              <Badge tone="muted">Lv.{draft.level}</Badge>
              <span className="truncate font-mono text-[11px] text-ink-5" title={item.id}>{item.id}</span>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <div className="w-20">
              {canWrite ? (
                <Field label="等级">
                  <Input
                    type="number"
                    min={1}
                    aria-label={`${item.label} 等级`}
                    value={draft.level}
                    onChange={(event) => setDraft({ ...draft, level: event.target.value })}
                  />
                </Field>
              ) : (
                <Field label="等级">
                  <div className="rounded border border-line px-2.5 py-1.5 text-xs text-ink-3">{item.level}</div>
                </Field>
              )}
            </div>
            <div className="w-24">
              {canWrite ? (
                <Field label="职业">
                  <Select
                    aria-label={`${item.label} 职业`}
                    value={item.occupation}
                    disabled={savingField !== ""}
                    onChange={(event) => void changeField("occupation", event.target.value)}
                  >
                    {Object.entries(OCCUPATION_LABELS).map(([code, name]) => (
                      <option key={code} value={code}>{name}</option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label="职业">
                  <div className="rounded border border-line px-2.5 py-1.5 text-xs text-ink-3">
                    {OCCUPATION_LABELS[item.occupation] ?? item.occupation}
                  </div>
                </Field>
              )}
            </div>
            <div className="w-20">
              {canWrite ? (
                <Field label="性别">
                  <Select
                    aria-label={`${item.label} 性别`}
                    value={item.sex}
                    disabled={savingField !== ""}
                    onChange={(event) => void changeField("sex", event.target.value)}
                  >
                    {Object.entries(SEX_LABELS).map(([code, name]) => (
                      <option key={code} value={code}>{name}</option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label="性别">
                  <div className="rounded border border-line px-2.5 py-1.5 text-xs text-ink-3">{SEX_LABELS[item.sex] ?? item.sex}</div>
                </Field>
              )}
            </div>
            {item.slot === "weapon" ? (
              <div className="w-24">
                {canWrite ? (
                  <Field label="武器类型">
                    <Select
                      aria-label={`${item.label} 武器类型`}
                      value={item.weaponType || ""}
                      disabled={savingField !== ""}
                      onChange={(event) => void changeField("weaponType", event.target.value)}
                    >
                      <option value="">未分类</option>
                      {WEAPON_TYPES.map((type) => (
                        <option key={type} value={type}>{type}</option>
                      ))}
                    </Select>
                  </Field>
                ) : (
                  <Field label="武器类型">
                    <div className="rounded border border-line px-2.5 py-1.5 text-xs text-ink-3">{item.weaponType || "未分类"}</div>
                  </Field>
                )}
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="flex flex-col items-center gap-1 rounded border border-line bg-surface-0/60 p-2">
            <span className="text-[11px] text-ink-5">图标</span>
            <div className="flex h-[156px] w-full items-center justify-center">
              <GameIcon path={item.icon} alt={`${item.label} 图标`} size={64} />
            </div>
            <span className="w-full truncate text-center font-mono text-[10px] text-ink-5" title={item.icon}>{tail(item.icon)}</span>
          </div>

          <button
            type="button"
            title="点击放大内观"
            aria-label={`放大查看 ${item.label} 内观`}
            onClick={() => onShowIn(item, previewSex)}
            className="flex flex-col items-center gap-1 rounded border border-line bg-surface-0/60 p-2 transition hover:border-gold/60"
          >
            <span className="text-[11px] text-ink-5">内观</span>
            <div className="flex h-[156px] w-full items-center justify-center">
              <canvas
                ref={inCanvasRef}
                role="img"
                aria-label={`${item.label} 内观`}
                className="rounded border border-line-strong bg-surface-0"
                style={{ width: IN_SLOT_WIDTH * IN_SCALE, height: IN_SLOT_HEIGHT * IN_SCALE, imageRendering: "pixelated" }}
              />
            </div>
            <span className="w-full truncate text-center font-mono text-[10px] text-ink-5" title={item.inAtlas}>{tail(item.inAtlas)}</span>
          </button>

          <button
            type="button"
            title="点击放大外观"
            aria-label={`放大查看 ${item.label} 外观`}
            onClick={() => onShowOut(item, previewSex)}
            className="flex flex-col items-center gap-1 rounded border border-line bg-surface-0/60 p-2 transition hover:border-gold/60"
          >
            <span className="text-[11px] text-ink-5">外观</span>
            <div className="flex h-[156px] w-full items-center justify-center">
              <canvas
                ref={outCanvasRef}
                role="img"
                aria-label={`${item.label} 外观`}
                className="rounded border border-line-strong bg-surface-0"
                style={{ width: OUT_CANVAS_W, height: OUT_CANVAS_H, imageRendering: "pixelated" }}
              />
            </div>
            <span className="w-full truncate text-center font-mono text-[10px] text-ink-5" title={item.outAtlas}>{tail(item.outAtlas)}</span>
          </button>
        </div>

        <div className="flex flex-col gap-1.5 border-t border-line pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-ink-4">八项属性</span>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {canWrite && dirty ? <span className="text-warn">未保存</span> : null}
              {canWrite && !labelValid ? <span className="text-ember-hi">名称不能为空</span> : null}
              {canWrite && !levelValid ? <span className="text-ember-hi">等级需 ≥1</span> : null}
            </div>
          </div>
          {canWrite ? (
            <CardAttributesEditor attributes={draft.attributes} crossed={crossed}
              onChange={(attributes) => setDraft({ ...draft, attributes })} />
          ) : (
            <div className="rounded border border-line bg-surface-0/40 px-2.5 py-2">
              <AttributeStats attributes={item.attributes} />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
          <div className="min-w-0 flex-1 text-[11px] text-ink-5">
            <div className="truncate" title={item.inAtlas}>内观 {item.inAtlas || "—"}</div>
            <div className="mt-0.5 truncate" title={item.outAtlas}>外观 {item.outAtlas || "—"}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {savingField !== "" || savingCard ? <Spinner /> : null}
            <Button size="xs" variant="outline" onClick={() => onShowIn(item, previewSex)}>内观</Button>
            <Button size="xs" variant="outline" onClick={() => onShowOut(item, previewSex)}>外观</Button>
            {canWrite ? (
              <>
                <Button size="xs" disabled={!canSave} loading={savingCard} onClick={() => void save()}>保存</Button>
                <Button size="xs" variant="outline" onClick={() => onEdit(item)}>编辑</Button>
                <Button size="xs" variant="ghost" className="text-ember-hi hover:bg-ember/10" onClick={() => onDelete(item)}>删除</Button>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}
