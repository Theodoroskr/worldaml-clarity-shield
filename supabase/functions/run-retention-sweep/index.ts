import { createClient } from "npm:@supabase/supabase-js@2.110.2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({ error: "Server configuration unavailable" }, 500);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: "Unauthorized" }, 401);

    // Check the caller's role with their own authenticated client before using
    // the privileged client for the actual sweep.
    const { data: isAdmin, error: roleError } = await userClient.rpc("has_role", {
      _user_id: user.id,
      _role: "admin",
    });
    if (roleError) return json({ error: "Forbidden" }, 403);
    if (!isAdmin) return json({ error: "Forbidden — admin only" }, 403);

    const serviceClient = createClient(supabaseUrl, serviceKey);
    const { data, error } = await serviceClient.rpc("sweep_retention");
    if (error) {
      console.error("run-retention-sweep failed", error.message);
      return json({ error: "Retention sweep failed" }, 500);
    }

    return json(data ?? { total: 0 });
  } catch (error) {
    console.error("run-retention-sweep unexpected error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Internal server error" }, 500);
  }
});
