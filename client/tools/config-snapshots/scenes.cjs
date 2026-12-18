#!/usr/bin/env node
/**
 * 生成期只读镜像：scenes（#2293）
 *
 * 原 configs TS 里的静态布局数据为「生成期真相」，静态件已烘进 prefab / scene。
 * 本文件是 .cjs 生成期快照，供生成器 require；运行时不再读这些样式数据。
 * Vec2 -> {x,y}; Size -> {width,height}; Color -> {r,g,b,a}（纯数据）。
 * 改版面：改这里 + 重跑对应生成器；不要回 configs TS 加回样式字段。
 */

module.exports = {
  "loginLayout": {
    "stageSize": {
      "width": 1920,
      "height": 1080
    },
    "background": "ui/login/hero-bg",
    "scrim": {
      "name": "login_background_scrim",
      "color": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 180
      }
    },
    "palette": {
      "gold": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "goldLight": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "goldDark": {
        "r": 140,
        "g": 106,
        "b": 51,
        "a": 255
      },
      "line": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "lineFaint": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 36
      },
      "ink": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 255
      },
      "inkSoft": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 204
      },
      "muted": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      },
      "faint": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "accent": {
        "r": 198,
        "g": 58,
        "b": 32,
        "a": 255
      },
      "accentLight": {
        "r": 224,
        "g": 86,
        "b": 47,
        "a": 255
      },
      "accentBorder": {
        "r": 232,
        "g": 115,
        "b": 77,
        "a": 255
      },
      "accentText": {
        "r": 255,
        "g": 138,
        "b": 98,
        "a": 255
      },
      "btnText": {
        "r": 255,
        "g": 246,
        "b": 232,
        "a": 255
      },
      "panelFill": {
        "r": 25,
        "g": 18,
        "b": 9,
        "a": 255
      },
      "fieldFill": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 87
      },
      "noticeFill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "pillFill": {
        "r": 14,
        "g": 9,
        "b": 5,
        "a": 140
      },
      "tabActiveFill": {
        "r": 34,
        "g": 26,
        "b": 17,
        "a": 255
      },
      "checkMark": {
        "r": 25,
        "g": 18,
        "b": 9,
        "a": 255
      },
      "transparent": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 0
      },
      "highlight": {
        "r": 255,
        "g": 255,
        "b": 255,
        "a": 46
      }
    },
    "radius": {
      "shell": 6,
      "control": 4
    },
    "topbar": {
      "version": {
        "name": "login_version_pill",
        "position": {
          "x": 784,
          "y": 495
        },
        "size": {
          "width": 120,
          "height": 30
        },
        "fontSize": 11,
        "textKey": "login_version_label"
      },
      "music": {
        "name": "login_music_button",
        "position": {
          "x": 877,
          "y": 495
        },
        "size": {
          "width": 40,
          "height": 40
        },
        "fontSize": 16,
        "icon": "ui/login/icon-speaker",
        "iconOff": "ui/login/icon-speaker-off",
        "iconSize": {
          "width": 20,
          "height": 20
        }
      }
    },
    "hero": {
      "leftEdgeX": -864,
      "eyebrow": {
        "line": {
          "name": "login_eyebrow_line",
          "position": {
            "x": -849,
            "y": 186
          },
          "size": {
            "width": 30,
            "height": 1
          }
        },
        "label": {
          "textKey": "login_eyebrow",
          "position": {
            "x": -704,
            "y": 186
          },
          "size": {
            "width": 240,
            "height": 24
          },
          "fontSize": 12
        }
      },
      "logo": {
        "name": "login_hero_logo",
        "textKey": "login_hero_title",
        "position": {
          "x": -769,
          "y": 120
        },
        "size": {
          "width": 190,
          "height": 74
        },
        "fontSize": 72
      },
      "tagline": {
        "textKey": "login_tagline",
        "position": {
          "x": -584,
          "y": 34
        },
        "width": 560,
        "fontSize": 14,
        "lineHeight": 30
      },
      "classTabs": {
        "size": {
          "width": 86,
          "height": 40
        },
        "gap": 10,
        "firstLeftEdgeX": -864,
        "positionY": -41,
        "fontSize": 13,
        "iconSize": {
          "width": 16,
          "height": 16
        },
        "iconInset": 18,
        "iconGap": 8,
        "classes": [
          {
            "key": "warrior",
            "labelKey": "login_class_warrior",
            "descKey": "login_class_desc_warrior",
            "icon": "ui/login/icon-class-warrior"
          },
          {
            "key": "mage",
            "labelKey": "login_class_mage",
            "descKey": "login_class_desc_mage",
            "icon": "ui/login/icon-class-mage"
          },
          {
            "key": "taoist",
            "labelKey": "login_class_taoist",
            "descKey": "login_class_desc_taoist",
            "icon": "ui/login/icon-class-taoist"
          }
        ]
      },
      "classDesc": {
        "name": "login_class_desc",
        "position": {
          "x": -554,
          "y": -106
        },
        "size": {
          "width": 620,
          "height": 46
        },
        "fontSize": 13
      },
      "notice": {
        "name": "login_notice_bar",
        "position": {
          "x": -554,
          "y": -175
        },
        "size": {
          "width": 620,
          "height": 46
        },
        "edgeWidth": 2,
        "rollMs": 3000,
        "fadeMs": 260,
        "label": {
          "textKey": "login_notice_label",
          "offsetX": -240,
          "size": {
            "width": 60,
            "height": 46
          },
          "fontSize": 12,
          "inset": 16
        },
        "icon": {
          "name": "login_notice_icon",
          "image": "ui/login/icon-notice",
          "offsetX": -284,
          "size": {
            "width": 15,
            "height": 15
          }
        },
        "row": {
          "offsetX": 45,
          "size": {
            "width": 526,
            "height": 46
          },
          "fontSize": 13
        }
      }
    },
    "panel": {
      "name": "login_panel",
      "position": {
        "x": 658,
        "y": -20
      },
      "size": {
        "width": 476,
        "height": 446
      },
      "innerWidth": 408,
      "eyebrow": {
        "textKey": "login_panel_eyebrow",
        "position": {
          "x": -164,
          "y": 205
        },
        "size": {
          "width": 80,
          "height": 20
        },
        "fontSize": 10
      },
      "title": {
        "textKey": "login_panel_title",
        "position": {
          "x": 0,
          "y": 175
        },
        "size": {
          "width": 300,
          "height": 30
        },
        "fontSize": 20
      },
      "titleUnderline": {
        "name": "login_panel_title_line",
        "position": {
          "x": 0,
          "y": 153
        },
        "size": {
          "width": 44,
          "height": 1
        }
      },
      "account": {
        "name": "login_field_account",
        "placeholder": "请输入账号",
        "position": {
          "x": 0,
          "y": 104
        },
        "size": {
          "width": 408,
          "height": 44
        },
        "icon": "ui/login/icon-account",
        "password": false,
        "inputFontSize": 14,
        "inputHeight": 34,
        "inputInset": 84
      },
      "password": {
        "name": "login_field_password",
        "placeholder": "请输入密码",
        "position": {
          "x": 0,
          "y": 46
        },
        "size": {
          "width": 408,
          "height": 44
        },
        "icon": "ui/login/icon-password",
        "password": true,
        "inputFontSize": 14,
        "inputHeight": 34,
        "inputInset": 84
      },
      "eye": {
        "name": "login_password_eye",
        "offsetX": 179,
        "offsetY": 0,
        "size": {
          "width": 30,
          "height": 30
        },
        "icon": "ui/login/icon-eye",
        "iconOn": "ui/login/icon-eye-on",
        "iconSize": {
          "width": 18,
          "height": 18
        }
      },
      "server": {
        "name": "login_server_button",
        "position": {
          "x": 0,
          "y": -12
        },
        "size": {
          "width": 408,
          "height": 44
        },
        "globeX": -178,
        "globeSize": {
          "width": 16,
          "height": 16
        },
        "globeIcon": "ui/login/icon-globe",
        "nameX": -30,
        "nameSize": {
          "width": 220,
          "height": 44
        },
        "statusX": 130,
        "statusSize": {
          "width": 80,
          "height": 44
        },
        "caretX": 188,
        "caretSize": {
          "width": 12,
          "height": 12
        },
        "caretIcon": "ui/login/icon-caret",
        "fontSize": 14,
        "statusFontSize": 11
      },
      "remember": {
        "positionY": -57,
        "checkbox": {
          "name": "login_remember_checkbox",
          "offsetX": -193,
          "size": {
            "width": 18,
            "height": 18
          },
          "icon": "ui/login/icon-checkbox",
          "iconChecked": "ui/login/icon-checkbox-checked"
        },
        "label": {
          "textKey": "login_remember",
          "offsetX": -132,
          "size": {
            "width": 110,
            "height": 20
          },
          "fontSize": 12
        },
        "forgot": {
          "textKey": "login_forgot",
          "offsetX": 152,
          "size": {
            "width": 100,
            "height": 20
          },
          "fontSize": 12
        }
      },
      "loginButton": {
        "name": "login_enter_button_node",
        "textKey": "login_enter_button",
        "position": {
          "x": 0,
          "y": -102
        },
        "size": {
          "width": 408,
          "height": 48
        },
        "fontSize": 18
      },
      "altRow": {
        "positionY": -150,
        "register": {
          "textKey": "login_register",
          "offsetX": -100,
          "size": {
            "width": 150,
            "height": 20
          },
          "fontSize": 13
        },
        "repair": {
          "textKey": "login_repair",
          "offsetX": 100,
          "size": {
            "width": 130,
            "height": 20
          },
          "fontSize": 13
        }
      },
      "foot": {
        "line": {
          "name": "login_panel_foot_line",
          "position": {
            "x": 0,
            "y": -174
          },
          "size": {
            "width": 408,
            "height": 1
          }
        },
        "text": {
          "textKey": "login_foot_notice",
          "position": {
            "x": 0,
            "y": -196
          },
          "size": {
            "width": 408,
            "height": 20
          },
          "fontSize": 10
        }
      }
    },
    "bottombar": {
      "positionY": -514,
      "copyright": {
        "textKey": "login_copyright",
        "position": {
          "x": -646,
          "y": -514
        },
        "size": {
          "width": 400,
          "height": 20
        },
        "fontSize": 12
      },
      "links": [
        {
          "textKey": "login_link_agreement",
          "position": {
            "x": 725,
            "y": -514
          },
          "size": {
            "width": 90,
            "height": 20
          },
          "fontSize": 12
        },
        {
          "textKey": "login_link_privacy",
          "position": {
            "x": 793,
            "y": -514
          },
          "size": {
            "width": 90,
            "height": 20
          },
          "fontSize": 12
        },
        {
          "textKey": "login_link_minor",
          "position": {
            "x": 867,
            "y": -514
          },
          "size": {
            "width": 110,
            "height": 20
          },
          "fontSize": 12
        }
      ]
    }
  },
  "roleSelectorLayout": {
    "stageSize": {
      "width": 1920,
      "height": 1080
    },
    "background": "ui/login/hero-bg",
    "scrim": {
      "name": "role_select_scrim",
      "color": {
        "r": 0,
        "g": 0,
        "b": 0,
        "a": 180
      }
    },
    "topbar": {
      "who": {
        "name": "role_select_who",
        "position": {
          "x": 704,
          "y": 497
        },
        "size": {
          "width": 230,
          "height": 30
        },
        "fontSize": 12
      },
      "logoutButton": {
        "name": "role_select_logout_button",
        "textKey": "role_select_logout",
        "position": {
          "x": 860,
          "y": 497
        },
        "size": {
          "width": 88,
          "height": 28
        },
        "fontSize": 12
      }
    },
    "footer": {
      "left": {
        "textKey": "role_select_footer_left",
        "position": {
          "x": -830,
          "y": -515
        },
        "size": {
          "width": 240,
          "height": 16
        },
        "fontSize": 10
      },
      "right": {
        "textKey": "login_foot_notice",
        "position": {
          "x": 830,
          "y": -515
        },
        "size": {
          "width": 240,
          "height": 16
        },
        "fontSize": 10
      }
    },
    "hero": {
      "leftEdgeX": -904,
      "width": 496,
      "cap": {
        "textKey": "role_select_cap",
        "position": {
          "x": -716,
          "y": 145
        },
        "size": {
          "width": 376,
          "height": 20
        },
        "fontSize": 11
      },
      "name": {
        "position": {
          "x": -716,
          "y": 86
        },
        "size": {
          "width": 376,
          "height": 72
        },
        "fontSize": 56
      },
      "sub": {
        "textKey": "role_select_sub",
        "position": {
          "x": -716,
          "y": 30
        },
        "size": {
          "width": 376,
          "height": 56
        },
        "width": 376,
        "fontSize": 13,
        "lineHeight": 26
      },
      "chips": {
        "positionY": -30,
        "height": 32,
        "fontSize": 12,
        "gap": 8,
        "dot": 7,
        "items": [
          {
            "key": "class",
            "size": {
              "width": 110,
              "height": 32
            }
          },
          {
            "key": "sex",
            "size": {
              "width": 104,
              "height": 32
            }
          },
          {
            "key": "level",
            "size": {
              "width": 122,
              "height": 32
            }
          }
        ],
        "emptyKey": "role_select_chip_empty"
      },
      "cta": {
        "centerX": -739,
        "enter": {
          "name": "begin_game_button",
          "textKey": "role_select_enter",
          "position": {
            "x": -739,
            "y": -95
          },
          "size": {
            "width": 330,
            "height": 54
          },
          "fontSize": 18
        },
        "back": {
          "name": "back_to_login_button",
          "textKey": "role_select_back",
          "position": {
            "x": -739,
            "y": -153
          },
          "size": {
            "width": 330,
            "height": 42
          },
          "fontSize": 13,
          "arrowGap": 8,
          "arrowWidth": 15
        }
      }
    },
    "stageChar": {
      "name": "role_stage_char",
      "position": {
        "x": 10,
        "y": 12
      },
      "size": {
        "width": 760,
        "height": 800
      },
      "scale": 1.9,
      "glow": {
        "position": {
          "x": 10,
          "y": -74
        },
        "rings": 7,
        "radius": 260,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 255
        },
        "alpha": 14
      },
      "ring": {
        "position": {
          "x": 10,
          "y": -404
        },
        "radius": 96,
        "width": 1,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 122
        }
      },
      "plate": {
        "name": "role_stage_plate",
        "position": {
          "x": 10,
          "y": -393
        },
        "size": {
          "width": 220,
          "height": 34
        },
        "textKey": "label_role_name_plate",
        "fontSize": 13,
        "levelFontSize": 11,
        "gap": 10
      }
    },
    "roster": {
      "name": "role_roster_panel",
      "position": {
        "x": 654,
        "y": -24
      },
      "size": {
        "width": 500,
        "height": 920
      },
      "head": {
        "title": {
          "textKey": "role_select_roster_title",
          "position": {
            "x": -112,
            "y": 430
          },
          "size": {
            "width": 240,
            "height": 24
          },
          "fontSize": 16
        },
        "count": {
          "position": {
            "x": -108,
            "y": 430
          },
          "size": {
            "width": 100,
            "height": 20
          },
          "fontSize": 11
        },
        "manageButton": {
          "name": "manage_role_button",
          "position": {
            "x": 196,
            "y": 430
          },
          "size": {
            "width": 72,
            "height": 28
          },
          "fontSize": 12
        },
        "divider": {
          "position": {
            "x": 0,
            "y": 404
          },
          "size": {
            "width": 500,
            "height": 1
          }
        }
      },
      "scroll": {
        "name": "role_scroll_view",
        "position": {
          "x": 654,
          "y": -18
        },
        "viewSize": {
          "width": 474,
          "height": 774
        },
        "paddingX": 3,
        "paddingY": 3
      },
      "createButton": {
        "name": "open_create_role_button",
        "position": {
          "x": 654,
          "y": -443
        },
        "size": {
          "width": 240,
          "height": 44
        },
        "fontSize": 14
      },
      "card": {
        "size": {
          "width": 228,
          "height": 252
        },
        "spacingX": 12,
        "spacingY": 12,
        "preview": {
          "size": {
            "width": 208,
            "height": 208
          },
          "offsetY": 20,
          "scale": 0.5
        },
        "name": {
          "offsetX": 0,
          "offsetY": -82,
          "size": {
            "width": 204,
            "height": 24
          },
          "fontSize": 16,
          "color": {
            "r": 237,
            "g": 226,
            "b": 204,
            "a": 255
          }
        },
        "meta": {
          "offsetX": -30,
          "offsetY": -106,
          "size": {
            "width": 130,
            "height": 18
          },
          "fontSize": 11,
          "color": {
            "r": 237,
            "g": 226,
            "b": 204,
            "a": 148
          },
          "dot": 6,
          "dotGap": 6
        },
        "level": {
          "offsetX": 67,
          "offsetY": -106,
          "size": {
            "width": 70,
            "height": 18
          },
          "fontSize": 11,
          "color": {
            "r": 232,
            "g": 200,
            "b": 135,
            "a": 255
          }
        },
        "badge": {
          "textKey": "role_select_selected_badge",
          "font": 10,
          "size": {
            "width": 54,
            "height": 18
          },
          "offset": {
            "x": -79,
            "y": 109
          }
        },
        "deleteButton": {
          "size": {
            "width": 84,
            "height": 34
          },
          "fontSize": 12,
          "offset": {
            "x": 62,
            "y": 99
          }
        }
      }
    },
    "empty": {
      "name": "role_roster_empty",
      "titleTextKey": "role_select_empty_title",
      "subTextKey": "role_select_empty_sub",
      "buttonTextKey": "role_select_empty_create",
      "titlePosition": {
        "x": 654,
        "y": 60
      },
      "subPosition": {
        "x": 654,
        "y": 10
      },
      "buttonPosition": {
        "x": 654,
        "y": -60
      },
      "titleFontSize": 16,
      "titleSize": {
        "width": 400,
        "height": 24
      },
      "subFontSize": 12,
      "subLineHeight": 22,
      "buttonSize": {
        "width": 220,
        "height": 44
      },
      "buttonFontSize": 14,
      "subWidth": 300
    },
    "manageHint": {
      "name": "role_manage_hint",
      "textKey": "label_role_delete_hint",
      "position": {
        "x": 0,
        "y": 452
      },
      "size": {
        "width": 660,
        "height": 36
      },
      "fontSize": 12
    },
    "createDialog": {
      "name": "create_role_dialog",
      "position": {
        "x": 0,
        "y": 0
      },
      "size": {
        "width": 420,
        "height": 440
      },
      "title": {
        "textKey": "role_create_title",
        "position": {
          "x": 0,
          "y": 172
        },
        "size": {
          "width": 300,
          "height": 30
        },
        "fontSize": 20
      },
      "titleUnderline": {
        "position": {
          "x": 0,
          "y": 152
        },
        "size": {
          "width": 44,
          "height": 1
        }
      },
      "genderLabel": {
        "textKey": "role_create_gender_label",
        "position": {
          "x": -137,
          "y": 126
        },
        "size": {
          "width": 110,
          "height": 20
        },
        "fontSize": 14
      },
      "occupationLabel": {
        "textKey": "role_create_occupation_label",
        "position": {
          "x": -137,
          "y": 44
        },
        "size": {
          "width": 110,
          "height": 20
        },
        "fontSize": 14
      },
      "genderOptions": {
        "positionY": 92,
        "pillSize": {
          "width": 96,
          "height": 36
        },
        "spacing": 12
      },
      "occupationOptions": {
        "positionY": 10,
        "pillSize": {
          "width": 86,
          "height": 36
        },
        "spacing": 10
      },
      "nameInputLabel": {
        "textKey": "role_create_name_label",
        "position": {
          "x": -137,
          "y": -30
        },
        "size": {
          "width": 110,
          "height": 20
        },
        "fontSize": 14
      },
      "nameInput": {
        "placeholder": "输入角色名称",
        "position": {
          "x": 0,
          "y": -68
        },
        "size": {
          "width": 320,
          "height": 44
        }
      },
      "createButton": {
        "name": "confirm_create_role_button",
        "position": {
          "x": -88,
          "y": -160
        },
        "size": {
          "width": 160,
          "height": 44
        },
        "fontSize": 14
      },
      "cancelButton": {
        "name": "cancel_create_role_button",
        "position": {
          "x": 88,
          "y": -160
        },
        "size": {
          "width": 160,
          "height": 44
        },
        "fontSize": 14
      }
    },
    "previewFrameRate": 8,
    "selection": {
      "showFrameRate": 8,
      "effect": {
        "offset": {
          "x": 0,
          "y": -180
        },
        "size": {
          "width": 300,
          "height": 100
        },
        "frameRate": 12
      }
    }
  },
  "loadingLayout": {
    "background": "ui/login/hero-bg",
    "ring": {
      "center": {
        "x": 0,
        "y": 40
      },
      "radius": 130,
      "barWidth": 3,
      "trackWidth": 2,
      "trackColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "barColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "ticks": {
        "count": 60,
        "stepDeg": 6,
        "inner": 148,
        "outer": 154,
        "color": {
          "r": 194,
          "g": 146,
          "b": 69,
          "a": 122
        },
        "rotateMs": 26000
      }
    },
    "percent": {
      "position": {
        "x": 0,
        "y": 52
      },
      "fontSize": 56,
      "color": {
        "r": 247,
        "g": 233,
        "b": 198,
        "a": 255
      },
      "unitText": "%",
      "unitSize": 18,
      "unitColor": {
        "r": 140,
        "g": 106,
        "b": 51,
        "a": 255
      }
    },
    "phase": {
      "title": {
        "position": {
          "x": 0,
          "y": -50
        },
        "size": {
          "width": 560,
          "height": 24
        },
        "fontSize": 16,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 255
        }
      },
      "detail": {
        "position": {
          "x": 0,
          "y": -78
        },
        "size": {
          "width": 720,
          "height": 20
        },
        "fontSize": 12,
        "color": {
          "r": 237,
          "g": 226,
          "b": 204,
          "a": 148
        }
      }
    },
    "bar": {
      "name": "loading_bar",
      "position": {
        "x": 0,
        "y": -472
      },
      "width": 1808,
      "height": 2,
      "trackColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 66
      },
      "fillColor": {
        "r": 232,
        "g": 200,
        "b": 135,
        "a": 255
      },
      "knobSize": 8,
      "steps": [
        {
          "textKey": "progress_config",
          "until": 10
        },
        {
          "textKey": "progress_stage_scene",
          "until": 50
        },
        {
          "textKey": "progress_frames_short",
          "until": 100
        },
        {
          "textKey": "progress_world",
          "until": 100
        }
      ],
      "stepsPositionY": -500,
      "stepFontSize": 11,
      "stepDot": 5,
      "stepIdleColor": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 87
      },
      "stepDoneColor": {
        "r": 194,
        "g": 146,
        "b": 69,
        "a": 255
      },
      "stepNowColor": {
        "r": 247,
        "g": 233,
        "b": 198,
        "a": 255
      }
    },
    "progress": {
      "text": "加载中 0%",
      "position": {
        "x": 0,
        "y": -430
      },
      "fontSize": 12,
      "color": {
        "r": 237,
        "g": 226,
        "b": 204,
        "a": 148
      }
    },
    "failure": {
      "panel": {
        "name": "loading_failure_panel",
        "position": {
          "x": 0,
          "y": 40
        },
        "size": {
          "width": 720,
          "height": 300
        }
      },
      "title": {
        "position": {
          "x": 0,
          "y": 104
        },
        "size": {
          "width": 600,
          "height": 30
        },
        "fontSize": 24,
        "color": {
          "r": 255,
          "g": 138,
          "b": 98,
          "a": 255
        },
        "textKey": "progress_failed_title"
      },
      "detailPosition": {
        "x": 0,
        "y": 40
      },
      "detailWidth": 620,
      "detailFontSize": 13,
      "detailColor": {
        "r": 240,
        "g": 180,
        "b": 162,
        "a": 255
      },
      "retryPosition": {
        "x": 0,
        "y": -84
      },
      "retrySize": {
        "width": 160,
        "height": 44
      }
    }
  }
};
