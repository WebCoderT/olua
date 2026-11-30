import { useEffect, useState, useSyncExternalStore } from "react";
import type { MapDetail, MapTeleport, Teleport } from "../../api";
import {
  ensureMapCatalog,
  mapCatalogReady,
  mapCatalogVersion,
  mapIds,
  mapSummary,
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

/**
 * 地图传送点表单（#1472：模板是「外观」，这里填「哪一点 → 哪张图的哪个落点」）
 *
 * ## 两种打开方式，同一份表单
 *
 * - **新建**：画布 `teleport` 模式点空白 → 传 `draft`（Tiled 口径，入口位置已定）；
 * - **编辑**：点图上已有的传送点 → 传 `row`（服务端那一行，世界坐标）。
 *
 * ## 为什么目标图与落点在这里填
 *
 * 「通向哪里」只在**放置**上有意义：同一套传送门素材，主城东门通洞穴、西门通野外，
 * 模板页填不了这件事（它不知道自己在几张图上）。所以模板页只管外观，去向是这张表单的全部。
 *
 * ## 落点跟着目标图走
 *
 * 落点预置成**目标图的图心**，换目标图就重算 —— 因为落点是「在那张图的哪个位置」，
 * 换图之后旧的数字（另一张图的坐标）没有意义，留着只会让人忘了改。落点与入口都用
 * Tiled 口径显示（左上角原点、向下为正），入库走 `worldPointOf`（cy 取反）。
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
 * 「入口在本图内」「落点在目标图内」都是服务端按各自尺寸算的（`requirePointInBounds`），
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
  /** 落点（目标图，Tiled 口径） */
  const [toX, setToX] = useState("0");
  const [toY, setToY] = useState("0");
  const [saving, setSaving] = useState(false);
  const [askingDelete, setAskingDelete] = useState(false);

  /** 打开时重置：编辑读那一行，新建用画布落点；落点预置到目标图图心 */
  useEffect(() => {
    if (!open) return;
    void ensureMapCatalog();
    setTemplates(null);
    teleportsApi
      .list({ size: 100 })
      .then((page) => setTemplates(page.list))
      .catch(() => setTemplates([]));

    // 入口/落点在库里是世界坐标（cy 为负），表单上一律 Tiled 口径（y 向下为正）
    const entry = row ? { x: row.x, y: -row.y } : draft;
    setX(String(round(entry?.x ?? 0)));
    setY(String(round(entry?.y ?? 0)));
    setTeleportId(row ? String(row.teleportId) : "");
    setLabel(row?.label ?? "");
    // 目标图：编辑用那一行；新建**留空**（#1555：不拿异步名录猜默认值，见文件头）
    const target = row?.toMapId ?? "";
    setToMapId(target);
    const landing = row ? { x: row.toX, y: -row.toY } : centerOf(target);
    setToX(String(round(landing.x)));
    setToY(String(round(landing.y)));
    setAskingDelete(false);
    // 只跟开合与目标行 / 落点走：把 toMapId / x / y 放进来会让「用户正在输入」被自己覆盖
  }, [open, row?.id, draft?.x, draft?.y]);

  if (!open) return null;

  const entryOk = Number.isFinite(Number(x)) && Number.isFinite(Number(y));
  const landingOk = Number.isFinite(Number(toX)) && Number.isFinite(Number(toY));
  const entryWorld = entryOk ? worldPointOf({ x: Number(x), y: Number(y) }) : null;
  const landingWorld = landingOk ? worldPointOf({ x: Number(toX), y: Number(toY) }) : null;
  const valid = teleportId !== "" && toMapId !== "" && !!entryWorld && !!landingWorld;
  const chosen = templates?.find((item) => String(item.id) === teleportId) ?? null;
  const targetBox = toMapId ? mapSummary(toMapId) : undefined;

  /** 换目标图：落点重摆到新图图心（旧数字属于另一张图） */
  const pickTarget = (next: string) => {
    setToMapId(next);
    const landing = centerOf(next);
    setToX(String(round(landing.x)));
    setToY(String(round(landing.y)));
  };

  const submit = async () => {
    if (!valid || saving || !entryWorld || !landingWorld) return;
    setSaving(true);
    try {
      const body = {
        teleportId: Number(teleportId),
        // 空串交给服务端回落模板名（清空显示名 = 「跟模板叫一样的」）
        label: label.trim(),
        x: entryWorld.cx,
        y: entryWorld.cy,
        toMapId,
        toX: landingWorld.cx,
        toY: landingWorld.cy,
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
            ? "整份覆盖：模板、显示名、入口、目标图与落点一次提交。已经在图里的人要换图 / 重进才生效。"
            : "入口位置已经带上了，这里选「哪套传送点」与「通向哪张图的哪里」。"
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
              <Input type="number" value={x} onChange={(event) => setX(event.target.value)} />
            </Field>
            <Field label="入口 y（向下为正）">
              <Input type="number" value={y} onChange={(event) => setY(event.target.value)} />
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
            <Field label="落点 x（目标图）">
              <Input type="number" value={toX} disabled={!toMapId} onChange={(event) => setToX(event.target.value)} />
            </Field>
            <Field label="落点 y（向下为正）">
              <Input type="number" value={toY} disabled={!toMapId} onChange={(event) => setToY(event.target.value)} />
            </Field>
          </div>
          <p className="-mt-1.5 text-[11px] text-ink-5">
            {!toMapId
              ? "先选目标图 —— 落点会自动摆到那张图的图心，之后可以再微调"
              : targetBox
                ? `落点必须落在 ${mapText(toMapId)} 的 [0, ${targetBox.width}] × [0, ${targetBox.height}] 内（地图像素）；换目标图会自动重摆到那张图的图心`
                : "换目标图会自动把落点重摆到那张图的图心"}
          </p>

          <Notice tone="warn" title="何时生效">
            保存即入库（放置是独立一行，没有「拖到一半」的中间态）。客户端下次进图时按快照把传送门摆到
            <code> (${round(Number(x) || 0)}, ${round(Number(y) || 0)}) </code>
            —— 正在图里的人要换图 / 重进才看到。入口越本图边界、落点越目标图边界都会被服务端直接拒。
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

/** 目标图图心（Tiled 口径）；名录里没有这张图时退回原点 */
function centerOf(mapId: string): DrawPoint {
  const box = mapId ? mapSummary(mapId) : undefined;
  if (!box) return { x: 0, y: 0 };
  return { x: box.width / 2, y: box.height / 2 };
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
