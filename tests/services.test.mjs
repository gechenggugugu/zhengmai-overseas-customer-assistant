import test from "node:test";
import assert from "node:assert/strict";
import {draftEmail, emailDraftSource, leadKey, repository, safeUrl, searchLeads, uniqueLeads, csvEncode, xlsxEncode, normalizeRecordForDisplay, loadMarkets} from "../services.mjs";

const query = {product:"商用烤箱", market:"马来西亚", type:"设备经销商", keyword:"bakery equipment", days:"30", mode:"demo"};

test("demo search applies filters and labels sample data", async () => {
  const leads = await searchLeads(query);
  assert.equal(leads.length, 2);
  assert.ok(leads.every(lead => lead.sourceType === "demo"));
  assert.ok(leads.every(lead => lead.website.endsWith(".example")));
});

test("duplicate sample results collapse by normalized website", async () => {
  const leads = await searchLeads({...query, market:"", type:"", days:"", keyword:""});
  const unique = uniqueLeads(leads);
  assert.equal(leads.length - unique.length, 1);
  assert.equal(leads.filter(lead => lead.name === "Atlas Bakery Supply").length, 2);
  assert.equal(leadKey(leads[0]), leadKey(leads.at(-1)));
});

test("live results from different target markets deduplicate www and bare hostnames", () => {
  const results = [
    {name:"Regional Bakery Supply", market:"马来西亚", sourceType:"live", website:"https://www.regional-bakery.example"},
    {name:"Regional Bakery Supply", market:"新加坡", sourceType:"live", website:"https://regional-bakery.example"}
  ];
  assert.equal(uniqueLeads(results).length, 1);
  assert.equal(leadKey(results[0]), leadKey(results[1]));
});

test("live search fails clearly until a backend URL is configured", async () => {
  await assert.rejects(searchLeads({...query, mode:"live"}), /尚未通过 Staging 后端验收/);
});

test("a Staging URL alone cannot enable real search or trigger an HTTP request", async () => {
  const oldConfig = globalThis.ZHENGMAI_CONFIG;
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.ZHENGMAI_CONFIG = {supabaseUrl:"https://tcpwezjcuzuawvijqukl.supabase.co",supabasePublishableKey:"public-test-key"};
  globalThis.fetch = async () => { calls++; throw new Error("unexpected network request"); };
  try {
    const module = await import(`../services.mjs?search-readiness-test=${Date.now()}`);
    await assert.rejects(module.searchLeads({...query,mode:"live"}), /尚未通过 Staging 后端验收/);
    await assert.rejects(module.searchCompanyContacts({sourceType:"live",name:"Fixture"}), /尚未通过 Staging 后端验收/);
    assert.equal(calls,0);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldConfig === undefined) delete globalThis.ZHENGMAI_CONFIG;
    else globalThis.ZHENGMAI_CONFIG = oldConfig;
  }
});

test("company contact search sends the authenticated company context and preserves source evidence", async () => {
  const oldConfig = globalThis.ZHENGMAI_CONFIG;
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.ZHENGMAI_CONFIG = {supabaseUrl:"https://tcpwezjcuzuawvijqukl.supabase.co",supabasePublishableKey:"public-test-key",
    searchEndpoint:"https://tcpwezjcuzuawvijqukl.supabase.co/functions/v1/leads-search",liveSearchEnabled:true};
  globalThis.fetch = async (url, options) => {
    calls.push({url,options});
    return Response.json({contacts:[{name:"Jane Doe",position:"Procurement Manager",email:"jane@example.test",
      evidenceSource:"https://company.example/team",evidence:"Acme Bakery procurement page",verificationStatus:"待核实"}],
      usage:{provider:"tavily",apiCredits:1,cacheHit:false}});
  };
  const module = await import(`../services.mjs?contact-contract-test=${Date.now()}`);
  module.repository.setCloudAdapter({accessToken:async () => "synthetic-session-token"});
  try {
    const company = {sourceType:"live",name:"Acme Bakery",website:"https://company.example",market:"美国"};
    const response = await module.searchCompanyContacts(company);
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,globalThis.ZHENGMAI_CONFIG.searchEndpoint);
    assert.equal(calls[0].options.headers.Authorization,"Bearer synthetic-session-token");
    assert.equal(calls[0].options.headers.apikey,"public-test-key");
    const body = JSON.parse(calls[0].options.body);
    assert.equal(body.action,"contacts");
    assert.deepEqual(body.company,{name:"Acme Bakery",website:"https://company.example",market:"美国"});
    assert.match(body.requestId,/^[0-9a-f-]{36}$/i);
    assert.equal(response.contacts[0].evidenceSource,"https://company.example/team");
    assert.equal(response.contacts[0].verificationStatus,"待核实");
    assert.deepEqual(response.usage,{provider:"tavily",apiCredits:1,cacheHit:false});
  } finally {
    module.repository.setCloudAdapter(null);
    globalThis.fetch = oldFetch;
    if (oldConfig === undefined) delete globalThis.ZHENGMAI_CONFIG;
    else globalThis.ZHENGMAI_CONFIG = oldConfig;
  }
});

