import { FilterBar } from "../components/FilterBar";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { dropApi, formatTime, MONSTER_TIER_LABELS, monsterIcon, monsterOut, monstersApi, PERMISSION, skillsApi } from "../api";
import type { AdminMonster, CreateMonster, DropTable, Monster, MonsterAttributes, MonsterResources, PageResult, Skill, UpdateMonster } from "../api";
import { AttributesGrid, crossedRangeKeys, RANGE_FIELDS, SCALAR_ROWS } from "../components/AttributesEditor";
import type { RangeKey } from "../components/AttributesEditor";
import { InlineNumber, InlineRange, InlineTier } from "../components/monster/MonsterInlineCells";
import { FrameAnimation } from "../components/FrameAnimation";
import { GameIcon } from "../components/GameImage";
import { MonsterAnimationDialog } from "../components/MonsterAnimationDialog";
import { Modal } from "../components/Modal";
import { Pagination } from "../components/Pagination";
import { Badge, Button, Card, EmptyState, Field, Input, Notice, Select, Spinner, tableClass, tdClass, thClass, theadClass } from "../components/ui";
import { MonsterDropDialog } from "../components/drop/MonsterDropDialog";
import { DROP_SOURCE_LABELS, DROP_SOURCE_TONE, dropSummaryText } from "../components/drop/DropEditors";
import { hasPermission } from "../store/session";
import { toastSuccess } from "../store/toast";
import { PageHeader } from "../components/PageHeader";
import { readOnlyHint } from "../components/form-bits";

/**
 * 定位中文名：与选择器分组共用一份（`api/gameData` 的 `MONSTER_TIER_LABELS`）
 *
 * 再声明成 `Record<string, string>` 是因为接口里的 `tier` 是 `string` ——
 * 直接拿种子那个强类型常量索引会 TS7053（键可能是任何字符串，得先收窄）。
 */
const TIER_LABELS: Record<string, string> = MONSTER_TIER_LABELS;
const TIER_OPTIONS = Object.entries(TIER_LABELS);

/** 8 向顺序与客户端 configs/animation.directions 一致（up → left_up） */
const DIRECTION_LABELS = ["上", "右上", "右", "右下", "下", "左下", "左", "左上"];
const EMPTY_POSITIONS = () => DIRECTION_LABELS.map(() => ({ x: "0", y: "0" }));

/**
 * 列表里逐项单列的八项属性（#2067）
 *
 * 原来一列「属性摘要」只报生命 / 物攻 / 物防 —— 法师的魔攻、道士的道攻、三项防御全看不见，
 * 想比「哪只怪道防厚」只能逐个点开编辑弹窗，而弹窗是整份替换的编辑态、一次只装一只，
 * 正是最不适合对比的形态。这里一项一列：横向扫一行是「这只怪有多肉多疼」，
 * 纵向扫一列是「这一项谁最高」。
 *
 * 标签**不另写一份字典**，六项区间直接遍历 `RANGE_FIELDS`、生命取 `SCALAR_ROWS` 的 short ——
 * 与编辑表单同源，改名时不会出现「表单叫道术攻击、列表叫道攻」这种漂移（#1733 的老坑）。
 * 顺序 = 表单顺序（生存 → 三攻 → 三防），纵向扫一列就是「同一项谁最高」。
 *
 * `kind` 决定这一格用哪种行内编辑（#2069）：`scalar` = 一个数字框，`range` = 上下限两个框。
 */
type AttrColumn =
  | { kind: "scalar"; key: "maxHp"; label: string; title: string }
  | { kind: "range"; key: RangeKey; label: string; title: string };

const MAX_HP_ROW = SCALAR_ROWS.find((row) => row.key === "maxHp");

const ATTR_COLUMNS: readonly AttrColumn[] = [
  {
    kind: "scalar",
    key: "maxHp",
    label: MAX_HP_ROW?.short ?? "生命",
    title: MAX_HP_ROW?.label ?? "生命上限",
  },
  ...RANGE_FIELDS.map((row) => ({ kind: "range" as const, key: row.key, label: row.label, title: row.full })),
];

/** 定位下拉的候选（键来自接口字典，顺序即 `MONSTER_TIER_LABELS` 的声明序） */
const TIER_KEYS = Object.keys(TIER_LABELS);

/**
 * 横向滚动时冻结首列（#2067）
 *
 * 拆完属性表格宽到一屏放不下，拖到「道防」时左侧已经没有「这是哪只怪」了。
 *
 * 为什么冻的是**一列**而不是「图 / key / 名称」三列：`sticky` 的 `left` 只能写死一个像素值，
 * 后面每一列的偏移都得等于前面所有列的**实际**宽度。而表格是 `w-full`（`table-auto`）——
 * 窗口一宽，浏览器就把多出来的宽度平摊给所有列，写死的 `left` 立刻和实际列宽错开：
 * 轻则冻结列之间露一条缝，重则后一列盖住前一列的字。所以把「图 + 名称 + key」并进首列，
 * 只有一个 `left: 0` —— 列被拉多宽都不会错位（这也是规范里「第一列放认得出的东西：
 * 图 / 名字 + id 小字」的写法）。
 */
const FROZEN_WIDTH = 220;

/**
 * 冻结列的不透明底（`sticky` 的前提，否则滚动时下面的内容会透上来）
 *
 * `group-hover` 让冻结列跟着整行一起提亮 —— 行悬停色是叠在卡片渐变上的半透明，
 * 不透明底的冻结列不自己跟一次，悬停时这一栏会「不亮」，看起来像没选中。
 */
const FROZEN_CELL = "sticky left-0 z-10 bg-surface-2 group-hover:bg-surface-3";

/**
 * 冻结区右缘的分界线
 *
 * `border-collapse` 表格里 sticky 单元格的 border 不渲染（浏览器不重绘那个边），
 * 只能用 inset 阴影画。写进 style 而不是 Tailwind 任意值：这条线依赖 `var(--color-line)`，
 * 任意值类里带 `var()` 的解析链没必要赌。
 */
const FROZEN_EDGE_STYLE = { boxShadow: "inset -1px 0 0 var(--color-line)" } as const;

/**
 * 可以覆盖播放速度的动作（#751）
 *
 * 与服务端 `MONSTER_ACTION_KEYS` / 客户端 `monsterActionSpecs` 逐字一致：怪物素材只有这五个
 * 动作有帧，其余动作键（attack_near 等角色专用攻击段，#1251 起怪物演出也不再读技能配置的动作键）
 * 怪物素材包没有帧、配了也回退待机 —— 所以界面只给这五个输入框。攻击手感就改「攻击」这一格。
 */
const ACTION_SPEED_KEYS: { key: string; label: string }[] = [
  { key: "stand", label: "待机" },
  { key: "walk", label: "行走" },
  // #1247 由 run 改名 attack：怪物没有奔跑，这段素材画面是攻击动作
  { key: "attack", label: "攻击" },
  { key: "injured", label: "受击" },
  { key: "die", label: "死亡" },
];

/** 动作速度覆盖的合法区间（与服务端 MONSTER_SPEED_RATE_MIN/MAX 同一口径） */
const SPEED_RATE_MIN = 0.1;
const SPEED_RATE_MAX = 10;

/** 新建怪物的六项初值：全 0 区间（0 ≤ 0 合法，填数后由 `crossedRangeKeys` 即时校验） */
const EMPTY_MONSTER_ATTRIBUTES: MonsterAttributes = {
  physicalAttack: { min: 0, max: 0 },
  magicAttack: { min: 0, max: 0 },
  taoistAttack: { min: 0, max: 0 },
  physicalDefense: { min: 0, max: 0 },
  magicDefense: { min: 0, max: 0 },
  taoistDefense: { min: 0, max: 0 },
};

