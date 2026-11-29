import { lauxlib, lua, lualib, to_jsstring, to_luastring } from "fengari";

/**
 * A tiny Lua VM for tests: runs chunks and reads globals back as plain JS values.
 * Tables with keys 1..n become arrays, other tables become objects keyed by string.
 */
export interface LuaVm {
  run(code: string, chunkName?: string): void;
  /** Read a global by dotted path ("ForeverCrafterData.houses.111.name"); numeric segments index by number. */
  get(path: string): unknown;
}

export function newLua(): LuaVm {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);

  const toJs = (idx: number): unknown => {
    const t = lua.lua_type(L, idx);
    switch (t) {
      case lua.LUA_TNIL:
        return undefined;
      case lua.LUA_TBOOLEAN:
        return lua.lua_toboolean(L, idx);
      case lua.LUA_TNUMBER:
        return lua.lua_tonumber(L, idx);
      case lua.LUA_TSTRING:
        return to_jsstring(lua.lua_tostring(L, idx));
      case lua.LUA_TTABLE: {
        const abs = lua.lua_absindex(L, idx);
        const obj: Record<string, unknown> = {};
        const arr: unknown[] = [];
        let arrayLike = true;
        lua.lua_pushnil(L);
        while (lua.lua_next(L, abs) !== 0) {
          const key = toJs(-2);
          const value = toJs(-1);
          if (typeof key === "number" && Number.isInteger(key) && key >= 1) arr[key - 1] = value;
          else arrayLike = false;
          obj[String(key)] = value;
          lua.lua_pop(L, 1);
        }
        if (arrayLike && arr.length > 0 && arr.every((v) => v !== undefined)) return arr;
        return obj;
      }
      default:
        return `<${to_jsstring(lua.lua_typename(L, t))}>`;
    }
  };

  return {
    run(code, chunkName = "chunk") {
      const status = lauxlib.luaL_loadbuffer(L, to_luastring(code), code.length, to_luastring(`=${chunkName}`));
      if (status !== lua.LUA_OK || lua.lua_pcall(L, 0, 0, 0) !== lua.LUA_OK) {
        const msg = to_jsstring(lua.lua_tostring(L, -1));
        lua.lua_pop(L, 1);
        throw new Error(`Lua error: ${msg}`);
      }
    },
    get(path) {
      const [first, ...rest] = path.split(".");
      lua.lua_getglobal(L, to_luastring(first));
      for (const seg of rest) {
        if (lua.lua_type(L, -1) !== lua.LUA_TTABLE) {
          lua.lua_pop(L, 1);
          return undefined;
        }
        if (/^\d+$/.test(seg)) lua.lua_rawgeti(L, -1, Number(seg));
        else lua.lua_getfield(L, -1, to_luastring(seg));
        lua.lua_remove(L, -2);
      }
      const v = toJs(-1);
      lua.lua_pop(L, 1);
      return v;
    },
  };
}
