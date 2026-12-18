#!/usr/bin/env node
/**
 * 生成期只读镜像：role（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "bagGridLayout": {
    "name": "bag_grid",
    "position": {
      "x": 0,
      "y": -3
    },
    "size": {
      "width": 558,
      "height": 303
    },
    "rowSpacing": 3,
    "rowSize": {
      "width": 558,
      "height": 48
    },
    "cellSize": {
      "width": 48,
      "height": 48
    },
    "badge": {
      "position": {
        "x": 11,
        "y": -17
      },
      "fontSize": 14,
      "size": {
        "width": 24,
        "height": 16
      },
      "color": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      },
      "fullColor": {
        "r": 255,
        "g": 138,
        "b": 98,
        "a": 255
      }
    },
    "cooldown": {
      "position": {
        "x": 0,
        "y": 0
      },
      "fontSize": 14,
      "size": {
        "width": 44,
        "height": 18
      },
      "color": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      }
    },
    "drag": {
      "threshold": 10,
      "ghostSize": {
        "width": 50,
        "height": 50
      },
      "ghostOpacity": 180,
      "sourceOpacity": 70,
      "restoreOpacity": 255,
      "highlightSize": {
        "width": 50,
        "height": 50
      },
      "highlightLineWidth": 2,
      "highlightInset": 3,
      "highlightColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      }
    }
  },
  "warehouseGridLayout": {
    "name": "warehouse_grid",
    "position": {
      "x": 0,
      "y": 6
    },
    "size": {
      "width": 580,
      "height": 362
    },
    "rowSpacing": 3,
    "rowSize": {
      "width": 580,
      "height": 50
    },
    "cellSize": {
      "width": 50,
      "height": 50
    },
    "badge": {
      "position": {
        "x": 11,
        "y": -17
      },
      "fontSize": 14,
      "size": {
        "width": 24,
        "height": 16
      },
      "color": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      },
      "fullColor": {
        "r": 255,
        "g": 138,
        "b": 98,
        "a": 255
      }
    },
    "tapScrollThreshold": 10
  }
};
