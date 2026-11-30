import { useCallback, useEffect, useMemo, useState } from "react";
import { equipmentBackgroundApi, equipmentBorderApi, equipmentMetaApi, PERMISSION } from "../api";
import type { AppearanceAssignment, AppearanceItem, CustomAppearance, EquipmentMeta } from "../api";
import { FrameAnimation } from "../components/FrameAnimation";
import { EntityPicker } from "../components/entity/EntityPicker";
import { appearanceOptions } from "../components/entity/catalog";
import type { EntityOption } from "../components/entity/catalog";
import { Button, Card, Input, Spinner } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/**
 * 前后缀管理（#712 建页、#714 起棋盘只做引用）
 *
 * 三件事都围着 equipment_meta 的前后缀档位转：
 * 1. **档位定义**（#697 从「装备配置」页弹窗迁出）：文案 + 属性倍率的增删改查，
 *    住在 `equipment_meta` 单行表，整份替换；只改定义，装备变体行不动 ——
 *    增删档位后要回「装备配置」点「重新生成变体」才按新档数重建；
 * 2. **边框关联**：前后缀组合 → 边框的引用棋盘；
 * 3. **背景关联**：同上，详情弹窗背景。
 *
 * ## 棋盘只是引用（#714）
 * 边框 / 背景**清单本体**住在「装备边框」「装备详情背景」两页（key + 显示效果），
 * 棋盘每格只是从清单里**选一个 key**；显示效果是清单条目的属性，改在清单页，
 * 服务端保存时把效果传播进引用处。所以本页没有效果编辑，保存提交的 assignments
 * 也不带 effect。
 *
 * 棋盘保存仍是**整边替换**：本页只改 assignments，items 与 customs **原样带回**，
 * 与清单页互不覆盖的性质不变。映射表是**稀疏**的（#1621）：格子可以留空 / 清除，
 * 没配的组合不提交 —— 那个品质就不显示边框 / 背景，别的格照常保存。
 *
 * ## 格子挑法（#749）
 * 每格不再给 key 下拉框：格子本身是「帧动画预览 + 别名 + key」的按钮，点开是
 * `EntityPicker`（搜索 key / 别名 / 分组 + 分组 chips + 大图标），与管理端挑装备、
 * 挑物品用的是同一个选择器。候选池由 `appearanceOptions()` 从清单条目派生 ——
 * 别名当 label、分组当 group，运营不用背 sfx 编号。
 */

//#region 档位定义（#697 的 TiersDialog 迁出为页内卡片）

/** 一档 = 文案 + 倍率 + 文字颜色 + 掉落权重（输入态都是字符串，提交时再解析；#1286 起带权重） */
type TierDraft = { label: string; rate: string; color: string; dropWeight: string };

const TIER_LIMITS = { min: 1, max: 10, maxRate: 1000, maxLabelLength: 10, maxDropWeight: 1000 };

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

/** 输入框里的数字（trim 后能解析成有限数才算） */
const isNumber = (value: string): boolean => value.trim() !== "" && Number.isFinite(Number(value));

/**
 * 一组档位的就地体检（返回第一条问题；null = 合法）
 *
 * 空表（0 档）也走这里：提示「点添加一档」而不是当成坏数据 —— #1604 起服务端不再补行，
 * 0 档就是空库的正常首态。
 *
 * 两个「可以留空」的字段（都不填默认值）：
 * - **颜色留空** = 不设自定义色（客户端按内置色渲染）；整组要么都填、要么都留空，
 *   服务端只接受「等长」或「空数组」两种形状；
 * - **掉落权重留空** = 这一档不掉（等同 0）。
 */
