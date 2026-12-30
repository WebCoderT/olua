import { useEffect, useMemo, useRef, useState } from "react";
import type { EquipmentListItem } from "../api";
import {
  ACTIONS,
  BODY_SIZE,
  cachedAtlas,
  DIRECTIONS,
  drawOutFrame,
  framesForOut,
  hasDualSexFrames,
  loadSavedOutAligns,
  outGeometryOf,
  previewSexOf,
  roleOf,
  subscribeAnimation,
  type SavedAligns,
} from "./equipmentPreview";
import { Modal } from "./Modal";
import { Button, Field, Notice, Select } from "./ui";

/**
 * 装备外观预览弹窗（装备配置列表「外观」按钮）
 *
 * 与客户端 `RoleAppearance` 同一口径，几何 / 帧序 / 绘制全部复用 `equipmentPreview.ts`：
 *   - 衣服 `out` 整表**自带身体**（不是「裸模 + 衣服」两层叠加），武器 `out` 只带武器；
 *     衣服没配外观时才回退该性别的裸模外观（`role/boy` / `role/girl`）；
 *   - 8 个方向、11 段动作与客户端 `roleWholeAtlasSpecs` 一致（女款 +600 基准）；
 *   - 几何取 `equip_aligns` 已保存覆写（含 `role:1` / `role:2`），没有则用装备行出厂值。
 *
 * 静态素材读取只经 `equipAlign/assets.loadAtlas`（审计放行），本组件不碰接口与 URL 前缀拼装。
 */
const DIRECTION_LABELS: Record<string, string> = {
  up: "上", right_up: "右上", right: "右", right_down: "右下",
  down: "下", left_down: "左下", left: "左", left_up: "左上",
};

const CANVAS_W = 360;
const CANVAS_H = 300;
const K = 2;
const ORIGIN: [number, number] = [140, 240];

