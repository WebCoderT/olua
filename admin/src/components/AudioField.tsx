import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, Select } from "./ui";
import { AUDIO_ROOT, audioFileProblem, audioUrlOf, loadAudioFiles, readAudioResRoot } from "../pages/audioSettings/assets";

/**
 * 音频文件选择器（#1767）
 *
 * 为什么要有它：技能新增了「释放音效」，库里存的是 `resources/audio/` 下的相对路径
 * （带扩展名）。手填路径的代价与图标字段一样 —— 素材一改名就得回来重打一遍、还容易打错。
 * 这里把目录里的音频文件摊成一个下拉，选一下就填好，旁边还能当场试听。
 *
 * ## 与 NPC / 怪物图标选择器同一取向
 *
 * 都是「扫静态资源 → 给候选」。图片走 `ImagePicker`（网格 + 图集），音频没有缩略图可看，
 * 列表形态更合适；清单来源完全相同（生产读 `audio-manifest.json`，开发走 `/__list`，
 * 见 `pages/audioSettings/assets.ts`）。
 *
 * ## 清单读不到就退回手填
 *
 * 生产 nginx 没有目录列表能力、清单也可能还没生成 —— 这时下拉不渲染，输入框照样能用，
 * 配完点试听确认。**不因为「没有候选」就把字段禁掉**（那会把「配不了」演成「不支持」）。
 *
 * ## 路径规则与服务端同一份
 *
 * `audioFileProblem` 是 `audioPathProblem` 的页面副本：只允许 `audio/` 下、英文文件名、
 * wav / mp3 / ogg / m4a。不合规的文件不进下拉（选完保存 400 的体验最差），
 * 手填的则当场标红。
 */

/** 会话内只拉一次清单（技能弹窗反复开关不该反复请求） */
let filesTask: Promise<string[]> | null = null;

function loadFilesOnce(): Promise<string[]> {
  if (!filesTask) {
    filesTask = loadAudioFiles().catch(() => []);
  }
  return filesTask;
}

export function AudioField({
  label,
  hint,
  value,
  onChange,
  disabled = false,
  placeholder = `${AUDIO_ROOT}/skill-1000.wav`,
}: {
  label: string;
  hint?: string;
  /** 当前路径（空串 = 不配置） */
  value: string;
  onChange: (path: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [files, setFiles] = useState<string[]>([]);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const playerRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    void loadFilesOnce().then((list) => {
      if (alive) setFiles(list);
    });
    return () => {
      alive = false;
      playerRef.current?.pause();
      playerRef.current = null;
    };
  }, []);

  /** 只列**能存**的文件（中文 / 空格的不进下拉，理由见组件注释） */
  const usable = files.filter((file) => audioFileProblem(file) === null);
  const problem = audioFileProblem(value);
  const current = value.trim();

  const stop = () => {
    playerRef.current?.pause();
    playerRef.current = null;
    setPlaying(false);
  };

  /** 试听按**当前输入框的值**播（未保存也生效）—— 这就是路径是否正确的唯一验证手段 */
  const togglePlay = () => {
    if (playing) {
      stop();
      return;
    }
    if (!current) return;
    stop();
    const audio = new Audio(audioUrlOf(readAudioResRoot(), current));
    audio.onended = () => setPlaying(false);
    audio.onerror = () => {
      setPlaying(false);
      setError(`读不到这个文件 —— 它不在资源包里，或资源根填错了（保存不受影响）`);
    };
    playerRef.current = audio;
    setError(null);
    setPlaying(true);
    void audio.play().catch((reason: unknown) => {
      setPlaying(false);
      setError(`浏览器拒绝了播放（${reason instanceof Error ? reason.message : "未知原因"}）—— 先点一下页面任意位置再试`);
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={label} hint={hint} width="min-w-[220px] flex-1">
          <Input
            value={value}
            onChange={(event) => {
              stop();
              setError(null);
              onChange(event.target.value);
            }}
            placeholder={placeholder}
            disabled={disabled}
            spellCheck={false}
            className="font-mono text-xs"
          />
        </Field>
        {usable.length > 0 ? (
          <Field label="从目录选" width="w-48">
            <Select
              value={usable.includes(current) ? current : ""}
              onChange={(event) => {
                stop();
                setError(null);
                onChange(event.target.value);
              }}
              disabled={disabled}
              aria-label={`选择${label}`}
            >
              <option value="">（保持手填 / 未选）</option>
              {/* 当前值不在清单里也要留一项，否则下拉会把输入框里的值「改掉」 */}
              {current && !usable.includes(current) ? <option value={current}>{current}（不在清单里）</option> : null}
              {usable.map((file) => (
                <option key={file} value={file}>
                  {file.replace(`${AUDIO_ROOT}/`, "")}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Button
          variant={playing ? "primary" : "outline"}
          onClick={togglePlay}
          disabled={!current}
          title={current ? "按当前路径试听" : "先选一个文件"}
        >
          {playing ? "◼ 停止" : "▶ 试听"}
        </Button>
        {current ? (
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              stop();
              setError(null);
              onChange("");
            }}
            title="清空 = 这个技能不播音效"
          >
            清空
          </Button>
        ) : null}
      </div>
      {problem ? <p className="text-xs text-ember-hi">{problem}</p> : null}
      {error ? <p className="text-xs text-warn">{error}</p> : null}
      {usable.length === 0 ? (
        <p className="text-xs text-ink-5">读不到 audio/ 清单 —— 直接手填路径，再点试听确认。</p>
      ) : null}
    </div>
  );
}
