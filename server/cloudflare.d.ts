// The few Cloudflare types this app uses. The full package clashes with the browser types.
interface DurableObjectStorage {
  sql: { exec(sql: string, ...args: any[]): { toArray(): Record<string, any>[] } };
  transactionSync<T>(fn: () => T): T;
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}
interface DurableObjectState {
  storage: DurableObjectStorage;
}
interface DurableObjectNamespace {
  jurisdiction(name: string): DurableObjectNamespace;
  idFromName(name: string): object;
  get(id: object): { fetch(req: Request): Promise<Response> };
}
declare module 'cloudflare:workers' {
  export class DurableObject<Env = unknown> {
    protected ctx: DurableObjectState;
    protected env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
declare module '*.sql' {
  const text: string;
  export default text;
}
