export class WorkspaceRequestError extends Error {
  constructor(message:string,readonly status:number){super(message)}
}

export async function workspaceJson<T>(path:string, options:{body?:unknown;signal?:AbortSignal;timeoutMs?:number;headers?:Record<string,string>} = {}):Promise<T> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 32000);
  const response = await fetch("/api/"+path,{
    cache:"no-store", signal:options.signal ? AbortSignal.any([options.signal,timeout]) : timeout,
    headers:{...options.headers,...(options.body === undefined ? {} : {"Content-Type":"application/json"})},
    ...(options.body === undefined ? {} : {method:"POST",body:JSON.stringify(options.body)}),
  });
  const result = await response.json().catch(()=>null);
  if (!response.ok) throw new WorkspaceRequestError(typeof result?.error === "string" ? result.error : "Request failed.",response.status);
  if (result === null) throw new WorkspaceRequestError("The workspace response could not be verified.",502);
  return result;
}