/** 深拷一份属性（`AttributesGrid` 是受控组件但会原地改嵌套区间，初值不能共用同一个对象） */
function cloneAttributes(value: MonsterAttributes): MonsterAttributes {
  return {
    physicalAttack: { ...value.physicalAttack },
    magicAttack: { ...value.magicAttack },
    taoistAttack: { ...value.taoistAttack },
    physicalDefense: { ...value.physicalDefense },
    magicDefense: { ...value.magicDefense },
    taoistDefense: { ...value.taoistDefense },
  };
}

/**
 * 资源路径的最后一段（`monster/out/1` → `1`）
 *
 * 与服务端 `resourceTail` 同口径：库里的 `out` / `icon` 是完整相对路径，
 * 而下拉里只摆目录名 / 图标名。只为把初值填回下拉，不做任何存在性判断。
 */
function resourceTail(path: string): string {
  const tail = path.split("/").filter(Boolean).pop() ?? "";
  return tail.replace(/\.png$/i, "");
}

/**
 * 素材目录 / 图标两个下拉（#1542）
 *
 * 新建与编辑共用：清单来自 `GET /admin/monsters/resources`（打开弹窗时现扫）。
 * `icon` 传空串 = 「跟随目录同名」—— 换目录时图标自动跟着变，不用运营再去点一次；
 * 想另选就选具体一项（服务端会校验它真的在 `monster/icon/` 里）。
 */
