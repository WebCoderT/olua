#!/usr/bin/env node
/**
 * 生成期只读镜像：growth（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "warSoulDialogLayout": {
    "name": "war_soul_dialog",
    "title": "战魂",
    "size": {
      "width": 800,
      "height": 460
    },
    "list": {
      "name": "soul_list",
      "position": {
        "x": -302,
        "y": 6
      },
      "size": {
        "width": 154,
        "height": 336
      },
      "cardSize": {
        "width": 150,
        "height": 46
      },
      "gap": 6,
      "radius": 4,
      "stepSize": 26,
      "stepFontSize": 11,
      "cardFontSize": 13,
      "stateFontSize": 11,
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "selectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "activeColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "lockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "stepRing": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "stepFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "stepText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepFillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepTextSelected": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      }
    },
    "center": {
      "position": {
        "x": -11,
        "y": 6
      },
      "size": {
        "width": 404,
        "height": 336
      },
      "fill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "radius": 4
    },
    "animation": {
      "position": {
        "x": -11,
        "y": 62
      },
      "size": {
        "width": 300,
        "height": 224
      }
    },
    "info": {
      "name": {
        "position": {
          "x": -11,
          "y": -75
        },
        "size": {
          "width": 340,
          "height": 26
        },
        "fontSize": 20,
        "color": {
          "r": 247,
          "g": 233,
          "b": 198,
          "a": 255
        }
      },
      "description": {
        "position": {
          "x": -11,
          "y": -100
        },
        "width": 340,
        "height": 34,
        "lineHeight": 15,
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      },
      "current": {
        "position": {
          "x": -11,
          "y": -153
        },
        "size": {
          "width": 340,
          "height": 18
        },
        "fontSize": 11,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      }
    },
    "attribute": {
      "position": {
        "x": 291,
        "y": 174
      },
      "width": 176,
      "spacing": 6,
      "fontSize": 12,
      "titleFontSize": 13,
      "titleColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "rowNameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "rowDiffColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      }
    },
    "cost": {
      "line": {
        "y": -8,
        "width": 176,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 36
        }
      },
      "costY": -26,
      "balanceY": -50,
      "leftX": 203,
      "rightX": 379,
      "labelWidth": 80,
      "valueWidth": 90,
      "fontSize": 11,
      "valueFontSize": 12,
      "nameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "valueColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      }
    },
    "bindGold": {
      "fontSize": 11
    },
    "upgradeButton": {
      "size": {
        "width": 220,
        "height": 36
      },
      "fontSize": 16,
      "position": {
        "x": 0,
        "y": -203
      },
      "text": "升 级",
      "maxedText": "已满级",
      "lockedText": "不可续升",
      "tone": "gold"
    }
  },
  "titleUpgradeDialogLayout": {
    "name": "title_upgrade_dialog",
    "title": "称号",
    "size": {
      "width": 800,
      "height": 460
    },
    "list": {
      "name": "title_list",
      "position": {
        "x": -302,
        "y": 6
      },
      "size": {
        "width": 154,
        "height": 336
      },
      "cardSize": {
        "width": 150,
        "height": 46
      },
      "gap": 6,
      "radius": 4,
      "stepSize": 26,
      "stepFontSize": 11,
      "cardFontSize": 13,
      "stateFontSize": 11,
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "selectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "activeColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "lockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "stepRing": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "stepFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "stepText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepFillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepTextSelected": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      }
    },
    "center": {
      "position": {
        "x": -11,
        "y": 6
      },
      "size": {
        "width": 404,
        "height": 336
      },
      "fill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "radius": 4
    },
    "animation": {
      "position": {
        "x": -11,
        "y": 62
      },
      "size": {
        "width": 300,
        "height": 110
      }
    },
    "info": {
      "name": {
        "position": {
          "x": -11,
          "y": -18
        },
        "size": {
          "width": 340,
          "height": 26
        },
        "fontSize": 20,
        "color": {
          "r": 247,
          "g": 233,
          "b": 198,
          "a": 255
        }
      },
      "description": {
        "position": {
          "x": -11,
          "y": -43
        },
        "width": 340,
        "height": 34,
        "lineHeight": 15,
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      },
      "current": {
        "position": {
          "x": -11,
          "y": -96
        },
        "size": {
          "width": 340,
          "height": 18
        },
        "fontSize": 11,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      }
    },
    "attribute": {
      "position": {
        "x": 291,
        "y": 174
      },
      "width": 176,
      "spacing": 6,
      "fontSize": 12,
      "titleFontSize": 13,
      "titleColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "rowNameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "rowDiffColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      }
    },
    "cost": {
      "line": {
        "y": -8,
        "width": 176,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 36
        }
      },
      "costY": -26,
      "balanceY": -50,
      "leftX": 203,
      "rightX": 379,
      "labelWidth": 80,
      "valueWidth": 90,
      "fontSize": 11,
      "valueFontSize": 12,
      "nameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "valueColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      }
    },
    "bindGold": {
      "fontSize": 11
    },
    "upgradeButton": {
      "size": {
        "width": 220,
        "height": 36
      },
      "fontSize": 16,
      "position": {
        "x": 0,
        "y": -203
      },
      "tone": "gold"
    }
  },
  "rankUpgradeDialogLayout": {
    "name": "rank_upgrade_dialog",
    "title": "军衔",
    "size": {
      "width": 800,
      "height": 460
    },
    "list": {
      "name": "rank_list",
      "position": {
        "x": -302,
        "y": 6
      },
      "size": {
        "width": 154,
        "height": 336
      },
      "cardSize": {
        "width": 150,
        "height": 46
      },
      "gap": 6,
      "radius": 4,
      "stepSize": 26,
      "stepFontSize": 11,
      "cardFontSize": 13,
      "stateFontSize": 11,
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "selectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "activeColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "lockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "stepRing": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "stepFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "stepText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepFillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepTextSelected": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "borderWidth": 2
    },
    "center": {
      "position": {
        "x": -11,
        "y": 6
      },
      "size": {
        "width": 404,
        "height": 336
      },
      "fill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "radius": 4
    },
    "badge": {
      "position": {
        "x": -11,
        "y": 62
      },
      "size": {
        "width": 150,
        "height": 150
      },
      "fill": {
        "r": 25,
        "g": 18,
        "b": 9,
        "a": 255
      },
      "borderColor": {
        "r": 140,
        "g": 106,
        "b": 51,
        "a": 255
      },
      "borderWidth": 2,
      "glyph": {
        "position": {
          "x": 0,
          "y": 8
        },
        "size": {
          "width": 120,
          "height": 52
        },
        "fontSize": 40,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      },
      "tier": {
        "position": {
          "x": 0,
          "y": -38
        },
        "size": {
          "width": 120,
          "height": 16
        },
        "fontSize": 11,
        "color": {
          "r": 140,
          "g": 106,
          "b": 51,
          "a": 255
        }
      },
      "ring": {
        "dots": 36,
        "radius": 83,
        "dotSize": 3,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 66
        }
      }
    },
    "info": {
      "name": {
        "position": {
          "x": -11,
          "y": -38
        },
        "size": {
          "width": 340,
          "height": 26
        },
        "fontSize": 20,
        "color": {
          "r": 247,
          "g": 233,
          "b": 198,
          "a": 255
        }
      },
      "description": {
        "position": {
          "x": -11,
          "y": -63
        },
        "width": 340,
        "height": 34,
        "lineHeight": 15,
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      },
      "current": {
        "position": {
          "x": -11,
          "y": -116
        },
        "size": {
          "width": 340,
          "height": 18
        },
        "fontSize": 11,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      }
    },
    "attribute": {
      "position": {
        "x": 291,
        "y": 174
      },
      "width": 176,
      "spacing": 6,
      "fontSize": 12,
      "titleFontSize": 13,
      "titleColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "rowNameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "rowDiffColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      }
    },
    "cost": {
      "line": {
        "y": -8,
        "width": 176,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 36
        }
      },
      "costY": -26,
      "balanceY": -50,
      "leftX": 203,
      "rightX": 379,
      "labelWidth": 80,
      "valueWidth": 90,
      "fontSize": 11,
      "valueFontSize": 12,
      "nameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "valueColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      }
    },
    "bindGold": {
      "fontSize": 11
    },
    "upgradeButton": {
      "size": {
        "width": 220,
        "height": 36
      },
      "fontSize": 16,
      "position": {
        "x": 0,
        "y": -203
      },
      "tone": "gold"
    }
  },
  "rebirthDialogLayout": {
    "name": "rebirth_dialog",
    "title": "转生",
    "size": {
      "width": 800,
      "height": 460
    },
    "list": {
      "name": "rebirth_list",
      "position": {
        "x": -302,
        "y": 6
      },
      "size": {
        "width": 176,
        "height": 336
      },
      "cardSize": {
        "width": 176,
        "height": 46
      },
      "gap": 6,
      "radius": 4,
      "stepSize": 26,
      "stepFontSize": 11,
      "cardFontSize": 13,
      "stateFontSize": 11,
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "selectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "activeColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "lockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "stepRing": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "stepFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "stepText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepFillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepTextSelected": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      }
    },
    "center": {
      "position": {
        "x": -11,
        "y": 6
      },
      "size": {
        "width": 404,
        "height": 336
      },
      "fill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "radius": 4
    },
    "badge": {
      "position": {
        "x": -11,
        "y": 62
      },
      "size": {
        "width": 150,
        "height": 150
      },
      "fill": {
        "r": 25,
        "g": 18,
        "b": 9,
        "a": 255
      },
      "borderColor": {
        "r": 140,
        "g": 106,
        "b": 51,
        "a": 255
      },
      "borderWidth": 2,
      "glyph": {
        "position": {
          "x": 0,
          "y": 8
        },
        "size": {
          "width": 120,
          "height": 52
        },
        "fontSize": 40,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      },
      "tier": {
        "position": {
          "x": 0,
          "y": -38
        },
        "size": {
          "width": 120,
          "height": 16
        },
        "fontSize": 11,
        "color": {
          "r": 140,
          "g": 106,
          "b": 51,
          "a": 255
        }
      },
      "ring": {
        "dots": 36,
        "radius": 83,
        "dotSize": 3,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 66
        }
      }
    },
    "info": {
      "name": {
        "position": {
          "x": -11,
          "y": -38
        },
        "size": {
          "width": 340,
          "height": 26
        },
        "fontSize": 20,
        "color": {
          "r": 247,
          "g": 233,
          "b": 198,
          "a": 255
        }
      },
      "description": {
        "position": {
          "x": -11,
          "y": -63
        },
        "width": 340,
        "height": 34,
        "lineHeight": 15,
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      },
      "current": {
        "position": {
          "x": -11,
          "y": -116
        },
        "size": {
          "width": 340,
          "height": 18
        },
        "fontSize": 11,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      }
    },
    "attribute": {
      "position": {
        "x": 291,
        "y": 174
      },
      "width": 176,
      "spacing": 6,
      "fontSize": 12,
      "titleFontSize": 13,
      "titleColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "rowNameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "rowDiffColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      }
    },
    "cost": {
      "line": {
        "y": -8,
        "width": 176,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 36
        }
      },
      "costY": -26,
      "balanceY": -50,
      "leftX": 203,
      "rightX": 379,
      "labelWidth": 80,
      "valueWidth": 90,
      "fontSize": 11,
      "valueFontSize": 12,
      "nameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "valueColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      }
    },
    "bindGold": {
      "fontSize": 11
    },
    "upgradeButton": {
      "size": {
        "width": 220,
        "height": 36
      },
      "fontSize": 16,
      "position": {
        "x": 0,
        "y": -203
      },
      "tone": "gold"
    }
  },
  "titleWardrobeLayout": {
    "name": "title_wardrobe_dialog",
    "title": "称号总览",
    "size": {
      "width": 800,
      "height": 460
    },
    "tabs": {
      "y": 180,
      "size": {
        "width": 72,
        "height": 24
      },
      "columns": [
        -343,
        -265
      ],
      "radius": 4,
      "activeFill": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "activeText": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "idleFill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "idleText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "idleBorder": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "fontSize": 11
    },
    "list": {
      "name": "title_wardrobe_list",
      "position": {
        "x": -302,
        "y": 6
      },
      "size": {
        "width": 176,
        "height": 336
      },
      "cardSize": {
        "width": 176,
        "height": 46
      },
      "gap": 6,
      "radius": 4,
      "stepSize": 26,
      "stepFontSize": 11,
      "cardFontSize": 13,
      "pillFontSize": 11,
      "pillSize": {
        "width": 52,
        "height": 16
      },
      "dotSize": 5,
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "selectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "lockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "noneColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepRing": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "stepFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "stepText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepFillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepTextSelected": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "wearPillFill": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "wearPillText": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "effPillBorder": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "effPillText": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "dotColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      }
    },
    "center": {
      "position": {
        "x": -11,
        "y": 6
      },
      "size": {
        "width": 404,
        "height": 336
      },
      "fill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "radius": 4
    },
    "animation": {
      "position": {
        "x": -11,
        "y": 62
      },
      "size": {
        "width": 300,
        "height": 110
      }
    },
    "info": {
      "name": {
        "position": {
          "x": -11,
          "y": -12
        },
        "size": {
          "width": 340,
          "height": 24
        },
        "fontSize": 16,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      },
      "description": {
        "position": {
          "x": -11,
          "y": -36
        },
        "width": 340,
        "height": 34,
        "lineHeight": 15,
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      },
      "source": {
        "position": {
          "x": -11,
          "y": -89
        },
        "size": {
          "width": 340,
          "height": 18
        },
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 87
        },
        "iconColor": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 255
        },
        "iconSize": 14
      }
    },
    "attribute": {
      "position": {
        "x": 291,
        "y": 174
      },
      "width": 176,
      "spacing": 6,
      "fontSize": 12,
      "titleFontSize": 13,
      "titleColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "rowNameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "rowDiffColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "diffUp": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "diffDown": {
        "r": 255,
        "g": 138,
        "b": 98,
        "a": 255
      },
      "diffFlat": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      }
    },
    "actions": {
      "divider": {
        "y": -63,
        "width": 176,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 36
        },
        "leftX": 203,
        "rightX": 379
      },
      "wear": {
        "position": {
          "x": -113,
          "y": -203
        },
        "size": {
          "width": 220,
          "height": 36
        },
        "fontSize": 14
      },
      "effective": {
        "position": {
          "x": 113,
          "y": -203
        },
        "size": {
          "width": 220,
          "height": 36
        },
        "fontSize": 14
      }
    },
    "noneCard": {
      "stepText": "空",
      "label": "不佩戴（隐藏名牌）"
    }
  },
  "soulWardrobeLayout": {
    "name": "soul_wardrobe_dialog",
    "title": "元神总览",
    "size": {
      "width": 800,
      "height": 460
    },
    "tabs": {
      "y": 180,
      "size": {
        "width": 72,
        "height": 24
      },
      "columns": [
        -343,
        -265
      ],
      "radius": 4,
      "activeFill": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "activeText": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "idleFill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "idleText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "idleBorder": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "fontSize": 11
    },
    "list": {
      "name": "soul_wardrobe_list",
      "position": {
        "x": -302,
        "y": 6
      },
      "size": {
        "width": 176,
        "height": 336
      },
      "cardSize": {
        "width": 176,
        "height": 46
      },
      "gap": 6,
      "radius": 4,
      "stepSize": 26,
      "stepFontSize": 11,
      "cardFontSize": 13,
      "pillFontSize": 11,
      "pillSize": {
        "width": 52,
        "height": 16
      },
      "dotSize": 5,
      "fill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "fillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "borderSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "selectedColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "lockedColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "noneColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepRing": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "stepFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "stepText": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "stepFillSelected": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepTextSelected": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "wearPillFill": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "wearPillText": {
        "r": 26,
        "g": 18,
        "b": 6,
        "a": 255
      },
      "effPillBorder": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "effPillText": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "dotColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      }
    },
    "center": {
      "position": {
        "x": -11,
        "y": 6
      },
      "size": {
        "width": 404,
        "height": 336
      },
      "fill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "border": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "radius": 4
    },
    "animation": {
      "position": {
        "x": -11,
        "y": 62
      },
      "size": {
        "width": 300,
        "height": 224
      }
    },
    "info": {
      "name": {
        "position": {
          "x": -11,
          "y": -74
        },
        "size": {
          "width": 340,
          "height": 24
        },
        "fontSize": 16,
        "color": {
          "r": 232,
          "g": 200,
          "b": 135,
          "a": 255
        }
      },
      "description": {
        "position": {
          "x": -11,
          "y": -98
        },
        "width": 340,
        "height": 34,
        "lineHeight": 15,
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      },
      "source": {
        "position": {
          "x": -11,
          "y": -151
        },
        "size": {
          "width": 340,
          "height": 18
        },
        "fontSize": 11,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 87
        },
        "iconColor": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 255
        },
        "iconSize": 14
      }
    },
    "attribute": {
      "position": {
        "x": 291,
        "y": 174
      },
      "width": 176,
      "spacing": 6,
      "fontSize": 12,
      "titleFontSize": 13,
      "titleColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "rowNameColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "rowDiffColor": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "diffUp": {
        "r": 111,
        "g": 191,
        "b": 142,
        "a": 255
      },
      "diffDown": {
        "r": 255,
        "g": 138,
        "b": 98,
        "a": 255
      },
      "diffFlat": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      }
    },
    "actions": {
      "divider": {
        "y": -63,
        "width": 176,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 36
        },
        "leftX": 203,
        "rightX": 379
      },
      "wear": {
        "position": {
          "x": -113,
          "y": -203
        },
        "size": {
          "width": 220,
          "height": 36
        },
        "fontSize": 14
      },
      "effective": {
        "position": {
          "x": 113,
          "y": -203
        },
        "size": {
          "width": 220,
          "height": 36
        },
        "fontSize": 14
      }
    },
    "noneCard": {
      "stepText": "空",
      "label": "不佩戴（隐藏灵体）"
    }
  }
};
