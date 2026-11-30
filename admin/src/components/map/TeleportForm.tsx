import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MapDetail, MapTeleport, Teleport } from "../../api";
import {
  ensureMapCatalog,
  mapCatalogReady,
  mapCatalogVersion,
  mapIds,
  mapText,
  mapsApi,
  PERMISSION,
  subscribeMapCatalog,
  teleportsApi,
} from "../../api";
import { hasPermission } from "../../store/session";
import { toastSuccess } from "../../store/toast";
import { ConfirmDialog } from "../ConfirmDialog";
import { FrameAnimation } from "../FrameAnimation";
import { Modal } from "../Modal";
import { Button, Field, Input, Notice, Select, Spinner } from "../ui";
import { worldPointOf, type DrawPoint } from "./MapCanvas";
// 跨端直引：进门站位的默认算法只留服务端那一份，页面不复制（#1649，与 api/gameData.ts 直引 game-enums 同法）
import { defaultTeleportStand } from "../../../../server/src/common/constants/teleport";

/**
 * 地图传送点表单（#1472：模板是「外观」，这里填「哪一点 → 哪张图」+ 这扇门的进门站位）
 *
 * ## 两种打开方式，同一份表单
 *
 * - **新建**：画布 `teleport` 模式点空白 → 传 `draft`（Tiled 口径，入口位置已定）；
 * - **编辑**：点图上已有的传送点 → 传 `row`（服务端那一行，世界坐标）。
 *
 * ## 为什么目标图在这里填
 *
 * 「通向哪里」只在**放置**上有意义：同一套传送门素材，主城东门通洞穴、西门通野外，
 * 模板页填不了这件事（它不知道自己在几张图上）。所以模板页只管外观，去向是这张表单的全部。
 *
 * ## 落点不在这里填（#1587）
 *
 * A→B 的落点恒等于 B 图「通向 A 的那扇门」的**进门站位** —— 那是每扇门自带的一个点
 * （别的图传到这扇门时玩家站哪），在画布上拖、或者在这里填。所以这张表单只配
 * 「本图这扇门的位置」与「它自己的进门站位」，**没有「目标图落点」这一组输入**：
 * 填了也不会生效，只会和对面那扇门的站位打架。
 *
 * 目标图还没建回程门时（单边先建），落点暂退目标图复活点（再退图心）——
 * 表单里会把「落点从哪来」写出来，不用去对面那张图确认。
 *
 * ## 进门站位预填（#1649）
 *
 * 放置时直接把「门正下方 48px」填进输入框（库里现存的门全是这个偏移），
 * 而不是像以前那样留空、等保存后由服务端补 —— 运营看得见才能判断要不要挪。
 * 算法不复制：直引服务端的 `defaultTeleportStand`（`common/constants/teleport`），
 * 所以「表单里显示的值」与「不填时落库的值」永远一致。
 *
 * 入口坐标一改，站位还处在自动状态就跟着重算（门挪了，默认站位自然跟着走）；
 * 运营手改过站位就解耦，之后挪入口不再覆盖他的输入。编辑态读库原值，不预填不跟随 ——
 * 那是运营上次定下的站位，不该因为改了入口被悄悄挪走。
 *
 * ## 目标图不猜默认值（#1555）
 *
 * 新建时目标图**留空**（下拉停在「挑一张目标图…」），必须自己选 —— 以前这里取
 * 「名录里第一张不是本图的」，名录按 id 升序，于是每张图上放传送点都预填同一张
 * （00001 桃源山脉）；名录还没拉回来时更糟：`mapIds()` 是空数组，兜底成 `mapId`，
 * 目标图变成**当前图自己**、落点退成 (0,0)，而且名录晚到也不会纠正（`toMapId` 非空）。
 * 一个指向错误地图的传送门比「多选一步」贵得多，所以宁可留空。
 *
 * 名录是异步的：`useSyncExternalStore` 订阅版本号（落地后重渲），提示文案再按
 * `mapCatalogReady()` 分开「正在读取」与「还没有地图」—— 不要拿空数组猜。
 *
 * ## 不在页面判越界
 *
 * 「入口在本图内」「进门站位在本图内」都是服务端按图尺寸算的（`requirePointInBounds`），
 * 页面上只把目标图的尺寸写出来给人看 —— 页面再算一遍就是第二个口径。
 */
