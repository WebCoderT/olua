import { GameConfigApi } from "./Api";
import type { EquipAlign, EquipInAlign, EquipmentAppearance, GameConfigSnapshot } from "./ApiModels";
import {
  applyAppearanceSection,
  applyConfigSnapshot,
  applyEquipAlignRows,
  applyEquipInAlignRows,
  applyFashionAlignRows,
  applyFashionInAlignRows,
} from "../../../configs/apply-snapshot";
import { checkSnapshotContract, snapshotContractMessage } from "../../../configs/game-config";
import type { SnapshotProblem } from "../../../configs/game-config";
import { rebuildSkills } from "../../../configs/skill";
import { getText } from "../../../configs/texts";
import ApiError, { ApiErrorKind } from "./ApiError";

/**
 * 服务端配置快照加载器（#294 / #513 / #523 / #604）
 *
 * 进游戏拉 `gameConfig.snapshot` + `gameConfig.equipAlign` + `gameConfig.equipInAlign`
 * + `gameConfig.equipmentAppearance`（#739），
 * 把管理端可改的配置覆写进本地 configs（见 configs/apply-snapshot）。设计要点：
 *
 * - **快照是硬依赖，缺了就进不去**（#604）：客户端那几份出厂表随 #603 逐域退场后，
 *   「拉不到就按本地玩」等于「按空表玩」—— 一个空着却看不出来的游戏比一个炸得响的错误难查。
 *   所以 `loadGameConfig()` 返回结果对象，调用方（Loading 场景）拿到 `ok === false` 就**停在
 *   Loading 界面**并显示明确文案 + 重试，不构建 Game 世界。
 * - **失败分类**（不在日志里混为一谈）：
 *   · `network` —— 请求本身没成（服务端没起、断网、401…），下次进图重试；
 *   · `contract` —— 拿到了但缺段 / 形状不对（服务端代码 bug），逐条列出 key 与中文名。
 *   两类都**不置「已加载」**：一次抖动不该永久退化成空表。
 * - **快照每次进图都全量重拉（#1461）**：进程内曾经「只拉一次」，管理端改了任何快照配置
 *   客户端不重启进程就永远看不到；#1280 改成按版本号捷径（先问 `/game-config/version`，
 *   没变就不拉）。#1461 连版本捷径也去掉：版本号只在管理端写接口 +1，**直接改库的数据
 *   导入不 bump 版本**，捷径会把旧快照一直留在进程里 —— 表现为「数据明明换了、进图还是旧的」
 *   （换地图后客户端还在加载 0 号老图，就是这个坑）。现在每次进图都拉全量快照并落库，
 *   任何来源的数据改动（管理端 / 导入脚本）**下次进图必生效**，验收动作仍是「退回选角再进图」。
 * - 而外观 / 内观几何、装备边框与详情背景的显示效果都是「人眼调一版、立刻要看效果」的东西，
 *   验收动作就是**退回选角再进图**（场景重载，JS 上下文不重来）。只拉一次的话，那种重进看不到新位置，
 *   会被当成「保存没生效」—— 这几个接口都只有几十行数据，每次进图拉一次不值得省。
 *   （装备外观那段在快照里也有同名字段：那是首帧兜底与老客户端兼容，新鲜度以这个接口为准。）
 * - **内观几何还多一次「开弹窗就拉」**（#527）：外观看的是场景里的角色，重进图必然重画；
 *   而内观只在角色信息弹窗里出现，玩家保存完的第一反应是**再点开弹窗看一眼**，
 *   那时人还在同一张图里、场景没重载 —— 只靠进图拉一次就必然「看不到变化」。
 *   于是 `refreshInAlign()` 在每次开弹窗时再拉一次（1 个请求，几百字节），
 *   代价是「弹窗先按旧值建、拉到新值再重建」（见 RoleInfoDialog.open）。
 * - **几何失败仍然不致命**（#527）：外观 / 内观缺行 = 按装备表里的出厂几何画，
 *   那本来就是「工作台还没调过」的语义（重置 = 删行），所以只 `console.warn`，不挡进游戏。
 *   但也绝不静默 —— 一个 404 会被当成「保存没生效」，日志里必须留证据。
 * - **去重并发**：同一次进图的重复调用共享同一个 Promise。
 *
 * 四个接口**并行**拉：串行会平白多几个 RTT，而这些 RTT 卡在「进游戏」的路径上。
 * 四者的失败互相独立 —— 内观挂了不影响外观，外观效果挂了不影响任何一边（各自 catch 自己的）。
 */

