import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { promises as fsp } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULTS = {
  engine: "matcha",
  cpuThreads: 8,
  speed: 1.0,
  volume: 1.0,
  format: "wav",
  maxCharsPerChunk: 300,
  maxChars: 8000,
  edgeEnabled: true,
  timeoutMs: 60 * 60 * 1000,
  historyLimit: 50,
  llamaBin: "",
};

export const ENGINES = ["matcha", "kokoro", "qwen3tts", "qwen3tts_cpp", "zipvoice", "melo", "edge"];

const QWEN3TTS_PYTHON_RELPATHS = [".venv-qwen3tts/bin/python", ".venv-qwen3tts/Scripts/python.exe"];

function firstExisting(candidates) {
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return "";
}

const LLAMA_TTS_CANDIDATES = [
  process.env.DSH_TTS_LLAMA_BIN || "",
  `${homedir()}/.unsloth/llama.cpp/build/bin/llama-tts`,
].filter(Boolean);

const KOKORO_VOICE_NAMES = [
  "af_maple", "af_sol", "bf_vale",
  "zf_001", "zf_002", "zf_003", "zf_004", "zf_005", "zf_006", "zf_007", "zf_008", "zf_017", "zf_018", "zf_019", "zf_021", "zf_022", "zf_023", "zf_024", "zf_026", "zf_027", "zf_028", "zf_032", "zf_036", "zf_038", "zf_039", "zf_040", "zf_042", "zf_043", "zf_044", "zf_046", "zf_047", "zf_048", "zf_049", "zf_051", "zf_059", "zf_060", "zf_067", "zf_070", "zf_071", "zf_072", "zf_073", "zf_074", "zf_075", "zf_076", "zf_077", "zf_078", "zf_079", "zf_083", "zf_084", "zf_085", "zf_086", "zf_087", "zf_088", "zf_090", "zf_092", "zf_093", "zf_094", "zf_099",
  "zm_009", "zm_010", "zm_011", "zm_012", "zm_013", "zm_014", "zm_015", "zm_016", "zm_020", "zm_025", "zm_029", "zm_030", "zm_031", "zm_033", "zm_034", "zm_035", "zm_037", "zm_041", "zm_045", "zm_050", "zm_052", "zm_053", "zm_054", "zm_055", "zm_056", "zm_057", "zm_058", "zm_061", "zm_062", "zm_063", "zm_064", "zm_065", "zm_066", "zm_068", "zm_069", "zm_080", "zm_081", "zm_082", "zm_089", "zm_091", "zm_095", "zm_096", "zm_097", "zm_098", "zm_100",
];

function kokoroVoiceMeta(i) {
  const name = KOKORO_VOICE_NAMES[i] || `sid_${i}`;
  const category = name.startsWith("zf_") ? "中文女声" : name.startsWith("zm_") ? "中文男声" : name.startsWith("bf_") ? "英语女声·英式" : "英语女声·美式";
  return { name, category };
}

const QWEN3TTS_SPEAKERS = [
  { id: "Vivian", name: "Vivian（明亮微锐年轻女声）", language: "中文（母语）" },
  { id: "Serena", name: "Serena（温柔温暖年轻女声）", language: "中文（母语）" },
  { id: "Uncle_Fu", name: "Uncle_Fu（低沉醇厚男声）", language: "中文（母语）" },
  { id: "Dylan", name: "Dylan（青春京腔男声）", language: "中文·北京话" },
  { id: "Eric", name: "Eric（活力成都男声）", language: "中文·四川话" },
  { id: "Ryan", name: "Ryan（节奏感强男声）", language: "英语（母语）" },
  { id: "Aiden", name: "Aiden（阳光美式男声）", language: "英语（母语）" },
  { id: "Ono_Anna", name: "Ono_Anna（俏皮日系女声）", language: "日语（母语）" },
  { id: "Sohee", name: "Sohee（温暖韩语女声）", language: "韩语（母语）" },
];

function pluginRootOf(cfg) {
  if (cfg && cfg.pluginRoot) return cfg.pluginRoot.replace(/\/$/, "");
  return fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
}

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return join(homedir(), p.slice(2));
  return p;
}

function safeDir(p) {
  if (typeof p !== "string" || !p.trim()) return { ok: false, error: "目录不能为空" };
  const abs = normalize(resolve(expandHome(p.trim())));
  return { ok: true, path: abs };
}

function isDirSync(p) {
  try { return existsSync(p) && statSync(p).isDirectory(); } catch { return false; }
}