test("provider rate or Free-credit limit gives actionable guidance without a paid fallback", async () => {
  const oldConfig = globalThis.ZHENGMAI_CONFIG;
  const oldFetch = globalThis.fetch;
  globalThis.ZHENGMAI_CONFIG = {supabaseUrl:"https://tcpwezjcuzuawvijqukl.supabase.co",supabasePublishableKey:"public-test-key",
    searchEndpoint:"https://tcpwezjcuzuawvijqukl.supabase.co/functions/v1/leads-search",liveSearchEnabled:true};
  globalThis.fetch = async () => Response.json({code:"search_provider_limited",quotaRefunded:true,
    requestId:"123e4567-e89b-42d3-a456-426614174000"},{status:503});
  try {
    const module = await import(`../services.mjs?provider-limit-test=${Date.now()}`);
    await assert.rejects(module.searchLeads({...query,mode:"live"}),error => {
      assert.match(error.message,/免费搜索服务当前受到限制/);
      assert.match(error.message,/免费额度/);
      assert.match(error.message,/不会自动切换到付费搜索/);
      assert.match(error.message,/本次额度已退回/);
      assert.match(error.message,/123e4567-e89b-42d3-a456-426614174000/);
      return true;
    });
  } finally {
    globalThis.fetch = oldFetch;
    if (oldConfig === undefined) delete globalThis.ZHENGMAI_CONFIG;
    else globalThis.ZHENGMAI_CONFIG = oldConfig;
  }
});

test("live search preserves an explicit AI-analysis status without exposing it as a lead field", async () => {
  const oldConfig = globalThis.ZHENGMAI_CONFIG;
  const oldFetch = globalThis.fetch;
  globalThis.ZHENGMAI_CONFIG = {supabaseUrl:"https://staging.example.supabase.co",supabasePublishableKey:"public-test-key",liveSearchEnabled:true};
  try {
    const module = await import(`../services.mjs?ai-status-test=${Date.now()}`);
    for (const [status, expected] of [
      ["completed","completed"], ["not_configured","not_configured"],
      ["disabled_by_policy","disabled_by_policy"],
      ["unavailable","unavailable"], ["no_matches","no_matches"],
      [undefined,"unknown"]
    ]) {
      globalThis.fetch = async () => ({ok:true,json:async () => ({
        leads:[{name:"Verified Search Result",source:"https://source.example/article",website:"https://company.example"}],
        ai:status ? {matchAnalysis:status} : undefined,
        usage:{provider:"tavily",apiCredits:0,cacheHit:true}
      })});
      const leads = await module.searchLeads({...query,mode:"live"});
      assert.equal(leads.aiStatus,expected);
      assert.equal(Object.keys(leads).includes("aiStatus"),false);
      assert.equal(leads[0].name,"Verified Search Result");
    }
  } finally {
    globalThis.fetch = oldFetch;
    if (oldConfig === undefined) delete globalThis.ZHENGMAI_CONFIG;
    else globalThis.ZHENGMAI_CONFIG = oldConfig;
  }
});

test("unsafe links are rejected and demo email clearly says fictional", () => {
  assert.equal(safeUrl("javascript:alert(1)"), "");
  const email = draftEmail({name:"Example Buyer", sourceType:"demo"}, "商用烤箱");
  assert.match(email, /演示草稿 · 虚构客户/);
  assert.match(email, /Subject: Zhengmai bakery equipment/);
});

