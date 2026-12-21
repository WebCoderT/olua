import { useMemo, useState } from "react";
import { equipmentSlot, equipmentSlotKeys, slotLabel } from "../../api";
import { EntityCard } from "./EntityCard";
import { EntityPicker } from "./EntityPicker";
import { entityImage, entityLabel, entityNote, useEntityOptions } from "./catalog";

/**
 * 装备槽面板（可视化穿戴）
 *
 * ===========================================================================
 * 为什么按「生成物的部位表」排，而不是按角色数据里已有的键排
 * ===========================================================================
 * 角色数据里的 `equipments` 是个对象，**空槽位也在**（值是 null），所以它本来就齐全；
 * 但键的顺序是客户端写档时的对象序，不一定是玩家看到的部位序。部位顺序的权威在
 * 客户端配置（生成物 `EQUIPMENT_SLOT_ORDER`，背包一键整理也用这个序），所以：
 *
 *   槽位 = 生成物的全部部位（按它的序） + 数据里有但部位表没有的键（脏数据，追加在后面）
 *
 * 追加那一档不能省：客户端配置更新到一半、或旧存档带了已经删掉的部位时，
 * 只按部位表渲染 = 把玩家身上那件装备**从界面上抹掉了**（存一次就真没了）。
 *
 * 选择器默认只列本部位的装备（服务端会按部位校验，列别的等于给一个必被拒的操作），
 * 但允许「全部部位」—— 运营确实要处理脏数据时不必换页面。
 */
export function EquipSlots({
  value,
  onChange,
  disabled = false,
}: {
  value: Record<string, string | null>;
  onChange: (next: Record<string, string | null>) => void;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState<string | null>(null);
  const [anySlot, setAnySlot] = useState(false);

  // 部位表来自异步字典（`useEntityOptions` 已订阅版本号，落地后本组件会重渲）：
  // 用 `all` 当依赖，别写 `useMemo(() => equipmentSlotKeys(), [])` —— 首渲时字典没到，
  // 那样会把空清单锁死在整个组件生命周期里（#1376 / #1555）
  const all = useEntityOptions("equipment");
  const knownSlots = useMemo(() => equipmentSlotKeys(), [all]);
  const slots = useMemo(() => {
    const extra = Object.keys(value).filter((slot) => !knownSlots.includes(slot));
    return [...knownSlots, ...extra];
  }, [value, knownSlots]);
  // 有装备的槽用大卡（要看得出穿的是哪件），空槽压成一行小按钮 ——
  // 23 个部位里大部分通常是空的，全用大卡会平白吃掉很多行高度
  const wornSlots = slots.filter((slot) => !!value[slot]);
  const emptySlots = slots.filter((slot) => !value[slot]);
  const worn = wornSlots.length;

  const pickerOptions = useMemo(() => {
    if (!picking) return [];
    if (anySlot) return all;
    const options = all.filter((option) => equipmentSlot(option.id) === picking);
    if (options.length > 0) return options;
    // 只有「部位表里根本没这个槽」（脏数据）才放开全量；
    // 合法但本身不承载装备的部位（jewelry_box 首饰盒入口、other2 保留槽位）配置里没有对应装备，
    // 就让它空着 —— 列别的部位的装备只会给一个必被拒的操作。首饰盒内 10 个 holy_* 槽位有各自装备，正常可选。
    return knownSlots.includes(picking) ? [] : all;
  }, [all, picking, anySlot, knownSlots]);

  const write = (slot: string, id: string | null) => {
    onChange({ ...value, [slot]: id });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-4">
          已穿 <span className="text-ink-1">{worn}</span> / {slots.length} 个部位；点格子挑装备，× 卸下
        </p>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-5">
          <input
            type="checkbox"
            checked={anySlot}
            onChange={(event) => setAnySlot(event.target.checked)}
            className="h-3.5 w-3.5 accent-gold"
          />
          选择器显示全部部位
        </label>
      </div>

      <div className="flex flex-col gap-2">
        {wornSlots.length === 0 ? (
          <p className="text-xs text-ink-5">还没穿任何装备 —— 从下面点一个部位开始挑。</p>
        ) : (
          // auto-fit：卡片的宽度取决于它被放进哪一栏（右宽栏 460~700），按**可用宽度**决定列数
          // 比按视口断点稳 —— 1280 下四张卡挤成 105px 会把装备名截成「普通的·人…」
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
            {wornSlots.map((slot) => {
              const id = value[slot] ?? "";
              const known = knownSlots.includes(slot);
              return (
                <EntityCard
                  key={slot}
                  badge={known ? slotLabel(slot) : `${slot}（部位表里没有）`}
                  label={entityLabel("equipment", id)}
                  note={entityNote("equipment", id)}
                  image={entityImage("equipment", id)}
                  placeholder="空"
                  size={36}
                  disabled={disabled}
                  onClick={() => setPicking(slot)}
                  onClear={() => write(slot, null)}
                  clearTitle={`卸下${known ? slotLabel(slot) : slot}`}
                />
              );
            })}
          </div>
        )}

        {emptySlots.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {emptySlots.map((slot) => {
              const known = knownSlots.includes(slot);
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={disabled}
                  title={`${known ? slotLabel(slot) : slot}：空（点击挑装备）`}
                  aria-label={`${known ? slotLabel(slot) : slot}空槽位`}
                  onClick={() => setPicking(slot)}
                  className="flex items-center gap-1 rounded-lg border border-dashed border-line px-1.5 py-0.5 text-[11px] text-ink-5 transition hover:border-gold/60 hover:text-ink-2 disabled:cursor-not-allowed"
                >
                  <span aria-hidden="true" className="h-3 w-3 rounded-sm border border-line bg-surface-0/40" />
                  {known ? slotLabel(slot) : `${slot}（未知）`}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <EntityPicker
        open={!!picking}
        title={`选择${picking ? (knownSlots.includes(picking) ? slotLabel(picking) : picking) : ""}装备`}
        hint={
          anySlot
            ? "已放开部位限制：服务端仍会校验部位与等级，选错会被拒。"
            : "只列出该部位的装备；当前装备只有最基础的前后缀（普通的 / 人级），名字里带品质文案。"
        }
        options={pickerOptions}
        current={picking ? (value[picking] ?? "") : ""}
        emptyHint={
          anySlot
            ? "客户端配置里没有这一类数据。"
            : "该部位在客户端配置里没有可穿的装备（jewelry_box 是首饰盒入口、other2 是保留槽位）；要看全部部位请勾上右上角那个开关。"
        }
        onSelect={(id) => {
          if (!picking) return;
          write(picking, id);
        }}
        onClose={() => setPicking(null)}
      />
    </div>
  );
}