export function TeleportPlacementFormDialog({
  open,
  mapId,
  detail,
  row,
  draft,
  onClose,
  onSaved,
}: {
  open: boolean;
  mapId: string;
  detail: MapDetail;
  /** 编辑态：服务端已有的那一行 */
  row: MapTeleport | null;
  /** 新建态：画布上点出来的入口（Tiled 口径） */
  draft: DrawPoint | null;
  onClose: () => void;
  /** 保存 / 删除成功后回调（上层据此刷新详情并提示） */
  onSaved: (message: string) => void;
}) {
  const canWrite = hasPermission(PERMISSION.GAME_CONFIG_WRITE);
  // 名录（目标图下拉的选项 + 目标图尺寸）是异步来的：订阅版本号，落地后这里重渲
  useSyncExternalStore(subscribeMapCatalog, mapCatalogVersion);
  const targets = mapIds();

  /** 传送点模板清单（null = 还没拉回来；每次开弹窗现拉，模板页刚建的立刻可选） */
  const [templates, setTemplates] = useState<Teleport[] | null>(null);
  const [teleportId, setTeleportId] = useState("");
  const [label, setLabel] = useState("");
  /** 入口（本图，Tiled 口径） */
  const [x, setX] = useState("0");
  const [y, setY] = useState("0");
  const [toMapId, setToMapId] = useState("");
  /**
   * 进门站位（本图，Tiled 口径）
   *
   * 新建时预填「门正下方 48px」，可以改；清空 = 不提交这两个字段 —— 服务端新建时按同一
   * 规则补、编辑时保留原值（`map.service.standOf`）。
   */
  const [landX, setLandX] = useState("");
  const [landY, setLandY] = useState("");
  /**
   * 站位是否还处在「跟着入口自动算」的状态（#1649）
   *
   * 放置时预填；运营一旦手改站位就置 false，之后挪入口不再覆盖他的输入。
   * 编辑态从库里读原值，一律 false。
   */
  const standFollowsEntry = useRef(false);
  /**
   * 目标图里「通向本图」的那扇门（#1587）：`undefined` = 正在读，`null` = 目标图还没有
   *
   * 只用来把「落点会落在哪」显示出来 —— 落点本身由服务端算，页面不参与决定。
   */
  const [backDoor, setBackDoor] = useState<MapTeleport | null | undefined>(null);
  const [saving, setSaving] = useState(false);
  const [askingDelete, setAskingDelete] = useState(false);

  /** 打开时重置：编辑读那一行，新建用画布落点；进门站位编辑态读库、新建态按入口预填（#1649） */
  useEffect(() => {
    if (!open) return;
    void ensureMapCatalog();
    setTemplates(null);
    teleportsApi
      .list({ size: 100 })
      .then((page) => setTemplates(page.list))
      .catch(() => setTemplates([]));

    // 入口/站位在库里是世界坐标（cy 为负），表单上一律 Tiled 口径（y 向下为正）
    const entry = row ? { x: row.x, y: -row.y } : draft;
    setX(String(round(entry?.x ?? 0)));
    setY(String(round(entry?.y ?? 0)));
    setTeleportId(row ? String(row.teleportId) : "");
    setLabel(row?.label ?? "");
    // 目标图：编辑用那一行；新建**留空**（#1555：不拿异步名录猜默认值，见文件头）
    const target = row?.toMapId ?? "";
    setToMapId(target);
    // 进门站位：编辑态读库原值；新建态按入口算默认（#1649：门正下方 48px，贴底边翻到门后）
    if (row) {
      setLandX(String(round(row.landX)));
      setLandY(String(round(-row.landY)));
      standFollowsEntry.current = false;
    } else {
      const stand = draft
        ? defaultTeleportStand({ cx: draft.x, cy: -draft.y }, { width: detail.width, height: detail.height })
        : null;
      setLandX(stand ? String(round(stand.cx)) : "");
      setLandY(stand ? String(round(-stand.cy)) : "");
      standFollowsEntry.current = stand !== null;
    }
    setAskingDelete(false);
    // 只跟开合与目标行 / 落点 / 本图尺寸走：把 toMapId / x / y 放进来会让「用户正在输入」被自己覆盖
  }, [open, row?.id, draft?.x, draft?.y, detail.width, detail.height]);

  /**
   * 拉目标图的传送点清单，找出「通向本图」的那扇门（#1587）
   *
   * 换目标图就要重拉：上一次那张图的门跟这次无关。读失败按「没有回程门」处理 ——
   * 只是少一行提示，不该挡住保存（真正的判断在服务端）。
   */
  useEffect(() => {
    if (!open || !toMapId) {
      setBackDoor(null);
      return;
    }
    let alive = true;
    setBackDoor(undefined);
    mapsApi
      .detail(toMapId)
      .then((target) => {
        if (alive) setBackDoor(target.teleports.find((item) => item.toMapId === mapId) ?? null);
      })
      .catch(() => {
        if (alive) setBackDoor(null);
      });
    return () => {
      alive = false;
    };
  }, [open, toMapId, mapId]);

  if (!open) return null;

  const entryOk = Number.isFinite(Number(x)) && Number.isFinite(Number(y));
  /**
   * 站位没填（任一格为空即算没填）= 服务端按默认规则补，合法
   *
   * 半个坐标没有意义：以前「清空 x、留着 y」会被 `Number("") === 0` 当成 x=0 提交，
   * 落成一个贴左边缘的怪站位。服务端 `standOf` 对「只给一个」本来就是按没给处理，
   * 页面这里对齐它（#1649）。
   */
  const landBlank = landX.trim() === "" || landY.trim() === "";
  const landOk = landBlank || (Number.isFinite(Number(landX)) && Number.isFinite(Number(landY)));
  const entryWorld = entryOk ? worldPointOf({ x: Number(x), y: Number(y) }) : null;
  const landWorld = landBlank ? null : landOk ? worldPointOf({ x: Number(landX), y: Number(landY) }) : null;
  const valid = teleportId !== "" && toMapId !== "" && !!entryWorld && landOk;
  const chosen = templates?.find((item) => String(item.id) === teleportId) ?? null;

  /** 换目标图：落点由对面那扇门决定，这里只换图（站位属于本图的这扇门，不跟着变） */
  const pickTarget = (next: string) => {
    setToMapId(next);
  };

  /**
   * 改入口坐标（#1649）：站位还在自动状态就跟着重算
   *
   * 门挪了，默认站位自然跟着走；运营手改过站位（`standFollowsEntry` 已 false）就不再动它。
   * 写在 onChange 而不是 effect 里：effect 在打开弹窗那一次会先跑、拿到初始化前的 (0,0)，
   * 反过来把刚预填好的值覆盖掉。
   */
  const onEntryChange = (nextX: string, nextY: string) => {
    setX(nextX);
    setY(nextY);
    if (!standFollowsEntry.current) return;
    const px = Number(nextX);
    const py = Number(nextY);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const stand = defaultTeleportStand({ cx: px, cy: -py }, { width: detail.width, height: detail.height });
    setLandX(String(round(stand.cx)));
    setLandY(String(round(-stand.cy)));
  };

  const submit = async () => {
    if (!valid || saving || !entryWorld) return;
    setSaving(true);
    try {
      const body = {
        teleportId: Number(teleportId),
        // 空串交给服务端回落模板名（清空显示名 = 「跟模板叫一样的」）
        label: label.trim(),
        x: entryWorld.cx,
        y: entryWorld.cy,
        toMapId,
        // 留空就不传：服务端按门位置算默认站位（贴底边会自动翻到门后，页面上算不出来）
        ...(landWorld ? { landX: landWorld.cx, landY: landWorld.cy } : {}),
      };
      const saved = row
        ? await mapsApi.updateTeleport(mapId, String(row.id), body)
        : await mapsApi.createTeleport(mapId, body);
      toastSuccess(`传送点「${saved.label}」已${row ? "更新" : "放置"}：通往 ${mapText(saved.toMapId)}`);
      onSaved(`${row ? "已更新" : "已放置"}传送点「${saved.label}」`);
      // 成功即关表单（与 NPC 点位同一收尾）：留着只会让人以为没生效，再点一次就是重复放置
      onClose();
    } catch {
      /* 错误已由请求层统一提示（模板不存在 / 目标图不存在 / 越界都有中文文案） */
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!row || saving) return;
    setSaving(true);
    try {
      await mapsApi.deleteTeleport(mapId, String(row.id));
      toastSuccess(`传送点「${row.label}」已从这张图移除`);
      onSaved(`已移除传送点「${row.label}」`);
      onClose();
    } catch {
      /* 同上 */
    } finally {
      setSaving(false);
      setAskingDelete(false);
    }
  };

  return (
    <>
      <Modal
        open
        title={row ? `传送点 #${row.id}「${row.label}」` : "在这张图放一处传送点"}
        hint={
          row
            ? "整份覆盖：模板、显示名、入口、目标图与进门站位一次提交（落点由对面那扇门决定，这里改不了）。已经在图里的人要换图 / 重进才生效。"
            : "入口位置已经带上了，这里选「哪套传送点」与「通向哪张图」；进门站位已按门正下方 48px 填好，需要就改。"
        }
        size="md"
        onClose={onClose}
        footer={
          <>
            {row ? (
              <Button variant="ghost" className="mr-auto text-ember-hi" disabled={saving} onClick={() => setAskingDelete(true)}>
                从这张图移除
              </Button>
            ) : null}
            <Button variant="outline" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button disabled={!valid || saving || !canWrite} loading={saving} onClick={() => void submit()}>
              {row ? "保存改动" : "放下"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4">
            <Info label="入口（Tiled）" value={`${round(Number(x) || 0)}, ${round(Number(y) || 0)}`} />
            <Info label="入口（入库世界坐标）" value={entryWorld ? `${entryWorld.cx}, ${entryWorld.cy}` : "—"} />
          </div>

          <Field label="传送点（模板）">
            {templates === null ? (
              <div className="flex items-center gap-2 px-1 py-2 text-[11px] text-ink-5">
                <Spinner /> 正在读传送点模板…
              </div>
            ) : templates.length === 0 ? (
              <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4">
                还没有任何传送点模板 —— 先去「传送点管理」建一个（名字 + 素材），再回来摆到图上。
              </p>
            ) : (
              <div className="flex items-center gap-2">
                <Select value={teleportId} onChange={(event) => setTeleportId(event.target.value)}>
                  <option value="">挑一个模板…</option>
                  {templates.map((item) => (
                    <option key={item.id} value={String(item.id)}>
                      #{item.id} {item.label}
                      {item.src ? "" : "（未配素材）"}
                    </option>
                  ))}
                </Select>
                {chosen?.src ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <FrameAnimation atlas={chosen.src} size={40} alt={chosen.label} />
                    {chosen.effect ? <FrameAnimation atlas={chosen.effect} size={40} alt={chosen.effect} /> : null}
                  </div>
                ) : null}
              </div>
            )}
            {chosen && !chosen.src ? (
              <p className="mt-1 text-[11px] text-warn-hi">这套模板没配素材：进游戏能踩但看不到传送门 —— 去模板页补一张图集</p>
            ) : null}
          </Field>

          <Field label="显示名（留空 = 跟模板名）">
            <Input value={label} placeholder={chosen?.label ?? "跟模板名"} onChange={(event) => setLabel(event.target.value)} />
          </Field>

          <div className="grid grid-cols-2 gap-2">
            <Field label="入口 x（本图，左上角原点）">
              <Input type="number" value={x} onChange={(event) => onEntryChange(event.target.value, y)} />
            </Field>
            <Field label="入口 y（向下为正）">
              <Input type="number" value={y} onChange={(event) => onEntryChange(x, event.target.value)} />
            </Field>
          </div>
          <p className="-mt-1.5 text-[11px] text-ink-5">
            入口必须落在本图 [0, {detail.width}] × [0, {detail.height}] 内（地图像素；越界由服务端拒）
          </p>

          <Field label="目标图（踩上去传到哪）">
            {targets.length === 0 ? (
              <p className="rounded-lg border border-line bg-surface-2/40 px-3 py-2 text-[11px] text-ink-4">
                {mapCatalogReady()
                  ? "地图名录里一张图都没有 —— 先去「地图列表」建一张，再回来放传送点。"
                  : "正在读取地图名录…（读完就能选目标图，不用刷新）"}
              </p>
            ) : (
              <Select value={toMapId} onChange={(event) => pickTarget(event.target.value)}>
                <option value="">挑一张目标图…</option>
                {targets.map((id) => (
                  <option key={id} value={id}>
                    #{id} {mapText(id)}
                    {id === mapId ? "（就是这张图）" : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <div className="grid grid-cols-2 gap-2">
            <Field label="进门站位 x（本图）">
              <Input
                type="number"
                value={landX}
                placeholder="—"
                onChange={(event) => {
                  standFollowsEntry.current = false;
                  setLandX(event.target.value);
                }}
              />
            </Field>
            <Field label="进门站位 y（向下为正）">
              <Input
                type="number"
                value={landY}
                placeholder="—"
                onChange={(event) => {
                  standFollowsEntry.current = false;
                  setLandY(event.target.value);
                }}
              />
            </Field>
          </div>
          <p className="-mt-1.5 text-[11px] text-ink-5">
            进门站位 = <span className="text-ink-4">别的图传到这扇门时玩家站的地方</span>（也是对面那张图「出这张图」的落点）。
            放置时已按<span className="text-ink-4">门正下方 48px</span> 填好（贴底边自动翻到门后），要挪直接改这两个数
            （也可以在画布上拖连着它的那个小圈）；清空 = 不改动它（新建时由服务端按同一规则补）。
          </p>

          <div className="rounded-xl border border-line bg-surface-2/40 px-3 py-2 text-[11px]">
            <p className="text-ink-5">出这张图会落在哪（自动，由目标图那扇门决定）</p>
            {!toMapId ? (
              <p className="mt-1 text-ink-4">先选目标图。</p>
            ) : backDoor === undefined ? (
              <p className="mt-1 flex items-center gap-2 text-ink-4">
                <Spinner /> 正在读 {mapText(toMapId)} 的传送点…
              </p>
            ) : backDoor ? (
              <p className="mt-1 text-ink-3">
                {mapText(toMapId)} 的「{backDoor.label}」进门站位{" "}
                <span className="font-mono text-ink-2">({round(backDoor.landX)}, {round(-backDoor.landY)})</span>
                <span className="ml-1 text-ink-5">（改那扇门的站位，这里的落点会跟着变）</span>
              </p>
            ) : (
              <p className="mt-1 text-warn-hi">
                {mapText(toMapId)} 还没有通向本图的门 —— 先建单边也能存，落点会暂用那张图的复活点
                （没设复活点则图心），等对面那扇门建好就自动对上。
              </p>
            )}
          </div>

          <Notice tone="warn" title="何时生效">
            保存即入库（放置是独立一行，没有「拖到一半」的中间态）。客户端下次进图时按快照把传送门摆到
            <code> (${round(Number(x) || 0)}, ${round(Number(y) || 0)}) </code>
            —— 正在图里的人要换图 / 重进才看到。入口或进门站位越本图边界都会被服务端直接拒。
          </Notice>
        </div>
      </Modal>

      <ConfirmDialog
        open={askingDelete}
        title="把传送点从这张图移除？"
        description={`「${row?.label ?? ""}」会立刻从库里删掉（模板本身不受影响）。已经在图里的人要换图 / 重进才看不到它。`}
        confirmText="移除"
        loading={saving}
        onConfirm={() => void remove()}
        onCancel={() => setAskingDelete(false)}
      />
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-ink-5">{label}</p>
      <p className="mt-0.5 font-mono text-ink-3">{value}</p>
    </div>
  );
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
