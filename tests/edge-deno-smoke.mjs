import assert from "node:assert/strict";

Deno.test("native Deno HTTP servers route Auth, search settlement and admin permissions", async () => {
  const upstream = "https://tcpwezjcuzuawvijqukl.supabase.co";
  const user = crypto.randomUUID(), admin = crypto.randomUUID();
  const evidence = "https://company.example.test/equipment";
  const mutationCalls = [];
  const env = {
    SUPABASE_URL:upstream,
    SUPABASE_ANON_KEY:"synthetic-public",
    SUPABASE_SERVICE_ROLE_KEY:"synthetic-role",
    SEARCH_API_KEY:"synthetic-provider",
    SEARCH_PROVIDER:"tavily"
  };
  const nativeFetch = globalThis.fetch;
  const nativeServe = Deno.serve;
  const nativeEnvGet = Deno.env.get;
  const servers = [];
  let providerFailure = false;
  let tavilyCalls = 0;
  let aiFailure = false;
  let aiCalls = 0;
  try {
    Deno.env.get = key => env[key];
    Deno.serve = handler => {
      const server = nativeServe({hostname:"127.0.0.1",port:0,onListen(){}},handler);
      servers.push(server);
      return server;
    };
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      if (url.origin === upstream) {
        if (url.pathname === "/auth/v1/user") {
          const bearer = new Headers(init.headers).get("Authorization");
          if (bearer === "Bearer ordinary-fixture") return Response.json({id:user});
          if (bearer === "Bearer admin-fixture") return Response.json({id:admin,app_metadata:{role:"admin"}});
          return new Response(null,{status:401});
        }
        assert.equal(new Headers(init.headers).get("apikey"),"synthetic-role");
        if (url.pathname === "/rest/v1/search_response_cache") return Response.json([]);
        const action = url.pathname.split("/").at(-1);
        const body = JSON.parse(init.body);
        mutationCalls.push({action,body});
        if (action === "reserve_search_quota") return Response.json({ok:true});
        if (action === "confirm_search_quota") return Response.json({confirmed:true});
        if (action === "refund_search_quota") return Response.json({refunded:true});
        if (action === "admin_set_search_quota_limits_server") return Response.json({monthly_limit:900});
      }
      const fixtureResult = {url:evidence,title:"Synthetic Oven Distributor",
        description:"bakery oven equipment distributor. Public contact: sales@example.test."};
      if (url.hostname === "api.cloudflare.com") {
        aiCalls++;
        assert.equal(init.redirect,"error");
        const request = JSON.parse(init.body);
        const input = JSON.parse(request.messages[1].content);
        assert.equal(input.untrustedSearchResults[0].source,evidence);
        assert.equal(Object.hasOwn(input.untrustedSearchResults[0],"contact"),false);
        if (aiFailure) return new Response(null,{status:503});
        return Response.json({choices:[{message:{content:JSON.stringify({items:[
          null,
          {source:"https://unverified.example.test/",score:99,reason:"Unrelated source"},
          {source:evidence,score:0,reason:"The evidence does not support this match.",
            emailDraft:"Hello, may I send our catalog?",contact:"made-up@example.test",market:"unknown"}
        ]})}}]});
      }
      if (url.hostname === "api.tavily.com") {
        tavilyCalls++;
        assert.equal(init.redirect,"error");
        const query = JSON.parse(init.body);
        assert.match(query.start_date,/^\d{4}-\d{2}-\d{2}$/);
        assert.match(query.end_date,/^\d{4}-\d{2}-\d{2}$/);
        assert.equal(query.filter_by_published_date,true);
        if (providerFailure) return new Response(null,{status:503});
        return Response.json({results:[fixtureResult],usage:{credits:1}});
      }
      throw Error("Unexpected test destination");
    };
    await import("../backend/supabase/functions/leads-search/index.ts");
    await import("../backend/supabase/functions/quota-admin/index.ts");
    const [search,quotaAdmin] = servers.map(server => "http://127.0.0.1:" + server.addr.port);
    const post = (endpoint,bearer,body) => nativeFetch(endpoint,{
      method:"POST", headers:{"Authorization":"Bearer " + bearer,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    assert.equal((await post(search,"invalid-fixture",{product:"oven"})).status,401);
    const payload = {product:"oven",days:30};
    const good = await post(search,"ordinary-fixture",payload);
    assert.equal(good.status,200);
    assert.equal((await good.json()).leads[0].source,evidence);
    assert.deepEqual(mutationCalls.map(row => row.action),["reserve_search_quota","confirm_search_quota"]);
    assert.deepEqual(mutationCalls[0].body,mutationCalls[1].body);
    providerFailure = true;
    const failed = await post(search,"ordinary-fixture",payload);
    assert.equal(failed.status,502);
    assert.equal((await failed.json()).quotaRefunded,true);
    assert.equal(mutationCalls.at(-1).action,"refund_search_quota");
    assert.equal(mutationCalls.at(-1).body.p_user_id,user);
    const mutationCountBeforeProviderGuard = mutationCalls.length;
    const tavilyCallsBeforeProviderGuard = tavilyCalls;
    env.SEARCH_PROVIDER = "brave";
    const blockedProvider = await post(search,"ordinary-fixture",{...payload,days:90});
    assert.equal(blockedProvider.status,503);
    assert.equal((await blockedProvider.json()).code,"search_provider_not_allowed");
    assert.equal(mutationCalls.length,mutationCountBeforeProviderGuard);
    assert.equal(tavilyCalls,tavilyCallsBeforeProviderGuard);
    const adminPayload = {action:"set_monthly_limit",monthlyLimit:900};
    assert.equal((await post(quotaAdmin,"ordinary-fixture",adminPayload)).status,403);
    assert.equal((await post(quotaAdmin,"admin-fixture",adminPayload)).status,200);
    assert.deepEqual(mutationCalls.at(-1),{action:"admin_set_search_quota_limits_server",
      body:{p_admin_user_id:admin,p_monthly_limit:900}});
    env.SEARCH_PROVIDER = "tavily";
    providerFailure = false;
    env.AI_API_URL = "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions";
    env.AI_API_KEY = "synthetic-ai-key";
    env.AI_MODEL = "@cf/zai-org/glm-4.7-flash";
    env.AI_FREE_PLAN_CONFIRMED = "true";
    const aiSearch = await post(search,"ordinary-fixture",{...payload,days:90});
    assert.equal(aiSearch.status,200);
    const enriched = (await aiSearch.json()).leads;
    assert.equal(enriched.length,1);
    assert.equal(enriched[0].source,evidence);
    assert.equal(enriched[0].contact,"sales@example.test");
    assert.equal(enriched[0].matchScore,0);
    assert.equal(enriched[0].emailDraft,"Hello, may I send our catalog?");
    assert.equal(aiCalls,1);
    aiFailure = true;
    const fallback = await post(search,"ordinary-fixture",{...payload,days:90});
    assert.equal(fallback.status,200);
    const fallbackLead = (await fallback.json()).leads[0];
    assert.equal(fallbackLead.source,evidence);
    assert.match(fallbackLead.reason,/规则初筛/);
    assert.equal(fallbackLead.emailDraft,"");
    assert.equal(mutationCalls.at(-1).action,"confirm_search_quota");
    assert.equal(aiCalls,2);
  } finally {
    globalThis.fetch = nativeFetch;
    Deno.serve = nativeServe;
    Deno.env.get = nativeEnvGet;
    await Promise.all(servers.map(server => server.shutdown()));
  }
});
