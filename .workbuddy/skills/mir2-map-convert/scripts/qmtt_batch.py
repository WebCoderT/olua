#!/usr/bin/env python3
"""
qmtt_batch.py — 把 QMTT01（<组>/<图目录>/<*.map> 形态）批量转成客户端 resources/map/<id>/

解码规则（相对 mir2map_batch.py 的 DT 批次新增/修正）：
- ★ 行主序顺序号（QMTT 批主力规则）：格(i,j) → 第 j*stride+i+1 张，stride 逐图搜索
  （w 或 w-1 都实测出现过：三王洞府 stride=w=40 得 0.994，东海湾 stride=w-1=49 得 0.932）
- ★ 列主序（DT B 族原规则）：格(i,j) → 第 i*h+j+1 张，作为候选一并参与判据
- 多个 ObjectsNN.wil 的目录逐库试；判据优先 QMTT01-参考-PNG/<组>/<图目录>[-<k>].png
  （套图目录不假设序号对应，全部候选参考图都试取最高分）；无参考图回退目录内 bmp/jpg/小地图
- 物件粘贴带缓存；无候选规则时参考图放大兜底（thumb-fallback）
"""
import argparse
import json
import math
import os
import shutil
import struct

import numpy as np
from PIL import Image

CELL_W, CELL_H = 48, 32
PAGE = 2048
PREVIEW_W = 512
RULE_SCRIPT = os.environ.get(
    "MIR2MAP_RULES",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "mir2map_batch.py"),
)


def load_rules():
    import importlib.util
    spec = importlib.util.spec_from_file_location("mb", RULE_SCRIPT)
    mb = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mb)
    return mb


def make_lib(path_wil, rule):
    """带缓存的 Wil 包装（同号只解一次）"""
    wix = path_wil[:-4] + (".wix" if os.path.exists(path_wil[:-4] + ".wix") else ".WIX")
    inner = rule.Wil.__new__(rule.Wil)
    inner.data, inner.offs = rule.load_wil(path_wil, wix)
    inner.n = len(inner.offs)
    cache = {}
    orig_rgba = rule.Wil.rgba

    def rgb(idx):
        return rgba(idx)[0]

    def rgba(idx):
        if idx not in cache:
            cache[idx] = orig_rgba(inner, idx)
        return cache[idx]

    inner.rgb = rgb
    inner.rgba = rgba
    return inner


_grid_cache = {}


def decode_grid(path_wil, rule):
    """把一个 wil 的全部图解成 (n,32,48,3) 数组（只保留单格尺寸，供顺序号规则用）

    单图越界/损坏只跳过该图（留零），不废整库；同一库在多图目录里复用缓存。
    """
    key = os.path.abspath(path_wil)
    if key in _grid_cache:
        return _grid_cache[key]
    lib = make_lib(path_wil, rule)
    arr = np.zeros((lib.n, CELL_H, CELL_W, 3), np.uint8)
    bad = 0
    for k in range(1, lib.n + 1):
        try:
            rgb = lib.rgb(k)
        except Exception:
            bad += 1
            continue
        if rgb.shape[0] < CELL_H or rgb.shape[1] < CELL_W:
            continue  # 不足一格的小图不当地面，留零
        arr[k - 1] = rgb[:CELL_H, :CELL_W]
    if len(_grid_cache) > 6:
        _grid_cache.pop(next(iter(_grid_cache)))
    _grid_cache[key] = arr
    if bad:
        print(f"   [warn] {os.path.basename(path_wil)} 跳过 {bad} 张损坏/越界图")
    return arr


def classify_libs(d):
    groups = {"tiles": [], "objects": [], "smtiles": []}
    for f in sorted(os.listdir(d)):
        low = f.lower()
        if not low.endswith(".wil"):
            continue
        key = "tiles" if low.startswith("tiles") else "smtiles" if low.startswith("smtiles") else "objects" if low.startswith("objects") else None
        if key:
            groups[key].append(os.path.join(d, f))
    return groups


