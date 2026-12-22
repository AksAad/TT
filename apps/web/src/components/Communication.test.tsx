import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountCommunication, Communication } from "./Communication";

const state=vi.hoisted(()=>({
  user:{role:"cs_manager"},
  data:{
    analysis:{summary:"Waiting for reply"},policy:"require_each",budget:null,
    connected:true,configured:true,readable:true,worker:true,
    contacts:[{email:"sam@example.test",name:"Sam"}],history:[],calls:[],
    threads:[{id:"t",recipient:"sam@example.test",subject:"<script>Alert</script>",snippet:"Next steps",
      direction:"outbound",message_at:"2030-01-01T12:00:00Z",message_count:1,message_id:"m",
      job_id:"j",body:"Hello",due_at:"2030-01-02T12:00:00Z",status:"draft"}]
  }
}));
vi.mock("../api/client",()=>({request:vi.fn()}));
vi.mock("../hooks/useQuery",()=>({useQuery:()=>({data:state.data,refetch:vi.fn()})}));
vi.mock("../auth/AuthContext",()=>({useAuth:()=>({user:state.user})}));

describe("account communication",()=>{
  it("hides the panel for read-only users",()=>{
    state.user.role="readonly";
    expect(renderToStaticMarkup(<Communication accountId="test"/>)).toBe("");
    state.user.role="cs_manager";
  });
  it("escapes imported subjects and reflects authorization and worker availability",()=>{
    const render=()=>renderToStaticMarkup(<AccountCommunication id="test"/>);
    const initial=render();
    expect(initial).toContain("&lt;script&gt;");
    expect(initial).toContain("Approve and send");
    expect(initial).toContain("Approve and schedule");
    state.data.worker=false;
    state.data.policy="always_approve";
    const automatic=render();
    expect(automatic).toContain("Send now");
    expect(automatic).not.toContain("Approve and send");
    expect(automatic).not.toContain("Schedule reply");
  });
});