function listEntries(dir) {
  try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function clampNum(v, lo, hi, def) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
}
function clampInt(v, lo, hi, def) { return Math.round(clampNum(v, lo, hi, def)); }

export function splitText(text, maxChars) {
  const clean = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const n = Math.max(64, maxChars);
  if (clean.length <= n) return [clean];
  const re = /(?<=[。！？；!?;…\n])/g;
  const parts = clean.split(re).map((s) => s.trim()).filter(Boolean);
  const out = [];
  let buf = "";
  for (let p of parts) {
    if (buf && (buf + p).length > n) {
      while (p.length > n) { out.push(p.slice(0, n)); p = p.slice(n); }
      out.push(buf); buf = p;
    } else {
      buf += p;
    }
  }
  if (buf) out.push(buf);
  const res = [];
  for (const s of out) {
    for (let i = 0; i < s.length; i += n) res.push(s.slice(i, i + n));
  }
  return res.filter(Boolean);
}

const FAMILY_SPECS = [
  {
    engine: "matcha",
    name: "Matcha-zh_en",
    hard: [["model-steps", true], ["vocos", true], ["tokens", false]],
    langs: ["zh", "en"],
  },
  {
    engine: "kokoro",
    name: "Kokoro 多语言 int8",
    hard: [["model.int8", true], ["voices", true], ["tokens", true], ["espeak-ng-data", true]],
    langs: ["zh", "en"],
  },
  {
    engine: "qwen3tts",
    name: "Qwen3-TTS（官方包）",
    hard: [["model.safetensors", true], ["config", false], ["speech_tokenizer", true]],
    langs: ["zh", "en", "ja", "ko", "de", "fr", "ru", "pt", "es", "it"],
  },
  {
    engine: "qwen3tts_cpp",
    name: "Qwen3-TTS（llama.cpp）",
    hard: [["mmproj", true], [".gguf", true]],
    langs: ["zh", "en", "ja", "ko", "de", "fr", "ru", "pt", "es", "it"],
  },
  {
    engine: "zipvoice",
    name: "ZipVoice（中英零样本克隆）",
    hard: [["text_encoder", true], ["fm_decoder", true], ["vocos", true], ["tokens", true]],
    langs: ["zh", "en"],
  },
  {
    engine: "melo",
    name: "MeloTTS VITS（中英轻量）",
    hard: [["model", true], ["lexicon.txt", true], ["tokens.txt", true]],
    langs: ["zh", "en"],
  },
];

function matches(name, pattern) {
  if (pattern === true) return true;
  return name.includes(pattern);
}

function detectFamily(dir) {
  if (!isDirSync(dir)) return null;
  const entries = listEntries(dir);
  const fileNames = entries.filter((e) => e.isFile()).map((e) => e.name);
  const dirNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);
  const all = [...fileNames, ...dirNames];
  for (const fam of FAMILY_SPECS) {
    const missing = fam.hard.filter(([pat, required]) => required && !all.some((n) => n.includes(pat)));
    if (missing.length > 0) continue;
    if (fam.engine === "matcha") {
      if (!fileNames.some((n) => /model-steps/i.test(n)) || !fileNames.some((n) => /vocos/i.test(n))) continue;
    }
    return { engine: fam.engine, name: fam.name, langs: fam.langs, missing: [], dir };
  }
  return null;
}

export function scanModels(modelDir) {
  if (!modelDir) return [];
  const dir = expandHome(modelDir);
  if (!isDirSync(dir)) return [];
  const found = new Map();
  const queue = [{ d: dir, depth: 0 }];
  const seen = new Set();
  while (queue.length) {
    const { d, depth } = queue.shift();
    if (depth > 3 || seen.has(d)) continue;
    seen.add(d);
    const hit = detectFamily(d);
    if (hit) {
      const key = resolve(d);
      if (!found.has(key)) found.set(key, hit);
      continue;
    }
    if (depth < 3) {
      for (const e of listEntries(d)) {
        if (e.isDirectory() && !e.name.startsWith(".")) queue.push({ d: join(d, e.name), depth: depth + 1 });
      }
    }
  }
  return [...found.values()];
}

async function pythonOk(pythonBin) {
  try {
    const r = spawnSync(pythonBin, ["-c", "import sherpa_onnx,sys;print('sherpa',sherpa_onnx.__version__)"], { encoding: "utf8" });
    const m = /sherpa\s+([\d.]+)/.exec(r.stdout || "");
    if (m) return { ok: true, version: m[1] };
    return { ok: false, error: (r.stderr || "").split("\n").filter(Boolean).slice(-2).join(" ") || "import 失败" };
  } catch (e) { return { ok: false, error: String(e) }; }
}

