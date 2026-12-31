export type User={id:string;email:string;displayName:string};
export type Organization={id:string;name:string;slug:string};
export type Role="OWNER"|"ADMIN"|"FINANCE_MANAGER"|"ACCOUNTANT"|"AUDITOR";
export type Session={user:User;organization:Organization|null};
export type Context={organizationId:string;role:Role;permissions:string[]};
export type Dashboard={runs:Record<string,number>;matches:Record<string,number>;exceptions:Record<string,number>;pendingLedgerCount:number;pendingLedgerByCurrency:Array<{currency:string;count:number;netAmountMinor:string}>};
export class ApiError extends Error{constructor(public status:number,message:string){super(message);}}
export async function api<T>(path:string,options:RequestInit={}):Promise<T>{
 const response=await fetch("/api/v1"+path,{...options,credentials:"include",headers:{...(options.body?{"Content-Type":"application/json"}:{}),...options.headers}});
 if(!response.ok){const body=await response.json().catch(()=>null) as {error?:string}|null;throw new ApiError(response.status,body?.error??"Request failed");}
 if(response.status===204)return undefined as T;
 return await response.json() as T;
}
export const orgPath=(id:string,path:string)=>"/organizations/"+encodeURIComponent(id)+path;
