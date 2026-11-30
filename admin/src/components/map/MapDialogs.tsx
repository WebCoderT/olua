import { useEffect, useState } from "react";
import { Modal } from "../Modal";
import { Badge, Button, EmptyState, Notice, tableClass, tdClass, thClass, theadClass } from "../ui";
import { monsterInfo, mapText, mapsApi, PERMISSION } from "../../api";
import type { MapCollision, MapDetail, MapNpc, MapSpawnArea, MapTeleport } from "../../api";
import { hasPermission } from "../../store/session";
import { toastError, toastSuccess } from "../../store/toast";
import { overflowText, overflowTitle } from "./bounds";
import { copyMapCollisions, readCollisionClipboard, type CollisionClipboard } from "./collisionClipboard";

/**
 * 地图观测弹窗（图层 / 点位 / 刷怪区 / 碰撞盒 / 场上怪物 / 数据来源）
 *
 * ## 为什么全塞进弹窗
 *
 * 这些块以前平铺在页面上，和玩法配置表单抢同一条滚动轴：看完「进入等级」再往下滚三屏
 * 才能看到「这张图的刷怪区长什么样」，而两者本来要一起判断（「50 级的图配了 3 个刷怪区，对么？」）。
 *
 * 主视图留「配置 + 地图」，其余按需打开 —— 打开的宽度按内容形态选：
 * 表格型（刷怪区 / 碰撞盒 / 点位）用 `lg`，数据来源与图层这种小表用 `md`。
 *
 * ## 每个弹窗都要能回答「这块数据是谁的」
 *
 * 只读区块最容易造成的误会是「页面显示的就是能改的」。所以每个标题下面都带一句来源
 * （客户端 TMX / 服务端库表），和页面的来源表口径一致。
 */

/** 行高亮：从图上点过来时，表里那一行要能被一眼找到（否则弹窗打开了还得自己找） */
function rowClass(active: boolean): string {
  return active ? `${tdClass} bg-gold/10` : tdClass;
}