function tierProblem(tiers: TierDraft[], kind: string): string | null {
  if (tiers.length === 0) return `${kind}还没有档位 —— 点「添加一档」开始`;
  if (tiers.length > TIER_LIMITS.max) return `${kind}最多 ${TIER_LIMITS.max} 档`;
  const seen = new Set<string>();
  for (const [index, tier] of tiers.entries()) {
    const label = tier.label.trim();
    if (!label) return `${kind}第 ${index + 1} 档没有填文案`;
    if (label.length > TIER_LIMITS.maxLabelLength) return `${kind}第 ${index + 1} 档的文案超过 ${TIER_LIMITS.maxLabelLength} 个字`;
    if (seen.has(label)) return `${kind}第 ${index + 1} 档的文案「${label}」重复了`;
    seen.add(label);
    if (!isNumber(tier.rate)) return `${kind}第 ${index + 1} 档的倍率不是数字`;
    if (Number(tier.rate) <= 0) return `${kind}第 ${index + 1} 档的倍率必须大于 0`;
    if (Number(tier.rate) > TIER_LIMITS.maxRate) return `${kind}第 ${index + 1} 档的倍率超出防御性上限（${TIER_LIMITS.maxRate}）`;
    const color = tier.color.trim();
    if (color && !HEX_COLOR_PATTERN.test(color)) return `${kind}第 ${index + 1} 档的颜色要形如 #RRGGBB（或留空 = 用客户端内置色）`;
    if (tier.dropWeight.trim() !== "") {
      if (!isNumber(tier.dropWeight)) return `${kind}第 ${index + 1} 档的掉落权重不是数字`;
      if (Number(tier.dropWeight) < 0) return `${kind}第 ${index + 1} 档的掉落权重不能小于 0`;
      if (Number(tier.dropWeight) > TIER_LIMITS.maxDropWeight) {
        return `${kind}第 ${index + 1} 档的掉落权重超出上限（${TIER_LIMITS.maxDropWeight}）`;
      }
    }
  }
  const colored = tiers.filter((tier) => tier.color.trim() !== "").length;
  if (colored > 0 && colored < tiers.length) {
    return `${kind}的颜色要么每档都填，要么全部留空（留空 = 客户端内置色）`;
  }
  return null;
}