function ResourcePickers({
  resources,
  resourcesError,
  dir,
  onDir,
  icon,
  onIcon,
}: {
  resources: MonsterResources | null;
  resourcesError: string | null;
  dir: string;
  onDir: (value: string) => void;
  icon: string;
  onIcon: (value: string) => void;
}) {
  if (resourcesError) {
    return (
      <Notice tone="warn" title="素材清单读取失败">
        {resourcesError} —— 确认部署侧把客户端资源挂进了服务端容器（`EQUIPMENT_APPEARANCE_RES_DIR`）。
      </Notice>
    );
  }
  if (resources === null) {
    return (
      <div className="flex items-center gap-2 text-xs text-ink-5">
        <Spinner /> 正在扫描 monster/ 目录…
      </div>
    );
  }
  // 当前选中的目录（可能还没选）—— 用来在保存之前就把「会量到什么」摆出来
  const picked = resources.outDirs.find((item) => item.dir === dir) ?? null;
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="外观素材目录（monster/out）" hint="目录名不必等于 key；尺寸是服务端从 stand 图集量出来的">
          <Select value={dir} onChange={(event) => onDir(event.target.value)}>
            <option value="">请选择</option>
            {resources.outDirs.map((item) => (
              <option key={item.dir} value={item.dir}>
                {item.dir}
                {item.geometry ? ` · ${item.geometry.width}×${item.geometry.height}` : `（${item.geometryNote || "量不出几何"}）`}
                {item.usedBy.length > 0 ? ` · 已被 ${item.usedBy.join(" / ")} 使用` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="图标（monster/icon）" hint="缺省跟随目录同名 png；找不到同名图标时在这里另选">
          <Select value={icon} onChange={(event) => onIcon(event.target.value)}>
            <option value="">跟随目录同名（{dir || "—"}）</option>
            {resources.icons.map((item) => (
              <option key={item.name} value={item.name}>
                {item.name}
                {item.usedBy.length > 0 ? ` · 已被 ${item.usedBy.join(" / ")} 使用` : ""}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {picked ? (
        picked.geometry ? (
          <p className="mt-2 rounded-lg border border-jade/40 bg-jade/10 px-3 py-2 text-xs text-jade-hi">
            这套素材量到身体 <b>{picked.geometry.width} × {picked.geometry.height}</b>（偏移{" "}
            {picked.geometry.offsetX}, {picked.geometry.offsetY}）—— 保存时自动写入，碰撞盒、点选与头顶血条都按它定位。
          </p>
        ) : (
          <p className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn-hi">
            这套素材量不出几何：{picked.geometryNote || "图集里没有基准帧"}。可以先保存（身体尺寸记 0），
            补上 <code className="mx-1">stand/stand.plist</code> 后回来点「重算几何」。
            <b>量出来之前这只怪在地图上点不中、血条贴在脚下。</b>
          </p>
        )
      ) : null}
      {resources.outDirs.length === 0 ? (
        <p className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn-hi">
          `monster/out/` 下一个目录都没有 —— 先把素材放进资源根的 monster/out/（线上是 compose 挂进来的
          game/resources），再回来建怪。
        </p>
      ) : null}
      {resources.root ? <p className="mt-2 text-[11px] text-ink-5">扫描目录：{resources.root}</p> : null}
    </>
  );
}

/** 弹窗里的一节（基础 / 行为 / 资源）：分隔线 + 标题 + 一句限定说明 */
function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-4 border-t border-line pt-4 first:mt-0 first:border-0 first:pt-0">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="text-xs font-semibold tracking-wide text-ink-2">{title}</span>
        {note ? <span className="text-xs text-ink-5">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * 怪物新建 / 编辑弹窗（#258 / #751 / #1522 / #1542）
 *
 * 一张怪的数据分两处，**编辑时都摆出来**：
 * - `monsters`（基础）：名称 / 定位 / 等级 / 生命上限 / 六项攻防 —— 属性**整份提交、整份替换**；
 * - `monster_presentation`（资源 + 行为）：主动攻击 / 检测范围 / 移动速度 / 动作速度覆盖 /
 *   **素材目录与图标**。
 *
 * **素材目录单独选**（#1542）：下拉数据来自 `GET /admin/monsters/resources`（打开弹窗时现扫
 * `monster/out/` 与 `monster/icon/`），**目录名与 key 无关** —— 素材是美术给的，key 是服务端续的号。
 * **几何跟着素材自动量**（#1556）：提交目录时服务端解析 `stand/stand.plist` 基准帧写四列，
 * 不用运营填、也不用额外跑生成器；素材返工后点「按当前素材重算几何」。
 *
 * **新建模式（#1522）**：key 由服务端续号分配，所以摆基础段 + **素材段**（目录必选，
 * 图标缺省跟随同名）；行为参数由服务端建行时给默认值，几何在选目录时就算好 —— 建完就是能用的怪。
 *
 * 生效时间三档写进 hint：基础数值即时、行为参数 ≤1 秒（AI 缓存 TTL）、画面表现要重进地图。
 * 校验分工：区间交叉 / 数值区间在这里做即时提示，权威在服务端（DTO 校验 + 40000 / 50019 / 50038）。
 */
function MonsterEditDialog({
  open,
  mode,
  initial,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  /** create = 新建（`initial` 为 null，只填基础段） */
  mode: "create" | "edit";
  initial: AdminMonster | null;
  onCancel: () => void;
  onSubmit: (value: UpdateMonster | CreateMonster) => Promise<boolean>;
}) {
  const [label, setLabel] = useState("");
  const [tier, setTier] = useState<string>("normal");
  const [level, setLevel] = useState("1");
  const [maxHp, setMaxHp] = useState("1");
  /** 训练假人：无限血 / 不还手 / 不位移 / 防御按 0 结算 / 无奖励（服务端规则） */
  const [trainingDummy, setTrainingDummy] = useState(false);
  const [attributes, setAttributes] = useState<MonsterAttributes | null>(null);
  const [aggressive, setAggressive] = useState(false);
  const [detectRange, setDetectRange] = useState("0");
  const [moveSpeed, setMoveSpeed] = useState("0");
  /** 动作键 → 输入框里的字符串（空串 = 不覆盖，用客户端默认） */
  const [speedRates, setSpeedRates] = useState<Record<string, string>>({});
  /** 表现参数（#2339）：根节点尺寸 / 动画缩放 / 8 向偏移 */
  const [selectWidth, setSelectWidth] = useState("0");
  const [selectHeight, setSelectHeight] = useState("0");
  const [scaleX, setScaleX] = useState("1");
  const [scaleY, setScaleY] = useState("1");
  const [positions, setPositions] = useState(EMPTY_POSITIONS);
  const [submitting, setSubmitting] = useState(false);
  /** 新建模式：只填基础段 + 素材目录，表现行由服务端按选中的目录建 */
  const creating = mode === "create";

  /** 素材清单（#1542）：打开弹窗时现扫 —— 部署侧刚放进去的目录也要能立刻选到 */
  const [resources, setResources] = useState<MonsterResources | null>(null);
  const [resourcesError, setResourcesError] = useState<string | null>(null);
  /** 选中的素材目录名 / 图标（"" = 图标跟随目录同名，换目录时自动跟着变） */
  const [resourceDir, setResourceDir] = useState("");
  const [iconChoice, setIconChoice] = useState("");
  /**
   * 弹窗里展示的几何（#1556）
   *
   * 初值 = 库里的值；「重算几何」成功后换成本次量到的新值。单独存一份是因为
   * `initial` 是打开弹窗那一刻的快照 —— 不存这份，重算完界面还显示旧数字。
   */
  const [geometryView, setGeometryView] = useState<{
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
  } | null>(null);
  const [recalcing, setRecalcing] = useState(false);
  const [recalcError, setRecalcError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLabel(initial?.label ?? "");
    setTier(initial?.tier ?? "normal");
    setLevel(initial ? String(initial.level) : "1");
    setMaxHp(initial ? String(initial.maxHp) : "1");
    setTrainingDummy(initial?.trainingDummy ?? false);
    setAttributes(initial?.attributes ? cloneAttributes(initial.attributes) : cloneAttributes(EMPTY_MONSTER_ATTRIBUTES));
    const presentation = initial?.presentation ?? null;
    setAggressive(presentation?.aggressive ?? false);
    setDetectRange(String(presentation?.detectRange ?? 0));
    setMoveSpeed(String(presentation?.moveSpeed ?? 0));
    const rates: Record<string, string> = {};
    for (const { key } of ACTION_SPEED_KEYS) {
      const value = presentation?.speedRate?.[key];
      rates[key] = typeof value === "number" ? String(value) : "";
    }
    setSpeedRates(rates);
    setSelectWidth(String(presentation?.selectSize.width ?? 0));
    setSelectHeight(String(presentation?.selectSize.height ?? 0));
    setScaleX(String(presentation?.scaleX ?? 1));
    setScaleY(String(presentation?.scaleY ?? 1));
    setPositions(
      presentation?.positions?.length
        ? presentation.positions.map((point) => ({ x: String(point.x), y: String(point.y) }))
        : EMPTY_POSITIONS(),
    );
    // 资源段初值：目录取 out 最后一段；图标与目录同名 = 「跟随」（留空），否则锁成那个图标
    const initialDir = presentation ? resourceTail(presentation.out) : "";
    const initialIcon = presentation ? resourceTail(presentation.icon) : "";
    setResourceDir(initialDir);
    setIconChoice(initialIcon && initialIcon !== initialDir ? initialIcon : "");
    setGeometryView(
      presentation
        ? {
            offsetX: presentation.outOffset.x,
            offsetY: presentation.outOffset.y,
            width: presentation.contentSize.width,
            height: presentation.contentSize.height,
          }
        : null,
    );
    setRecalcing(false);
    setRecalcError(null);
    setSubmitting(false);
  }, [open, initial, mode]);

  /** 每次打开都重扫（清单随磁盘变化）：请求失败只影响这一段，不挡住基础数值的编辑 */
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setResources(null);
    setResourcesError(null);
    void (async () => {
      try {
        const data = await monstersApi.resources();
        if (alive) setResources(data);
      } catch (error) {
        if (alive) setResourcesError(error instanceof Error ? error.message : "素材清单读取失败");
      }
    })();
    return () => {
      alive = false;
    };
  }, [open]);

  /** 区间交叉（min > max）的键集合；空 = 合法 */
  const crossedKeys = useMemo(() => (attributes ? crossedRangeKeys(attributes) : []), [attributes]);

  if (!open || !attributes) return null;
  // 编辑模式必须有目标行；新建模式故意允许 initial = null
  if (mode === "edit" && !initial) return null;

  /** 表现行缺失 = 这只怪还没量过素材：行为参数没有落点（服务端 50038），整段禁用 */
  const presentation = initial?.presentation ?? null;
  const behaviorEditable = !creating && presentation !== null;
  /** 库里当前的素材目录（判断「这次是不是真换了目录」—— 变了才提示几何作废） */
  const initialDir = presentation ? resourceTail(presentation.out) : "";
  /** 库里当前的图标名（判断「图标是不是从自定义改回跟随」） */
  const initialIcon = presentation ? resourceTail(presentation.icon) : "";

  const levelValid = Number.isInteger(Number(level)) && Number(level) >= 1;
  const maxHpValid = Number.isInteger(Number(maxHp)) && Number(maxHp) >= 1;
  const detectValid = /^\d+$/.test(detectRange.trim());
  const moveValid = Number.isFinite(Number(moveSpeed)) && Number(moveSpeed) >= 0;
  const selectValid = Number.isFinite(Number(selectWidth)) && Number(selectWidth) >= 0 && Number.isFinite(Number(selectHeight)) && Number(selectHeight) >= 0;
  const scaleValid = Number.isFinite(Number(scaleX)) && Number(scaleX) >= 0.1 && Number(scaleX) <= 10 && Number.isFinite(Number(scaleY)) && Number(scaleY) >= 0.1 && Number(scaleY) <= 10;
  const positionValid = positions.length === 8 && positions.every((point) => Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)));
  const rateProblems = ACTION_SPEED_KEYS.filter(({ key }) => {
    const raw = (speedRates[key] ?? "").trim();
    if (raw === "") return false;
    const value = Number(raw);
    return !Number.isFinite(value) || value < SPEED_RATE_MIN || value > SPEED_RATE_MAX;
  }).map(({ label: actionLabel }) => actionLabel);

  const canSubmit =
    label.trim().length > 0 &&
    levelValid &&
    maxHpValid &&
    crossedKeys.length === 0 &&
    // 新建必须选素材目录（#1542）：目录是必填项，没选就建不出一只能画出来的怪
    (!creating || resourceDir !== "") &&
    (!behaviorEditable || (detectValid && moveValid && selectValid && scaleValid && positionValid && rateProblems.length === 0)) &&
    !submitting;

  /**
   * 重算几何（#1556）：把当前目录再提交一次，服务端按图集基准帧重新量四列
   *
   * 独立于「保存」：素材返工（美术重导图集）后不需要改任何字段，点这里就好；
   * 只提交 `presentation.resourceDir`，不碰表单里其它未保存的改动。
   * 保存本身也会重量（换目录时），这个按钮是给「目录没变但素材变了」用的。
   */
  const recalcGeometry = async () => {
    if (!initial || !resourceDir) return;
    setRecalcing(true);
    setRecalcError(null);
    try {
      const updated = await monstersApi.update(initial.id, { presentation: { resourceDir } });
      const next = updated.presentation;
      if (!next) return;
      setGeometryView({
        offsetX: next.outOffset.x,
        offsetY: next.outOffset.y,
        width: next.contentSize.width,
        height: next.contentSize.height,
      });
      if (next.contentSize.width > 0) {
        toastSuccess(`已按素材重量：身体 ${next.contentSize.width} × ${next.contentSize.height}`);
      } else {
        setRecalcError("这套素材量不出几何 —— 检查 stand/stand.plist 与基准帧 d4_00.png");
      }
    } catch (error) {
      setRecalcError(error instanceof Error ? error.message : "重算几何失败");
    } finally {
      setRecalcing(false);
    }
  };

  const submit = async () => {
    setSubmitting(true);
    /** 只把填了的动作写进覆盖表；一个都没填 = 空对象 = 清空回客户端默认 */
    const speedRate: Record<string, number> = {};
    for (const { key } of ACTION_SPEED_KEYS) {
      const raw = (speedRates[key] ?? "").trim();
      if (raw !== "") speedRate[key] = Number(raw);
    }
    const base = {
      label: label.trim(),
      tier,
      level: Number(level),
      maxHp: Number(maxHp),
      attributes,
      trainingDummy,
    };
    if (creating) {
      // 新建提交基础段 + 选中的素材目录（#1542）：表现行由服务端按目录建，行为参数给出厂默认
      await onSubmit({
        ...base,
        resourceDir,
        ...(iconChoice ? { icon: iconChoice } : {}),
      } satisfies CreateMonster);
    } else {
      const value: UpdateMonster = { ...base };
      if (behaviorEditable) {
        const presentationPatch: NonNullable<UpdateMonster["presentation"]> = {
          aggressive,
          detectRange: Number(detectRange),
          moveSpeed: Number(moveSpeed),
          speedRate,
          selectSize: { width: Number(selectWidth), height: Number(selectHeight) },
          scaleX: Number(scaleX),
          scaleY: Number(scaleY),
          positions: positions.map((point) => ({ x: Number(point.x), y: Number(point.y) })),
        };
        /**
         * 资源段（#1542）只在**真需要改**时才带上：
         * - 目录变了 → 传（服务端会校验它在清单里，并按新素材重量几何，#1556）；
         * - 图标从「自定义」改回「跟随」→ 目录值不变地传一次（服务端把 icon 写成目录名）；
         * - 其余情况**一个字段都不传**：素材目录可能已经被部署侧移走，只改行为参数时
         *   不该因为「清单里没有这个目录」被 400 挡住。素材返工要重量几何时用上面那个按钮。
         */
        if (resourceDir && (resourceDir !== initialDir || (!iconChoice && initialIcon !== initialDir))) {
          presentationPatch.resourceDir = resourceDir;
        }
        // 图标同理：没动过就不传（磁盘上那张 png 可能已经被移走，不该挡住行为参数的保存）
        if (iconChoice && iconChoice !== initialIcon) presentationPatch.icon = iconChoice;
        value.presentation = presentationPatch;
      }
      await onSubmit(value);
    }
    setSubmitting(false);
  };

  return (
    <Modal
      open
      title={creating ? <>新建怪物 · key 自动分配</> : <>编辑怪物 · {initial?.id}</>}
      hint={
        creating ? (
          <>
            key 由服务端分配（当前最大数字 key + 1），<b>与素材目录无关</b> —— 目录在下面单独选，
            素材是美术给的名字。<span className="text-ink-3">身体尺寸与偏移会在保存时按选中的素材自动量</span>
            （#1556：解析 <code className="mx-1 text-ink-3">stand/stand.plist</code> 基准帧），
            素材缺 stand 图集时记 0 —— 那种情况下方会给提示。
          </>
        ) : (
          <>
            三档生效时间：<span className="text-ink-3">基础数值即时</span>（世界播种与伤害结算直读库，
            已活着的实例血量上限沿用出生值、重生后生效）· <span className="text-ink-3">行为参数 ≤1 秒</span>
            （实时进程的 AI 缓存）· <span className="text-ink-3">画面表现要重进地图</span>（客户端重拉快照）。
          </>
        )
      }
      size="lg"
      onClose={onCancel}
      footer={
        <>
          <Button variant="outline" disabled={submitting} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={!canSubmit} loading={submitting} onClick={() => void submit()}>
            {creating ? "创建怪物" : "保存修改"}
          </Button>
        </>
      }
    >
      <Section title="基础数值" note="改完即时生效">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Field label="名称" width="col-span-2">
            <Input value={label} onChange={(event) => setLabel(event.target.value)} />
          </Field>
          <Field label="定位" hint="不重算数值">
            <Select value={tier} onChange={(event) => setTier(event.target.value)}>
              {TIER_OPTIONS.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="等级" hint="显示用元数据">
            <Input type="number" min={1} value={level} onChange={(event) => setLevel(event.target.value)} />
          </Field>
          <Field label="生命上限" width="col-span-2">
            <Input type="number" min={1} value={maxHp} onChange={(event) => setMaxHp(event.target.value)} />
          </Field>
        </div>
        <div className="mt-4">
          <AttributesGrid
            attributes={attributes}
            onChange={setAttributes}
            header="六项攻防区间（整份替换）"
            crossed={crossedKeys}
          />
        </div>
        <div className="mt-3 rounded-xl border border-line bg-surface-0/40 p-3">
          <label className="flex items-center gap-2 text-xs text-ink-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-gold"
              checked={trainingDummy}
              onChange={(event) => setTrainingDummy(event.target.checked)}
            />
            训练假人（伤害测试桩）
          </label>
          <p className="mt-1 pl-6 text-xs text-ink-5">
            无限血、不还手、不记仇恨、不吃击退拉人、防御按 0 结算、不产出经验与掉落；可被选中与技能命中，头顶血条恒满并显示 ∞。
            六项防御填 0 即可（服务端对假人固定按 0 防御结算）。
          </p>
        </div>
        <p className="mt-2 text-xs text-ink-5">
          改定位不重算已展开的血量 / 攻防，但会改变 BOSS 判定（击杀 BOSS 才发的邮件）；掉落看「掉落」弹窗，不随定位变。
        </p>
      </Section>

      {/* 新建：素材目录必选（#1542）—— 目录名与 key 无关，从扫盘清单里选 */}
      {creating ? (
        <Section title="素材与外观" note="目录名与 key 无关：从资源根的 monster/out 里选，图标缺省跟随同名 png">
          <ResourcePickers
            resources={resources}
            resourcesError={resourcesError}
            dir={resourceDir}
            onDir={setResourceDir}
            icon={iconChoice}
            onIcon={setIconChoice}
          />
        </Section>
      ) : null}

      {/* 新建模式没有表现行，行为与几何都没得填 —— 建完回来编辑 */}
      {creating ? null : (
        <>
          <Section
            title="行为参数"
            note={
              trainingDummy
                ? "训练假人为测试桩：服务端忽略这组参数（不索敌 / 不移动 / 不出手）"
                : "服务端 AI ≤1 秒生效；画面表现要客户端重进地图"
            }
          >
            {behaviorEditable ? (
              <div className="rounded-xl border border-line bg-surface-0/40 p-3">
                <label className="flex items-center gap-2 text-xs text-ink-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-gold"
                    checked={aggressive}
                    onChange={(event) => setAggressive(event.target.checked)}
                  />
                  主动攻击玩家（关掉后只游走，被打才记恨）
                </label>
                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="检测范围" hint="像素半径；主动怪在这个距离内发现玩家">
                    <Input
                      type="number"
                      min={0}
                      value={detectRange}
                      onChange={(event) => setDetectRange(event.target.value)}
                    />
                  </Field>
                  <Field label="移动速度" hint="刚体线速度单位；出厂 2，与角色步行同口径">
                    <Input
                      type="number"
                      min={0}
                      step={0.1}
                      value={moveSpeed}
                      onChange={(event) => setMoveSpeed(event.target.value)}
                    />
                  </Field>
                </div>
                <div className="mt-3">
                  <span className="mb-1 block text-xs font-medium text-ink-4">
                    动作速度覆盖（每帧秒数，数值越小越快；留空 = 用客户端默认。怪物普攻与施法统一播「攻击」段 #1251）
                  </span>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {ACTION_SPEED_KEYS.map(({ key, label: actionLabel }) => (
                      <Field key={key} label={actionLabel} hint={key}>
                        <Input
                          type="number"
                          min={SPEED_RATE_MIN}
                          max={SPEED_RATE_MAX}
                          step={0.1}
                          placeholder="默认"
                          aria-label={`${actionLabel}速度`}
                          value={speedRates[key] ?? ""}
                          onChange={(event) => setSpeedRates({ ...speedRates, [key]: event.target.value })}
                        />
                      </Field>
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-ink-5">
                    只有这五个动作有帧；attack_near / attack_skill_1 等角色专用键怪物素材包没有帧，配了也回退待机。
                    怪物普攻与技能施法统一播「攻击」段（#1251），调速改这一格即可。
                  </p>
                </div>
              </div>
            ) : (
              <Notice tone="warn" title="这只怪还没有资源表现行">
                行为参数与素材目录都存在 `monster_presentation` 表里，一行对应一只怪。#1522 起新建的怪都会
                自动建行（含素材目录），这一只没有行多半是更早的数据 —— 先跑
                <code className="mx-1 text-ink-2">node client/tools/gen-monster-config.cjs</code>
                补出来，再回来改行为。
              </Notice>
            )}
          </Section>

          <Section title="表现参数" note="与人物外观同口径：根节点尺寸、动画缩放、8 向偏移；对齐跟随模型目录，同目录怪物一起生效（也可在「怪物对齐」页拖拽），画面表现要重进地图">
            {behaviorEditable ? (
              <div className="rounded-xl border border-line bg-surface-0/40 p-3">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Field label="可选中宽" hint="prefab 根节点宽度">
                    <Input type="number" min={0} step={1} value={selectWidth} onChange={(event) => setSelectWidth(event.target.value)} />
                  </Field>
                  <Field label="可选中高" hint="prefab 根节点高度">
                    <Input type="number" min={0} step={1} value={selectHeight} onChange={(event) => setSelectHeight(event.target.value)} />
                  </Field>
                  <Field label="横向缩放" hint="0.1 ~ 10">
                    <Input type="number" min={0.1} max={10} step={0.05} value={scaleX} onChange={(event) => setScaleX(event.target.value)} />
                  </Field>
                  <Field label="纵向缩放" hint="0.1 ~ 10">
                    <Input type="number" min={0.1} max={10} step={0.05} value={scaleY} onChange={(event) => setScaleY(event.target.value)} />
                  </Field>
                </div>
                <div className="mt-3">
                  <span className="mb-1 block text-xs font-medium text-ink-4">8 向动画偏移（像素，向上为正）</span>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {DIRECTION_LABELS.map((directionLabel, index) => (
                      <Field key={directionLabel} label={directionLabel}>
                        <div className="flex gap-2">
                          <Input
                            type="number"
                            step={1}
                            aria-label={`${directionLabel} x`}
                            value={positions[index]?.x ?? "0"}
                            onChange={(event) => setPositions(positions.map((point, i) => (i === index ? { ...point, x: event.target.value } : point)))}
                          />
                          <Input
                            type="number"
                            step={1}
                            aria-label={`${directionLabel} y`}
                            value={positions[index]?.y ?? "0"}
                            onChange={(event) => setPositions(positions.map((point, i) => (i === index ? { ...point, y: event.target.value } : point)))}
                          />
                        </div>
                      </Field>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <Notice tone="warn" title="表现行缺失">这只怪还没有 monster_presentation 行，建完再来配置表现参数。</Notice>
            )}
          </Section>

          <Section title="资源与几何" note="素材目录可换；偏移与身体尺寸保存时按素材自动量，不用手填">
            {presentation ? (
              <>
                <ResourcePickers
                  resources={resources}
                  resourcesError={resourcesError}
                  dir={resourceDir}
                  onDir={setResourceDir}
                  icon={iconChoice}
                  onIcon={setIconChoice}
                />
                {resourceDir !== initialDir ? (
                  <div className="mt-3">
                    <Notice tone="jade" title="保存后按新素材重量几何">
                      换一套图，偏移与身体尺寸跟着新素材的 <code className="mx-1">stand</code> 图集走 ——
                      不需要额外操作（#1556：服务端在保存时解析基准帧写入）。
                    </Notice>
                  </div>
                ) : null}
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl border border-line bg-surface-0/40 p-3 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-ink-5">摆放偏移</dt>
                    <dd className="font-mono text-ink-3">
                      {geometryView ? `${geometryView.offsetX}, ${geometryView.offsetY}` : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-5">身体尺寸</dt>
                    <dd className="font-mono text-ink-3">
                      {geometryView ? `${geometryView.width} × ${geometryView.height}` : "—"}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ink-5">落库路径</dt>
                    <dd className="break-all font-mono text-ink-3">
                      {presentation.icon} · {presentation.out}
                    </dd>
                  </div>
                </dl>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button
 variant="ghost"
 disabled={recalcing || !resourceDir}
 onClick={() => void recalcGeometry()}
                  >
                    {recalcing ? "正在重量…" : "按当前素材重算几何"}
                  </Button>
                  <span className="text-[11px] text-ink-5">
                    素材返工（美术重导图集）后点这里；日常换目录保存时已自动量。
                  </span>
                </div>
                {recalcError ? (
                  <p className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn-hi">
                    {recalcError}
                  </p>
                ) : null}
                {geometryView && geometryView.width === 0 ? (
                  <p className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn-hi">
                    身体尺寸是 0：这套素材量不出来（缺 <code className="mx-1">stand/stand.plist</code> 或基准帧）。
                    <b>量出来之前这只怪在地图上点不中、头顶血条贴在脚下。</b>
                  </p>
                ) : null}
              </>
            ) : (
              <p className="rounded-lg border border-line bg-surface-0/40 px-3 py-2 text-xs text-ink-5">
                没有资源表现行（地图上这只怪会画不出来）。
              </p>
            )}
          </Section>
        </>
      )}

      {!levelValid || !maxHpValid ? (
        <p className="mt-3 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
          等级与生命上限需为 ≥1 的整数。
        </p>
      ) : null}
      {behaviorEditable && !detectValid ? (
        <p className="mt-3 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
          检测范围需为 ≥0 的整数（像素半径）。
        </p>
      ) : null}
      {behaviorEditable && !moveValid ? (
        <p className="mt-3 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
          移动速度需为 ≥0 的数字。
        </p>
      ) : null}
      {behaviorEditable && rateProblems.length > 0 ? (
        <p className="mt-3 rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-xs text-ember-hi">
          动作速度需在 {SPEED_RATE_MIN}~{SPEED_RATE_MAX} 之间：{rateProblems.join(" / ")}。
        </p>
      ) : null}
    </Modal>
  );
}

/**
 * 怪物技能挂载弹窗（#372）
 *
 * 一行的语义：**这只怪会放哪些技能、按什么顺序放**。挂载独立于技能表 ——
 * 一个技能可被多只怪共用，挂在技能行上会变成复制两份并必然漂移。
 *
 * 提交是**整份替换**（PUT）：这份清单就是全部，删掉一行等于解绑。
 * 顺序说明：服务端尝试顺序 = 状态型整体先于伤害型 → priority 升序 → skillId 升序；
 * 这里的列表只按 priority 展示，不代替服务端的确定性排序。
 * 可选池 = 技能表里 `owner=monster` 的行（角色技能挂给怪没有释放路径）。
 */
function MonsterSkillsDialog({
  open,
  monster,
  onClose,
  onSaved,
}: {
  open: boolean;
  monster: Monster | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  /** 编辑中的挂载行（数字字段以字符串承载，空串 = 用技能自身冷却） */
  type Row = { skillId: string; priority: string; cooldown: string };
  const [rows, setRows] = useState<Row[]>([]);
  const [pool, setPool] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !monster) return;
    let alive = true;
    setLoading(true);
    setSaving(false);
    void (async () => {
      try {
        const [list, skills] = await Promise.all([
          monstersApi.listSkills(monster.id),
          skillsApi.list({ page: 1, size: 100, owner: "monster" }),
        ]);
        if (!alive) return;
        setRows(
          list.list.map((item) => ({
            skillId: item.skillId,
            priority: String(item.priority),
            cooldown: typeof item.cooldown === "number" ? String(item.cooldown) : "",
          })),
        );
        setPool(skills.list);
      } catch {
        /* 错误已由请求层统一提示 */
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, monster]);

  if (!open || !monster) return null;

  const labelOf = (skillId: string) => pool.find((item) => item.id === skillId)?.label ?? "（未知技能）";
  /** 还没挂上的怪物技能（可选池减已挂） */
  const addable = pool.filter((item) => !rows.some((row) => row.skillId === item.id));

  const problems: string[] = [];
  for (const row of rows) {
    if (!/^\d+$/.test(row.priority.trim())) problems.push(`技能「${labelOf(row.skillId)}」的优先级必须是非负整数`);
    if (row.cooldown.trim() !== "") {
      const value = Number(row.cooldown);
      if (!Number.isFinite(value) || value < 0 || value > 3600) problems.push(`技能「${labelOf(row.skillId)}」的冷却需在 0~3600 秒之间`);
    }
  }
  if (rows.length > 0 && pool.length === 0) problems.push("挂载引用的技能不在技能表里，先去「技能配置」补上再保存");

  const save = async () => {
    setSaving(true);
    try {
      await monstersApi.replaceSkills(monster.id, {
        skills: rows.map((row) => ({
          skillId: row.skillId,
          priority: Number(row.priority.trim()),
          // 空串 = 不传（服务端回落到技能自身的 cooldown）
          ...(row.cooldown.trim() === "" ? {} : { cooldown: Number(row.cooldown) }),
        })),
      });
      toastSuccess(`怪物「${monster.label}」的技能挂载已保存（最多 1 秒后生效）`);
      onSaved();
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={<>技能挂载 · {monster.label}</>}
      hint={<>服务端 AI 先用状态型（强化自身），再用伤害型；同类型内按优先级升序，同优先级按技能 id。
          冷却留空 = 用技能自身的冷却。整份保存，删行等于解绑。</>}
      size="md"
      onClose={onClose}
      footer={<>
        <Button variant="outline" disabled={saving} onClick={onClose}>
          取消
        </Button>
        <Button disabled={loading || saving || problems.length > 0} loading={saving} onClick={() => void save()}>
          保存挂载
        </Button>
      </>}
    >
      {loading ? (
        <div className="mt-6 flex justify-center">
          <Spinner />
        </div>
      ) : (
        <>
          <div className="mt-5 flex flex-col gap-2">
            {rows.length === 0 ? (
              <p className="rounded-lg border border-line bg-surface-0/40 px-3 py-2 text-xs text-ink-5">
                这只怪不放技能，只普攻。
              </p>
            ) : null}
            {rows.map((row, index) => (
              <div key={row.skillId} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-0/40 p-3">
                <span className="min-w-[140px] flex-1 text-xs text-ink-2">
                  <span className="font-mono text-ink-5">{row.skillId}</span> · {labelOf(row.skillId)}
                </span>
                <label className="flex items-center gap-1 text-xs text-ink-4">
                  优先级
                  <div className="w-16">
                    <Input
                      aria-label={`${row.skillId} 优先级`}
                      value={row.priority}
                      onChange={(event) => setRows(rows.map((entry, i) => (i === index ? { ...entry, priority: event.target.value } : entry)))}
                    />
                  </div>
                </label>
                <label className="flex items-center gap-1 text-xs text-ink-4">
                  冷却
                  <div className="w-20">
                    <Input
                      placeholder="跟技能"
                      aria-label={`${row.skillId} 冷却`}
                      value={row.cooldown}
                      onChange={(event) => setRows(rows.map((entry, i) => (i === index ? { ...entry, cooldown: event.target.value } : entry)))}
                    />
                  </div>
                </label>
                <Button
 variant="ghost"
 className="px-2 py-1 text-xs text-ember-hi"
 onClick={() => setRows(rows.filter((_, i) => i !== index))}
                >
                  移除
                </Button>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Field width="w-56" label="添加技能">
                <Select
                  value=""
                  disabled={addable.length === 0}
                  onChange={(event) => {
                    const skillId = event.target.value;
                    if (!skillId) return;
                    setRows([...rows, { skillId, priority: String(rows.length + 1), cooldown: "" }]);
                  }}
                >
                  <option value="">{addable.length === 0 ? "（没有可添加的怪物技能）" : "选一个怪物技能…"}</option>
                  {addable.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id} · {item.label}
                    </option>
                  ))}
                </Select>
              </Field>
          </div>

          {problems.length > 0 ? (
            <ul className="mt-4 space-y-1 rounded-lg border border-warn/20 bg-warn/10 p-3 text-xs text-warn-hi">
              {problems.map((message) => (
                <li key={message}>· {message}</li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </Modal>
  );
}

/**
 * 怪物配置管理（#258 / #751 / #1522 / #1542）
 *
 * 出厂 220 只由 seed 落库；#1522 起运营也能**新建**（key 自动续号，同时建表现行）与
 * **删除**（有刷怪区 / 击杀任务引用会被 409 拒绝并点名）。按关键字 / 定位筛选。
 * 一张怪的数据分两处：`monsters`（数值 / 定位 / 名称，改完即时生效）与
 * `monster_presentation`（**素材目录 + 行为**可改、几何只读）；两段都在编辑弹窗里。
 * **素材目录单独选**（#1542）：从资源根 `monster/out/` 的扫盘清单里挑，**目录名与 key 无关**；
 * 换目录后服务端按新素材重量几何（#1556），不用额外跑生成器。
 * 技能挂载（#372）与每怪掉落（#584）各一个弹窗，都是整份替换 —— 掉落在这一页就能改，
 * 不需要再去「掉落配置」页对着 key 找同一只怪。
 * 写操作要 `gameConfig:write`。
 */
export function MonstersPage() {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  const [draft, setDraft] = useState({ keyword: "", tier: "" });
  const [query, setQuery] = useState({ keyword: "", tier: "" });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [data, setData] = useState<PageResult<AdminMonster> | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminMonster | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** 新建弹窗（#1522）：与编辑共用一个表单，mode 区分 */
  const [creating, setCreating] = useState(false);
  /** 删除确认弹窗的目标怪（= null 表示关闭） */
  const [deleting, setDeleting] = useState<AdminMonster | null>(null);
  /** 技能挂载弹窗的目标怪（= null 表示关闭） */
  const [skillTarget, setSkillTarget] = useState<AdminMonster | null>(null);

  /** 动画预览弹窗的怪（#1241：只读预览，不需要写权限） */
  const [animTarget, setAnimTarget] = useState<AdminMonster | null>(null);
  /** 掉落弹窗的目标怪（= null 表示关闭） */
  const [dropTarget, setDropTarget] = useState<AdminMonster | null>(null);
  /**
   * 从「怪物掉落」反查页跳过来时带的 `?drop=<monsterKey>`（#805）
   *
   * 那条路上没有列表行对象，只有 key —— 单独存一份，弹窗接受 key 即可（它自己拉配置）。
   * 同时把列表的筛选收紧到这只怪，落地就能看见它。
   */
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  /** 具名掉落表（只为把摘要里的 tableId 写成「common · 12 条」） */
  const [tables, setTables] = useState<DropTable[]>([]);
  const tablesById = useMemo(() => new Map(tables.map((table) => [table.id, table])), [tables]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await monstersApi.list({ page, size, keyword: query.keyword || undefined, tier: query.tier || undefined }));
    } catch {
      /* 错误已由请求层统一提示 */
    } finally {
      setLoading(false);
    }
  }, [page, size, query]);

  /**
   * 正在保存的怪物（#2069）：请求在途时这一行不许再进编辑
   *
   * `attributes` 是**整份替换**：这一行的物攻 PATCH 还没回来就去改魔攻，第二次提交带的是
   * 旧的那五项（含旧物攻），写回去等于把第一次的改动悄悄回滚。锁住一行比做请求队列便宜得多。
   */
  const [patching, setPatching] = useState<Record<string, true>>({});

  /**
   * 行内改一项（#2069）
   *
   * 成功后**就地替换那一行**，不整页重拉：重拉会把翻页、滚动位置和筛选条件一起重置，
   * 而人正在一屏里连着调几只怪，视角被弹走就等于每次都要重新找位置。
   *
   * 返回 `false` 交给单元格判断 —— 它据此决定要不要把输入留在框里让人接着改
   * （错误文案由请求层统一弹，这一层不重复说一遍）。
   */
  const patchMonster = useCallback(async (id: string, body: UpdateMonster): Promise<boolean> => {
    setPatching((current) => ({ ...current, [id]: true }));
    try {
      const updated = await monstersApi.update(id, body);
      setData((current) =>
        current ? { ...current, list: current.list.map((row) => (row.id === id ? updated : row)) } : current,
      );
      toastSuccess(`已保存「${updated.label}」`);
      return true;
    } catch {
      return false;
    } finally {
      // 无论成败都解锁：失败时这一行得能再改（错误已提示过，输入还留在框里）
      setPatching((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }, []);

  /** 具名表清单：摘要里要显示「表 id + 条目数」，失败不影响怪物列表（摘要退化成只写表 id） */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const list = await dropApi.listTables();
        if (alive) setTables(list.list);
      } catch {
        /* 错误已由请求层统一提示 */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /**
   * 反查页跳过来的 `?drop=<key>`：把筛选收到这只怪并直接开弹窗
   *
   * 参数用完立刻删掉（`replace` 不进历史）：留在地址栏里，刷新一次就又弹一遍，
   * 而人已经把它关掉了。
   */
  useEffect(() => {
    const key = searchParams.get("drop");
    if (!key) return;
    setDraft({ keyword: key, tier: "" });
    setQuery({ keyword: key, tier: "" });
    setPage(1);
    setDropKey(key);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSearch = () => {
    setPage(1);
    setQuery({ keyword: draft.keyword.trim(), tier: draft.tier });
  };

  const resetSearch = () => {
    setDraft({ keyword: "", tier: "" });
    setPage(1);
    setQuery({ keyword: "", tier: "" });
  };

  /** 每页条数变化：回第一页再拉（条数变了页码语义也变了） */
  const handleSizeChange = (next: number) => {
    setSize(next);
    setPage(1);
  };

  /** 编辑弹窗提交（部分更新：只发弹窗里有的字段；属性整份替换） */
  const submitDialog = async (value: UpdateMonster): Promise<boolean> => {
    if (!editing) return false;
    try {
      await monstersApi.update(editing.id, value);
      toastSuccess(`怪物「${value.label ?? editing.label}」已更新`);
      setDialogOpen(false);
      setEditing(null);
      await load();
      return true;
    } catch {
      return false;
    }
  };

  /**
   * 新建：key 由服务端续号分配，表现行同时建好（资源路径 = 选中的素材目录、几何已按素材量好）
   *
   * #1556 起不需要事后跑生成器 —— 提示里直接报量到的身体尺寸，运营能立刻判断
   * 素材是否正常（量不出来时会是 0×0，那句话会点出来）。
   */
  const submitCreate = async (value: UpdateMonster | CreateMonster): Promise<boolean> => {
    try {
      const created = await monstersApi.create(value as CreateMonster);
      const size = created.presentation?.contentSize;
      const shape = size && size.width > 0 ? `身体 ${size.width}×${size.height}` : "身体尺寸量不出来（素材缺 stand 图集）";
      toastSuccess(
        `怪物「${created.id} · ${created.label}」已新建（素材目录 ${created.presentation?.out ?? "—"}，${shape}）；把 key ${created.id} 放进刷怪区就能用`,
      );
      setCreating(false);
      await load();
      return true;
    } catch {
      /* 失败保持弹窗打开，请求层已统一提示 */
      return false;
    }
  };

  /** 删除：外部引用在时服务端 409（中文消息点名刷怪区 / 任务 / 世界实例），弹窗保持打开 */
  const submitDelete = async () => {
    if (!deleting) return;
    try {
      await monstersApi.delete(deleting.id);
      toastSuccess(`怪物「${deleting.id} · ${deleting.label}」已删除（掉落 / 技能挂载 / 表现行一并清掉）`);
      setDeleting(null);
      await load();
    } catch {
      /* 保持弹窗打开 */
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="怪物配置"
        description={<>出厂 220 只由 seed 落库；可以新建（key 自动续号）与删除（有刷怪区 / 击杀任务引用会被拒绝）。
            数值与定位改完即时生效；<span className="text-ink-3">是否主动攻击 / 检测范围 / 移动速度 / 动作速度</span>
            也在编辑弹窗里（服务端 AI ≤1 秒生效，画面表现要重进地图）。
            <span className="text-ink-3">素材目录单独选，目录名与 key 无关</span>；偏移与身体尺寸按素材自动量
            （解析 stand 图集基准帧，不用手填；素材返工后在弹窗里点「重算几何」）。<span className="text-ink-3">死后掉什么就在这一页改</span>（
            引用具名表 / 内联条目池 / 清空走兜底，三选一，服务端抽表并入包）。</>}
        actions={
          <Button disabled={!canWrite} onClick={() => setCreating(true)}>
            新建怪物
          </Button>
        }
      />

      <FilterBar onSearch={submitSearch} onReset={resetSearch}>
          <Field width="w-56" label="key / 名称">
              <Input
                value={draft.keyword}
                placeholder="支持模糊匹配"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submitSearch();
                }}
              />
            </Field>
          <Field width="w-32" label="定位">
              <Select value={draft.tier} onChange={(event) => setDraft({ ...draft, tier: event.target.value })}>
                <option value="">全部</option>
                {TIER_OPTIONS.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
      </FilterBar>

      <Card
        title="怪物列表"
        actions={loading ? <Spinner /> : null}
        description={readOnlyHint(canWrite, "修改养成配置")}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                {/* 冻结首列：宽度与 left 只此一处，列被拉伸也不会错位（见 FROZEN_CELL 的注释） */}
                <th
                  className={`${thClass} ${FROZEN_CELL}`}
                  style={{ width: FROZEN_WIDTH, ...FROZEN_EDGE_STYLE }}
                >
                  怪物
                </th>
                <th className={thClass}>定位</th>
                <th className={`${thClass} text-right`}>等级</th>
                {ATTR_COLUMNS.map((column) => (
                  <th key={column.key} className={`${thClass} text-right`} title={column.title}>
                    {column.label}
                  </th>
                ))}
                <th className={thClass}>掉落</th>
                <th className={thClass}>更新时间</th>
                <th className={`${thClass} text-right`}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data?.list.map((item) => {
                /**
                 * 量过几何的怪才播帧动画（#1522）：新建的怪表现行是 0 尺寸占位，
                 * 图集还没量之前 `FrameAnimation` 只会拿到一张空帧，退回静态头像更诚实。
                 */
                const measured = item.presentation !== null && item.presentation.contentSize.width > 0;
                /** 这一行的行内编辑能不能进：无写权限、或上一次保存还在路上（见 `patching` 的注释） */
                const locked = !canWrite || patching[item.id] === true;
                return (
                // `group` 是给冻结列用的：它们自带不透明底，不跟一次 hover 就会在整行提亮时保持暗着
                <tr key={item.id} className="group transition hover:bg-surface-4/30">
                  <td
                    className={`${tdClass} ${FROZEN_CELL}`}
                    style={{ width: FROZEN_WIDTH, ...FROZEN_EDGE_STYLE }}
                  >
                    <div className="flex items-center gap-2">
                      {measured && monsterOut(item.id) ? (
                        // 站立动画筛 d0（客户端 directions[0] = UP，「朝上站立」那条循环；
                        // 游戏里默认摆的「朝下待机」走的是 d4，见 createMonsterBody）；没配外观的怪退回静态头像
                        <FrameAnimation atlas={`${monsterOut(item.id)}/stand`} alt={item.label} framePrefix="d0" />
                      ) : (
                        <GameIcon path={monsterIcon(item.id)} alt={item.label} />
                      )}
                      {/* 主 + 次两行：名称认人、key 认库（规范里第一列的写法，不用「·」连成一串） */}
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink-1" title={item.label}>
                          {item.label}
                        </div>
                        <div className="truncate font-mono text-[11px] text-ink-5" title={item.id}>
                          {item.id}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <InlineTier
                        tier={item.tier}
                        options={TIER_KEYS}
                        labels={TIER_LABELS}
                        disabled={locked}
                        onCommit={(next) => patchMonster(item.id, { tier: next })}
                        renderDisplay={(value) => (
                          <Badge tone={value === "boss" ? "ember" : value === "elite" ? "warn" : "muted"}>
                            {TIER_LABELS[value] ?? value}
                          </Badge>
                        )}
                      />
                      {item.presentation ? (
                        <Badge tone={item.presentation.aggressive ? "ember" : "muted"}>
                          {item.presentation.aggressive ? "主动" : "被动"}
                        </Badge>
                      ) : (
                        <span className="text-xs text-ink-5">无表现行</span>
                      )}
                      {!measured ? <Badge tone="warn">几何未知</Badge> : null}
                      {item.trainingDummy ? <Badge tone="warn">训练假人</Badge> : null}
                    </div>
                  </td>
                  <td className={`${tdClass} text-right legend-num`}>
                    <InlineNumber
                      value={item.level}
                      label="等级"
                      disabled={locked}
                      onCommit={(next) => patchMonster(item.id, { level: next })}
                    />
                  </td>
                  {ATTR_COLUMNS.map((column) => (
                    <td key={column.key} className={`${tdClass} text-right legend-num`}>
                      {column.kind === "range" ? (
                        <InlineRange
                          range={item.attributes[column.key]}
                          label={column.label}
                          disabled={locked}
                          onCommit={(next) =>
                            // `attributes` 是整份提交、整份替换（服务端口径），所以要把其余五项一起带上
                            patchMonster(item.id, { attributes: { ...item.attributes, [column.key]: next } })
                          }
                        />
                      ) : (
                        <InlineNumber
                          value={item.maxHp}
                          label={column.label}
                          disabled={locked}
                          onCommit={(next) => patchMonster(item.id, { maxHp: next })}
                        />
                      )}
                    </td>
                  ))}
                  <td className={tdClass}>
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <Badge tone={DROP_SOURCE_TONE[item.drop?.source ?? "none"] ?? "muted"}>
                        {DROP_SOURCE_LABELS[item.drop?.source ?? "none"] ?? "兜底"}
                      </Badge>
                      <span className="text-xs text-ink-4">{dropSummaryText(item.drop, tablesById)}</span>
                    </div>
                  </td>
                  <td className={`${tdClass} text-xs text-ink-4`}>{formatTime(item.updatedAt)}</td>
                  <td className={`${tdClass} text-right`}>
                    <div className="flex justify-end gap-2">
                      <Button size="xs" variant="outline" onClick={() => setAnimTarget(item)}>
                        动画
                      </Button>
                      <Button size="xs"
 variant="outline"
 
 disabled={!canWrite}
 onClick={() => {
                          setEditing(item);
                          setDialogOpen(true);
                        }}
                      >
                        编辑
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => setSkillTarget(item)}>
                        技能
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => setDropTarget(item)}>
                        掉落
                      </Button>
                      <Button size="xs" className="text-ember-hi"
 variant="ghost"
 
 disabled={!canWrite}
 onClick={() => setDeleting(item)}
                      >
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!loading && data && data.list.length === 0 ? <EmptyState title="没有匹配的怪物" description="换个筛选条件试试" /> : null}

        <Pagination page={page} size={size} total={data?.total ?? 0} onChange={setPage} onSizeChange={handleSizeChange} />
      </Card>

      <MonsterEditDialog
        open={dialogOpen}
        mode="edit"
        initial={editing}
        onCancel={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={submitDialog}
      />

      {/* 新建（#1522）：同一个表单，只摆基础段；key 与表现行都由服务端建 */}
      <MonsterEditDialog
        open={creating}
        mode="create"
        initial={null}
        onCancel={() => setCreating(false)}
        onSubmit={submitCreate}
      />

      {deleting ? (
        <Modal
          open
          title="删除怪物"
          hint="有刷怪区 / 击杀任务 / 世界实例引用时会被服务端拒绝（消息里点名是哪几处），不会连带删外部引用。"
          size="sm"
          onClose={() => setDeleting(null)}
          footer={
            <>
              <Button variant="outline" onClick={() => setDeleting(null)}>
                取消
              </Button>
              <Button variant="danger" onClick={() => void submitDelete()}>
                确认删除
              </Button>
            </>
          }
        >
          <p className="text-sm text-ink-2">
            确认删除怪物「{deleting.id} · {deleting.label}」？此操作不可撤销。
          </p>
          <p className="mt-2 text-xs text-ink-5">
            掉落配置、技能挂载、表现行会一起删掉。若它已经出现在刷怪区 / 击杀任务 / 世界实例里，
            先清这些引用（刷怪区在「地图管理」改）。
          </p>
        </Modal>
      ) : null}

      <MonsterSkillsDialog
        open={skillTarget !== null}
        monster={skillTarget}
        onClose={() => setSkillTarget(null)}
        onSaved={() => {
          setSkillTarget(null);
          void load();
        }}
      />

      <MonsterAnimationDialog key={animTarget?.id ?? "none"} monster={animTarget} onClose={() => setAnimTarget(null)} />

      <MonsterDropDialog
        monsterKey={dropTarget?.id ?? dropKey}
        monsterLabel={dropTarget?.label}
        onClose={() => {
          setDropTarget(null);
          setDropKey(null);
        }}
        onSaved={() => {
          setDropTarget(null);
          setDropKey(null);
          // 列表里的摘要要跟着变，所以保存后重拉这一页
          void load();
        }}
      />
    </div>
  );
}
