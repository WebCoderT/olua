import { useCallback, useEffect, useMemo, useState } from "react";
import { equipmentBackgroundApi, equipmentBorderApi, formatTime, PERMISSION } from "../api";
import type { AppearanceAssignment, AppearanceEffect, AppearanceItem, AppearanceResourceScan, CustomAppearance } from "../api";
import { FrameAnimation } from "../components/FrameAnimation";
import { EntityPickButton } from "../components/entity/EntityPickButton";
import { appearanceOptions } from "../components/entity/catalog";
import { AppearanceEffectWorkbench, DEFAULT_EFFECT, describeEffect, isDefaultEffect } from "../components/AppearanceEffectWorkbench";
import type { AppearanceEffectValue } from "../components/AppearanceEffectWorkbench";
import { Modal } from "../components/Modal";
import { Badge, Button, Card, Field, Input, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { PageHeader } from "../components/PageHeader";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";

/**
 * 装备边框页 / 装备详情背景页（#714 起是「实体清单」页）
 *
 * 两页共用这一套编辑器，只有配置不同（素材目录、key 格式、效果基准框）。
 * **清单本体在这里**：游戏里有哪些边框 / 背景（key + 显示效果），增删改查都做在
 * 清单卡片格里；「前后缀管理」页的关联棋盘与下方的特殊装备绑定都只是**引用**清单里的
 * key，属性（显示效果）改在清单里、保存时由服务端传播进引用处。
 *
 * 保存仍是**整边替换**（items + assignments + customs 一起提交）：assignments
 * 原样透传（棋盘归「前后缀管理」页），customs 在本页编辑。
 *
 * ## 新增（#1590 / #1609）
 * 老「添加一项」是把一个空行**追加到清单末尾**，而清单分页每页 20 条 —— 72 条边框时新行
 * 落在第 4 页，用户停在第 1 页看不到任何变化（只有顶部冒一句「第 73 条没有填 key」），
 * 而且 key 就是素材文件名，手填必错。现在改成弹窗：扫盘结果里只列**清单里还没有**的 key，
 * 选中即预览；确认后**直接写库**（#1609 对齐怪物「创建怪物」：不用再点「保存全部」），
 * 并插到清单最前、清掉过滤词、回第 1 页并高亮 —— 立刻看得见。
 * 清单上限 100 条（与服务端 `itemMax` 同口径）。
 *
 * ## 每条的预览与效果
 * 每条一张卡片，带 `FrameAnimation` 帧动画预览（#732：素材本体经 /game-resources 同源直读，服务端不用
 * 存图；循环播放、点击放大播大图 —— 首帧看不出来动效，边框光效 / 背景动画要动起来才能挑）；
 * 「调效果」按钮打开显示效果工作台（AppearanceEffectWorkbench）：以素材第一帧为基准，
 * 拖拽调偏移、滑杆调缩放 —— 与「装备对齐」工作台同一套交互取向。
 * effect 缺省 = 客户端默认适配（边框 contain 缩进 48×48 图标槽，与 GoodSlot 的图标同尺寸；
 * 背景宽度贴面板、高度按帧原始比例自适应、顶边贴面板顶）。
 *
 * ## 卡片格 / 过滤 / 分页（#718 / #1619）
 * 边框 / 背景是**动画素材**，40px 的表格行判断不了光效 —— 每条改成一张卡片：大预览 + key +
 * 显示效果 + 引用数。key 只展示不手改：它就是素材文件名，新增只能从扫盘列表里挑（#1590）。
 * 过滤按 key，客户端分页每页 20 条。
 *
 * #1619 起不再有别名 / 分组：两条纯管理端标签实际没人用，却占了表格两列、新增弹窗两个字段，
 * 服务端 DTO 里还养着一份只为它们服务的校验。老库 JSON 里残留的 `name` / `group` 读时忽略，
 * 该边下次保存整列重写后自然消失（不做数据迁移）。
 *
 * ## 没有「从文件夹同步」（#1605）
 * 老版本有一条「以资源文件夹为准整批增删清单」的捷径（#716），它允许删掉仍被引用
 * 的条目、也绕过「被引用不可删」的校验，实际用起来比手点「新增」更难预期。已删除：
 * 素材只能从「新增」一条条加，清单就是唯一的实体来源。
 */

/** 单边页面配置（两页唯一的差异点） */
interface KindConfig {
  /** 页面与卡片标题 */
  title: string;
  /** 页头描述 */
  description: (updatedAt: number | null) => React.ReactNode;
  /** 素材类型 */
  kind: "border" | "background";
  /** 实体的名字（「边框」/「背景」，拼提示用） */
  noun: string;
  /** key 输入框的示例与提示 */
  keyExample: string;
  keyHint: string;
  /** key 格式（与服务端 appearanceKeyProblem 同口径，前置拦按钮） */
  keyPattern: RegExp;
  /** 首帧预览路径 */
  atlasOf: (key: string) => string;
  /** 效果基准框（游戏像素）：边框 = 48×48 图标槽（客户端 good_icon 尺寸）；背景 = 详情弹窗面板 240×200 */
  effectBox: { width: number; height: number };
  /** 工作台适配口径：contain（边框）/ width-top（背景，宽度贴框、顶边对齐） */
  effectFit: "contain" | "width-top";
  /** 参考内框（只画不做基准）：边框的基准框已是图标槽，不需要第二条内框 */
  effectInnerBox: { width: number; height: number } | null;
  /** 工作台画布放大倍数 */
  effectZoom: number;
  /** 卡片格里的帧动画预览边长（边框按 48×48 图标槽放大、背景 240×200，给到能看清光效的尺寸） */
  cardPreview: number;
  /** 效果工作台顶部的一句话说明 */
  effectHint: string;
  /** 保存成功的 toast 文案 */
  savedToast: string;
}

const BORDER_CONFIG: KindConfig = {
  title: "装备边框",
  description: (updatedAt) => (
    <>
      背包格子与身上装备槽的物品图标上那圈品质光效框。这里是**边框清单本体**：新增 / 删除边框、调显示效果都在卡片格里；
      哪个前后缀品质用哪个在「前后缀管理」页的棋盘里引用，特殊装备的单独绑定在本页下方。
      新素材点「新增边框」从素材文件夹里挑（只列清单里还没有的 key，确认即写库）。
      {updatedAt ? <span className="ml-1 text-ink-5">上次修改：{formatTime(updatedAt)}</span> : null}
    </>
  ),
  kind: "border",
  noun: "边框",
  keyExample: "border-30135",
  keyHint: "resources/effect/border 下的图集名，如 border-30135（border-<编号>.plist + 同名 png；长什么样见客户端 tools/border-preview.png 编号索引图）",
  keyPattern: /^border-\d+$/,
  atlasOf: (key) => `effect/border/${key}`,
  effectBox: { width: 48, height: 48 },
  effectFit: "contain",
  effectInnerBox: null,
  effectZoom: 3,
  cardPreview: 96,
  effectHint:
    "虚线框 = 客户端 48×48 物品图标槽；画布按 ×3 放大画（页面 144px），拖动 1 游戏像素 = 页面 3px。第一帧按 contain 缩进这个框后居中 —— 拖动改偏移、滑杆改倍率（y 向上）。",
  savedToast: "装备边框已保存（玩家退回选角再进图即生效）",
};

const BACKGROUND_CONFIG: KindConfig = {
  title: "装备详情背景",
  description: (updatedAt) => (
    <>
      物品详情弹窗的品质背景动画。这里是**背景清单本体**：新增 / 删除背景、调显示效果都在卡片格里；
      哪个前后缀品质用哪个在「前后缀管理」页的棋盘里引用，特殊装备的单独绑定在本页下方。
      新素材点「新增背景」从素材文件夹里挑（只列清单里还没有的 key，确认即写库）。
      {updatedAt ? <span className="ml-1 text-ink-5">上次修改：{formatTime(updatedAt)}</span> : null}
    </>
  ),
  kind: "background",
  noun: "背景",
  keyExample: "bg-16000",
  keyHint: "resources/effect/background 下的图集名，如 bg-16000（bg-<编号>.plist + 同名 png）",
  keyPattern: /^bg-\d+$/,
  atlasOf: (key) => `effect/background/${key}`,
  effectBox: { width: 240, height: 200 },
  effectFit: "width-top",
  effectInnerBox: null,
  effectZoom: 1.5,
  cardPreview: 112,
  effectHint:
    "虚线框 = 详情弹窗面板（240×200，实际高度随内容自适应）。背景宽度贴面板、高度按帧原始比例自适应、顶边贴面板顶 —— 拖动改偏移（y 向上）、滑杆改倍率（>1 会超出面板宽）。",
  savedToast: "装备详情背景已保存（玩家退回选角再进图即生效）",
};

/** 清单每页条数（#718 客户端分页：20 条一屏，翻页比滚动省眼） */
const PAGE_SIZE = 20;

/** 清单上限（与服务端 `EQUIPMENT_APPEARANCE_LIMITS.itemMax` 同口径；护栏不是玩法） */
const ITEM_MAX = 100;

export function EquipmentBordersPage() {
  return <EquipmentAppearanceKindPage config={BORDER_CONFIG} />;
}

export function EquipmentBackgroundPage() {
  return <EquipmentAppearanceKindPage config={BACKGROUND_CONFIG} />;
}

function EquipmentAppearanceKindPage({ config }: { config: KindConfig }) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  /** 清单本体（#714）：key + 显示效果，增删改查都做在这里 */
  const [items, setItems] = useState<AppearanceItem[] | null>(null);
  /** 棋盘原样透传（棋盘归「前后缀管理」页，本页不动它） */
  const [assignments, setAssignments] = useState<AppearanceAssignment[] | null>(null);
  /** 特殊装备绑定（特殊装备 → 清单里的 key，优先于棋盘） */
  const [customs, setCustoms] = useState<CustomAppearance[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** 正在调显示效果的清单条目下标（null = 工作台关着） */
  const [effectIndex, setEffectIndex] = useState<number | null>(null);
  /** 清单的过滤词（#716：84 条边框不滤一眼扫不完；按 key 匹配） */
  const [query, setQuery] = useState("");
  /** 分页（#718；客户端分页，0 起） */
  const [page, setPage] = useState(0);
  /** 新增弹窗（#1590）：从磁盘素材里挑一条加进清单，不再手填 key */
  const [addOpen, setAddOpen] = useState(false);
  /** 新增弹窗的扫盘结果（只留清单里还没有的 key） */
  const [addScan, setAddScan] = useState<AppearanceResourceScan | null>(null);
  const [addLoading, setAddLoading] = useState(false);
  /** 提交中（#1609：新增会直接写库，按钮要挡住连点） */
  const [adding, setAdding] = useState(false);
  /** 新增被拦下来的原因（弹窗内就近显示，别让人去猜按钮为什么没反应） */
  const [addError, setAddError] = useState<string | null>(null);
  const [addKey, setAddKey] = useState("");
  /** 刚加进清单的 key：卡片上高亮一下，让人确认「确实加上了」 */
  const [justAdded, setJustAdded] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = config.kind === "border" ? await equipmentBorderApi.get() : await equipmentBackgroundApi.get();
      setUpdatedAt(data.updatedAt);
      setItems(data.items ?? []);
      setAssignments(data.assignments ?? []);
      setCustoms(data.customs ?? []);
      setJustAdded(null); // 服务端数据回来了，「刚加入」的高亮没意义了
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [config.kind]);

  useEffect(() => {
    void load();
  }, [load]);

  const setItem = (index: number, next: Partial<AppearanceItem>) => {
    setItems((current) => (current ? current.map((row, i) => (i === index ? { ...row, ...next } : row)) : current));
  };
  const removeItem = (index: number) => setItems((current) => (current ? current.filter((_, i) => i !== index) : current));

  const setCustom = (index: number, next: Partial<CustomAppearance>) => {
    setCustoms((current) => (current ? current.map((row, i) => (i === index ? { ...row, ...next } : row)) : current));
  };
  const appendCustom = () => setCustoms((current) => (current ? [...current, { equipment: "", key: "" }] : current));
  const removeCustom = (index: number) => setCustoms((current) => (current ? current.filter((_, i) => i !== index) : current));

  /** 某个 key 被引用了几次（棋盘 + 特殊装备绑定；>0 时禁止删除该条目） */
  const referenceCount = (key: string): number => {
    const inBoard = (assignments ?? []).filter((row) => row.key === key).length;
    const inCustoms = (customs ?? []).filter((row) => row.key === key).length;
    return inBoard + inCustoms;
  };

  /** 过滤后的清单（带着原下标，编辑写回时好定位）：过滤词匹配 key */
  const filteredItems = useMemo(() => {
    const word = query.trim().toLowerCase();
    return (items ?? [])
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => (word ? row.key.toLowerCase().includes(word) : true));
  }, [items, query]);

  /** 当前页的条目（客户端分页；过滤词变化时由下面的 effect 拉回第一页） */
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedItems = filteredItems.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [query]);

  /** 效果工作台的读写口：把 value 写回正在编辑的那条清单条目 */
  const effectValue = (() => {
    if (effectIndex === null) return DEFAULT_EFFECT;
    return (items?.[effectIndex]?.effect as AppearanceEffectValue | undefined) ?? DEFAULT_EFFECT;
  })();
  const setEffectValue = (value: AppearanceEffectValue) => {
    if (effectIndex === null) return;
    setItem(effectIndex, { effect: isDefaultEffect(value) ? undefined : (value as AppearanceEffect) });
  };

  /** 逐项体检：清单 key 格式 / 唯一、绑定装备唯一且引用存在 —— 服务端也会拒，先在这里拦按钮 */
  const invalid = useMemo(() => describeInvalid(items, customs, config), [items, customs, config]);

  /** 特殊装备绑定那一列的候选池（#749）：与前后缀棋盘同一套可视化选项 */
  const appearanceChoices = useMemo(() => appearanceOptions(config.kind, items ?? []), [config.kind, items]);

  /**
   * 整边替换的 PATCH 体：清单 + 棋盘（原样透传）+ 绑定一起提交
   *
   * 「保存全部」与「新增即落库」（#1609）共用这一份口径 —— 两处各拼一遍迟早漂。
   */
  const buildPayload = (rows: AppearanceItem[]) => ({
    items: rows.map(toPayloadItem),
    assignments: assignments ?? [],
    customs: (customs ?? []).map((row) => ({ equipment: row.equipment.trim(), key: row.key.trim() })),
  });

  const save = async () => {
    if (!items || !customs || !assignments || invalid) return;
    setSaving(true);
    try {
      const data = config.kind === "border" ? await equipmentBorderApi.update(buildPayload(items)) : await equipmentBackgroundApi.update(buildPayload(items));
      setUpdatedAt(data.updatedAt);
      setItems(data.items ?? []);
      setAssignments(data.assignments ?? []);
      setCustoms(data.customs ?? []);
      setJustAdded(null);
      toastSuccess(config.savedToast);
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  const effectEntry = effectIndex !== null ? (items?.[effectIndex] ?? null) : null;

  /** 清单是否已满（服务端上限 100） */
  const listFull = (items?.length ?? 0) >= ITEM_MAX;

  /**
   * 打开新增弹窗（#1590）：扫盘拿素材清单，只留**清单里还没有**的 key。
   *
   * 为什么不用「点一下追加一行手填 key」：清单 70+ 条分 4 页，追加在末尾根本看不见；
   * 而且 key 就是素材文件名，手填必然打错。与怪物新建（#1522）同一个取向：从磁盘清单里挑。
   */
  const openAdd = async () => {
    setAddOpen(true);
    setAddScan(null);
    setAddLoading(true);
    setAddError(null);
    setAddKey("");
    try {
      const data = config.kind === "border" ? await equipmentBorderApi.scanResources() : await equipmentBackgroundApi.scanResources();
      // 服务端只回磁盘上的 key 清单，「清单里还没有的」在这里算 ——
      // 本地刚删掉还没保存的条目也要能重新加回来（所以不能拿服务端已存清单去比）。
      const existing = new Set((items ?? []).map((row) => row.key.trim()));
      const available = data.keys.filter((key) => !existing.has(key));
      setAddScan({ dir: data.dir, keys: available });
      setAddKey(available[0] ?? "");
    } catch {
      setAddOpen(false); // 目录读不到等错误已由请求层提示，弹窗收起
    } finally {
      setAddLoading(false);
    }
  };

  /**
   * 确认新增：**直接写库**（#1609，对齐怪物「创建怪物」）
   *
   * 老版本只把条目插进本地草稿，还要再点「保存全部」才 PATCH —— 漏点一次就白加，
   * toast 也只能含糊地说「点保存全部后生效」。现在合成一次整边替换：新增那条 +
   * 当前清单 + 原样棋盘 / 绑定，成功才关弹窗。
   *
   * 预检拿**含新增条**的清单算：新增的 key 恰好补上特殊装备里的悬空引用时不该被拦。
   * 其余非法行（key 空 / 格式错 / 重名）在这里点名，不落库。
   */
  const confirmAdd = async () => {
    const key = addKey.trim();
    if (!key || !items || !customs || !assignments || adding) return;
    const nextItems: AppearanceItem[] = [{ key }, ...items];
    const blocked = describeInvalid(nextItems, customs, config);
    if (blocked) {
      setAddError(`先修好清单里的问题再新增：${blocked}`);
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      const data =
        config.kind === "border"
          ? await equipmentBorderApi.update(buildPayload(nextItems))
          : await equipmentBackgroundApi.update(buildPayload(nextItems));
      setUpdatedAt(data.updatedAt);
      setItems(data.items ?? []);
      setAssignments(data.assignments ?? []);
      setCustoms(data.customs ?? []);
      setQuery("");
      setPage(0);
      setJustAdded(key);
      setAddOpen(false);
      toastSuccess(`${config.noun}「${key}」已新增并保存 —— 去「前后缀管理」的棋盘或下方特殊装备绑定里引用它，玩家退回选角再进图生效`);
    } catch {
      /* 错误已由请求层统一提示；弹窗保持打开，改完能直接重试 */
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={config.title} description={config.description(updatedAt)} />

      {items ? (
        <Card
          title={`${config.noun}清单（${items.length} 条）`}
          description={`游戏里能用的${config.noun}都在这里：key 指向客户端资源包里的素材（key 即路径 = effect/${config.kind === "border" ? "border" : "background"}/<key>，配了包里没有的编号时客户端这一条不显示、make audit 会点名），显示效果是这条素材的属性 —— 改这里，所有引用它的品质 / 特殊装备跟着变。key 就是素材文件名，只展示不手改：新增走「新增${config.noun}」从扫盘结果里挑，确认即写库；被引用的条目不能删（先在引用处换别的${config.noun}，或先在下方绑定区 / 「前后缀管理」页改掉引用）。`}
          actions={
            loading ? (
              <Spinner />
            ) : canWrite ? (
              <>
                <Input
                  placeholder="按 key 过滤…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="w-44"
                />
                <Button
                  variant="ghost"
                  disabled={listFull}
                  title={listFull ? `清单最多 ${ITEM_MAX} 条（与怪物配置同口径：素材是有限的，先删掉不用的）` : `从素材文件夹里挑一条，确认即写库（不用再点「保存全部」）`}
                  onClick={() => void openAdd()}
                >
                  新增{config.noun}
                </Button>
                <Button disabled={saving || invalid !== null} loading={saving} onClick={() => void save()}>
                  保存全部
                </Button>
              </>
            ) : null
          }
        >
          {invalid ? <p className="text-xs text-warn">{invalid}</p> : null}
          {items.length === 0 ? (
            <p className="text-sm text-ink-4">清单空着 —— 点「新增{config.noun}」从素材文件夹里挑一条（确认即写库）。</p>
          ) : filteredItems.length === 0 ? (
            <p className="text-sm text-ink-4">没有匹配「{query.trim()}」的条目。</p>
          ) : (
            <>
              {/* 卡片格（#1619）：边框 / 背景是动画素材，预览要大才判断得了光效；每条一张卡，
                  key 只展示（它就是素材文件名，新增只能从扫盘列表里挑） */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {pagedItems.map(({ row, index }) => {
                  const refs = referenceCount(row.key.trim());
                  const effectText = row.effect ? describeEffect(row.effect as AppearanceEffectValue) : "默认适配";
                  const added = row.key.trim() === justAdded;
                  return (
                    <article
                      key={index}
                      className={`flex flex-col gap-2 rounded-lg border p-2.5 transition ${
                        added ? "border-gold/70 bg-gold-veil" : "border-line bg-surface-2/40 hover:border-line-strong"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-2" title={row.key}>
                          {row.key}
                        </span>
                        {refs > 0 ? <Badge tone="gold">引用 {refs}</Badge> : <Badge tone="muted">未引用</Badge>}
                      </div>

                      <div className="flex items-center justify-center rounded border border-line/60 bg-surface-0/50 py-2">
                        <FrameAnimation atlas={row.key ? config.atlasOf(row.key) : ""} size={config.cardPreview} alt={row.key} />
                      </div>

                      <p className="truncate text-[11px] text-ink-5" title={`显示效果：${effectText}`}>
                        显示效果：{effectText}
                      </p>

                      {canWrite ? (
                        <div className="mt-auto flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            className="flex-1 px-2 py-1 text-xs"
                            title="拖拽调偏移、滑杆调缩放（改完回页面再「保存全部」）"
                            onClick={() => setEffectIndex(index)}
                          >
                            调效果
                          </Button>
                          <Button
                            variant="ghost"
                            className="px-2 py-1 text-xs"
                            disabled={refs > 0}
                            title={refs > 0 ? `被引用 ${refs} 次，先在引用处换别的${config.noun}` : "从清单里删掉这条（保存后生效）"}
                            onClick={() => removeItem(index)}
                          >
                            删除
                          </Button>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
              {pageCount > 1 ? (
                <div className="flex items-center justify-end gap-2 pt-1 text-xs text-ink-4">
                  <span>
                    共 {filteredItems.length} 条 · 第 {safePage + 1} / {pageCount} 页
                  </span>
                  <Button variant="ghost" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)}>
                    上一页
                  </Button>
                  <Button variant="ghost" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                    下一页
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </Card>
      ) : null}

      {customs ? (
        <Card
          title={`特殊装备绑定（${customs.length} 条）`}
          description={`优先于前后缀棋盘。装备填 id（如 weapon_20）即指向这件装备；当前掉落只出最基础的前后缀，以后强化改档位后可按需细分。${config.noun}点按钮可视化挑（列表是会动的预览 + key）—— 显示效果在清单那张卡片上调。`}
          actions={
            canWrite ? (
              <Button variant="ghost" onClick={appendCustom}>
                添加一条
              </Button>
            ) : null
          }
        >
          {customs.length === 0 ? (
            <p className="text-sm text-ink-4">还没有特殊装备绑定（所有装备走「前后缀管理」页的棋盘）。</p>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead className={theadClass}>
                  <tr>
                    <th className={thClass}>装备标识</th>
                    <th className={thClass}>{config.noun}</th>
                    <th className={thClass}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {customs.map((row, index) => (
                    <tr key={index}>
                      <td className={tdClass}>
                        <Input value={row.equipment} disabled={!canWrite} className="w-56 font-mono" onChange={(event) => setCustom(index, { equipment: event.target.value })} />
                      </td>
                      <td className={tdClass}>
                        {/* 定宽包裹：表格是 auto 宽度，`truncate` 需要外面给一个约束，否则长 key 会把列撑开 */}
                        <div className="w-60">
                          <EntityPickButton
                            value={row.key}
                            options={appearanceChoices}
                            onChange={(key) => setCustom(index, { key })}
                            disabled={!canWrite}
                            pickerTitle={`选择${config.noun}`}
                            placeholder={`点这里挑${config.noun}`}
                            hint="点一项即选中；列表里是素材 key（客户端真正要的编号）。清单与显示效果在本页上方的卡片格里管。"
                            emptyHint={`清单里还没有${config.noun} —— 先在上方点「新增${config.noun}」加一条。`}
                          />
                        </div>
                      </td>
                      <td className={tdClass}>
                        {canWrite ? (
                          <Button variant="ghost" onClick={() => removeCustom(index)}>
                            删除
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      <Modal
        open={effectIndex !== null}
        title={effectEntry ? `显示效果 · ${effectEntry.key || "（未填 key）"}` : "显示效果"}
        size="lg"
        onClose={() => setEffectIndex(null)}
        footer={
          <Button onClick={() => setEffectIndex(null)} disabled={!canWrite}>
            完成
          </Button>
        }
      >
        {effectEntry ? (
          <AppearanceEffectWorkbench
            atlas={effectEntry.key ? config.atlasOf(effectEntry.key) : ""}
            box={config.effectBox}
            fit={config.effectFit}
            innerBox={config.effectInnerBox}
            value={effectValue}
            onChange={setEffectValue}
            zoom={config.effectZoom}
            hint={`${config.effectHint}（改动实时生效，点「完成」回页面再「保存全部」才会提交；保存后所有引用这条${config.noun}的品质一起变）`}
          />
        ) : null}
      </Modal>

      {/* 新增（#1590）：从磁盘素材里挑一条 —— 只列清单里还没有的 key，选中即预览；确认即写库（#1609） */}
      <Modal
        open={addOpen}
        title={`新增${config.noun}`}
        hint={`素材来自 ${addScan?.dir ?? "资源文件夹"}（服务端扫盘），只列清单里还没有的 key。点「新增并保存」直接写库（与怪物新建一致，不用再点「保存全部」；卡片格里其它未保存的改动会一并提交）；玩家退回选角再进图生效，还要在棋盘 / 特殊装备绑定里引用它才会显示。`}
        size="md"
        onClose={() => {
          if (!adding) setAddOpen(false); // 提交中不让关，避免「到底存没存」说不清
        }}
        footer={
          <>
            <Button variant="outline" disabled={adding} onClick={() => setAddOpen(false)}>
              取消
            </Button>
            <Button disabled={addLoading || !addKey || adding} loading={adding} onClick={() => void confirmAdd()}>
              新增并保存
            </Button>
          </>
        }
      >
        {addLoading || !addScan ? (
          <div className="flex items-center gap-2 py-6 text-sm text-ink-4">
            <Spinner /> 正在扫描素材文件夹…
          </div>
        ) : addScan.keys.length === 0 ? (
          <p className="text-sm text-ink-4">
            没有可新增的素材了 —— 素材文件夹里的{config.noun}都已在清单里（或者还没放进资源包）。
            新素材放进资源包（并让服务端扫得到）后再回这里。
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {addError ? (
              <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn-hi">{addError}</p>
            ) : null}
            <Field label={`素材（${addScan.keys.length} 个可选）`} hint={config.keyHint}>
              <Select
                value={addKey}
                onChange={(event) => {
                  setAddKey(event.target.value);
                  setAddError(null); // 换了素材就是新一轮，旧提示别黏着
                }}
              >
                {addScan.keys.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-center gap-3 rounded border border-line bg-surface-0/50 p-2">
              <FrameAnimation atlas={addKey ? config.atlasOf(addKey) : ""} size={56} alt={addKey} />
              <p className="text-xs leading-relaxed text-ink-4">
                选中即预览（循环播放）。显示效果先按默认适配，加进清单后在卡片上点「调效果」。
              </p>
            </div>
          </div>
        )}
      </Modal>

    </div>
  );
}

//#region 校验

/** 清单行 → PATCH 条目（效果是默认值时不下发） */
function toPayloadItem(row: AppearanceItem) {
  const effect = row.effect as AppearanceEffectValue | undefined;
  return {
    key: row.key.trim(),
    effect: isDefaultEffect(effect) ? undefined : effect,
  };
}

/** 返回第一条问题（null = 没问题）。服务端也会校验，这里只是让按钮先别让人白点 */
function describeInvalid(items: AppearanceItem[] | null, customs: CustomAppearance[] | null, config: KindConfig): string | null {
  if (!items || !customs) return null;
  const known = new Set<string>();
  for (const [index, row] of items.entries()) {
    const key = row.key.trim();
    if (!key) return `清单第 ${index + 1} 条没有填 key。`;
    if (!config.keyPattern.test(key)) return `清单第 ${index + 1} 条的 key「${row.key}」格式不对（应为 ${config.keyExample} 这样）。`;
    if (known.has(key)) return `清单第 ${index + 1} 条的 key「${key}」重复了。`;
    known.add(key);
  }
  const seen = new Set<string>();
  for (const [index, row] of customs.entries()) {
    if (!row.equipment.trim()) return `特殊装备第 ${index + 1} 条没有填装备标识。`;
    if (seen.has(row.equipment.trim())) return `特殊装备第 ${index + 1} 条的装备「${row.equipment}」重复了。`;
    seen.add(row.equipment.trim());
    if (!known.has(row.key.trim())) return `特殊装备第 ${index + 1} 条（${row.equipment.trim()}）引用的「${row.key.trim() || "（空）"}」不在清单里 —— 先在清单里添加，或改选别的。`;
  }
  return null;
}

//#endregion
