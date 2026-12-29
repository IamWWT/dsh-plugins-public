#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { resolveRolePreset } = await import(pathToFileURL(join(root, "src/client/resolve-role-preset.ts")).href);

let failures = 0;
const check = async (name, fn) => {
  try {
    const detail = await fn();
    console.log(`  PASS  ${name}${detail ? "  (" + detail + ")" : ""}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL  ${name} —— ${error instanceof Error ? error.message : String(error)}`);
  }
};

const ctxWith = (presets, shape = "wrapped") => ({
  get: (name) => name === "remote:agentPresets"
    ? { list: async () => (shape === "wrapped" ? { ok: true, value: { presets } } : { presets }) }
    : undefined,
});

console.log("\n[1] 名册命中 → 用名册 id");
await check("候选只决定优先级，返回值来自名册", async () => {
  const id = await resolveRolePreset(ctxWith([{ id: "cordis" }, { id: "standard" }]), "创建插件会话", ["retired-cordis", "cordis"]);
  assert.equal(id, "cordis");
  return id;
});
await check("首个候选不在名册时用后面的候选", async () => {
  const id = await resolveRolePreset(ctxWith([{ id: "standard" }]), "创建插件会话", ["legacy-create", "standard"]);
  assert.equal(id, "standard");
  return id;
});
await check("裸名册对象（非 RemoteResult 包装）同样可用", async () => {
  const id = await resolveRolePreset(ctxWith([{ id: "cordis" }], "bare"), "创建插件会话", ["cordis"]);
  assert.equal(id, "cordis");
  return id;
});
await check("候选被标损坏时跳到下一个可用候选", async () => {
  const id = await resolveRolePreset(ctxWith([{ id: "cordis", broken: "缺少依赖" }, { id: "standard" }]), "创建插件会话", ["cordis", "standard"]);
  assert.equal(id, "standard");
  return id;
});

console.log("\n[2] 名册缺该 id → 抛错且错误里带名册列表");
await check("一个候选都不在名册里：错误含角色、候选与名册 id", async () => {
  await assert.rejects(
    () => resolveRolePreset(ctxWith([{ id: "office-executor" }, { id: "reviewer" }]), "创建插件会话", ["cordis"]),
    (error) => {
      const text = error.message;
      assert.ok(text.includes("创建插件会话"), "错误里要有角色名：" + text);
      assert.ok(text.includes("cordis"), "错误里要有候选 id：" + text);
      assert.ok(text.includes("office-executor") && text.includes("reviewer"), "错误里要列出名册现有 id：" + text);
      return true;
    },
  );
  return "已抛错并带名册列表";
});
await check("候选都在名册里但已损坏：错误标出「不可用」", async () => {
  await assert.rejects(
    () => resolveRolePreset(ctxWith([{ id: "cordis", broken: "组装失败" }]), "创建插件会话", ["cordis"]),
    (error) => { assert.ok(error.message.includes("cordis（不可用）"), error.message); return true; },
  );
  return "已标出不可用";
});
await check("名册为空：错误里给空标记", async () => {
  await assert.rejects(() => resolveRolePreset(ctxWith([]), "创建插件会话", ["cordis"]), /（空）/);
  return "已抛错";
});

console.log("\n[3] 名册服务不可用 → 抛错（不静默兜底）");
await check("上下文没有 remote:agentPresets", async () => {
  await assert.rejects(() => resolveRolePreset({ get: () => undefined }, "创建插件会话", ["cordis"]), /名册/);
  await assert.rejects(() => resolveRolePreset(undefined, "创建插件会话", ["cordis"]), /名册/);
  return "两路都抛错";
});
await check("名册调用失败：错误含角色与失败原因", async () => {
  const ctx = { get: () => ({ list: async () => ({ ok: false, error: { message: "宿主名册炸了" } }) }) };
  await assert.rejects(
    () => resolveRolePreset(ctx, "创建插件会话", ["cordis"]),
    (error) => {
      assert.ok(error.message.includes("创建插件会话") && error.message.includes("宿主名册炸了"), error.message);
      return true;
    },
  );
  return "已抛错";
});

console.log("\n[4] 源码回归：不许回退成字面量 / 不许加静态 inject");
const entrySrc = readFileSync(join(root, "src/client/entry.ts"), "utf8");
await check("startSession 不再写死 agentPreset 字面量", () => {
  assert.doesNotMatch(entrySrc, /agentPreset:\s*['"]/);
  return "无字面量";
});
await check("startSession 前先经名册解析，失败有可见错误", () => {
  assert.match(entrySrc, /resolveRolePreset\(ctx, CREATE_PLUGIN_ROLE, CREATE_PLUGIN_PRESETS\)/);
  assert.match(entrySrc, /showError\(/);
  return "已验证";
});
await check("remote:agentPresets 不进静态 inject（服务缺失会让插件静默 PENDING）", () => {
  const line = entrySrc.split("\n").find((l) => l.includes("export const inject")) ?? "";
  assert.ok(line.includes("'slots'"), "找不到 inject 行：" + line);
  assert.ok(!line.includes("remote:agentPresets"), "静态 inject 里又出现了 remote:agentPresets：" + line);
  return "未静态注入";
});
await check("解析器本身按需读宿主名册且失败抛错", () => {
  const src = readFileSync(join(root, "src/client/resolve-role-preset.ts"), "utf8");
  assert.match(src, /"remote:agentPresets"/);
  assert.match(src, /throw new Error/);
  assert.match(src, /名册现有 id/);
  return "OK";
});

if (failures > 0) {
  console.error(`\nFAIL：${failures} 项未通过`);
  process.exit(1);
}
console.log("\nPASS：角色预设按宿主名册解析（命中用名册 id / 缺失抛错并带名册列表 / 无静默兜底）");
