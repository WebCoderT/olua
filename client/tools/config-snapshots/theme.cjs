#!/usr/bin/env node
/**
 * 生成期只读镜像：theme（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "uiTheme": {
    "inputPlaceholderColor": {
      "r": 237,
      "g": 226,
      "b": 204,
      "a": 87
    },
    "floatingText": {
      "fontScale": {
        "from": 0.5,
        "peak": 1.2,
        "end": 1,
        "popDuration": 0.12
      },
      "spawnJitter": {
        "x": 30,
        "y": 1
      },
      "damage": {
        "color": {
          "r": 255,
          "g": 156,
          "b": 122,
          "a": 255
        },
        "blockedColor": {
          "r": 255,
          "g": 200,
          "b": 60,
          "a": 255
        },
        "fontSize": 18,
        "size": {
          "width": 80,
          "height": 24
        },
        "spawnOffsetY": 40,
        "riseDuration": 0.6,
        "riseDistance": 40,
        "fadeDuration": 0.9
      },
      "skill": {
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        },
        "fontSize": 14,
        "size": {
          "width": 120,
          "height": 20
        },
        "spawnOffsetY": 40,
        "riseDuration": 0.6,
        "riseDistance": 30,
        "fadeDuration": 0.9
      },
      "heal": {
        "spawnOffsetY": 40,
        "riseDuration": 0.6,
        "riseDistance": 40,
        "fadeDuration": 0.9
      },
      "exp": {
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        },
        "fontSize": 14,
        "size": {
          "width": 100,
          "height": 20
        },
        "spawnOffsetY": 40,
        "riseDuration": 0.6,
        "riseDistance": 40,
        "fadeDuration": 1
      },
      "combat": {
        "upColor": {
          "r": 111,
          "g": 191,
          "b": 142,
          "a": 255
        },
        "downColor": {
          "r": 255,
          "g": 138,
          "b": 98,
          "a": 255
        },
        "fontSize": 14,
        "size": {
          "width": 90,
          "height": 18
        },
        "spawnOffsetX": 36,
        "spawnOffsetY": 14,
        "riseDuration": 0.5,
        "riseDistance": 26,
        "fadeDuration": 1.1
      }
    }
  }
};
