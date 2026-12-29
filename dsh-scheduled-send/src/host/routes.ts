import type { ScheduleBridge } from "./bridge.ts";
import type {
  HealthResponse,
  RunHistoryRequest,
  TaskCreateRequest,
  TaskDeleteRequest,
  TaskHistoryRequest,
  TaskListResponse,
  TaskRunRequest,
  TaskUpdateRequest,
} from "../shared/types.ts";

type HttpReq = {
  method?: string;
  headers?: unknown;
  on: (ev: "data" | "end" | "error", fn: (chunk?: unknown, err?: unknown) => void) => void;
  destroy: () => void;
};

type HttpRes = {
  writeHead: (status: number, headers: Record<string, string>) => void;
  end: (body?: string) => void;
};

function sendJson(res: HttpRes, status: number, obj: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(obj));
}

function readBody(req: HttpReq, limit = 1 << 20): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    req.on("data", (chunk?: unknown) => {
      const c = chunk as Buffer;
      if (!c) return;
      size += c.length;
      if (size > limit) { reject(new Error("请求体过大")); req.destroy(); return; }
      chunks.push(new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    });
    req.on("end", () => resolve(Buffer.concat(chunks as unknown as readonly Uint8Array[]).toString("utf-8")));
    req.on("error", reject);
  });
}

async function readJsonBody<T>(req: HttpReq): Promise<T | undefined> {
  try {
    return JSON.parse(await readBody(req)) as T;
  } catch {
    return undefined;
  }
}

function methodOf(req: HttpReq): string {
  return (req.method ?? "GET").toUpperCase();
}

export function registerRoutes(ctx: unknown, bridge: ScheduleBridge, version: string): void {
  const webCtx = ctx as unknown as {
    webServer?: {
      register: (spec: { kind: "exact"; path: string; auth?: "required"; handler: (req: HttpReq, res: HttpRes) => Promise<void> | void }) => () => void;
    };
  };
  const ws = webCtx.webServer;
  if (ws === undefined) return;

  const R = (path: string, handler: (req: HttpReq, res: HttpRes) => Promise<void>) => {
    ws.register({
      kind: "exact",
      path: `/api/scheduled-send${path}`,
      auth: "required",
      handler: (req, res) => {
        return handler(req, res).catch((e: unknown) => {
          sendJson(res, 500, { ok: false, error: String((e as Error)?.message ?? e) });
        });
      },
    });
  };

  R("/health", async (_req, res) => {
    const health = await bridge.health();
    const body: HealthResponse = {
      ok: health.scheduleService,
      version,
      scheduleService: health.scheduleService,
      active: health.active,
      total: health.total,
      ...(health.scheduleService ? {} : { error: "宿主未提供 schedule 服务" }),
    };
    sendJson(res, health.scheduleService ? 200 : 503, body);
  });

  R("/tasks", async (req, res) => {
    if (methodOf(req) === "GET") {
      try {
        const tasks = await bridge.list();
        const health = await bridge.health();
        const body: TaskListResponse = {
          ok: true,
          version,
          tasks,
          scheduleService: health.scheduleService,
        };
        sendJson(res, 200, {...body, warnings:bridge.defaults().warnings});
      } catch (e) {
        const body: TaskListResponse = {
          ok: false,
          version,
          tasks: [],
          scheduleService: false,
          error: String((e as Error)?.message ?? e),
        };
        sendJson(res, 200, body);
      }
      return;
    }
    if (methodOf(req) !== "POST") {
      sendJson(res, 405, { ok: false, error: "仅支持 GET/POST" });
      return;
    }
    const body = await readJsonBody<TaskCreateRequest>(req);
    if (body === undefined) {
      sendJson(res, 400, { ok: false, error: "body 不是合法 JSON" });
      return;
    }
    try {
      const task = await bridge.create(body);
      sendJson(res, 200, { ok: true, version, task });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  R('/defaults',async(req,res)=>{
    if(methodOf(req)!=='GET'){sendJson(res,405,{ok:false,error:'仅支持 GET'});return;}
    await bridge.list();
    sendJson(res,200,{ok:true,...bridge.defaults()});
  });
  R('/defaults/restore',async(req,res)=>{
    if(methodOf(req)!=='POST'){sendJson(res,405,{ok:false,error:'仅支持 POST'});return;}
    const body=await readJsonBody<{confirm?:boolean}>(req);
    if(body?.confirm!==true){sendJson(res,400,{ok:false,error:'请先预览并确认恢复预置任务'});return;}
    sendJson(res,200,{ok:true,...await bridge.restoreDefaults()});
  });
  for(const action of ['pause','resume'] as const)R('/tasks/'+action,async(req,res)=>{
    if(methodOf(req)!=='POST'){sendJson(res,405,{ok:false,error:'仅支持 POST'});return;}
    const body=await readJsonBody<{id?:string}>(req);
    if(typeof body?.id!=='string'||!body.id){sendJson(res,400,{ok:false,error:'缺少任务 id'});return;}
    await bridge[action](body.id);sendJson(res,200,{ok:true});
  });

  R("/tasks/update", async (req, res) => {
    if (methodOf(req) !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
    const body = await readJsonBody<TaskUpdateRequest>(req);
    if (body === undefined || typeof body.id !== "string" || body.id === "") {
      sendJson(res, 400, { ok: false, error: "缺少任务 id" });
      return;
    }
    try {
      const task = await bridge.update(body);
      sendJson(res, 200, { ok: true, version, task });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  R("/tasks/delete", async (req, res) => {
    if (methodOf(req) !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
    const body = await readJsonBody<TaskDeleteRequest>(req);
    if (body === undefined || typeof body.id !== "string" || body.id === "") {
      sendJson(res, 400, { ok: false, error: "缺少任务 id" });
      return;
    }
    try {
      await bridge.delete(body.id);
      sendJson(res, 200, { ok: true, version });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  R("/tasks/delete-inactive", async (req, res) => {
    if (methodOf(req) !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
    try {
      const deleted = await bridge.deleteInactive();
      sendJson(res, 200, { ok: true, version, deleted });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  R("/tasks/run", async (req, res) => {
    if (methodOf(req) !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
    const body = await readJsonBody<TaskRunRequest>(req);
    if (body === undefined || typeof body.id !== "string" || body.id === "") {
      sendJson(res, 400, { ok: false, error: "缺少任务 id" });
      return;
    }
    try {
      await bridge.runNow(body.id);
      sendJson(res, 200, { ok: true, version });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  R("/tasks/run-history", async (req, res) => {
    if (methodOf(req) !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
    const body = await readJsonBody<RunHistoryRequest>(req);
    if (body === undefined || typeof body.id !== "string" || body.id === "") {
      sendJson(res, 400, { ok: false, error: "缺少任务 id" });
      return;
    }
    try {
      const page = await bridge.runHistory(body);
      sendJson(res, 200, { ok: true, version, ...page });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  R("/tasks/history", async (req, res) => {
    if (methodOf(req) !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
    const body = await readJsonBody<TaskHistoryRequest>(req);
    if (body === undefined || typeof body.id !== "string" || typeof body.sessionId !== "string") {
      sendJson(res, 400, { ok: false, error: "缺少 id/sessionId" });
      return;
    }
    try {
      const page = await bridge.history(body);
      sendJson(res, 200, { ok: true, version, ...page });
    } catch (e) {
      sendJson(res, 200, { ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
}
