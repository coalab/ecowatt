import { createClient } from "@supabase/supabase-js";
import { validate } from "./validate.ts";

// secret key는 Supabase가 함수 환경에 넣어 준다. 코드나 저장소에 적지 않는다.
// 키 이름이 "default"가 아닐 수 있어 첫 번째 secret key, 기존 service_role 순으로 찾는다.
const keys: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const secretKey: string = keys["default"] ?? Object.values(keys)[0] ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// 다른 서비스와 함께 쓰는 프로젝트라 secret 이름에 ECOWATT_ 를 붙인다.
const ORIGINS = (Deno.env.get("ECOWATT_ALLOWED_ORIGINS") ?? "https://ecowatt.coalab.co.kr")
  .split(",").map((s) => s.trim());
const MAX_BYTES = 4096;

/** 요청 제한용 IP 해시. 원문 IP는 저장하지 않고, 날짜를 섞어 매일 값이 바뀐다. */
async function ipHash(req: Request) {
  const ip = req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secretKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const day = new Date().toISOString().slice(0, 10);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`ecowatt-log|${day}|${ip}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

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
    headers["Access-Control-Allow-Headers"] = "content-type";
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  }
  const reply = (status: number, extra: Record<string, string> = {}) =>
    new Response(null, { status, headers: { ...headers, ...extra } });

  if (!allowed) return reply(403);
  if (req.method === "OPTIONS") return reply(204);
  if (req.method !== "POST") return reply(405);

  try {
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

    const res = await admin.rpc("record_service_logs", { p_ip_hash: await ipHash(req), p_events: rows });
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
