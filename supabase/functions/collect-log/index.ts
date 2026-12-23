import { createClient } from "@supabase/supabase-js";
import { validate } from "./validate.ts";

// secret key는 Supabase가 함수 환경에 넣어 준다. 코드나 저장소에 적지 않는다.
const secretKey: string = Deno.env.get("SUPABASE_SECRET_KEYS")
  ? JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS")!)["default"]
  : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://ecowatt.coalab.co.kr,https://coalab.github.io")
  .split(",").map((s) => s.trim());
const MAX_BYTES = 4096;

/** 본문을 한도까지만 읽는다 */
async function readLimited(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return await new Blob(chunks as BlobPart[]).text();
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const allowed = ORIGINS.includes(origin);
  const headers: Record<string, string> = { Vary: "Origin" };
  if (allowed) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Headers"] = "authorization, apikey, content-type";
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  }
  const reply = (status: number, extra: Record<string, string> = {}) =>
    new Response(null, { status, headers: { ...headers, ...extra } });

  if (!allowed) return reply(403);
  if (req.method === "OPTIONS") return reply(204);
  if (req.method !== "POST") return reply(405);

  try {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return reply(401);
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return reply(401);

    const text = await readLimited(req);
    if (text === null) return reply(413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return reply(400);
    }
    const rows = validate(body);
    if (!rows) return reply(400);

    const res = await admin.rpc("record_service_logs", { p_user: data.user.id, p_events: rows });
    if (res.error) {
      console.error("record_service_logs failed", res.error.code); // 코드만 남긴다
      return reply(500);
    }
    return res.data === true ? reply(204) : reply(429, { "Retry-After": "60" });
  } catch {
    console.error("collect-log unexpected error");
    return reply(500);
  }
});
