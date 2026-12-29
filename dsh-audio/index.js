import { fileURLToPath } from "node:url";
import { apply as ttsApply } from "./engines/tts/src/host/index.mjs";
import { apply as asrApply } from "./engines/asr/src/host/index.mjs";

const name = "audio";
const inject = ["webServer"];
const VERSION = "1.0.3";

function apply(ctx, config = {}) {
  const root = fileURLToPath(new URL(".", import.meta.url)).replace(/[\\/]$/, "");
  const cfg = config || {};
  const ttsConfig = cfg.tts || {};
  const asrConfig = cfg.asr || {};
  ttsApply(ctx, { ...ttsConfig, pluginRoot: `${root}/engines/tts` });
  asrApply(ctx, { ...asrConfig, pluginRoot: `${root}/engines/asr` });
}

export { name, inject, apply, VERSION };
export default { name, inject, apply, VERSION };
