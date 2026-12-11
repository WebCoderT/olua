#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把客户端素材图集重打成 256 色调色板 PNG（#2109）。

## 为什么

`client/assets/resources` 入库后工作区 895MB、`.git` 打包 1.09GB，Gitee 镜像直接
`exceeds quota 1024MB` 拒收。图集是按原始素材尺寸直出的 RGBA（单张最大 8192×8192 /
20.7MB），而这些素材实际颜色数远少于 256 —— 颜色深度被浪费，不是内容需要。

实测（`monster/out/151/stand/stand.png`，4096×8192）：6.86MB → 1.49MB（-78%），
不透明像素 RGB 最大通道误差均值 5/255、p99 17/255，差异只落在抗锯齿边缘。

## 做什么

对 `client/assets/resources/**/*.png`：

1. 已经是 P 模式且调色板 ≤256 色 → 跳过（本工具重复跑幂等）
2. RGBA / RGB → 256 色 FASTOCTREE 量化 + Floyd–Steinberg 抖动
3. 压缩后不到 `--min-gain` 收益 → **保留原图**（不做「压了但没变小」的无用改动）
4. 落盘为调色板 PNG（`tRNS` 逐条目 alpha，渐变透明仍然保留）

**像素尺寸、`.meta`、`image-manifest.json` 一律不动**：清单只有路径没有尺寸/hash，
plist 的 `textureRect` 是图集内坐标，尺寸不变就全部继续有效。

## 不做

显存不降：8192² RGBA 运行时仍占 256MB/张。要降显存必须降采样并重算 plist 坐标，
风险等级不同，见 #2109 的「暂不做的部分」。

## 用法

    python3 tools/optimize-resource-png.py                # 只算不写（默认）
    python3 tools/optimize-resource-png.py --apply        # 真正落盘
    python3 tools/optimize-resource-png.py --apply --jobs 4 --json /tmp/png-report.json
    python3 tools/optimize-resource-png.py --only monster # 只处理某个一级目录