test("email drafts cover five use cases without inventing quoted facts or mislabeling local templates as AI", () => {
  const lead = {name:"Example Buyer", sourceType:"live", emailDraft:"AI first draft"};
  assert.match(draftEmail(lead,"commercial oven","first_contact"),/^AI first draft/);
  assert.match(draftEmail(lead,"commercial oven","first_contact"),/内部备注，发送前删除/);
  assert.match(emailDraftSource(lead,"first_contact"),/AI/);
  const expectations = [
    ["follow_up",/checking in to see whether/i],
    ["product_recommendation",/\[product\/model\]/],
    ["oem_odm",/OEM\/ODM cooperation/i],
    ["quotation_follow_up",/\[insert confirmed amount and currency, if available\]/]
  ];
  for (const [type, pattern] of expectations) {
    assert.match(draftEmail(lead,"commercial oven",type),pattern);
    assert.match(emailDraftSource(lead,type),/本地规则模板；未调用 AI/);
  }
  assert.doesNotMatch(draftEmail(lead,"commercial oven","follow_up"),/earlier note|previous message|our last conversation/i);
  assert.doesNotMatch(draftEmail(lead,"commercial oven","quotation_follow_up"),/quotation we discussed|as discussed/i);
  assert.doesNotMatch(draftEmail(lead,"commercial oven","product_recommendation"),/you are exploring|your inquiry/i);
  const demo = draftEmail({...lead,sourceType:"demo",emailDraft:"synthetic AI draft"},"oven","first_contact");
  assert.match(demo,/演示草稿 · 虚构客户 · 请勿发送/);
  assert.doesNotMatch(demo,/synthetic AI draft/);
  assert.match(emailDraftSource({...lead,sourceType:"demo"},"first_contact"),/请勿发送/);
});

test("malformed record fields render safely without mutating the stored source", () => {
  const source = {saved:"yes",status:"unknown",note:7,history:{broken:true},contacts:[null,"bad",{name:"Valid"}],lead:null,custom:"preserved"};
  const view = normalizeRecordForDisplay(source);
  assert.equal(view.saved,false);
  assert.equal(view.status,"待联系");
  assert.equal(view.note,"");
  assert.deepEqual(view.history,[]);
  assert.deepEqual(view.contacts,[{name:"Valid"}]);
  assert.equal(view.lead,null);
  assert.equal(view.custom,"preserved");
  assert.deepEqual(source.history,{broken:true});
  assert.equal(source.saved,"yes");
});

test("market list failure degrades to global search without aborting app startup", async () => {
  const failed = await loadMarkets(async () => ({ok:false}));
  assert.deepEqual(failed,{markets:[],failed:true});
  const invalid = await loadMarkets(async () => ({ok:true,json:async () => ({unexpected:"shape"})}));
  assert.deepEqual(invalid,{markets:[],failed:true});
  const malformedAlias = await loadMarkets(async () => ({ok:true,json:async () => [
    {code:"MY",zh:"马来西亚",en:"Malaysia",aliases:{bad:"shape"}}
  ]}));
  assert.deepEqual(malformedAlias,{markets:[],failed:true});
  const duplicateCode = await loadMarkets(async () => ({ok:true,json:async () => [
    {code:"MY",zh:"马来西亚",en:"Malaysia"},{code:"MY",zh:"Malaysia",en:"Malaysia"}
  ]}));
  assert.deepEqual(duplicateCode,{markets:[],failed:true});
  const loaded = await loadMarkets(async () => ({ok:true,json:async () => [
    {code:"ZZ",zh:"乙",en:"Beta"},{code:"AA",zh:"甲",en:"Alpha"}
  ]}));
  assert.equal(loaded.failed,false);
  assert.deepEqual(loaded.markets.map(market => market.code),["AA","ZZ"]);
});

