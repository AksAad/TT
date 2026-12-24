import {expect,it} from "vitest";
import {CsvConnector, HubSpotConnector, MixpanelConnector, ZendeskConnector} from "./index";

const response = (obj: unknown) => Response.json(obj);

it("maps user headers, quotes and external IDs and clears invalid staging",async()=>{
  const csv=new CsvConnector();
  await csv.connect({settings:{},secrets:{}});
  const file='\ufeff"Company",Revenue,Support ID,Score,Extra\r\n"Oak, Ltd",35.50,488,0,skip';
  const mapping=["account_name","mrr","zendesk_id","nps",""];
  expect(csv.loadCsv(file,mapping)).toEqual({rows:1,errors:[]});
  const data=await csv.sync(null);
  expect(data.accounts[0]).toMatchObject({name:"Oak, Ltd",mrr:35.5,externalIds:{zendesk:"488"}});
  expect(data.signals[0].value).toBe(0);
  csv.loadCsv(file,mapping);
  expect(csv.loadCsv('Name,MRR\n"Oak,5',["account_name","mrr"]).errors.length).toBe(1);
  expect((await csv.sync(null)).accounts).toHaveLength(0);
});

it("rejects duplicate mapping, conflicting IDs, invalid values, dates and ragged rows",()=>{
  const csv=new CsvConnector();
  for(const content of ["account_name,account_name\nA,B","account_name,mrr\nA,-4","account_name,nps\nA,115",
    "account_name,renewal_date\nA,2025-02-29","account_name,mrr\nA,40,50","account_name,mixpanel_id\nA,7\nB,7"])
    expect(csv.loadCsv(content).errors.length).toBeGreaterThan(0);
});

it("authenticates, retries a transient HubSpot page and completes pagination",async()=>{
  let reads=0;
  const conn=new HubSpotConnector({fetchImpl:async(url,init)=>{
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture");
    expect(init?.redirect).toBe("error");
    if(++reads===1) return new Response("",{status:503});
    if(reads===2) return response({results:[{id:"a",properties:{name:"Oak"}}],paging:{next:{after:"2"}}});
    expect(String(url)).toContain("after=2");
    return response({results:[{id:"b",properties:{name:"Pine"}}]});
  }});
  await conn.connect({secrets:{accessToken:"fixture"},settings:{}});
  const sync=await conn.sync(null);
  expect(sync.accounts.map(a=>a.externalIds?.hubspot)).toEqual(["a","b"]);
  expect(sync.cursor).toBeNull();
  await conn.disconnect();
  await expect(conn.sync(null)).rejects.toThrow();
});

it("maps Mixpanel series and reports malformed readings",async()=>{
  const conn=new MixpanelConnector({fetchImpl:async(url,init)=>{
    expect(new Headers(init?.headers).get("Authorization")).toBe("Basic "+Buffer.from("fixture:user").toString("base64"));
    expect(new URL(String(url)).searchParams.get("project_id")).toBe("33");
    expect(new URL(String(url)).searchParams.get("bookmark_id")).toBe("44");
    return response({series:{sessions_30d:{tenant:{"2025-02-01":8,"2025-01-01":0},bad:"nan"}}});
  }});
  await conn.connect({secrets:{serviceAccount:"fixture:user",projectId:"33",bookmarkId:"44"},settings:{}});
  const sync=await conn.sync(null);
  expect(sync.signals).toMatchObject([{accountId:"tenant",value:8}]);
  expect(sync.warnings.length).toBeGreaterThan(0);
});

it("follows ticket pages and refuses cross-origin Zendesk pagination",async()=>{
  let calls=0;
  const conn=new ZendeskConnector({fetchImpl:async(url,init)=>{
    calls++;
    expect(new URL(String(url)).host).toBe("fixture.zendesk.com");
    expect(new Headers(init?.headers).get("Authorization")).toMatch(/^Basic /);
    if(calls===1) return response({organizations:[{id:42}],next_page:"https://example.test/api/v2/organizations"});
    if(calls===2) return response({tickets:[{status:"open"}],next_page:"https://fixture.zendesk.com/api/v2/organizations/42/tickets.json?page=2"});
    return response({tickets:[{status:"pending",satisfaction_rating:{score:"good"}}]});
  }});
  await conn.connect({secrets:{subdomain:"fixture",email:"a@example.test",apiToken:"fixture"},settings:{}});
  const sync=await conn.sync(null);
  expect(calls).toBe(3);
  expect(sync.signals.map(s=>s.value)).toEqual([2,5]);
  expect(sync.warnings[0]).toContain("Unexpected Zendesk");
});