def parse_map(path):
    data = open(path, "rb").read()
    w, h = struct.unpack_from("<HH", data, 0)
    if len(data) == 52 + 12 * w * h:
        cell = 12
    elif len(data) == 52 + 14 * w * h:
        cell = 14
    elif w * h and 0 < w <= 1024 and 0 < h <= 1024:
        cell = 0
    else:
        raise ValueError(f"未知格式 len={len(data)} w={w} h={h}")
    return data, w, h, cell


def score(canvas, ref_img):
    small = np.asarray(Image.fromarray(canvas).resize(ref_img.size, Image.BILINEAR), np.float32)
    b = np.asarray(ref_img.convert("RGB"), np.float32)
    a = small - small.mean()
    b = b - b.mean()
    denom = math.sqrt(float((a * a).sum()) * float((b * b).sum()))
    return float((a * b).sum() / denom) if denom else 0.0


def render_rowmajor(imgs, w, h, stride):
    """格(i,j) → 第 j*stride+i+1 张（行主序；stride 逐图搜索）"""
    canvas = np.zeros((h * CELL_H, w * CELL_W, 3), np.uint8)
    rows = min(h, (imgs.shape[0] - w) // stride + 1 if imgs.shape[0] >= w else 0)
    for j in range(rows):
        base = j * stride
        if base + w > imgs.shape[0]:
            break
        row = imgs[base:base + w]  # (w,32,48,3)
        canvas[j * CELL_H:(j + 1) * CELL_H] = np.transpose(row, (1, 0, 2, 3)).reshape(CELL_H, w * CELL_W, 3)
    return canvas


def render_colmajor(imgs, w, h):
    """格(i,j) → 第 i*h+j+1 张（列主序，DT B 族原规则）"""
    canvas = np.zeros((h * CELL_H, w * CELL_W, 3), np.uint8)
    cols = min(w, (imgs.shape[0] - h) // h + 1 if imgs.shape[0] >= h else 0)
    for i in range(cols):
        col = imgs[i * h:(i + 1) * h]  # (h,32,48,3) → 沿高度堆叠 (h*32,48,3)
        canvas[:, i * CELL_W:(i + 1) * CELL_W] = col.reshape(h * CELL_H, CELL_W, 3)
    return canvas


def build_groundA(data, w, h, lib, rule):
    return rule.build_groundA(data, w, h, lib)


def paste_objects(canvas, data, w, h, obj_path, rule):
    lib = make_lib(obj_path, rule)
    return rule.add_objectsA(canvas, data, w, h, lib)


def find_refs(ref_root, group, map_dir, n_maps):
    d = os.path.join(ref_root, group)
    if not os.path.isdir(d):
        return []
    exact = os.path.join(d, f"{map_dir}.png")
    if n_maps == 1 and os.path.exists(exact):
        return [exact]
    prefix = f"{map_dir}-"
    numbered = sorted(os.path.join(d, f) for f in os.listdir(d)
                      if f.startswith(prefix) and f.endswith(".png"))
    if os.path.exists(exact):
        numbered.append(exact)
    return numbered


def dir_thumbs(map_path):
    d = os.path.dirname(map_path)
    out = []
    for f in sorted(os.listdir(d)):
        if f.lower().endswith((".bmp", ".jpg", ".jpeg", ".png")) and os.path.isfile(os.path.join(d, f)):
            out.append(os.path.join(d, f))
    sub = os.path.join(d, "小地图")
    if os.path.isdir(sub):
        for f in sorted(os.listdir(sub)):
            if f.lower().endswith((".bmp", ".jpg", ".jpeg", ".png")):
                out.append(os.path.join(sub, f))
    return out


def candidates(data, w, h, cell, libs, rule):
    """全部候选 (tag, canvas)。顺序号规则带步长搜索；tiles/smtiles 走 DT A/C 规则"""
    out = []
    for path in libs["objects"]:
        try:
            imgs = decode_grid(path, rule)
        except Exception as e:
            print(f"   解码失败 {os.path.basename(path)}: {e}")
            continue
        name = os.path.basename(path)
        # 行主序：stride ∈ {w-2..w+2}（w 与 w-1 都实测出现过）；尾部缺行也接受（缺的留黑，判据会扣分但不至于整图跳过）
        for stride in sorted({max(1, w - 2), max(1, w - 1), w, w + 1, w + 2}):
            if imgs.shape[0] >= w:
                out.append((f"R(stride={stride},{name})", render_rowmajor(imgs, w, h, stride)))
        # 列主序（DT B 族）
        if imgs.shape[0] >= h and (h * w <= imgs.shape[0]):
            out.append((f"C(col,{name})", render_colmajor(imgs, w, h)))
        del imgs
    for path in libs["tiles"]:
        if cell != 14:
            continue
        try:
            lib = make_lib(path, rule)
            out.append((f"A({os.path.basename(path)})", build_groundA(data, w, h, lib, rule)))
        except Exception as e:
            print(f"   A 失败 {os.path.basename(path)}: {e}")
    return out


def emit(canvas, out_dir, map_id, w, h, meta):
    # 幂等覆盖：页文件名只由画布尺寸决定（同图重跑页数不变），不删旧目录——
    # 批量 rmtree 会触发安全守卫；旧页同名覆盖，无残留风险
    os.makedirs(out_dir, exist_ok=True)
    layers = []
    pages = 0
    H, W = canvas.shape[:2]
    for py in range(0, H, PAGE):
        for px in range(0, W, PAGE):
            page = canvas[py:py + PAGE, px:px + PAGE]
            name = f"{map_id}_p{pages:02d}.jpg"
            Image.fromarray(page).save(os.path.join(out_dir, name), quality=92, subsampling=1)
            layers.append({"src": name, "x": px, "y": py, "w": page.shape[1], "h": page.shape[0]})
            pages += 1
    xml_layers = []
    for k, l in enumerate(layers):
        xml_layers.append(
            f' <imagelayer id="{k + 1}" name="{"ground" if k == 0 else f"ground_p{k:02d}"}" offsetx="{l["x"]}" offsety="{l["y"]}">'
            f'<image source="{l["src"]}" width="{l["w"]}" height="{l["h"]}"/></imagelayer>')
    tmx = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           f'<map version="1.10" tiledversion="1.12.2" orientation="orthogonal" renderorder="right-down" '
           f'width="{w}" height="{h}" tilewidth="{CELL_W}" tileheight="{CELL_H}" infinite="0" '
           f'nextlayerid="{len(layers) + 1}" nextobjectid="1">\n'
           + "\n".join(xml_layers) + "\n</map>\n")
    open(os.path.join(out_dir, f"{map_id}.tmx"), "w", encoding="utf-8").write(tmx)
    img = Image.fromarray(canvas)
    prev = img.copy()
    prev.thumbnail((PREVIEW_W, PREVIEW_W))
    prev.save(os.path.join(out_dir, "preview.jpg"), quality=88)
    json.dump(meta, open(os.path.join(out_dir, "meta.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return pages


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--refs", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--start-id", type=int, default=62)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", default=None, help="逗号分隔的目录名/标签，如 凌风冰宫 (2),荷花仙岛 (2)")
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--report", default="/tmp/mir2map/qmtt-report.json")
    args = ap.parse_args()

    rule = load_rules()
    os.makedirs(args.out, exist_ok=True)
    os.makedirs(os.path.dirname(args.report), exist_ok=True)

    jobs = []
    for group in sorted(os.listdir(args.src)):
        gdir = os.path.join(args.src, group)
        if not os.path.isdir(gdir):
            continue
        for map_dir in sorted(os.listdir(gdir)):
            mdir = os.path.join(gdir, map_dir)
            if not os.path.isdir(mdir):
                continue
            maps = sorted(os.path.join(mdir, f) for f in os.listdir(mdir) if f.lower().endswith(".map"))
            for k, mp in enumerate(maps, 1):
                jobs.append({"group": group, "map_dir": map_dir, "map_path": mp,
                             "multi": len(maps) > 1, "index": k, "n_maps": len(maps)})
    if args.limit:
        jobs = jobs[:args.limit]
    if args.only:
        want = {s.strip() for s in args.only.split(",")}
        jobs = [j for j in jobs if (j["map_dir"] if not j["multi"] else f"{j['map_dir']}-{j['index']}") in want]
    print(f"共 {len(jobs)} 张待转换（--start-id {args.start_id} 起）", flush=True)

    report, failed = [], []
    next_id = args.start_id
    for i, job in enumerate(jobs, 1):
        label = job["map_dir"] if not job["multi"] else f"{job['map_dir']}-{job['index']}"
        try:
            data, w, h, cell = parse_map(job["map_path"])
            libs = classify_libs(os.path.dirname(job["map_path"]))
            cands = candidates(data, w, h, cell, libs, rule)

            ref_paths = find_refs(args.refs, job["group"], job["map_dir"], job["n_maps"])
            judge = "ref-png"
            if not ref_paths:
                ref_paths = dir_thumbs(job["map_path"])
                judge = "dir-thumb"
            refs = []
            for p in ref_paths:
                try:
                    refs.append((p, Image.open(p).convert("RGB")))
                except Exception:
                    pass

            best = None
            for tag, canvas in cands:
                for p, img in refs:
                    s = score(canvas, img)
                    if best is None or s > best[1]:
                        best = (tag, s, canvas, p)
            if best is None and refs:
                # 无 WIL 库（纯 .map + 缩略图）或全规则失败：按宽高比选最接近的参考图放大兜底
                target = (w * CELL_W) / (h * CELL_H)
                p, img = min(refs, key=lambda kv: abs((kv[1].size[0] / kv[1].size[1]) - target))
                canvas = np.asarray(img.resize((w * CELL_W, h * CELL_H), Image.LANCZOS), np.uint8)
                best = (f"thumb-fallback({judge},no-candidates)", 0.0, canvas, p)
            if best is None:
                print(f"[{i}/{len(jobs)}] {label}: !! 无候选/无判据", flush=True)
                failed.append({"label": label, "error": "no-candidates-or-refs"})
                continue

            tag, s, canvas, ref_path = best
            if s < 0.70:
                canvas = np.asarray(Image.open(ref_path).convert("RGB").resize((w * CELL_W, h * CELL_H), Image.LANCZOS), np.uint8)
                tag, s = f"thumb-fallback({judge})", round(s, 3)
            print(f"[{i}/{len(jobs)}] {label}: {tag} 分 {s:.3f} ({w}x{h}格 {cell}B) 判据={os.path.basename(ref_path)}", flush=True)

            map_id = str(next_id)
            next_id += 1
            meta = {"id": map_id, "label": label, "group": job["group"],
                    "source": os.path.relpath(job["map_path"], os.path.dirname(args.src)),
                    "cells": [w, h], "cellFormat": cell,
                    "pixel": [canvas.shape[1], canvas.shape[0]], "rule": tag,
                    "refScore": round(s, 3), "judge": judge, "pages": None}
            if not args.dry:
                meta["pages"] = emit(canvas, os.path.join(args.out, map_id), map_id, w, h, meta)
            report.append(meta)
            del canvas, cands
        except Exception as e:
            import traceback
            print(f"[{i}/{len(jobs)}] {label}: !! {e}", flush=True)
            traceback.print_exc()
            failed.append({"label": label, "error": str(e)})

    json.dump({"ok": report, "failed": failed, "nextId": next_id}, open(args.report, "w"), ensure_ascii=False, indent=1)
    print(f"\n完成 {len(report)} 张，失败 {len(failed)} 张；下一个可用 id = {next_id}", flush=True)
    for f in failed:
        print("  !", f["label"], "-", f["error"])


if __name__ == "__main__":
    main()
