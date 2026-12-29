interface RosterRow {
  readonly id?: unknown;
  readonly broken?: unknown;
}

export async function resolveRolePreset(ctx: unknown, role: string, candidateIds: readonly string[]): Promise<string> {
  const candidates = candidateIds.filter((id) => typeof id === "string" && id !== "");
  const subject = `「${role}」的 agent 预设（候选：${candidates.join("、") || "无"}）`;
  const getter = (ctx as { get?: (name: string) => unknown } | null | undefined)?.get;
  const remote = typeof getter === "function"
    ? (getter.call(ctx, "remote:agentPresets") as { list?: () => Promise<unknown> } | null | undefined)
    : null;
  if (!remote || typeof remote.list !== "function") {
    throw new Error(`无法解析${subject}：宿主没有提供 agentPresets 名册服务，无法确认当前哪个 id 有效。`);
  }

  let presets: readonly RosterRow[];
  try {
    presets = readRoster(await remote.list());
  } catch (error) {
    throw new Error(`无法解析${subject}：读取宿主名册失败（${messageOf(error)}）。`);
  }

  const usableIds = new Set(
    presets
      .filter((row) => typeof row?.id === "string" && row.id !== "" && !isBroken(row))
      .map((row) => row.id as string),
  );
  for (const id of candidates) if (usableIds.has(id)) return id;

  const all = presets.map((row) => (typeof row?.id === "string" ? row.id : "")).filter((id) => id !== "");
  const listed = all.length
    ? all.map((id) => (usableIds.has(id) ? id : `${id}（不可用）`)).join("、")
    : "（空）";
  throw new Error(
    `无法解析${subject}：名册里没有可用的候选 id。名册现有 id：${listed}。`
    + "请把候选改成名册里的 id，或在 profile 里补回该预设。",
  );
}

function readRoster(value: unknown): readonly RosterRow[] {
  const envelope = value as { ok?: unknown; value?: unknown; error?: unknown } | null | undefined;
  if (envelope === null || envelope === undefined) throw new Error("名册返回为空");
  if (envelope.ok === false) {
    const reason = envelope.error as { message?: unknown } | null | undefined;
    throw new Error(String(reason?.message ?? envelope.error ?? "名册调用失败"));
  }
  const roster = ("value" in envelope ? envelope.value : envelope) as { presets?: unknown } | null | undefined;
  const rows = roster?.presets;
  if (!Array.isArray(rows)) throw new Error("名册里没有 presets 列表");
  return rows as readonly RosterRow[];
}

function isBroken(row: RosterRow | null | undefined): boolean {
  const broken = row?.broken;
  if (broken === undefined || broken === null || broken === false) return false;
  if (typeof broken === "string") return broken !== "";
  return true;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