/** 配置加载结果（#604：调用方必须看 `ok`，别再「静默当成功」） */
export interface GameConfigLoadResult {
  ok: boolean;
  /** 失败分类：network = 请求没成；contract = 拿到了但不符合契约 */
  reason?: "network" | "contract";
  /** contract 失败时的逐条问题（key + 中文名 + 原因） */
  problems?: SnapshotProblem[];
  /** 给人看的一句话（Loading 界面与日志共用同一份措辞） */
  message?: string;
}

let snapshotLoading: Promise<GameConfigLoadResult> | null = null;
/** 几何接口的「同一次进图」去重；值是**取回来的行**（落库由 loadGameConfig 统一做，见下） */
let alignLoading: Promise<EquipAlign[] | null> | null = null;
let inAlignLoading: Promise<EquipInAlign[] | null> | null = null;
let appearanceLoading: Promise<EquipmentAppearance | null> | null = null;

/**
 * 拉取并落库配置快照 + 外观几何 + 内观几何 + 装备外观效果
 *
 * 不抛异常（后三路永不失败）；快照成没成看返回值。
 * 调用方在 `ok === false` 时应该**停住**，别继续构建游戏世界。
 *
 * **落库顺序固定为「快照 → 几何」，不能反过来**（#2091）：四个请求仍然并行（省 RTT），
 * 但三个几何接口只负责把行取回来，覆写统一放在快照落地之后。原因是快照末尾的
 * `rebuildItemIndex()` 会**整表清空重建**物品对象 —— 几何若在它之前写进旧对象，
 * 会跟着旧对象一起被丢掉；而 `equip-align` 只有几十行、快照是几 MB，
 * 并行时几何几乎必然先到，于是「工作台调好、游戏里纹丝不动」且日志干净
 * （首个 `items` 还是空的时候 `applyEquipAlignRow` 连目标都找不到，静默跳过）。
 * 内观几何没有这个问题，因为它另有「开弹窗就再拉一次」的路径（件早已就位）。
 */
export async function loadGameConfig(): Promise<GameConfigLoadResult> {
  const results = await Promise.all([
    loadSnapshotOnce(),
    fetchAlignRows(),
    fetchInAlignRows(),
    fetchAppearanceRows(),
  ]);
  const [snapshotResult, alignRows, inAlignRows, appearance] = results;
  // 快照失败（物品总表还是空的）时这几步也无害：没有目标 = 什么都不改，下次进图重来
  if (alignRows) {
    applyEquipAlignRows(alignRows);
    applyFashionAlignRows(alignRows);
  }
  if (inAlignRows) {
    applyEquipInAlignRows(inAlignRows);
    applyFashionInAlignRows(inAlignRows);
  }
  if (appearance) applyAppearanceSection(appearance);
  return snapshotResult;
}

/**
 * 外观几何：每次进图都拉（见文件头「为什么它和快照的缓存期不一样」）
 *
 * 只取数据、不落库 —— 落库顺序见 `loadGameConfig`（#2091）。
 */
