#!/usr/bin/env node
/**
 * 生成期只读镜像：noble（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "nobleDialogLayout": {
    "name": "noble_dialog",
    "title": "贵族等级",
    "size": {
      "width": 800,
      "height": 460
    }
  },
  "noblePrivilegeLayout": {
    "card": {
      "size": {
        "width": 172,
        "height": 44
      },
      "radius": 4,
      "fill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "badgeSize": 24,
      "badgeX": 20,
      "badgeBadgeY": 0,
      "badgeFontSize": 11,
      "badgeReachedColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "badgeSelectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "badgeLockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "nameX": 12,
      "nameY": 8,
      "nameWidth": 110,
      "nameHeight": 20,
      "nameFontSize": 13,
      "nameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      },
      "nameSelectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "nameLockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "thresholdX": 12,
      "thresholdY": -12,
      "thresholdWidth": 110,
      "thresholdHeight": 14,
      "thresholdFontSize": 10,
      "thresholdColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "fontSize": 11,
      "labelSize": {
        "width": 120,
        "height": 18
      },
      "iconSize": {
        "width": 34,
        "height": 34
      },
      "radius2": 2,
      "glyphColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "glyphFontSize": 18,
      "glyphSize": {
        "width": 30,
        "height": 30
      }
    },
    "titleTone": {
      "r": 194,
      "g": 146,
      "b": 69,
      "a": 255
    },
    "effectTone": {
      "r": 247,
      "g": 233,
      "b": 198,
      "a": 255
    }
  }
};
