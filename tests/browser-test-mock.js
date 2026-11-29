(() => {
  const localFetch = globalThis.fetch.bind(globalThis);
  const authListeners = new Set();
  const state = globalThis.__browserMock = {
    requests:0, aborted:0, products:[], endpoints:[],
    emitAuth(session,event="SIGNED_IN") {
      for (const listener of authListeners) listener(event,session);
    }
  };
  globalThis.supabase = {createClient:() => ({auth:{
    getSession:async () => ({data:{session:null}, error:null}),
    onAuthStateChange(callback) {
      authListeners.add(callback);
      return {data:{subscription:{unsubscribe:() => authListeners.delete(callback)}}};
    }
  }})};
  const panel = document.createElement("output");
  panel.id = "browser-test-state";
  panel.hidden = true;
  document.addEventListener("DOMContentLoaded", () => document.body.append(panel), {once:true});
  const publish = () => { panel.textContent = JSON.stringify(state); };
  const encode = value => new TextEncoder().encode(JSON.stringify(value));
  globalThis.fetch = (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin === location.origin && url.pathname === "/backend/supabase/functions/_shared/markets.json") return localFetch(input, init);
    if (url.origin !== location.origin || url.pathname !== "/mock-search") return Promise.reject(new Error("Browser test blocked non-mock fetch: " + url.origin + url.pathname));
    state.requests++;
    state.endpoints.push(url.pathname);
    let payload = {};
    try { payload = JSON.parse(init.body || "{}"); } catch {}
    const product = String(payload.product || "");
    state.products.push(product);
    if (init.signal?.aborted) state.aborted++;
    else init.signal?.addEventListener("abort", () => { state.aborted++; publish(); }, {once:true});
    publish();
    const delay = product === "slow" ? 4500 : 80;
    return new Promise(resolve => setTimeout(() => {
      if (product === "fail") {
        resolve(new Response(encode({message:"mock failure", quotaRefunded:true}), {status:503, headers:{"content-type":"application/json"}}));
      } else {
        resolve(new Response(encode({leads:[{name:"Mock " + product, market:"马来西亚", type:"设备经销商", business:"mock result", source:"https://source.example/item", website:"https://mock.example", date:"2026-11-27"}]}), {status:200, headers:{"content-type":"application/json"}}));
      }
    }, delay));
  };
})();
