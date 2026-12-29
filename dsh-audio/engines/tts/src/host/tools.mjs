const OUT = { type: "object", additionalProperties: true };
const txt = (v) => [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 1) }];

export function registerTools(ctx, tts) {
  const defs = [
    {
      name: "atts_status",
      description: "检查本地文字转语音环境是否就绪（python venv / sherpa-onnx / qwen-tts(torch) / llama-tts / 本地模型目录 / edge-tts / ffmpeg；纯 CPU）。",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      output: { schema: OUT, render: (_a, v) => txt(v) },
      timeoutMs: 30000,
      execute: async () => {
        const st = await tts.check();
        if (st.ready) return { ...st };
        return { ...st, tips: "运行插件目录下 scripts/setup-tts-env.sh + 下载模型脚本（ModelScope）准备环境；模型目录可在页面设置" };
      },
    },
    {
      name: "atts_voices",
      description: "列出指定引擎可用的音色清单（engine=matcha|kokoro|qwen3tts|qwen3tts_cpp|zipvoice|melo|edge；本地引擎需先配置 modelDir）。",
      parameters: {
        type: "object",
        properties: {
          engine: { type: "string", description: "matcha（默认）/ kokoro / qwen3tts / qwen3tts_cpp / zipvoice / melo / edge" },
        },
        additionalProperties: false,
      },
      output: { schema: OUT, render: (_a, v) => txt(v) },
      timeoutMs: 60000,
      execute: async (args) => ({ engine: args.engine || "matcha", voices: await tts.listVoices(args.engine || "matcha", "") }),
    },
    {
      name: "atts_synthesize",
      description: "把文本合成为语音（纯 CPU；engine=matcha 极速 / kokoro 多音色 / qwen3tts 官方包最自然9音色 / qwen3tts_cpp llama.cpp 1.7B / zipvoice 中英零样本克隆 / melo 中英轻量 / edge 在线；短文本同步返回，长文本返回 jobId 用 GET /api/audio-tts/jobs/:id 轮询）。",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "要合成的文本（最长 8000 字符）" },
          engine: { type: "string", description: "matcha（默认）/ kokoro / qwen3tts / qwen3tts_cpp / zipvoice / melo / edge" },
          voice: { type: "string", description: "音色 id（matcha=0；kokoro=0..N-1；qwen3tts=Vivian/Serena/Uncle_Fu/Dylan/Eric/Ryan/Aiden/Ono_Anna/Sohee；qwen3tts_cpp=参考音频绝对路径可选；zipvoice=参考音频绝对路径（必填）；melo=0；edge=ShortName 如 zh-CN-XiaoxiaoNeural）" },
          refText: { type: "string", description: "zipvoice 专用：参考音频的准确转写文本（与 voice 的参考音频配套，越准克隆越好）" },
          speed: { type: "number", description: "语速 0.5–2.0（默认 1.0；qwen3tts/qwen3tts_cpp/zipvoice 暂不支持，忽略）" },
          volume: { type: "number", description: "音量 0–2（默认 1.0）" },
          format: { type: "string", description: "wav（默认）/ mp3" },
          outPath: { type: "string", description: "可选：保存到服务端绝对路径（目录须已存在且可写）" },
        },
        required: ["text"],
        additionalProperties: false,
      },
      output: { schema: OUT, render: (_a, v) => txt(v) },
      timeoutMs: 15 * 60 * 1000,
      execute: async (args) => {
        if (String(args.text || "").length > 400) {
          const jobId = tts.synthesize(args, "tool");
          return {
            ok: true, async: true, jobId,
            poll: `/api/audio-tts/jobs/${jobId}`,
            audio: `/api/audio-tts/audio/${jobId}`,
            note: "长文本已进入后台任务，轮询 poll 直到 status=done 后播放 audio",
          };
        }
        try {
          const r = await tts.preview(args);
          return { ok: true, async: false, ...r, audio: `/api/audio-tts/audio/${r.id}` };
        } catch (e) {
          if (e && e.code === "BUSY") return { ok: false, busy: true, error: e.message };
          return { ok: false, error: String(e?.message || e) };
        }
      },
    },
  ];
  return defs.map((d) => ctx.tools.register(d));
}
