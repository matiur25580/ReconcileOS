import {afterEach,describe,expect,it,vi} from "vitest";
import {api,ApiError,orgPath} from "./api";
afterEach(()=>vi.unstubAllGlobals());
describe("API client",()=>{
 it("sends credentials and JSON content type",async()=>{
  const fetchMock=vi.fn(async()=>new Response(JSON.stringify({ok:true}),{status:200}));vi.stubGlobal("fetch",fetchMock);
  await expect(api("/test",{method:"POST",body:"{}"})).resolves.toEqual({ok:true});
  expect(fetchMock).toHaveBeenCalledWith("/api/v1/test",expect.objectContaining({credentials:"include",headers:{"Content-Type":"application/json"}}));
 });
 it("preserves authentication errors",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(JSON.stringify({error:"Authentication required"}),{status:401})));
  await expect(api("/auth/me")).rejects.toMatchObject({status:401,message:"Authentication required"});
  expect(new ApiError(403,"Forbidden")).toBeInstanceOf(Error);
 });
 it("handles empty logout responses and tenant paths",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>new Response(null,{status:204})));
  await expect(api("/auth/logout",{method:"POST"})).resolves.toBeUndefined();
  expect(orgPath("a/b","/context")).toBe("/organizations/a%2Fb/context");
 });
});