export function EquipmentOutShowPreview({
  item,
  sex,
  saved: savedProp,
  onClose,
}: {
  item: EquipmentListItem | null;
  sex?: "1" | "2";
  saved?: SavedAligns;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [saved, setSaved] = useState<SavedAligns>(savedProp ?? { in: {}, out: {} });
  const [atlas, setAtlas] = useState<Awaited<ReturnType<typeof cachedAtlas>>>(null);
  const [roleAtlas, setRoleAtlas] = useState<Awaited<ReturnType<typeof cachedAtlas>>>(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState<string>("stand");
  const [direction, setDirection] = useState<number>(4);
  const [playing, setPlaying] = useState(true);
  const [frameIndex, setFrameIndex] = useState(0);
  const [showRole, setShowRole] = useState(false);
  /** 合表武器（男 0 起 + 女 +600）按预览性别切帧；与装备 sex 字段无关，不改库 */
  const [previewSex, setPreviewSex] = useState<"1" | "2">(sex ?? (item ? previewSexOf(item.sex) : "1"));

  useEffect(() => {
    setPreviewSex(sex ?? (item ? previewSexOf(item.sex) : "1"));
  }, [sex, item?.id, item?.sex]);

  const role = item ? roleOf(previewSex) : null;
  const geo = item && role ? outGeometryOf(item, saved, role) : null;
  const atlasPath = geo?.path ?? "";

  /** 已保存的外观几何覆写（与客户端快照同源；卡片页已拉过就直接用） */
  useEffect(() => {
    if (!item || savedProp) return;
    let cancelled = false;
    loadSavedOutAligns()
      .then((out) => {
        if (!cancelled) setSaved({ in: {}, out });
      })
      .catch(() => {
        /* 读不到覆写就退回装备行出厂几何；错误已由请求层统一提示 */
      });
    return () => {
      cancelled = true;
    };
  }, [item, savedProp]);

  useEffect(() => {
    setSaved(savedProp ?? { in: {}, out: {} });
  }, [savedProp]);

  /** 加载装备外观图集（无 outAtlas 时衣服回退裸模）；裸模对照按需加载 */
  useEffect(() => {
    setAtlas(null);
    setRoleAtlas(null);
    setError("");
    setFrameIndex(0);
    if (!geo || !atlasPath) return;
    let cancelled = false;
    const comparePath = showRole && role?.atlas && role.atlas !== atlasPath ? role.atlas : "";
    void Promise.all([cachedAtlas(atlasPath), cachedAtlas(comparePath)]).then(([main, compare]) => {
      if (cancelled) return;
      setAtlas(main);
      setRoleAtlas(compare);
      setError(!main ? `读取外观图集失败：${atlasPath}.plist / .png` : "");
    });
    return () => {
      cancelled = true;
    };
  }, [geo, atlasPath, role?.atlas, showRole]);

  const frames = useMemo(() => (atlas ? framesForOut(atlas, action, direction, previewSex) : []), [atlas, action, direction, previewSex]);
  const dualSex = !!atlas && hasDualSexFrames(atlas);

  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    return subscribeAnimation(() => setFrameIndex((current) => (current + 1) % frames.length));
  }, [playing, frames.length]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !atlas || !geo) return;
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    if (showRole && roleAtlas) {
      const roleFrames = framesForOut(roleAtlas, action, direction, previewSex);
      const roleFrameName = roleFrames[frameIndex % Math.max(1, roleFrames.length)];
      if (roleFrameName) drawOutFrame(ctx, roleAtlas, roleFrameName, geo.roleGeo, direction, ORIGIN, K);
    }
    const name = frames[frameIndex % Math.max(1, frames.length)];
    if (name) drawOutFrame(ctx, atlas, name, geo.geo, direction, ORIGIN, K);
  }, [atlas, roleAtlas, geo, action, direction, frameIndex, frames, showRole, previewSex]);

  if (!item || !role || !geo) return null;

  const pos = geo.geo.outPositions[direction] ?? [0, 0];
  const zeroOut = geo.geo.outPositions.every((point) => point[0] === 0 && point[1] === 0);

  return (
    <Modal
      open
      title={<>外观预览 · {item.label}</>}
      hint="按客户端外观口径绘制：衣服整表自带身体、不另叠裸模；几何取「装备对齐」已保存覆写（没有则用出厂值）。虚线为 40×70 外观显示区。"
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => setShowRole((current) => !current)}
            disabled={!role?.atlas || atlasPath === role?.atlas}
          >
            {showRole ? "关闭裸模对照" : "叠加裸模对照"}
          </Button>
          <Button onClick={onClose}>关闭</Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-3">
        <div className={`grid w-full gap-2 ${dualSex ? "grid-cols-4" : "grid-cols-3"}`}>
          {dualSex ? (
            <Field label="外观性别" hint="合表男 0 起 / 女 +600">
              <Select value={previewSex} onChange={(event) => { setPreviewSex(event.target.value as "1" | "2"); setFrameIndex(0); }}>
                <option value="1">男款</option>
                <option value="2">女款</option>
              </Select>
            </Field>
          ) : null}
          <Field label="动作">
            <Select value={action} onChange={(event) => { setAction(event.target.value); setFrameIndex(0); }}>
              {ACTIONS.map((entry) => (
                <option key={entry.key} value={entry.key}>
                  {entry.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="方向">
            <Select value={direction} onChange={(event) => { setDirection(Number(event.target.value)); setFrameIndex(0); }}>
              {DIRECTIONS.map((name, index) => (
                <option key={name} value={index}>
                  {DIRECTION_LABELS[name]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="播放">
            <Button variant="outline" className="w-full" disabled={frames.length <= 1} onClick={() => setPlaying((current) => !current)}>
              {playing ? "暂停" : "播放"}（{frames.length} 帧）
            </Button>
          </Field>
        </div>

        {!atlasPath ? (
          <Notice tone="warn">这件装备没有配置外观图片（outAtlas 为空）。</Notice>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={`${item.label} 外观预览`}
              className="rounded border border-line-strong bg-surface-0"
              style={{ width: CANVAS_W, height: CANVAS_H, imageRendering: "pixelated" }}
            />
            {error ? <Notice tone="ember">{error}</Notice> : null}
          </>
        )}
        <div className="w-full text-center text-xs text-ink-4">
          <div className="font-mono text-ink-3">
            {atlasPath ? `${atlasPath}.plist / .png` : "—"}
            {geo.fallbackRole ? "（回退性别裸模外观）" : ""}
          </div>
          <div className="mt-1">
            {geo.isSaved ? "已保存对齐" : "出厂几何"} · 缩放 {geo.geo.outScale} · {DIRECTION_LABELS[DIRECTIONS[direction]]}位置 ({pos[0]}, {pos[1]}) · {previewSex === "2" ? "女款" : "男款"}帧 · 对照{role.id === "2" ? "女" : "男"}裸模
          </div>
          {dualSex ? <div className="mt-0.5 text-ink-4">这张整表含男女两套 416 帧（0 起 / +600），切换「外观性别」即可分别核对；几何与装备性别不改。</div> : null}
          <div className="mt-0.5 text-ink-5">几何可在「装备对齐」工作台调整；此处与游戏内角色外观采用同一套帧与位置。</div>
          {!geo.isSaved && zeroOut && BODY_SIZE.width > 0 ? (
            <div className="mt-1 text-warn-hi">
              这件装备的出厂外观位置还是 8 向 (0, 0)，相对 40×70 显示区会有偏移；可点「叠加裸模对照」查看，或在「装备对齐」工作台校正。
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
