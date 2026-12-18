#!/usr/bin/env node
/**
 * 生成期只读镜像：sizes（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "uiSize": {
    "bigButtonSize": {
      "width": 183,
      "height": 48
    },
    "middleButtonSize": {
      "width": 123,
      "height": 36
    },
    "smallButtonSize": {
      "width": 56.5,
      "height": 24
    },
    "smallButtonFontSize": 10,
    "middleButtonFontSize": 14,
    "bigButtonFontSize": 18,
    "closeButtonSize": {
      "width": 30,
      "height": 30
    }
  },
  "buttonTone": {
    "primary": {
      "fill": {
        "r": 198,
        "g": 58,
        "b": 32,
        "a": 255
      },
      "fillTop": {
        "r": 224,
        "g": 86,
        "b": 47,
        "a": 255
      },
      "border": {
        "r": 232,
        "g": 115,
        "b": 77,
        "a": 255
      },
      "text": {
        "r": 255,
        "g": 246,
        "b": 232,
        "a": 255
      },
      "fillTopRatio": 0.55
    },
    "normal": {
      "fill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "fillTop": {
        "r": 44,
        "g": 33,
        "b": 22,
        "a": 255
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 122
      },
      "text": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      },
      "fillTopRatio": 0.55
    },
    "gold": {
      "fill": {
        "r": 36,
        "g": 26,
        "b": 16,
        "a": 255
      },
      "fillTop": {
        "r": 58,
        "g": 44,
        "b": 26,
        "a": 255
      },
      "border": {
        "r": 140,
        "g": 106,
        "b": 51,
        "a": 255
      },
      "text": {
        "r": 247,
        "g": 233,
        "b": 198,
        "a": 255
      },
      "fillTopRatio": 0.55
    },
    "danger": {
      "fill": {
        "r": 36,
        "g": 16,
        "b": 10,
        "a": 255
      },
      "fillTop": {
        "r": 58,
        "g": 23,
        "b": 14,
        "a": 255
      },
      "border": {
        "r": 198,
        "g": 58,
        "b": 32,
        "a": 153
      },
      "text": {
        "r": 255,
        "g": 138,
        "b": 98,
        "a": 255
      },
      "fillTopRatio": 0.55
    },
    "ghost": {
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 0
      },
      "fillTop": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 0
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "text": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 204
      },
      "fillTopRatio": 0
    },
    "disabled": {
      "fill": {
        "r": 25,
        "g": 18,
        "b": 9,
        "a": 255
      },
      "fillTop": {
        "r": 25,
        "g": 18,
        "b": 9,
        "a": 255
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "text": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "fillTopRatio": 0
    },
    "solidJade": {
      "fill": {
        "r": 53,
        "g": 112,
        "b": 79,
        "a": 255
      },
      "fillTop": {
        "r": 89,
        "g": 158,
        "b": 116,
        "a": 255
      },
      "border": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "text": {
        "r": 234,
        "g": 247,
        "b": 239,
        "a": 255
      },
      "fillTopRatio": 0.35
    },
    "solidEmber": {
      "fill": {
        "r": 126,
        "g": 33,
        "b": 16,
        "a": 255
      },
      "fillTop": {
        "r": 198,
        "g": 58,
        "b": 32,
        "a": 255
      },
      "border": {
        "r": 224,
        "g": 86,
        "b": 47,
        "a": 255
      },
      "text": {
        "r": 255,
        "g": 246,
        "b": 232,
        "a": 255
      },
      "fillTopRatio": 0.35
    },
    "solidGold": {
      "fill": {
        "r": 107,
        "g": 78,
        "b": 18,
        "a": 255
      },
      "fillTop": {
        "r": 217,
        "g": 162,
        "b": 39,
        "a": 255
      },
      "border": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "text": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      },
      "fillTopRatio": 0.35
    },
    "solidStone": {
      "fill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "fillTop": {
        "r": 44,
        "g": 33,
        "b": 22,
        "a": 255
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 122
      },
      "text": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 204
      },
      "fillTopRatio": 0.35
    }
  },
  "buttonStyle": {
    "radius": 4,
    "borderWidth": 1,
    "minWidth": {
      "big": 120,
      "middle": 96,
      "small": 56
    }
  }
};