export function LayersDialog({ open, detail, onClose }: { open: boolean; detail: MapDetail | null; onClose: () => void }) {
  return (
    <Modal open={open} title="图层" hint="来源：客户端 TMX —— 瓦片数据留在客户端资源包里，这里只列结构" size="md" onClose={onClose}>
      {!detail ? null : detail.layers.length === 0 ? (
        <EmptyState title="没有图层" description="这张图的 TMX 里没有 layer 节点" />
      ) : (
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>图层名</th>
              <th className={thClass}>格数</th>
            </tr>
          </thead>
          <tbody>
            {detail.layers.map((layer) => (
              <tr key={layer.name}>
                <td className={tdClass}>{layer.name}</td>
                <td className={tdClass}>
                  {layer.width} × {layer.height}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

/**
 * NPC 点位与复活点清单（读服务端 `map_npcs` / `maps.revive_*`，#672 起点位归后台）
 *
 * ## 为什么不再显示 TMX 的 npc 对象组
 *
 * #672 之前这里是「客户端资源对照」：TMX 里写了几个 NPC、几个复活点。但那已经是**旧口径**——
 * 点位现在由这张页面的画布写进库，客户端也只认快照。再把 TMX 的那份列出来，运维会看到两套
 * 不一致的数字（资源里 1 个、库里 0 个），而这页面的任务恰恰是「让它生效」，不是「对账」。
 * #676 起 TMX 里连对象组都没有了，所以也不再需要一处「对照」的地方。
 *
 * 坐标一律显示**世界坐标**（库里的口径，也是客户端消费的口径），与刷怪区表格对齐；
 * 画布上的点标记是 Tiled 口径（y 取反），两者是同一个点的两种写法 —— 弹窗里标了 `cy` 为负。
 */
export function NpcPointsDialog({
  open,
  detail,
  focusId,
  onEdit,
  onEditRevive,
  onClose,
}: {
  open: boolean;
  detail: MapDetail | null;
  /** 从图上点过来时高亮那一行（点位行 id，不是 Tiled 的 object id） */
  focusId?: number;
  /** 点「编辑」：上层打开 NPC 点位表单 */
  onEdit: (point: MapNpc) => void;
  /** 点复活点的「编辑」：上层切到复活点模式（页面上那条提示会指引点图） */
  onEditRevive: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="NPC 点位与复活点"
      hint="数据来自服务端（map_npcs / maps.revive_cx,cy）。坐标是世界坐标：原点 = 地图左上角、y 轴向上，故 cy 为负 —— 与画布上差一次 y 取反"
      size="lg"
      onClose={onClose}
    >
      {!detail ? null : (
        <div className="space-y-3">
          <section>
            <h4 className="mb-1 text-xs text-ink-3">
              NPC 点位 <span className="text-ink-6">（{detail.npcPoints.length}）</span>
            </h4>
            {detail.npcPoints.length === 0 ? (
              <EmptyState title="这张图没有 NPC" description="安全地图一般只有复活点；要加就点页面上「放置 NPC」，在图上点一下" />
            ) : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead className={theadClass}>
                    <tr>
                      <th className={thClass}>#</th>
                      <th className={thClass}>NPC</th>
                      <th className={thClass}>世界坐标</th>
                      <th className={thClass}>在图内</th>
                      <th className={thClass}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.npcPoints.map((point) => (
                      <tr key={point.id}>
                        <td className={rowClass(point.id === focusId)}>{point.id}</td>
                        <td className={rowClass(point.id === focusId)}>
                          {point.npcLabel} <span className="text-ink-6">({point.npcId})</span>
                        </td>
                        <td className={rowClass(point.id === focusId)}>
                          ({point.cx}, {point.cy})
                        </td>
                        <td className={rowClass(point.id === focusId)}>
                          <InBoundsCell inBounds={point.inBounds} />
                        </td>
                        <td className={tdClass}>
                          <Button variant="ghost" onClick={() => onEdit(point)}>
                            编辑
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h4 className="mb-1 text-xs text-ink-3">复活点</h4>
            {!detail.revivePoint ? (
              <EmptyState title="这张图没有复活点" description="没有复活点的图，玩家死在这里会退回上一次的复活点 —— 点页面上「设复活点」，在图上点一下即可" />
            ) : (
              <table className={tableClass}>
                <thead className={theadClass}>
                  <tr>
                    <th className={thClass}>世界坐标</th>
                    <th className={thClass}>在图内</th>
                    <th className={thClass}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className={tdClass}>
                      ({detail.revivePoint.cx}, {detail.revivePoint.cy})
                    </td>
                    <td className={tdClass}>
                      <InBoundsCell inBounds={detail.revivePoint.inBounds} />
                    </td>
                    <td className={tdClass}>
                      <Button variant="ghost" onClick={onEditRevive}>
                        去图上挪
                      </Button>
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}

/** 「在图内」单元格：判据来自服务端 `inBounds`（点位没有 overflow 量，只有一个是非） */
function InBoundsCell({ inBounds }: { inBounds: boolean }) {
  return inBounds ? <Badge tone="jade">在图内</Badge> : <Badge tone="ember">越界</Badge>;
}

/**
 * 这张图的传送点清单（服务端 `map_teleports`，#1472）
 *
 * 一行 = 一扇门：踩在本图某个点上 → 传到某张图。外观（素材 / 光效 / 缩放）不在这里，
 * 它归模板（`teleports`），要改去「传送点管理」页 —— 所以表格里只留「模板 #id + 模板名」
 * 当标识，改外观不会在两张页面各说一遍。
 *
 * 坐标一律是世界坐标（库里的口径、客户端消费的口径），与 NPC 点位 / 碰撞盒表格对齐；
 * 画布上的标记是 Tiled 口径（y 取反）。
 *
 * **落点是派生的**（#1587）：`toX / toY` = 目标图那扇回程门的进门站位。所以「去向」那列
 * 除了坐标，还要把人怎么被送过去的依据写出来（`landingFrom`）：有回程门 = 正常，
 * 缺回程门 = 暂用目标图复活点 / 图心（标黄，提示去对面补一扇）。
 */
export function TeleportsDialog({
  open,
  detail,
  onEdit,
  onClose,
}: {
  open: boolean;
  detail: MapDetail | null;
  /** 点「编辑」：上层打开传送点放置表单 */
  onEdit: (row: MapTeleport) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="这张图的传送点"
      hint="来源：服务端 map_teleports（放置行）。外观在「传送点管理」的模板里改；落点不在这里配 —— 它恒等于目标图那扇回程门的进门站位"
      size="lg"
      onClose={onClose}
    >
      {!detail ? null : detail.teleports.length === 0 ? (
        <EmptyState
          title="这张图还没有传送点"
          description="点页面上的「放置传送点」模式，在图上点一下 → 选模板与目标图（进门站位默认在门下方，可在画布上拖）"
        />
      ) : (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>#</th>
                <th className={thClass}>名字</th>
                <th className={thClass}>模板</th>
                <th className={thClass}>入口（本图）</th>
                <th className={thClass}>进门站位</th>
                <th className={thClass}>去向（落点）</th>
                <th className={thClass}>操作</th>
              </tr>
            </thead>
            <tbody>
              {detail.teleports.map((row) => (
                <tr key={row.id}>
                  <td className={tdClass}>{row.id}</td>
                  <td className={tdClass}>{row.label}</td>
                  <td className={`${tdClass} legend-num text-ink-4`}>#{row.teleportId}</td>
                  <td className={`${tdClass} legend-num`}>
                    ({row.x}, {row.y})
                    <span className="ml-1.5">
                      <InBoundsCell inBounds={row.inBounds} />
                    </span>
                  </td>
                  <td className={`${tdClass} legend-num`}>
                    ({row.landX}, {row.landY})
                    {row.standInBounds ? null : (
                      <span className="ml-1.5">
                        <Badge tone="ember">越界</Badge>
                      </span>
                    )}
                  </td>
                  <td className={tdClass}>
                    {mapText(row.toMapId)} <span className="legend-num text-ink-4">({row.toX}, {row.toY})</span>
                    <div className="mt-0.5">
                      <LandingSourceBadge row={row} />
                    </div>
                  </td>
                  <td className={tdClass}>
                    <Button variant="ghost" onClick={() => onEdit(row)}>
                      编辑
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/** 落点的依据（#1587）：回程门的进门站位 / 缺回程门时退到哪 */
function LandingSourceBadge({ row }: { row: MapTeleport }) {
  if (row.landingFrom === "pair") {
    return <Badge tone="jade">回程门 #{row.backTeleportId}</Badge>;
  }
  if (row.landingFrom === "revive") {
    return <Badge tone="warn">缺回程门 · 暂用复活点</Badge>;
  }
  return <Badge tone="warn">缺回程门 · 暂用图心</Badge>;
}

/**
 * 刷怪区清单（服务端 `map_spawn_areas`，世界坐标）
 *
 * #667 起这张表由后台绘制写入，TMX 的 `monster` 组不再是来源 —— 所以原来那列
 * 「Tiled 原始矩形 + 与实线重合」的对照已经删掉：没有第二份真相，也就没什么可对的。
 * 行尾的「编辑」直接打开表单（删除也在表单里，删除路径只留一处）。
 */
export function SpawnAreasDialog({
  open,
  detail,
  focusId,
  onEdit,
  onClose,
}: {
  open: boolean;
  detail: MapDetail | null;
  focusId?: number;
  /** 点「编辑」：上层打开表单（弹窗自己关闭） */
  onEdit: (area: MapSpawnArea) => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="刷怪区"
      hint="数据来自服务端 map_spawn_areas（世界坐标：原点左上、y 轴向上，cy 为负）。「在图内」由服务端按地图尺寸判 —— 新建 / 修改时越界会被直接拒，这里出现红色只会是历史数据"
      size="xl"
      onClose={onClose}
    >
      {!detail ? null : detail.spawnAreas.length === 0 ? (
        <EmptyState
          title="没有刷怪区"
          description={
            detail.type === "0"
              ? "这张图是安全地图，不刷怪（服务端不允许建区）：要在这张图上刷怪，先把「类型」改成野外 / Boss 地图"
              : "这张图还没有刷怪区；点「绘制刷怪区」，在底图上拖一个框就能加"
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>#</th>
                <th className={thClass}>区域名</th>
                <th className={thClass}>怪物</th>
                <th className={thClass}>数量</th>
                <th className={thClass}>世界中心</th>
                <th className={thClass}>尺寸</th>
                <th className={thClass}>在图内</th>
                <th className={thClass}>操作</th>
              </tr>
            </thead>
            <tbody>
              {detail.spawnAreas.map((area) => {
                return (
                  <tr key={area.id}>
                    <td className={rowClass(area.id === focusId)}>{area.id}</td>
                    <td className={rowClass(area.id === focusId)}>{area.name}</td>
                    <td className={rowClass(area.id === focusId)}>
                      {area.monsterLabel} <span className="text-ink-6">({area.monsterKey})</span>
                      {monsterInfo(area.monsterKey)?.level !== undefined ? (
                        <span className="ml-1.5 text-ink-6">Lv.{monsterInfo(area.monsterKey)!.level}</span>
                      ) : null}
                    </td>
                    <td className={rowClass(area.id === focusId)}>
                      {area.min}~{area.max}
                    </td>
                    <td className={rowClass(area.id === focusId)}>
                      ({area.cx}, {area.cy})
                    </td>
                    <td className={rowClass(area.id === focusId)}>
                      {area.w} × {area.h}
                    </td>
                    <td className={rowClass(area.id === focusId)}>
                      {area.inBounds ? (
                        <Badge tone="jade">在图内</Badge>
                      ) : (
                        <span className="flex flex-wrap items-center gap-1.5 text-[11px]" title={overflowTitle(area)}>
                          <Badge tone="ember">越界</Badge>
                          <span className="font-mono text-ember-hi">{overflowText(area)}</span>
                        </span>
                      )}
                    </td>
                    <td className={tdClass}>
                      <Button variant="ghost" onClick={() => onEdit(area)}>
                        编辑
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function WorldMonstersDialog({ open, detail, onClose }: { open: boolean; detail: MapDetail | null; onClose: () => void }) {
  return (
    <Modal
      open={open}
      title="场上怪物"
      hint="来源：服务端 world_monsters（世界实例）。按区服聚合 —— 只有活着的人才会让这张图有实例"
      size="md"
      onClose={onClose}
    >
      {!detail ? null : detail.worldMonsters.length === 0 ? (
        <EmptyState title="当前没有实例" description="世界没跑过这张图，或者进程刚重启还没播种" />
      ) : (
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>区服</th>
              <th className={thClass}>实例数</th>
              <th className={thClass}>存活</th>
            </tr>
          </thead>
          <tbody>
            {detail.worldMonsters.map((item) => (
              <tr key={item.zoneId}>
                <td className={tdClass}>{item.zoneId} 区</td>
                <td className={tdClass}>{item.total}</td>
                <td className={tdClass}>
                  {item.alive} / {item.total}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

/**
 * 碰撞盒清单（读服务端 `map_collisions`，#676 起碰撞归后台）
 *
 * 一张图几十到两百多个盒子，画布上只能看出「哪里不能走」，改的时候要按 id 找 ——
 * 所以给一张表：点一行 → 关掉本弹窗、在画布上打开那个盒子的表单（矩形同时高亮）。
 *
 * ## 复制 / 粘贴（#1560）
 *
 * `maps.src_map_id`（#1401）让一张客户端 TMX 复用出多张服务端地图，几何完全一样，
 * 但碰撞盒挂在 `map_id` 上 —— 同一套墙本来要每张派生图各画一遍。这里给「复制本图全部」
 * 与「粘贴到本图」：复制一次可以连续粘到多张图（剪贴板**不清空**，存 localStorage，
 * 跨图跳转 / 刷新都还在）。
 *
 * 粘贴有两个写入模式，对应两种真实意图：
 * - **追加**：本图原来没有碰撞（首次铺开），或故意叠加；
 * - **清空后粘贴**：把本图的碰撞对齐成剪贴板那一份（重贴同一批不产生重复块）。
 *
 * 本图已有碰撞 / 两图尺寸不同时先弹确认 —— 前者是两个模式差别最大的时候，
 * 后者是「坐标按原样写入，可能整块在图外」的唯一提示时机。
 */
export function CollisionsDialog({
  open,
  detail,
  focusId,
  onEdit,
  onChanged,
  onClose,
}: {
  open: boolean;
  detail: MapDetail | null;
  focusId?: number;
  onEdit: (box: MapCollision) => void;
  /** 粘贴成功后回调（上层据此刷新详情；弹窗保持打开，新行立刻出现在表里） */
  onChanged: () => void;
  onClose: () => void;
}) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  /** 剪贴板内容（localStorage 读出来；别的标签页复制过，这里重开弹窗时重新读） */
  const [clip, setClip] = useState<CollisionClipboard | null>(null);
  const [askingPaste, setAskingPaste] = useState(false);
  const [pasting, setPasting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setClip(readCollisionClipboard());
    setAskingPaste(false);
  }, [open]);

  const copyAll = () => {
    if (!detail) return;
    const next = copyMapCollisions(detail);
    if (!next) {
      toastError("这张图还没有碰撞格子，没有可复制的内容");
      return;
    }
    setClip(next);
    toastSuccess(`已复制 ${next.polygons.length} 块碰撞（可以继续粘到其它复用同一份地图的图）`);
  };

  /** 尺寸不同 = 大概率不是同一份 TMX：仍允许粘（数据层允许跨边界），但要人看一眼 */
  const sizeDiffers = !!detail && !!clip && (clip.width !== detail.width || clip.height !== detail.height);

  const paste = async (mode: "append" | "replace") => {
    if (!clip || !detail || pasting) return;
    setPasting(true);
    try {
      const saved = await mapsApi.createCollisions(detail.id, { polygons: clip.polygons, mode });
      setAskingPaste(false);
      toastSuccess(
        mode === "replace"
          ? `已用 ${saved.created.length} 块覆盖本图碰撞（清掉原有 ${saved.replaced} 块）`
          : `已粘贴 ${saved.created.length} 块碰撞，本图共 ${detail.collisions.length + saved.created.length} 块`,
      );
      onChanged();
    } catch {
      /* 错误已由请求层统一提示（第 k 块不合法 / 图不存在等都有中文文案） */
    } finally {
      setPasting(false);
    }
  };

  const startPaste = () => {
    if (!clip || !detail) return;
    // 本图还是空的、尺寸也一致 = 首次铺开，没有可误解的地方，直接贴；
    // 其余情况先确认（追加 / 清空是两种意图，手滑选错要删两百块）
    if (detail.collisions.length === 0 && !sizeDiffers) void paste("append");
    else setAskingPaste(true);
  };

  return (
    <>
      <Modal
        open={open}
        title={`碰撞盒（${detail?.collisions.length ?? 0}）`}
        hint="来源：服务端 map_collisions 表 —— 在画布上连点顶点、点第一个点闭合成多边形。坐标是世界坐标（原点 = 地图左上角、y 向上），允许超出地图边界（四面围墙就在图外）"
        size="lg"
        onClose={onClose}
        footer={
          <>
            <Button
              variant="ghost"
              className="mr-auto"
              disabled={!detail || (detail.collisions.length === 0)}
              title={
                !detail || detail.collisions.length === 0
                  ? "这张图还没有碰撞格子"
                  : "把本图全部碰撞放进剪贴板（不写库），可以粘到复用同一份地图的其它图"
              }
              onClick={copyAll}
            >
              复制本图全部（{detail?.collisions.length ?? 0} 块）
            </Button>
            {clip ? (
              <Button
                variant="outline"
                disabled={!detail || !canWrite || pasting}
                loading={pasting}
                title={`来自 #${clip.fromMapId}「${clip.fromLabel}」的 ${clip.polygons.length} 块碰撞；粘贴后剪贴板保留，可以继续粘到其它图`}
                onClick={startPaste}
              >
                粘贴 {clip.polygons.length} 块（来自 #{clip.fromMapId}）
              </Button>
            ) : (
              <span className="text-[11px] text-ink-5">剪贴板是空的：先在另一张图点「复制本图全部」</span>
            )}
            <Button variant="ghost" onClick={onClose}>
              关闭
            </Button>
          </>
        }
      >
        {!detail ? null : detail.collisions.length === 0 ? (
          <EmptyState
            title="这张图没有碰撞盒"
            description={
              clip
                ? `没有阻挡 = 玩家和挂机寻路都可以直接穿过去。剪贴板里有 ${clip.polygons.length} 块（来自 #${clip.fromMapId}），可以直接粘贴过来。`
                : "没有阻挡 = 玩家和挂机寻路都可以直接穿过去"
            }
          />
        ) : (
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>#</th>
                <th className={thClass}>顶点（世界坐标）</th>
                <th className={thClass}>包围盒</th>
                <th className={thClass}>位置</th>
                <th className={thClass} />
              </tr>
            </thead>
            <tbody>
              {detail.collisions.map((box) => {
                const xs = box.points.map((p) => p[0]);
                const ys = box.points.map((p) => p[1]);
                const bbox =
                  xs.length > 0 ? `${Math.round(Math.max(...xs) - Math.min(...xs))} × ${Math.round(Math.max(...ys) - Math.min(...ys))}` : "—";
                return (
                  <tr key={box.id}>
                    <td className={rowClass(box.id === focusId)}>{box.id}</td>
                    <td className={rowClass(box.id === focusId)}>
                      {box.points.length} 个顶点（首 {box.points[0]?.[0] ?? "—"}, {box.points[0]?.[1] ?? "—"}）
                    </td>
                    <td className={rowClass(box.id === focusId)}>{bbox}</td>
                    <td className={rowClass(box.id === focusId)}>
                      {box.fullyOutside ? <Badge tone="ember">整块在图外（看不见）</Badge> : <span className="text-ink-5">图内 / 跨边界</span>}
                    </td>
                    <td className={rowClass(box.id === focusId)}>
                      <Button variant="ghost" onClick={() => onEdit(box)}>
                        编辑
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Modal>

      <Modal
        open={askingPaste}
        title={`粘贴 ${clip?.polygons.length ?? 0} 块碰撞到这张图？`}
        hint={`来源：#${clip?.fromMapId ?? ""}「${clip?.fromLabel ?? ""}」`}
        size="sm"
        onClose={() => (pasting ? undefined : setAskingPaste(false))}
        footer={
          <>
            <Button variant="ghost" disabled={pasting} onClick={() => setAskingPaste(false)}>
              取消
            </Button>
            <Button variant="outline" disabled={pasting} onClick={() => void paste("append")}>
              追加（共 {(detail?.collisions.length ?? 0) + (clip?.polygons.length ?? 0)} 块）
            </Button>
            <Button disabled={pasting} loading={pasting} onClick={() => void paste("replace")}>
              清空后粘贴（只留 {clip?.polygons.length ?? 0} 块）
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs text-ink-4">
          <p>
            本图现有 <span className="font-mono text-ink-2">{detail?.collisions.length ?? 0}</span> 块碰撞，
            剪贴板里有 <span className="font-mono text-ink-2">{clip?.polygons.length ?? 0}</span> 块。
          </p>
          <p>
            <span className="text-ink-2">追加</span>：保留现有碰撞，把剪贴板里的接在后面 ——
            同一批贴第二次会产生重复块（画面上看不出来，但列表会翻倍）。
          </p>
          <p>
            <span className="text-ink-2">清空后粘贴</span>：先删掉本图现有碰撞再写入 ——
            想让本图与来源图完全一致、或者手滑贴重了，选这个。
          </p>
          {sizeDiffers ? (
            <Notice tone="warn" title="两张图的像素尺寸不同">
              来源图 {clip?.width ?? 0} × {clip?.height ?? 0}，本图 {detail?.width ?? 0} × {detail?.height ?? 0}。
              顶点按原样写入、不做缩放，可能有一批整块落在图外（列表会标「看不见」）。
              如果不是同一份地图文件复用出来的图，先确认坐标口径。
            </Notice>
          ) : null}
          <p className="text-ink-5">
            粘贴一次最多支持 500 块；写入后客户端要进图 / 重进才生效（与单块编辑同一时机）。
          </p>
        </div>
      </Modal>
    </>
  );
}

export function SourcesDialog({ open, detail, onClose }: { open: boolean; detail: MapDetail | null; onClose: () => void }) {
  return (
    <Modal
      open={open}
      title="数据来源"
      hint="这一页每个数字是谁的 —— 来源不同，能不能改也不同（只有「服务端库表」里的玩法配置能在这里改）"
      size="lg"
      onClose={onClose}
    >
      {!detail ? null : (
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>数据块</th>
              <th className={thClass}>类别</th>
              <th className={thClass}>文件 / 表</th>
              <th className={thClass}>说明</th>
            </tr>
          </thead>
          <tbody>
            {detail.sources.map((source) => (
              <tr key={source.section} className="align-top">
                <td className={tdClass}>{source.label}</td>
                <td className={tdClass}>
                  {/* 只有两类（#655 起「生成快照」这一类随数据落库消失）；未知值按库表兜底显示原文 */}
                  <Badge tone={source.origin === "config" ? "warn" : "jade"}>
                    {source.origin === "config" ? "客户端资源" : "服务端库表"}
                  </Badge>
                </td>
                <td className={`${tdClass} font-mono text-[11px]`}>{source.ref}</td>
                <td className={`${tdClass} whitespace-normal text-ink-4`}>{source.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