function fetchAlignRows(): Promise<EquipAlign[] | null> {
  if (alignLoading) return alignLoading;
  alignLoading = GameConfigApi.equipAlign({ silent: true })
    .then((list) => list.list)
    .catch((error: unknown) => {
      // 几何失败不致命：按装备表里的出厂几何画（也就是「工作台还没调过的样子」）。
      // 但同样要出声 —— 404（服务端旧版本）与「保存没生效」长得一模一样（#527）
      console.warn("[config] 外观几何拉取失败，按出厂几何画：", error);
      return null;
    })
    .then((rows: EquipAlign[] | null) => {
      alignLoading = null;
      return rows;
    }) as Promise<EquipAlign[] | null>;
  return alignLoading;
}

/** 内观几何：同样每次进图都拉（理由同上；它是弹窗里的位置，重进游戏才能看到新值） */
function fetchInAlignRows(): Promise<EquipInAlign[] | null> {
  if (inAlignLoading) return inAlignLoading;
  inAlignLoading = fetchInAlignGeometry().then((rows) => {
    inAlignLoading = null;
    return rows;
  });
  return inAlignLoading;
}

/**
 * 装备外观（边框 / 详情背景的映射与显示效果）：每次进图都拉（#739）
 *
 * 数据在快照的 `equipmentAppearance` 段里也有，但**快照进程内只拉一次** ——
 * 运营在管理端「显示效果」工作台拖完位置，验收动作是退回选角再进图（场景重载、JS 上下文不重来），
 * 只走快照就永远拿的是旧 effect，「保存没生效」与「口径不一致」长得一模一样。
 * 与外观 / 内观几何同一取向（都是人眼调参数），所以也走「每次进图」这条路。
 *
 * 失败只 warn：沿用快照里的值（那本来是一份完整数据），不挡进游戏。
 * 同样只取数据不落库 —— 这份新数据必须盖在快照的旧副本上，顺序见 `loadGameConfig`。
 */
function fetchAppearanceRows(): Promise<EquipmentAppearance | null> {
  if (appearanceLoading) return appearanceLoading;
  appearanceLoading = GameConfigApi.equipmentAppearance({ silent: true })
    .catch((error: unknown) => {
      // 留证据：404（服务端还是旧版本）会表现成「保存没生效」且日志空白
      console.warn("[config] 装备外观（边框 / 背景效果）拉取失败，沿用快照里的值：", error);
      return null;
    })
    .then((appearance: EquipmentAppearance | null) => {
      appearanceLoading = null;
      return appearance;
    }) as Promise<EquipmentAppearance | null>;
  return appearanceLoading;
}

/**
 * 只刷内观几何（角色信息弹窗每次打开前调一次，#527）
 *
 * 不复用 `inAlignLoading` 那次去重：那是「同一瞬进图」的合并，这里是**用户动作**要的
 * 新鲜数据，被上一次的 Promise 顶掉就等于没拉。永远发新请求、失败出声、永不抛。
 * @returns 应用完成（成功或失败）后 resolve —— 调用方要在这之后重建内观节点
 */
export function refreshInAlign(): Promise<void> {
  // 这条路径**当场就覆写**（那时物品总表早已就位，不存在 #2091 那个被重建冲掉的顺序问题）
  return fetchInAlignGeometry().then((rows) => {
    if (rows) {
      applyEquipInAlignRows(rows);
      applyFashionInAlignRows(rows);
    }
  });
}

/** 拉一次内观几何，只取行不覆写（失败 warn，不抛 —— 兜底是「按出厂几何画」） */
function fetchInAlignGeometry(): Promise<EquipInAlign[] | null> {
  return GameConfigApi.equipInAlign({ silent: true })
    .then((list) => list.list)
    .catch((error: unknown) => {
      // 内观失败只影响弹窗里的站位，不该拖累进游戏 —— 但要留证据：
      // 少了这一行，「服务端还是旧版本（404）」会表现成「保存没生效」且日志空白（#527）
      console.warn("[config] 内观几何拉取失败，按出厂几何画：", error);
      return null;
    });
}