function TiersCard({ onChanged }: { onChanged: () => void }) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [prefixTiers, setPrefixTiers] = useState<TierDraft[] | null>(null);
  const [suffixTiers, setSuffixTiers] = useState<TierDraft[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const row = await equipmentMetaApi.get();
      // 库里没有的字段就是空：颜色留空 = 用客户端内置色，权重留空 = 该档不掉。
      // #1604 起前端不再有「出厂色 / 出厂权重」可回落（默认值只以库里的数据为准）。
      setPrefixTiers(
        row.prefixLabels.map((label, index) => ({
          label,
          rate: String(row.prefixRates[index] ?? ""),
          color: row.prefixColors?.[index] ?? "",
          dropWeight: row.prefixDropWeights?.[index] === undefined ? "" : String(row.prefixDropWeights[index]),
        })),
      );
      setSuffixTiers(
        row.suffixLabels.map((label, index) => ({
          label,
          rate: String(row.suffixRates[index] ?? ""),
          color: row.suffixColors?.[index] ?? "",
          dropWeight: row.suffixDropWeights?.[index] === undefined ? "" : String(row.suffixDropWeights[index]),
        })),
      );
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const problem = prefixTiers && suffixTiers ? tierProblem(prefixTiers, "前缀") ?? tierProblem(suffixTiers, "后缀") : "加载中";
  const patchTier = (kind: "prefix" | "suffix", index: number, next: Partial<TierDraft>) => {
    const setter = kind === "prefix" ? setPrefixTiers : setSuffixTiers;
    setter((current) => (current ?? []).map((tier, i) => (i === index ? { ...tier, ...next } : tier)));
  };
  const appendTier = (kind: "prefix" | "suffix") => {
    const setter = kind === "prefix" ? setPrefixTiers : setSuffixTiers;
    // 新档从空白起步（#1604：不预填任何「出厂值」—— 名字 / 倍率 / 颜色 / 权重都自己填）
    setter((current) => [...(current ?? []), { label: "", rate: "", color: "", dropWeight: "" }]);
  };
  const removeTier = (kind: "prefix" | "suffix", index: number) => {
    const setter = kind === "prefix" ? setPrefixTiers : setSuffixTiers;
    setter((current) => (current ?? []).filter((_, i) => i !== index));
  };

  const submit = async () => {
    if (!prefixTiers || !suffixTiers || problem) return;
    setSaving(true);
    try {
      // 颜色整组留空 → 传空数组（服务端口径：空 = 客户端内置色）；权重留空 = 该档不掉（0），
      // 整组都没填就传空数组（= 这个轴只出 0 档，不产生幽灵变体）。
      const colorsOf = (tiers: TierDraft[]): string[] => tiers.map((tier) => tier.color.trim());
      const weightsOf = (tiers: TierDraft[]): number[] =>
        tiers.map((tier) => (tier.dropWeight.trim() === "" ? 0 : Number(tier.dropWeight)));
      const prefixColors = colorsOf(prefixTiers);
      const suffixColors = colorsOf(suffixTiers);
      const prefixWeights = weightsOf(prefixTiers);
      const suffixWeights = weightsOf(suffixTiers);
      await equipmentMetaApi.update({
        prefixLabels: prefixTiers.map((tier) => tier.label.trim()),
        prefixRates: prefixTiers.map((tier) => Number(tier.rate)),
        prefixColors: prefixColors.some(Boolean) ? prefixColors : [],
        suffixLabels: suffixTiers.map((tier) => tier.label.trim()),
        suffixRates: suffixTiers.map((tier) => Number(tier.rate)),
        suffixColors: suffixColors.some(Boolean) ? suffixColors : [],
        prefixDropWeights: prefixWeights.some((weight) => weight > 0) ? prefixWeights : [],
        suffixDropWeights: suffixWeights.some((weight) => weight > 0) ? suffixWeights : [],
      });
      toastSuccess("前后缀档位已保存（档位定义与文字颜色即改即生效；装备变体要回「装备配置」页点「重新生成变体」才会按新档数重建）");
      onChanged();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const renderTiers = (kind: "prefix" | "suffix", tiers: TierDraft[] | null) => {
    const kindLabel = kind === "prefix" ? "前缀" : "后缀";
    return (
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-4">
            {kindLabel}档位（{tiers?.length ?? 0} 档，序号即档位 id）
          </h3>
          <Button variant="ghost" disabled={!canWrite || !tiers || tiers.length >= TIER_LIMITS.max} onClick={() => appendTier(kind)}>
            {tiers && tiers.length > 0 ? "添加一档" : "添加第一档"}
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="w-12 text-xs font-normal text-ink-5">序号</th>
                <th className="text-xs font-normal text-ink-4">文案</th>
                <th className="w-28 text-xs font-normal text-ink-4">属性倍率</th>
                <th className="w-48 text-xs font-normal text-ink-4">文字颜色</th>
                <th className="w-32 text-xs font-normal text-ink-4">掉落权重</th>
                <th className="w-16 text-right text-xs font-normal text-ink-4">操作</th>
              </tr>
            </thead>
            <tbody>
              {(tiers ?? []).map((tier, index) => (
                <tr key={index}>
                  <td className="text-center text-xs text-ink-5">{index}</td>
                  <td>
                    <Input value={tier.label} disabled={!canWrite} onChange={(event) => patchTier(kind, index, { label: event.target.value })} />
                  </td>
                  <td>
                    <Input
                      type="number"
                      step="0.01"
                      min={0.01}
                      value={tier.rate}
                      disabled={!canWrite}
                      onChange={(event) => patchTier(kind, index, { rate: event.target.value })}
                    />
                  </td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label={`${kindLabel}第 ${index + 1} 档颜色`}
                        value={HEX_COLOR_PATTERN.test(tier.color.trim()) ? tier.color.trim() : "#000000"}
                        disabled={!canWrite}
                        className="h-9 w-9 cursor-pointer rounded border border-line-strong bg-surface-2 p-0.5 disabled:cursor-not-allowed"
                        onChange={(event) => patchTier(kind, index, { color: event.target.value })}
                      />
                      <Input
                        value={tier.color}
                        disabled={!canWrite}
                        placeholder="留空 = 内置色"
                        title="品质文字颜色（#RRGGBB）；整组留空 = 客户端按内置色渲染"
                        className="w-24 font-mono"
                        onChange={(event) => patchTier(kind, index, { color: event.target.value })}
                      />
                    </div>
                  </td>
                  <td>
                    <Input
                      type="number"
                      step="1"
                      min={0}
                      max={TIER_LIMITS.maxDropWeight}
                      value={tier.dropWeight}
                      disabled={!canWrite}
                      placeholder="留空 = 不掉"
                      title="变体掉落权重：组合权重 = 前缀 × 后缀；0 / 留空 = 不掉这一档"
                      onChange={(event) => patchTier(kind, index, { dropWeight: event.target.value })}
                    />
                  </td>
                  <td className="text-right">
                    <Button variant="ghost" disabled={!canWrite || (tiers?.length ?? 0) <= TIER_LIMITS.min} onClick={() => removeTier(kind, index)}>
                      删除
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  };

  return (
    <Card
      title="前后缀档位"
      description="文案用于客户端拼品质名（如「精良的·天级」），倍率用于「重新生成变体」时算属性，颜色是品质文字的着色（#720）。掉落权重（#1286）决定怪掉装备时抽到这一档的概率：组合权重 = 前缀 × 后缀，0 = 不掉该档，下一刀生效。保存即改档位定义，但已展开的装备变体行不变 —— 增删档位后回「装备配置」页点「重新生成变体」。"
      actions={
        loading ? (
          <Spinner />
        ) : canWrite ? (
          <Button disabled={Boolean(problem) || saving} loading={saving} onClick={() => void submit()}>
            保存档位
          </Button>
        ) : null
      }
    >
      {loading || !prefixTiers || !suffixTiers ? (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {renderTiers("prefix", prefixTiers)}
          {renderTiers("suffix", suffixTiers)}
          {problem ? <p className="text-xs text-ember-hi">{problem}</p> : null}
        </div>
      )}
    </Card>
  );
}

//#endregion

//#region 关联棋盘（前后缀组合 → 引用清单里的 key）

/** 两块棋盘唯一的差异点 */
interface BoardConfig {
  kind: "border" | "background";
  title: string;
  /** 清单所在页的名字（引导语用） */
  listPage: string;
  noun: string;
  /** 棋盘格帧动画预览路径（resources 相对目录） */
  atlasOf: (key: string) => string;
  savedToast: string;
}

const BOARD_CONFIGS: Record<"border" | "background", BoardConfig> = {
  border: {
    kind: "border",
    title: "边框关联",
    listPage: "装备边框",
    noun: "边框",
    atlasOf: (key) => `effect/border/${key}`,
    savedToast: "边框关联已保存（玩家下次进游戏拉配置后生效）",
  },
  background: {
    kind: "background",
    title: "背景关联",
    listPage: "装备详情背景",
    noun: "背景",
    atlasOf: (key) => `effect/background/${key}`,
    savedToast: "背景关联已保存（玩家下次进游戏拉配置后生效）",
  },
};

/** 草稿里的棋盘格（下标 = comboIndex，后缀档优先、档内前缀递增，与服务端展开顺序一致；只存引用的 key） */
type ComboCell = string;

/** combo 下标（后缀档优先，档内前缀递增）—— 与服务端出厂值的展开顺序一致 */
const comboIndex = (prefix: number, suffix: number, prefixCount: number) => suffix * prefixCount + prefix;

function toBoard(rows: AppearanceAssignment[], prefixCount: number, suffixCount: number): ComboCell[] {
  const board: ComboCell[] = Array.from({ length: prefixCount * suffixCount }, () => "");
  for (const row of rows) {
    const p = Number(row.prefix);
    const s = Number(row.suffix);
    if (p >= 0 && p < prefixCount && s >= 0 && s < suffixCount) {
      board[comboIndex(p, s, prefixCount)] = row.key;
    }
  }
  return board;
}

/** 关联棋盘卡片：一个 kind 一块（边框 / 背景各一块，互不读写对方的数据） */
function AssociationBoard({ config, metaVersion }: { config: BoardConfig; metaVersion: number }) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [meta, setMeta] = useState<EquipmentMeta | null>(null);
  /** 清单（引用的选项池；本体在「装备边框」/「装备详情背景」页，这里只读） */
  const [items, setItems] = useState<AppearanceItem[] | null>(null);
  const [board, setBoard] = useState<ComboCell[] | null>(null);
  /** 自定义表拉到后**原样保存**：棋盘保存是整边替换，提交时带回，别把清单页配的自定义冲掉 */
  const [customs, setCustoms] = useState<CustomAppearance[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const prefixLabels = meta?.prefixLabels ?? [];
  const suffixLabels = meta?.suffixLabels ?? [];
  const prefixCount = prefixLabels.length;
  /** 空表（0 档）时没有棋盘可画：#1604 起库为空就是没配，先去上面把档位建出来 */
  const noTiers = prefixCount === 0 || suffixLabels.length === 0;
  /** 候选池（#749）：清单条目 → 可视化选项，格子里点开选择器用 */
  const options = useMemo(() => appearanceOptions(config.kind, items ?? []), [config.kind, items]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, metaRow] = await Promise.all([
        config.kind === "border" ? equipmentBorderApi.get() : equipmentBackgroundApi.get(),
        equipmentMetaApi.get(),
      ]);
      setMeta(metaRow);
      setItems(data.items ?? []);
      setBoard(toBoard(data.assignments ?? [], metaRow.prefixLabels.length, metaRow.suffixLabels.length));
      setCustoms(data.customs ?? []);
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [config.kind]);

  useEffect(() => {
    void load();
  }, [load, metaVersion]);

  const setCell = (combo: number, key: string) => {
    setBoard((current) => {
      if (!current) return current;
      const rows = current.slice();
      rows[combo] = key;
      return rows;
    });
  };

  /**
   * 逐格体检：只查**填了的**格子引用在不在清单里（#1621）
   *
   * 空格是合法的配置状态（这个组合不显示）；引用不存在的 key 会在客户端被安静跳过，
   * 得在这里点名。服务端也会拒，先在这里把按钮拦住。
   */
  const invalid = (() => {
    if (noTiers) return null;
    if (!board || !items) return null;
    const known = new Set(items.map((item) => item.key));
    for (const [combo, key] of board.entries()) {
      if (!key.trim()) continue;
      const where = `第 ${Math.floor(combo / prefixCount) + 1} 行第 ${(combo % prefixCount) + 1} 列`;
      if (!known.has(key.trim())) return `棋盘${where}引用的「${key}」不在${config.noun}清单里 —— 先去「${config.listPage}」页添加，或清掉这一格。`;
    }
    return null;
  })();

  const save = async () => {
    if (!board || !items || !customs || !meta || invalid) return;
    setSaving(true);
    try {
      const payload = {
        // 棋盘只是引用：不带 effect（效果归清单，服务端保存时按清单传播）。
        // #1621 起是稀疏表：空格子不提交 —— 没配的组合客户端查不到映射，自然不会显示。
        assignments: board
          .map((key, combo) => ({ prefix: combo % prefixCount, suffix: Math.floor(combo / prefixCount), key: key.trim() }))
          .filter((row) => row.key),
        customs,
        items,
      };
      const data = config.kind === "border" ? await equipmentBorderApi.update(payload) : await equipmentBackgroundApi.update(payload);
      setItems(data.items ?? []);
      setBoard(toBoard(data.assignments ?? [], meta.prefixLabels.length, meta.suffixLabels.length));
      setCustoms(data.customs ?? []);
      toastSuccess(config.savedToast);
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title={config.title}
      description={`哪个前后缀品质用哪个${config.noun}。点格子挑 —— 预览会动，名字是清单里起的别名、底下一行是真实 key（搜索 key / 别名 / 分组都能找到）。清单与显示效果在「${config.listPage}」页管理；**格子可以不填**：留空（或点开选择器「清除」）表示这个品质不显示${config.noun}，不影响其它格保存。`}
      actions={
        loading ? (
          <Spinner />
        ) : canWrite ? (
          <Button disabled={noTiers || !board || saving || invalid !== null} loading={saving} onClick={() => void save()}>
            保存全部
          </Button>
        ) : null
      }
    >
      {loading || !board || !items ? (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      ) : noTiers ? (
        <p className="text-xs text-ink-4">
          还没有前后缀档位 —— 先在上面「前后缀档位」里点「添加第一档」并保存，棋盘会按档数长出来。
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {invalid ? <p className="text-xs text-warn">{invalid}</p> : null}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-1">
              <thead>
                <tr>
                  <th className="w-16 text-xs font-normal text-ink-5">后缀 \ 前缀</th>
                  {prefixLabels.map((prefix) => (
                    <th key={prefix} className="text-xs font-normal text-ink-4">
                      {prefix}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {suffixLabels.map((suffix, s) => (
                  <tr key={suffix}>
                    <td className="text-xs text-ink-4">{suffix}</td>
                    {prefixLabels.map((_, p) => {
                      const combo = s * prefixCount + p;
                      return (
                        <td key={combo} className="align-top">
                          <AppearanceCell
                            value={board[combo] ?? ""}
                            options={options}
                            atlasOf={config.atlasOf}
                            noun={config.noun}
                            listPage={config.listPage}
                            disabled={!canWrite}
                            alt={`${suffix}·${prefixLabels[p]}`}
                            onPick={(key) => setCell(combo, key)}
                            onClear={() => setCell(combo, "")}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}

//#endregion

/**
 * 棋盘里的一格（#749）：预览 + 点名，点开就是可视化选择器
 *
 * 以前这里是「44px 静态首帧 + 一个 84 项的 key 下拉框」—— 挑边框变成了认编号。现在：
 * - **帧动画**预览（光效 / 流动感看首帧判断不了），下面一行别名、一行 key；
 * - 点整格开 `EntityPicker`（搜索 + 分组 chips + 大图标，与其他页面同一套选择器）；
 * - 没选时是虚线框 + 「点这里挑」，一眼能看出「这一格还空着」—— **空着是合法的**（#1621）：
 *   表示这个组合不显示边框 / 背景，不再拦保存；选择器底栏有「清除」可以把已选的撤掉。
 *
 * key 不在清单里（清单页把那条素材删了）时照实显示那个 key 并标黄 ——
 * 这时格子看着有值、客户端却会安静跳过，得让运营看见「该重挑」而不是装作没事。
 */
function AppearanceCell({
  value,
  options,
  atlasOf,
  noun,
  listPage,
  disabled,
  alt,
  onPick,
  onClear,
}: {
  value: string;
  options: EntityOption[];
  atlasOf: (key: string) => string;
  noun: string;
  /** 清单所在页的名字（选择器里的引导语用） */
  listPage: string;
  disabled: boolean;
  alt: string;
  onPick: (key: string) => void;
  /** 清空这一格（#1621）：留空 = 这个组合不显示 */
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const option = options.find((row) => row.id === value);
  const unknown = Boolean(value) && !option;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={value ? `${option?.label ?? value}（${value}）—— 点击换一个${noun}，或在里面清除` : `点击挑一个${noun}（不挑也可以：这个组合不显示${noun}）`}
        onClick={() => setOpen(true)}
        className={`flex w-full flex-col items-center gap-1 rounded border p-1.5 transition disabled:cursor-not-allowed disabled:opacity-60 ${
          unknown
            ? "border-warn/30 bg-warn/5 hover:border-warn/50"
            : value
              ? "border-line/80 hover:border-gold/70 hover:bg-surface-4/40"
              : "border-dashed border-line-strong bg-surface-2/30 hover:border-line-strong"
        }`}
      >
        {value ? (
          <FrameAnimation atlas={atlasOf(value)} size={56} alt={alt} zoomable={false} />
        ) : (
          <span
            aria-hidden="true"
            className="rounded border border-dashed border-line bg-surface-0/40"
            style={{ width: 56, height: 56 }}
          />
        )}
        <span className={`w-full truncate text-center text-[11px] ${value ? "text-ink-1" : "text-ink-5"}`}>
          {option?.label ?? (value || `点这里挑${noun}`)}
        </span>
        <span
          className={`w-full truncate text-center font-mono text-[10px] ${unknown ? "text-warn-hi/90" : "text-ink-5"}`}
        >
          {unknown ? "清单里没有" : value || "未选 · 不显示"}
        </span>
      </button>
      {open ? (
        <EntityPicker
          open
          title={`选择${noun}`}
          hint={`点一项即选中；底栏「清除」= 这一格不显示${noun}（这个品质不配${noun}是合法的）。列表里的名字是清单条目上的「别名」，key 是客户端真正要的编号；清单与显示效果都在「${listPage}」页管理。`}
          options={options}
          current={value}
          imageSize={56}
          emptyHint={`清单里还没有${noun} —— 先去「${listPage}」页点「新增${noun}」加一条。`}
          onSelect={onPick}
          onClear={onClear}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

export function EquipmentTiersPage() {
  /** 档位保存后棋盘行列会变：版本号 +1 触发两块棋盘按新档数重拉 */
  const [metaVersion, setMetaVersion] = useState(0);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="前后缀管理"
        description="装备品质的两根轴（前缀档 × 后缀档）与它们到边框 / 背景的关联，都在这一页。改档位只动「定义」，装备变体要回「装备配置」页重建；关联棋盘只是引用 —— 边框 / 背景的清单与显示效果在「装备边框」「装备详情背景」两页管理。"
      />
      <TiersCard onChanged={() => setMetaVersion((v) => v + 1)} />
      <AssociationBoard config={BOARD_CONFIGS.border} metaVersion={metaVersion} />
      <AssociationBoard config={BOARD_CONFIGS.background} metaVersion={metaVersion} />
    </div>
  );
}
