; 墨龙诀・初章 Windows 安装包脚本（make client-installer 的实现输入）
; 由 client/tools/make-installer.cjs 调用 ISCC.exe 编译
; 可用 make client-installer ARGS=--version=x.y.z 覆盖版本号

#define MyAppName "墨龙诀・初章"
#define MyAppVersion "1.1.0"
#define MyAppPublisher "墨龙诀・初章"
#define MyAppExeName "olua.exe"

[Setup]
AppId={{B8F4C1D2-6E7A-4A3B-9C5D-1E2F3A4B5C6D}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
; 独立安装目录，避免与游戏运行时可写目录 %LOCALAPPDATA%\olua 冲突
DefaultDirName={userpf}\molongjue
DefaultGroupName={#MyAppName}
OutputDir=.
OutputBaseFilename=墨龙诀・初章-setup-{#MyAppVersion}
SetupIconFile=..\..\build-templates\web-desktop\favicon.ico
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\logo.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"

[Files]
; 相对本脚本目录：client/build/installer/../windows/proj/Release
; 排除 .lib/.exp 等编译中间产物（cocos_engine.lib 单文件 347MB，运行时不需要）
Source: "..\windows\proj\Release\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.lib,*.exp"
; 游戏 logo 随包安装，供快捷方式显式使用
Source: "..\..\build-templates\web-desktop\favicon.ico"; DestDir: "{app}"; DestName: "logo.ico"; Flags: ignoreversion

[Icons]
; exe 内嵌图标取决于构建时的 game.rc；明确指定 IconFilename 保证快捷方式一定是游戏 logo
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\logo.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\logo.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