/**
 * 拉一次快照（#1461 起每次进图都全量拉，不再有版本捷径 —— 理由见文件头）。
 *
 * 失败（网络或契约）**不置任何「已加载」标记**（本来也没有了）：下次进图必须重试，
 * 否则一次抖动就永久停在空表上，而玩家只会看到「背包空了」「技能点不出来」。
 * 同一次进图内的并发调用共享同一个 Promise（去重）。
 */
function loadSnapshotOnce(): Promise<GameConfigLoadResult> {
  if (snapshotLoading) return snapshotLoading;
  // target 是 ES2015（Cocos 打包基线），Promise 没有 .finally —— 用 then/catch 两段收尾
  snapshotLoading = GameConfigApi.snapshot({ silent: true })
    .then((snapshot: GameConfigSnapshot) => applyLoadedSnapshot(snapshot))
    .catch((error: unknown) => networkFailure(error))
    .then((result: GameConfigLoadResult) => {
      snapshotLoading = null;
      return result;
    }) as Promise<GameConfigLoadResult>;
  return snapshotLoading;
}

/** 快照到手：先过契约再落库（顺序不能反 —— applyConfigSnapshot 会再校验一次，双保险） */
function applyLoadedSnapshot(snapshot: GameConfigSnapshot): GameConfigLoadResult {
  const problems = checkSnapshotContract(snapshot);
  if (problems.length > 0) {
    // 服务端少发 / 发错段：这是 bug，不是「环境不好」。日志留全量明细，界面给一句话
    const message = getText("config_snapshot_incomplete", { detail: snapshotContractMessage(problems) });
    console.error(`[config] ${message}`, problems);
    return { ok: false, reason: "contract", problems, message };
  }
  try {
    applyConfigSnapshot(snapshot);
  } catch (error) {
    console.error("[config] 配置快照落库失败：", error);
    return { ok: false, reason: "contract", message: getText("config_snapshot_apply_failed", { detail: String((error as Error)?.message ?? error) }) };
  }
  // 技能与状态覆写的是数据表，而消费者读的是 configs/skill 的 Map ——
  // 不重建就还是旧副本（#367）
  rebuildSkills();
  console.log(`[config] 配置快照已落库（${snapshot.skills.length} 技能 / ${snapshot.equipments.length} 基础件 / ${snapshot.audio.length} 项音效 / ${snapshot.levelCurves.length} 段等级曲线）`);
  return { ok: true };
}

/**
 * 请求本身失败（服务端没起 / 断网 / 令牌失效 / 服务端拒答）
 *
 * **别用 `(error as Error).message` 取明细**（#1523）：请求层抛的是 `ApiError`，它没有
 * `message` 字段（可读文案在 `describe()` 里），照 Error 取只会得到 `[object Object]` ——
 * 服务端明明回了「装备规则行缺失…」，界面与日志里却是一团糊，排查时等于没有信息。
 *
 * 两类分开报：
 * - 服务端**拒答**（业务码 ≠ 0）说明配置 / 代码有问题，重试没用 → 按契约类报，文案用服务端原话；
 * - 传输层失败（连不上 / 超时 / 非包裹响应）→ 按 network 报，下次进图会重试。
 */
function networkFailure(error: unknown): GameConfigLoadResult {
  if (error instanceof ApiError) {
    if (error.kind === ApiErrorKind.Business) {
      console.error(`[config] 服务端拒绝下发配置快照（HTTP ${error.status} / 业务码 ${error.code}）：`, error.serverMessage);
      return { ok: false, reason: "contract", message: error.describe() };
    }
    const detail = error.describe();
    console.warn(`[config] 配置快照拉取失败（${error.kind}，将在下次进图重试）：`, detail);
    return { ok: false, reason: "network", message: getText("config_snapshot_unreachable_detail", { detail }) };
  }
  const detail = String((error as Error)?.message ?? error ?? "");
  console.warn("[config] 配置快照拉取失败（将在下次进图重试）：", error);
  return {
    ok: false,
    reason: "network",
    message: detail ? getText("config_snapshot_unreachable_detail", { detail }) : getText("config_snapshot_unreachable"),
  };
}
