// LMS 관리자에게만 에코와트 집계를 보여 준다.
// 토큰은 LMS 프로젝트가 발급한 것이므로 verify_jwt를 끄고, LMS의 lms_is_admin()으로 확인한다.
import { createClient } from "@supabase/supabase-js";

const LMS_URL = "https://ctsgjaixhfuqmpisbcmg.supabase.co";
const LMS_PUBLISHABLE_KEY = "sb_publishable_tFC1ZVowAVcWqa2ShwA0_Q_1vxutUcE"; // 공개 키
const ORIGIN = "https://lms.coalab.co.kr";

const keys: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const secretKey: string = keys["default"] ?? Object.values(keys)[0] ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function isLmsAdmin(authorization: string) {
  const res = await fetch(`${LMS_URL}/rest/v1/rpc/lms_is_admin`, {
    method: "POST",
    headers: { apikey: LMS_PUBLISHABLE_KEY, Authorization: authorization, "Content-Type": "application/json" },
    body: "{}",
  });
  return res.ok && (await res.json()) === true;
}

Deno.serve(async (req) => {
  const headers: Record<string, string> = { Vary: "Origin", "Cache-Control": "no-store" };
  if (req.headers.get("origin") !== ORIGIN) return new Response(null, { status: 403, headers });
  headers["Access-Control-Allow-Origin"] = ORIGIN;
  headers["Access-Control-Allow-Headers"] = "authorization, content-type";
  headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
  const reply = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status, headers: { ...headers, "Content-Type": "application/json" },
    });
  if (req.method === "OPTIONS") return reply(204);
  if (req.method !== "POST") return reply(405);

  try {
    const authorization = req.headers.get("authorization") ?? "";
    if (!authorization.startsWith("Bearer ") || !(await isLmsAdmin(authorization))) return reply(403);
    const { data, error } = await db.rpc("ecowatt_dashboard");
    if (error) {
      console.error("ecowatt_dashboard failed", error.code);
      return reply(500);
    }
    return reply(200, data);
  } catch {
    console.error("ecowatt-stats unexpected error");
    return reply(500);
  }
});