test("CSV quotes cells and neutralizes spreadsheet formulas", () => {
  const csv = csvEncode([["name", "note"], ["O\"Brien", "=HYPERLINK(\"https://x\")"]]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /"O""Brien"/);
  assert.match(csv, /"'=HYPERLINK/);
});

test("Excel export is a valid XLSX package and keeps all lead values as safe text", () => {
  const archive = xlsxEncode([["公司", "备注"], ["A&B <Buyer>", "=HYPERLINK(\"https://unsafe.example\")\u0001\uFFFE\uFFFF"]]);
  const view = new DataView(archive.buffer,archive.byteOffset,archive.byteLength);
  assert.equal(view.getUint32(0,true),0x04034b50);
  const entries = new Map();
  const localOffsets = new Map();
  let offset = 0;
  while (view.getUint32(offset,true) === 0x04034b50) {
    const method = view.getUint16(offset + 8,true);
    const size = view.getUint32(offset + 18,true);
    const nameLength = view.getUint16(offset + 26,true);
    const extraLength = view.getUint16(offset + 28,true);
    const start = offset + 30 + nameLength + extraLength;
    const name = new TextDecoder().decode(archive.slice(offset + 30,offset + 30 + nameLength));
    assert.equal(method,0);
    entries.set(name,new TextDecoder().decode(archive.slice(start,start + size)));
    localOffsets.set(name,offset);
    offset = start + size;
  }
  let centralEntries = 0;
  while (view.getUint32(offset,true) === 0x02014b50) {
    const nameLength = view.getUint16(offset + 28,true);
    const extraLength = view.getUint16(offset + 30,true);
    const commentLength = view.getUint16(offset + 32,true);
    const name = new TextDecoder().decode(archive.slice(offset + 46,offset + 46 + nameLength));
    assert.equal(view.getUint32(offset + 42,true),localOffsets.get(name));
    centralEntries++;
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(centralEntries,5);
  assert.equal(offset,archive.length - 22);
  assert.equal(view.getUint32(archive.length - 22,true),0x06054b50);
  assert.deepEqual([...entries.keys()], ["[Content_Types].xml","_rels/.rels","xl/workbook.xml","xl/_rels/workbook.xml.rels","xl/worksheets/sheet1.xml"]);
  const sheet = entries.get("xl/worksheets/sheet1.xml");
  assert.match(sheet, /A\&amp;B &lt;Buyer&gt;/);
  assert.match(sheet, /=HYPERLINK/);
  assert.doesNotMatch(sheet, /<f(?:\s|>)/i);
  assert.doesNotMatch(sheet, /\u0001/);
  assert.doesNotMatch(sheet, /\uFFFE|\uFFFF/);
  assert.equal((sheet.match(/t="inlineStr"/g)||[]).length,4);
});

test("repository keeps favorites and follow-up history in browser storage", () => {
  const values = new Map();
  globalThis.localStorage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); }
  };
  const lead = {name:"Persist Test", market:"测试", sourceType:"demo", website:"https://persist.example"};
  repository.put(lead, {saved:true, status:"已联系", note:"已发送目录"});
  const record = repository.list()[leadKey(lead)];
  assert.equal(record.saved, true);
  assert.equal(record.status, "已联系");
  assert.equal(record.history.length, 1);
});

test("cloud namespaces keep different users' cached records separate", () => {
  const lead = {name:"Account Scoped", market:"测试", sourceType:"demo", website:"https://scoped.example"};
  repository.useUser("user-a");
  repository.put(lead, {saved:true});
  repository.useUser("user-b");
  assert.equal(Object.keys(repository.list()).length, 0);
  repository.useUser("user-a");
  assert.equal(Object.values(repository.list())[0].saved, true);
  repository.useUser(null);
});

test("cloud sync imports remote records and uploads newer local changes", async () => {
  const remote = new Map();
  const uploaded = [];
  const cloud = {
    async list() { return [...remote].map(([record_key, record]) => ({record_key, record})); },
    async put(key, record) { remote.set(key, structuredClone(record)); uploaded.push(key); }
  };
  repository.setCloudAdapter(cloud);
  repository.useUser("sync-user");
  const remoteLead = {name:"Remote Buyer", market:"测试", sourceType:"live", website:"https://remote.example"};
  const remoteKey = leadKey(remoteLead);
  remote.set(remoteKey, {lead:remoteLead, saved:true, status:"已联系", note:"云端备注", history:[], updatedAt:"2026-11-25T00:00:00.000Z"});
  await repository.syncCloud();
  assert.equal(repository.list()[remoteKey].note, "云端备注");
  const localLead = {name:"Local Buyer", market:"测试", sourceType:"demo", website:"https://local-sync.example"};
  repository.put(localLead, {saved:true, status:"已回复"});
  await repository.syncCloud();
  assert.ok(uploaded.includes(leadKey(localLead)));
  assert.equal(remote.get(leadKey(localLead)).status, "已回复");
  repository.useUser(null);
  repository.setCloudAdapter(null);
});

