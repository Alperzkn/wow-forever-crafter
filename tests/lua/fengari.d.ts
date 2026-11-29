// fengari ships no types; the test helper uses a small, explicitly typed slice of its C-like API.
declare module "fengari" {
  export const lua: Record<string, any>;
  export const lauxlib: Record<string, any>;
  export const lualib: Record<string, any>;
  export function to_luastring(s: string, cache?: boolean): Uint8Array;
  export function to_jsstring(s: Uint8Array): string;
}
declare module "fengari-interop" {
  export function tojs(L: unknown, idx: number): unknown;
  export function push(L: unknown, value: unknown): void;
  export function luaopen_js(L: unknown): number;
}
