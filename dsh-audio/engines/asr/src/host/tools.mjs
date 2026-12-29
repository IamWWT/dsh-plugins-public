import * as T from "../transcriber.mjs";

const OUT = { type: "object", additionalProperties: true };
const txt = (v) => [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 1) }];

export function registerTools(ctx, cfg, pluginRoot) {
  let transcriber = null;
  const getT = () => (transcriber ??= T.createTranscriber({ ...(cfg || {}), pluginRoot }));

  const defs = [
    {
      name: "atc_status",
      description: "检查语音转文字环境是否就绪（python venv / faster-whisper / 模型 / ffmpeg）。",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      output: { schema: OUT, render: (_a, v) => txt(v) },
      timeoutMs: 30000,
      execute: async () => {
        const st = await getT().check();
        if (st.ready) return { ...st };
        return { ...st, tips: "运行插件目录下 scripts/setup-asr-env.py 一键准备环境（模型走 ModelScope 国内直连，默认落 <仓库根>/models/tts/whisper-large-v3）" };
      },
    },
    {
      name: "atc_transcribe",
      description: "把本地音频文件转成文字（中文优先；wav/mp3/m4a/flac/ogg；3 小时长音频直接传，内部 VAD 分段；返回全文 + 时长/耗时/识别语言；timestamps=true 时额外给按秒对齐的分段与带时间戳稿，可用于视频/访谈回查原片位置）。",
      parameters: {
        type: "object",
        properties: {
          audioPath: { type: "string", description: "音频文件绝对路径" },
          language: { type: "string", description: "zh/zh-CN/en/ja...，缺省自动检测" },
          beamSize: { type: "number", description: "1=快，5=准（默认 1）" },
          timestamps: { type: "boolean", description: "true 时返回 segments（start/end/text）与 timedText（[mm:ss] 行）；默认 false" },
          srtPath: { type: "string", description: "可选：把 SRT 字幕写到这个绝对路径（父目录须已存在）" },
          segmentsPath: { type: "string", description: "可选：把分段 JSONL 写到这个绝对路径（父目录须已存在）" },
        },
        required: ["audioPath"],
        additionalProperties: false,
      },
      output: { schema: OUT, render: (_a, v) => txt(v) },
      timeoutMs: 6 * 3600_000,
      execute: async (args) => getT().transcribe(args.audioPath, {
        language: args.language,
        beamSize: args.beamSize,
        timestamps: args.timestamps === true,
        srtPath: args.srtPath,
        segmentsPath: args.segmentsPath,
      }),
    },
  ];
  return defs.map((d) => ctx.tools.register(d));
}