test("guest data is copied only into the selected account and remains available locally", async () => {
  const values = new Map();
  globalThis.localStorage = {getItem:key=>values.get(key) ?? null, setItem:(key,value)=>values.set(key,value)};
  const guestLead = {name:"Guest Lead", market:"测试", sourceType:"demo", website:"https://guest-import.example"};
  repository.useUser(null);
  repository.put(guestLead,{saved:true,note:"local"});
  const uploaded=[];
  repository.setCloudAdapter({async list(){return []},async put(key,record){uploaded.push([key,record]);return {updated_at:record.updatedAt}}});
  repository.useUser("chosen-user");
  assert.equal(await repository.importGuestRecords(),1);
  assert.equal(repository.list()[leadKey(guestLead)].note,"local");
  assert.equal(uploaded.length,1);
  assert.equal(Object.keys(repository.guestRecords()).length,1);
  repository.useUser(null); repository.setCloudAdapter(null);
});

test("a pending pull from the old account cannot upload or populate the new account", async () => {
  let finishPull;
  const writes = [];
  const lead = {name:"Old account fixture", website:"https://old-account.example"};
  repository.useUser("switch-from");
  repository.put(lead,{saved:true});
  repository.setCloudAdapter({
    list:owner => { assert.equal(owner,"switch-from"); return new Promise(resolve => { finishPull=resolve; }); },
    put:(key,record,owner) => writes.push({key,record,owner})
  });
  try {
    const pending = repository.syncCloud();
    repository.useUser("switch-to");
    finishPull([{record_key:leadKey(lead),record:{lead,saved:true,updatedAt:"2026-12-01T00:00:00Z"}}]);
    assert.equal(await pending,false);
    assert.deepEqual(repository.list(),{});
    assert.deepEqual(writes,[]);
  } finally { repository.useUser(null); repository.setCloudAdapter(null); }
});

test("serializing same-record edits keeps the newest edit after a delayed save", async () => {
  let completeFirst, firstStarted;
  const started = new Promise(resolve => { firstStarted=resolve; });
  const writes = [];
  const revisions = [];
  const lead = {name:"Edit fixture", website:"https://edit-race.example"};
  repository.useUser("edit-race");
  repository.setCloudAdapter({
    put:async (_key,record,owner) => {
      assert.equal(owner,"edit-race");
      writes.push(record.note);
      revisions.push(record.syncRevision);
      if (writes.length === 1) {
        await new Promise(resolve => { completeFirst=resolve; firstStarted(); });
        return {updated_at:"2099-01-01T00:00:00Z"};
      }
      return {updated_at:record.updatedAt};
    }
  });
  try {
    repository.put(lead,{note:"first edit"});
    const first = repository.syncRecord(lead);
    await started;
    repository.put(lead,{note:"newest edit"});
    const second = repository.syncRecord(lead);
    assert.deepEqual(writes,["first edit"]);
    completeFirst();
    assert.deepEqual(await Promise.all([first,second]),[true,true]);
    const saved = repository.list()[leadKey(lead)];
    assert.equal(saved.note,"newest edit");
    assert.notEqual(saved.updatedAt,"2099-01-01T00:00:00Z");
    assert.deepEqual(writes,["first edit","newest edit"]);
    assert.equal(revisions[1],"2099-01-01T00:00:00Z");
  } finally { repository.useUser(null); repository.setCloudAdapter(null); }
});

test("an offline edit conflict keeps the current cloud record and a local recovery copy", async () => {
  const lead = {name:"Conflict fixture", website:"https://conflict.example"};
  const key = leadKey(lead);
  const previous = "2026-11-28T01:00:00Z";
  const current = "2026-11-28T23:00:00Z";
  let cloudRecord = {lead,note:"original",history:[],status:"待联系",updatedAt:previous,syncRevision:previous};
  let attempts = 0;
  repository.useUser("conflict-test");
  repository.setCloudAdapter({
    async list(){return [{record_key:key,record:cloudRecord}]},
    async put(_key, record){
      attempts++;
      assert.equal(record.syncRevision,previous);
      return {conflictRecord:cloudRecord};
    }
  });
  try {
    await repository.syncCloud();
    repository.put(lead,{note:"offline follow-up",status:"已联系"});
    cloudRecord = {...cloudRecord,note:"newer cloud follow-up",updatedAt:current,syncRevision:current};
    await assert.rejects(repository.syncCloud(),{code:"CLOUD_EDIT_CONFLICT"});
    assert.equal(repository.list()[key].note,"newer cloud follow-up");
    assert.equal(repository.list()[key].localConflict.note,"offline follow-up");
    assert.equal(repository.list()[key].localConflict.status,"已联系");
    await repository.syncCloud();
    assert.equal(repository.list()[key].localConflict.note,"offline follow-up");
    assert.equal(attempts,1);
  } finally { repository.useUser(null); repository.setCloudAdapter(null); }
});