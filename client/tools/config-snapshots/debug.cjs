#!/usr/bin/env node
/**
 * 生成期只读镜像：debug（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "debugConfig": {
    "colliderRange": false,
    "areaRange": false,
    "rangeStyle": {
      "lineWidth": 3,
      "fillAlpha": 40,
      "nameFontSize": 14,
      "nameSize": {
        "width": 260,
        "height": 18
      },
      "obstacleColor": {
        "r": 255,
        "g": 64,
        "b": 64,
        "a": 255
      },
      "roleColor": {
        "r": 64,
        "g": 255,
        "b": 128,
        "a": 255
      },
      "areaColor": {
        "r": 255,
        "g": 208,
        "b": 64,
        "a": 255
      }
    }
  }
};
