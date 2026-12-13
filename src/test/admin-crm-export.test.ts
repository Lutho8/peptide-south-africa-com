import { describe, it, expect, vi } from "vitest";
const mock=vi.hoisted(()=>({getUser:vi.fn(),rpc:vi.fn(),from:vi.fn()}));
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({auth:{getUser:mock.getUser},rpc:mock.rpc,from:mock.from})}));
import handler from "../../api/admin-crm-export";
describe("private CRM export",()=>{
 it("requires a signed in admin before reading orders",async()=>{
  expect((await handler(new Request("https://psa.invalid/api/admin-crm-export"))).status).toBe(401);
  mock.getUser.mockResolvedValue({data:{user:{id:"buyer"}}});
  mock.rpc.mockResolvedValue({data:false,error:null});
  const response=await handler(new Request("https://psa.invalid/api/admin-crm-export",{headers:{Authorization:"Bearer user-token"}}));
  expect(response.status).toBe(403);
  expect(mock.from).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toContain("no-store");
 });
});