依赖 Pillow（`python3 -c "import PIL"` 能过即可）。仓库里没有 pngquant/oxipng，
Pillow 的 FASTOCTREE 是当前机器上唯一可用的量化器，效果已在 issue 里对照确认。
"""

from __future__ import annotations

import argparse
import io
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed

try:
    from PIL import Image
except ImportError:  # pragma: no cover
    sys.exit("缺少 Pillow：python3 -m pip install pillow")

Image.MAX_IMAGE_PIXELS = None

SKIP_MODES = {"1", "L", "LA", "I", "I;16", "F"}


def _already_palette(im: Image.Image) -> bool:
    """已经是 ≤256 色调色板 → 再量化不会有收益。"""
    if im.mode != "P":
        return False
    palette = im.getpalette() or []
    return len(palette) // 3 <= 256


def process_one(args):
    """量化单张图，返回报告。dry-run 时不落盘。"""
    path, root, apply, min_gain = args
    rel = os.path.relpath(path, root)
    try:
        old_size = os.path.getsize(path)
        with Image.open(path) as src:
            src.load()
            width, height = src.size
            mode = src.mode
            if _already_palette(src):
                return {"path": rel, "status": "already-palette", "old": old_size,
                        "new": old_size, "w": width, "h": height, "mode": mode}
            if mode in SKIP_MODES:
                return {"path": rel, "status": "skip-mode:%s" % mode, "old": old_size,
                        "new": old_size, "w": width, "h": height, "mode": mode}
            has_alpha = mode in ("RGBA", "LA", "PA") or "transparency" in src.info
            rgb = src.convert("RGBA" if has_alpha else "RGB")

        quantized = rgb.quantize(colors=256, method=Image.Quantize.FASTOCTREE,
                                 dither=Image.Dither.FLOYDSTEINBERG)

        # 在内存里编码后量体积：演练模式全程不落盘，也就不需要建/删临时文件
        # （工作区里的批量删除会被安全策略拦截，脚本会被直接杀掉）
        buf = io.BytesIO()
        quantized.save(buf, format="PNG", optimize=True)
        new_size = buf.tell()

        if new_size >= old_size * (1.0 - min_gain):
            return {"path": rel, "status": "kept", "old": old_size, "new": old_size,
                    "w": width, "h": height, "mode": mode}

        if not apply:
            return {"path": rel, "status": "would-write", "old": old_size, "new": new_size,
                    "w": width, "h": height, "mode": mode}

        tmp = path + ".opt.tmp"
        with open(tmp, "wb") as fh:
            fh.write(buf.getvalue())
        os.replace(tmp, path)
        # 落盘后复检：尺寸必须与压缩前一致，否则说明流程有问题，立刻报错
        with Image.open(path) as check:
            if check.size != (width, height):
                raise RuntimeError("尺寸变了: %s %s -> %s" % (rel, (width, height), check.size))
        return {"path": rel, "status": "written", "old": old_size, "new": new_size,
                "w": width, "h": height, "mode": mode}
    except Exception as exc:  # 单张失败不影响其它，但要能在报告里看到
        return {"path": rel, "status": "error", "old": 0, "new": 0, "w": 0, "h": 0,
                "mode": "", "error": repr(exc)}


def main() -> int:
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap = argparse.ArgumentParser(description="把 resources 图集重打成 256 色调色板 PNG")
    ap.add_argument("--root", default=os.path.join(repo_root, "client", "assets", "resources"))
    ap.add_argument("--apply", action="store_true", help="真正写盘（默认只算不写）")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--min-gain", type=float, default=0.05,
                    help="收益不足这个比例就保留原图（默认 0.05）")
    ap.add_argument("--only", default="", help="只处理该一级目录，如 monster")
    ap.add_argument("--json", default="", help="把明细写成 JSON")
    args = ap.parse_args()

    root = os.path.abspath(args.root)
    if not os.path.isdir(root):
        sys.exit("目录不存在: %s" % root)

    tasks = []
    for dirpath, _dirnames, filenames in os.walk(root):
        if args.only and not os.path.relpath(dirpath, root).startswith(args.only):
            continue
        for name in filenames:
            if name.lower().endswith(".png"):
                tasks.append((os.path.join(dirpath, name), root, args.apply, args.min_gain))
    tasks.sort()
    if not tasks:
        sys.exit("没找到 png：%s" % root)

    print("图集 %d 张，%s，jobs=%d" % (len(tasks), "写盘" if args.apply else "演练（不写盘）", args.jobs))

    results = []
    done = 0
    with ProcessPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        futures = [pool.submit(process_one, t) for t in tasks]
        for fut in as_completed(futures):
            results.append(fut.result())
            done += 1
            if done % 100 == 0:
                print("  进度 %d/%d" % (done, len(tasks)), flush=True)

    results.sort(key=lambda r: r["path"])
    errors = [r for r in results if r["status"] == "error"]
    changed = [r for r in results if r["status"] in ("would-write", "written")]
    kept = [r for r in results if r["status"] == "kept"]
    palette = [r for r in results if r["status"] == "already-palette"]
    skipped = [r for r in results if r["status"].startswith("skip-mode")]

    total_old = sum(r["old"] for r in results)
    total_new = sum(r["new"] for r in results)

    by_dir: dict[str, list[int]] = {}
    for r in results:
        top = r["path"].split(os.sep)[0]
        acc = by_dir.setdefault(top, [0, 0, 0])
        acc[0] += r["old"]
        acc[1] += r["new"]
        acc[2] += 1

    print("\n=== 汇总 ===")
    print("  改动 %d 张 / 收益不足保留 %d 张 / 已是调色板 %d 张 / 跳模式 %d 张 / 失败 %d 张"
          % (len(changed), len(kept), len(palette), len(skipped), len(errors)))
    print("  %.1f MB → %.1f MB（-%.1f%%）"
          % (total_old / 1048576, total_new / 1048576,
             100.0 * (1 - total_new / total_old) if total_old else 0))
    print("\n=== 按目录 ===")
    for top in sorted(by_dir, key=lambda k: -by_dir[k][0]):
        old, new, count = by_dir[top]
        print("  %-12s %8.1f MB → %8.1f MB  (-%4.1f%%)  %d 张"
              % (top, old / 1048576, new / 1048576,
                 100.0 * (1 - new / old) if old else 0, count))

    if errors:
        print("\n=== 失败 ===")
        for r in errors[:20]:
            print("  %s: %s" % (r["path"], r.get("error", "")))
    if kept:
        print("\n=== 收益不足、已保留原图（前 15）===")
        for r in sorted(kept, key=lambda r: -r["old"])[:15]:
            print("  %7.2f MB  %s" % (r["old"] / 1048576, r["path"]))

    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump({"apply": args.apply, "root": root, "totalOld": total_old,
                       "totalNew": total_new, "files": results}, fh, ensure_ascii=False, indent=1)
        print("\n明细已写入 %s" % args.json)

    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