async function edgeImportOk(pythonBin) {
  try {
    const r = spawnSync(pythonBin, ["-c", "import edge_tts;print('edge_ok')"], { encoding: "utf8" });
    return (r.stdout || "").includes("edge_ok");
  } catch { return false; }
}

async function ffmpegOk() {
  return whichOk("ffmpeg");
}

function whichOk(name) {
  const dirs = (process.env.PATH || "").split(process.platform === "win32" ? ";" : ":").filter(Boolean);
  const exts = process.platform === "win32"
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
    : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      if (existsSync(join(dir, name + ext))) return true;
    }
  }
  return false;
}

export function createTts(cfg = {}) {
  const pluginRoot = pluginRootOf(cfg);
  const profileCfg = { ...cfg };
  const pythonBin = profileCfg.pythonBin || firstExisting([
    join(pluginRoot, ".venv", "Scripts", "python.exe"),
    join(pluginRoot, ".venv", "bin", "python"),
  ]) || join(pluginRoot, ".venv", "bin", "python");
  const sidecar = join(pluginRoot, "scripts_sidecar", "tts_sidecar.py");

  const dataDir = profileCfg.dataDir
    || (process.env.DSH_HOME
      ? join(process.env.DSH_HOME, "profiles", "web", "data", "dsh-audio-tts")
      : join(pluginRoot, ".data"));
  const audioDir = join(dataDir, "audio");
  const jobsDir = join(dataDir, "jobs");
  const settingsFile = join(dataDir, "settings.json");

  let runtime = {};
  let voiceCache = { at: 0, list: null };
  const jobs = new Map();
  let current = null;

  async function mkdirs() {
    await fsp.mkdir(audioDir, { recursive: true });
    await fsp.mkdir(jobsDir, { recursive: true });
  }

  async function loadRuntime() {
    try {
      const raw = await fsp.readFile(settingsFile, "utf8");
      runtime = JSON.parse(raw || "{}");
    } catch { runtime = {}; }
  }

  function effective() {
    return sanitize({ ...DEFAULTS, ...profileCfg, ...runtime });
  }

  function sanitize(o) {
    const s = { ...o };
    s.speed = clampNum(s.speed, 0.5, 2, 1.0);
    s.volume = clampNum(s.volume, 0, 2, 1.0);
    if (!ENGINES.includes(s.engine)) s.engine = "matcha";
    if (!["wav", "mp3"].includes(s.format)) s.format = "wav";
    s.maxCharsPerChunk = clampInt(s.maxCharsPerChunk, 64, 2000, 300);
    s.maxChars = clampInt(s.maxChars, 100, 100000, 8000);
    s.cpuThreads = clampInt(s.cpuThreads, 1, 64, 8);
    return s;
  }

  function qwen3ttsPython() {
    for (const rel of QWEN3TTS_PYTHON_RELPATHS) {
      const p = join(pluginRoot, rel);
      if (existsSync(p)) return p;
    }
    return join(pluginRoot, QWEN3TTS_PYTHON_RELPATHS[0]);
  }

  let llamaBinCache = null;
  function llamaBinOf(eff) {
    if (eff && eff.llamaBin) return expandHome(eff.llamaBin.trim());
    if (llamaBinCache) return llamaBinCache;
    for (const c of LLAMA_TTS_CANDIDATES) {
      if (existsSync(c)) { llamaBinCache = c; return c; }
    }
    return "";
  }

  function pythonBinFor(engine) {
    if (engine === "qwen3tts") return qwen3ttsPython();
    return pythonBin;
  }

  let qwen3PyCache = { at: 0, ok: false, error: "" };
  async function check() {
    await loadRuntime();
    const eff = effective();
    const py = await pythonOk(pythonBin);
    const ff = await ffmpegOk();
    const edgeInstalled = await edgeImportOk(pythonBin);
    const cands = scanModels(eff.modelDir);
    const models = {};
    for (const c of cands) models[c.engine] = { ready: true, modelDir: c.dir, name: c.name };
    const localReady = Object.keys(models).length > 0;
    const edgeReady = eff.edgeEnabled && edgeInstalled;
    let qwen3 = qwen3PyCache;
    if (Date.now() - qwen3PyCache.at > 60_000) {
      const qpy = qwen3ttsPython();
      const probeOk = existsSync(qpy);
      let ok = false, error = probeOk ? "" : "缺少 .venv-qwen3tts（运行 scripts/setup-tts-env-qwen3tts.sh）";
      if (probeOk) {
        try {
          const r = spawnSync(qpy, ["-c", "import qwen_tts;print('qtts_ok')"], { encoding: "utf8", timeout: 90000 });
          ok = (r.stdout || "").includes("qtts_ok");
          if (!ok) error = (r.stderr || "").split("\n").filter(Boolean).slice(-2).join(" ") || "qwen_tts 导入失败";
        } catch (e) { error = String(e); }
      }
      qwen3 = { at: Date.now(), ok, error, python: qpy };
      qwen3PyCache = qwen3;
    }
    const llama = llamaBinOf(eff);
    return {
      ready: py.ok && (localReady || edgeReady),
      cpuOnly: true,
      python: py,
      pythonBin,
      sidecar,
      ffmpeg: ff,
      modelDir: eff.modelDir || "",
      models,
      engine: eff.engine,
      cpuThreads: eff.cpuThreads,
      qwen3tts: { ready: qwen3.ok, python: qwen3.python || "", error: qwen3.error || "", models: !!models.qwen3tts },
      llama: llama ? { found: true, path: llama, models: !!models.qwen3tts_cpp } : { found: false, models: !!models.qwen3tts_cpp },
      edge: { enabled: eff.edgeEnabled, installed: edgeInstalled, ready: edgeReady },
      busy: Boolean(current),
      dataDir,
    };
  }

  async function scan(dir) {
    const eff = effective();
    const target = dir ? safeDir(dir).path : (eff.modelDir || "");
    if (!target) throw new Error("未配置模型目录 modelDir：请在页面设置，或运行 install-to-dsh.sh 写入 profile 层配置");
    if (!isDirSync(target)) throw new Error(`模型目录不存在或不可读: ${target}`);
    return scanModels(target).map((c) => ({ ...c }));
  }

  async function listVoices(engine, modelDir) {
    const eff = effective();
    const eng = engine || eff.engine;
    if (eng === "edge") return edgeVoices();
    if (eng === "matcha") {
      return [{ id: "0", name: "温柔女声（默认）", language: "zh+en（支持中英混排）", engine: "matcha", builtin: true }];
    }
    if (eng === "qwen3tts") {
      return QWEN3TTS_SPEAKERS.map((s) => ({ id: s.id, name: s.name, short: s.id, language: s.language, engine: "qwen3tts", builtin: true }));
    }
    if (eng === "qwen3tts_cpp") {
      return [{ id: "", name: "默认音色（Base 模型，无参考音频）", short: "default", language: "zh/en/ja/ko/de/fr/ru/pt/es/it（自动）", engine: "qwen3tts_cpp", builtin: true }];
    }
    if (eng === "melo") {
      return [{ id: "0", name: "默认女声（MeloTTS zh_en）", short: "default", language: "中文/英文（混排）", engine: "melo", builtin: true }];
    }
    if (eng === "zipvoice") {
      const dir = resolveModelDir("zipvoice", modelDir || eff.modelDir);
      const refs = dir ? await zipvoiceRefAudios(dir) : [];
      const builtin = [{ id: "", name: "参考音频（voice 传 .wav 路径，配套 refText 转写）", short: "ref-audio", language: "中文/英文（克隆）", engine: "zipvoice", builtin: true }];
      return [...builtin, ...refs];
    }
    if (eng === "kokoro") {
      const n = await kokoroSpeakerCount(modelDir || eff.modelDir);
      const rank = (i) => {
        const name = KOKORO_VOICE_NAMES[i] || "";
        return name.startsWith("zf_") ? 0 : name.startsWith("zm_") ? 1 : name.startsWith("bf_") ? 2 : 3;
      };
      const order = [...Array(Math.min(n, KOKORO_VOICE_NAMES.length)).keys()].sort((a, b) => rank(a) - rank(b) || a - b);
      const list = order.map((i) => {
        const { name, category } = kokoroVoiceMeta(i);
        return { id: String(i), name: `${name}（${category}）`, short: name, language: "中文/英文（混排）", engine: "kokoro" };
      });
      return list;
    }
    throw new Error(`未知引擎: ${eng}`);
  }

  function resolveModelDir(engine, modelDir) {
    if (!modelDir) return "";
    const direct = detectFamily(expandHome(modelDir));
    if (direct && direct.engine === engine) return expandHome(modelDir);
    const hit = scanModels(modelDir).find((c) => c.engine === engine);
    return hit ? hit.dir : expandHome(modelDir);
  }

  async function kokoroSpeakerCount(modelDir) {
    if (voiceCache.list && Date.now() - voiceCache.at < 60_000) return voiceCache.list;
    const dir = resolveModelDir("kokoro", modelDir || "");
    const n = dir ? await probeSpeakers(dir) : 0;
    voiceCache = { at: Date.now(), list: n };
    return n;
  }

  function zipvoiceRefAudios(dir) {
    const out = [];
    const walk = (d, depth) => {
      if (depth > 3) return;
      for (const e of listEntries(d)) {
        if (e.isDirectory()) walk(join(d, e.name), depth + 1);
        else if (/\.(wav|mp3|flac)$/i.test(e.name)) {
          out.push({ id: join(d, e.name), name: `参考音频：${e.name}`, short: e.name, language: "中文/英文（克隆）", engine: "zipvoice", builtin: false });
        }
      }
    };
    walk(dir, 0);
    return out.slice(0, 12);
  }

  async function probeSpeakers(dir) {
    const script = `
import os
import sherpa_onnx
d = ${JSON.stringify(dir)}
lex = os.path.join(d,"lexicon-zh.txt") if os.path.isfile(os.path.join(d,"lexicon-zh.txt")) else ""
lang = "zh" if lex else ""
ddir = os.path.join(d,"dict") if os.path.isdir(os.path.join(d,"dict")) else ""
try:
    tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(
            kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
                model=os.path.join(d,"model.int8.onnx"),
                voices=os.path.join(d,"voices.bin"),
                tokens=os.path.join(d,"tokens.txt"),
                lexicon=lex, data_dir=os.path.join(d,"espeak-ng-data"),
                dict_dir=ddir, lang=lang),
            num_threads=1),
        max_num_sentences=1))
    print("SPK", tts.num_speakers)
except Exception as e:
    print("ERR", e)
`;
    try {
      const r = spawnSync(pythonBin, ["-c", script], { encoding: "utf8", timeout: 30000 });
      const m = /SPK\s+(\d+)/.exec(r.stdout || "");
      return m ? Number(m[1]) : 0;
    } catch { return 0; }
  }

  const EDGE_STATIC_VOICES = [
    { id: "zh-CN-XiaoxiaoNeural", name: "晓晓（女 · 温柔）", language: "zh-CN", builtin: true },
    { id: "zh-CN-XiaoyiNeural", name: "晓伊（女 · 活泼）", language: "zh-CN", builtin: true },
    { id: "zh-CN-YunxiNeural", name: "云希（男 · 少年）", language: "zh-CN", builtin: true },
    { id: "zh-CN-YunjianNeural", name: "云健（男 · 激昂）", language: "zh-CN", builtin: true },
    { id: "zh-CN-YunyangNeural", name: "云扬（男 · 新闻）", language: "zh-CN", builtin: true },
    { id: "zh-TW-HsiaoChenNeural", name: "曉臻（女 · 台湾）", language: "zh-TW", builtin: true },
    { id: "zh-HK-HiuGaaiNeural", name: "曉佳（女 · 粤语）", language: "zh-HK", builtin: true },
    { id: "en-US-AriaNeural", name: "Aria (EN)", language: "en-US", builtin: true },
  ];

  async function edgeVoices() {
    try {
      const r = spawnSync(pythonBin, [
        "-c",
        "import asyncio,edge_tts,json;print(json.dumps(asyncio.run(edge_tts.list_voices()),ensure_ascii=False))",
      ], { encoding: "utf8", timeout: 20000 });
      const arr = JSON.parse((r.stdout || "").trim() || "[]");
      if (Array.isArray(arr) && arr.length) {
        return arr
          .filter((v) => /^(zh|en)/.test(v.ShortName || ""))
          .slice(0, 60)
          .map((v) => ({ id: v.ShortName, name: `${v.ShortName} (${v.Gender || "?"})`, language: v.Locale || "", engine: "edge", builtin: false }));
      }
    } catch {}
    return EDGE_STATIC_VOICES;
  }

  async function getSettings() {
    await loadRuntime();
    const eff = effective();
    return {
      effective: eff,
      runtime: { ...runtime },
      editableKeys: ["modelDir", "engine", "voice", "speed", "volume", "format", "maxCharsPerChunk", "maxChars", "edgeEnabled", "outputDir", "cpuThreads", "llamaBin"],
    };
  }

  const SET_KEY_TYPES = {
    modelDir: "string", outputDir: "string", engine: "enum", voice: "string",
    speed: "num", volume: "num", format: "enum", maxCharsPerChunk: "int",
    maxChars: "int", edgeEnabled: "bool", cpuThreads: "int", llamaBin: "string",
  };

  async function updateSettings(patch) {
    await loadRuntime();
    const next = { ...runtime };
    for (const [k, v] of Object.entries(patch || {})) {
      if (!(k in SET_KEY_TYPES)) continue;
      if (v === undefined || v === null) continue;
      const t = SET_KEY_TYPES[k];
      if (t === "enum" && !(k === "engine" ? ENGINES : ["wav", "mp3"]).includes(v)) {
        throw new Error(`非法 ${k}: ${v}`);
      }
      if (t === "num" && !Number.isFinite(Number(v))) throw new Error(`非法 ${k}: ${v}`);
      if (t === "int" && !Number.isInteger(Number(v))) throw new Error(`非法 ${k}: ${v}`);
      if (t === "bool" && typeof v !== "boolean") throw new Error(`非法 ${k}: ${v}`);
      next[k] = k === "speed" || k === "volume" ? Number(v) : v;
    }
    for (const k of ["modelDir", "outputDir"]) {
      if (next[k] && next[k] !== runtime[k]) {
        const chk = safeDir(next[k]);
        if (!chk.ok) throw new Error(chk.error);
        if (!isDirSync(chk.path)) throw new Error(`${k} 目录不存在: ${chk.path}（请先用完整路径，或先在磁盘创建）`);
      }
    }
    runtime = next;
    await mkdirs();
    const tmp = settingsFile + ".tmp";
    await fsp.writeFile(tmp, JSON.stringify(runtime, null, 2), "utf8");
    await fsp.rename(tmp, settingsFile);
    voiceCache = { at: 0, list: null };
    return (await getSettings()).effective;
  }

  function makeJob(req, source) {
    return {
      id: randomUUID().slice(0, 12),
      createdAt: Date.now(),
      source: source || "api",
      status: "queued",
      req,
      progress: { chunksDone: 0, chunksTotal: 0, charsDone: 0, audioSec: 0 },
      result: null,
      error: null,
    };
  }

  function jobSummary(j) {
    return {
      id: j.id, status: j.status, createdAt: j.createdAt, source: j.source,
      req: j.req ? { engine: j.req.engine, voice: j.req.voice, chars: j.req.text ? j.req.text.length : 0, format: j.req.format } : null,
      progress: j.progress,
      result: j.result ? { durationSec: j.result.durationSec, format: j.result.format, path: maskHome(j.result.path) } : null,
      error: j.error,
    };
  }

  function maskHome(p) {
    if (!p) return "";
    const home = homedir();
    return p.startsWith(home) ? "~" + p.slice(home.length) : p;
  }

  function synthesize(req, source) {
    const eff = effective();
    const text = String((req && req.text) || "").trim();
    if (!text) throw new Error("文本不能为空");
    if (text.length > eff.maxChars) throw new Error(`文本过长（${text.length} > ${eff.maxChars} 字符）`);
    const engine = req.engine || eff.engine;
    if (!ENGINES.includes(engine)) throw new Error(`未知引擎: ${engine}`);
    const format = ["wav", "mp3"].includes(req.format) ? req.format : eff.format;
    const speed = clampNum(req.speed ?? eff.speed, 0.5, 2, 1.0);
    const volume = clampNum(req.volume ?? eff.volume, 0, 2, 1.0);
    const modelDir = resolveModelDir(engine, req.modelDir || eff.modelDir || "");
    if (engine !== "edge" && !modelDir) throw new Error("本地引擎需要模型目录 modelDir（页面「模型设置」填写或运行下载脚本）");
    if (current) {
      const e = new Error(`已有任务在运行（${current.jobId}），请等待完成或取消后再试`);
      e.code = "BUSY";
      throw e;
    }
    const job = makeJob(
      { text, engine, voice: String(req.voice ?? ""), refText: String(req.refText ?? ""), speed, volume, format, modelDir, outPath: req.outPath || "" },
      source,
    );
    jobs.set(job.id, job);
    current = { jobId: job.id, proc: null };
    runJob(job).catch(() => {});
    return job.id;
  }

  async function runJob(job) {
    job.status = "running";
    const eff = effective();
    const chunks = splitText(job.req.text, eff.maxCharsPerChunk);
    job.progress.chunksTotal = chunks.length;
    const t0 = Date.now();

    let outArgs;
    if (job.req.outPath && job.req.outPath.trim()) {
      const chk = safeDir(job.req.outPath);
      if (!chk.ok) { job.status = "failed"; job.error = chk.error; await persistJob(job); return; }
      const dir = dirname(chk.path);
      if (!isDirSync(dir)) { job.status = "failed"; job.error = `输出目录不存在: ${dir}`; await persistJob(job); return; }
      outArgs = ["--out-path", chk.path];
    } else {
      await mkdirs();
      outArgs = ["--out-dir", audioDir, "--out-name", job.id];
    }

    const jobPython = pythonBinFor(job.req.engine);
    const spArgs = [
      sidecar,
      "--engine", job.req.engine,
      "--model-dir", job.req.modelDir,
      "--voice", job.req.voice,
      "--speed", String(job.req.speed),
      "--volume", String(job.req.volume),
      "--format", job.req.format,
      "--threads", String(eff.cpuThreads),
    ];
    if (job.req.engine === "qwen3tts_cpp") {
      const lb = llamaBinOf(eff);
      if (lb) spArgs.push("--llama-bin", lb);
    }
    if (job.req.engine === "zipvoice" && job.req.refText) {
      spArgs.push("--ref-text", job.req.refText);
    }
    const sp = spawn(jobPython, [...spArgs, ...outArgs], { stdio: ["pipe", "pipe", "pipe"] });

    current = { jobId: job.id, proc: sp };
    const errChunks = [];
    sp.stderr.on("data", (d) => {
      errChunks.push(d.toString("utf8"));
      let t = errChunks.join("").length;
      while (errChunks.length > 1 && t > 8192) { t -= errChunks.shift().length; }
    });

    let killed = false;
    const killTimer = setTimeout(() => { killed = true; try { sp.kill("SIGKILL"); } catch {} }, eff.timeoutMs);

    try {
      const exitCode = await new Promise((resolveExit) => {
        let buf = "";
        sp.stdout.on("data", (d) => {
          buf += d.toString("utf8");
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            if (!line.trim()) continue;
            try {
              const m = JSON.parse(line);
              if (m.t === "progress") {
                job.progress.chunksDone = m.chunkIndex + 1;
                job.progress.charsDone = Math.max(job.progress.charsDone, m.chars || 0);
                job.progress.audioSec = m.audioSec || 0;
              } else if (m.t === "result") {
                job._resultMsg = m;
              }
            } catch {}
          }
        });
        sp.on("error", (e) => { job._resultMsg = { ok: false, error: String(e) }; });
        sp.on("close", (code) => { clearTimeout(killTimer); resolveExit(code); });
        sp.stdin.on("error", () => {});
        chunks.forEach((c, i) => {
          sp.stdin.write(JSON.stringify({ id: job.id, chunkIndex: i, chunkTotal: chunks.length, text: c, chars: c.length }) + "\n");
        });
        sp.stdin.end();
      });
      clearTimeout(killTimer);

      if (job.status !== "canceled") {
        if (killed) {
          job.status = "failed";
          job.error = `合成超时（>${eff.timeoutMs / 60000} 分钟），已强杀`;
        } else {
          const m = job._resultMsg;
          if (!m) {
            const tail = errChunks.join("").slice(-2500).trim();
            job.status = "failed";
            job.error = `sidecar 无结果（exit=${exitCode}）${tail ? "：" + tail : "（无 stderr 输出）"}`;
          } else if (!m.ok) {
            job.status = "failed";
            job.error = m.error || "合成失败";
          } else {
            job.status = "done";
            job.result = {
              path: m.path, format: m.format, sampleRate: m.sampleRate, durationSec: m.durationSec,
              chars: m.chars, chunks: m.chunks, wallSec: +((Date.now() - t0) / 1000).toFixed(1),
            };
            job.progress.chunksDone = job.progress.chunksTotal;
            job.progress.charsDone = job.req.text.length;
            job.req._textPreview = job.req.text.slice(0, 200);
          }
        }
      }
    } catch (e) {
      job.status = "failed";
      job.error = String(e);
    } finally {
      if (current && current.jobId === job.id) current = null;
      await persistJob(job);
      pruneHistory().catch(() => {});
    }
    return job;
  }

  async function persistJob(job) {
    try {
      await mkdirs();
      const meta = {
        id: job.id, status: job.status, createdAt: job.createdAt, source: job.source,
        req: {
          engine: job.req.engine, voice: job.req.voice, speed: job.req.speed,
          volume: job.req.volume, format: job.req.format, chars: job.req.text.length,
          preview: job.req._textPreview || "",
        },
        progress: job.progress,
        result: job.result
          ? { path: job.result.path, format: job.result.format, sampleRate: job.result.sampleRate, durationSec: job.result.durationSec, chars: job.result.chars, wallSec: job.result.wallSec }
          : null,
        error: job.error,
      };
      await fsp.writeFile(join(jobsDir, `${job.id}.json`), JSON.stringify(meta, null, 2), "utf8");
    } catch {}
  }

  async function pruneHistory() {
    try {
      const files = await fsp.readdir(jobsDir);
      const metas = [];
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        try { metas.push({ f, j: JSON.parse(await fsp.readFile(join(jobsDir, f), "utf8")) }); } catch {}
      }
      metas.sort((a, b) => (b.j.createdAt || 0) - (a.j.createdAt || 0));
      const lim = effective().historyLimit || 50;
      for (const m of metas.slice(lim)) {
        await fsp.unlink(join(jobsDir, m.f)).catch(() => {});
        if (m.j.result && m.j.result.path) await fsp.unlink(m.j.result.path).catch(() => {});
      }
    } catch {}
  }

  async function listJobs(limit) {
    await loadRuntime();
    const arr = [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
    return arr.slice(0, limit || 20).map(jobSummary);
  }

  async function getJob(id) {
    await loadRuntime();
    if (jobs.has(id)) return jobSummary(jobs.get(id));
    try {
      const j = JSON.parse(await fsp.readFile(join(jobsDir, `${id}.json`), "utf8"));
      return {
        id: j.id, status: j.status, createdAt: j.createdAt, source: j.source,
        req: j.req, progress: j.progress,
        result: j.result ? { ...j.result, path: maskHome(j.result.path) } : null,
        error: j.error,
      };
    } catch { return null; }
  }

  async function cancelJob(id) {
    const job = jobs.get(id);
    if (!job) throw new Error(`任务不存在或已结束: ${id}`);
    if (job.status === "done" || job.status === "failed" || job.status === "canceled") {
      if (job.result && job.result.path) await fsp.unlink(job.result.path).catch(() => {});
      await fsp.unlink(join(jobsDir, `${id}.json`)).catch(() => {});
      jobs.delete(id);
      return { ok: true, removed: true };
    }
    if (current && current.jobId === id && current.proc) {
      const proc = current.proc;
      try { proc.kill("SIGTERM"); } catch {}
      setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 3000).unref();
    }
    job.status = "canceled";
    job.error = "用户取消";
    current = null;
    await persistJob(job);
    return { ok: true, removed: false };
  }

  async function preview(req) {
    const text = String((req && req.text) || "").trim();
    if (!text) throw new Error("试听文本不能为空");
    if (text.length > 2000) throw new Error("试听仅支持 2000 字符以内的短文本");
    const jobId = synthesize({ ...req, text }, "preview");
    for (let i = 0; i < 600; i++) {
      const j = await getJob(jobId);
      if (!j) throw new Error("任务丢失");
      if (j.status === "done") return { ok: true, jobId, id: jobId, ...j.result, format: j.result.format };
      if (j.status === "failed" || j.status === "canceled") throw new Error(j.error || "试听失败");
      await new Promise((r) => setTimeout(r, 100));
    }
    const j = await getJob(jobId);
    if (j && (j.status === "running" || j.status === "queued")) await cancelJob(jobId);
    throw new Error("试听超时（60 秒）");
  }

  function audioFileOf(jobId) {
    const j = jobs.get(jobId);
    if (j && j.result && j.result.path && existsSync(j.result.path)) {
      return { path: j.result.path, format: j.result.format };
    }
    const metaPath = join(jobsDir, `${jobId}.json`);
    if (existsSync(metaPath)) {
      try {
        const meta = JSON.parse(readFileSync(metaPath, "utf8"));
        if (meta.result && meta.result.path && existsSync(meta.result.path)) {
          return { path: meta.result.path, format: meta.result.format };
        }
      } catch {}
    }
    return null;
  }

  return {
    check, scan, listVoices,
    getSettings, updateSettings,
    synthesize, preview, getJob, listJobs, cancelJob,
    audioFileOf, effective, pythonBin, sidecar, modelDir: () => effective().modelDir,
  };
}
