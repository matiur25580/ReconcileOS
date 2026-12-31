import {describe,it,expect} from "vitest";
import {openapi} from "./openapi.js";
describe("OpenAPI contract",()=>{
 it("declares every path parameter and valid response descriptions",()=>{
  for(const [path,item] of Object.entries(openapi.paths)){
   const params=("parameters" in item?item.parameters:[]) as Array<{name:string}>;
   for(const match of path.matchAll(/\{([^}]+)\}/g))expect(params.map(p=>p.name)).toContain(match[1]);
   for(const [method,op] of Object.entries(item)){
    if(method==="parameters")continue;
    const operation=op as {responses:Record<string,{description:string}>};
    for(const response of Object.values(operation.responses))expect(response.description.length).toBeGreaterThan(0);
   }
  }
 });
 it("defines cookie authentication and financial paths",()=>{
  expect(openapi.components.securitySchemes.sessionCookie.in).toBe("cookie");
  expect(openapi.paths["/api/v1/organizations/{organizationId}/reconciliation-dashboard"]).toBeDefined();
 });
});
