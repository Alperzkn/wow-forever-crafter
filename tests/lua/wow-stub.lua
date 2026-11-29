-- Minimal fake of the WoW client API used by Core.lua, plus a fake CraftProfit 0.5.15 price-source registry.
-- Test knobs live in globals prefixed with __ (set from the test before Core.lua runs).
__now = __now or 1764453600
__faction = __faction or "Alliance"
__rules = __rules or {}
__meta = __meta or {}
__chat = {}
__fired = {}
__frames = {}

function time() return __now end
function UnitFactionGroup() return __faction, __faction end
Enum = { GameRule = { PvPRuleset = 1, RPRuleset = 2, HardcoreRuleset = 3 } }
C_GameRules = { IsGameRuleActive = function(rule) return __rules[rule] == true end }
C_AddOns = {
  GetAddOnMetadata = function(name, key) return __meta[name] and __meta[name][key] or nil end,
  IsAddOnLoaded = function(name) return _G[name] ~= nil end,
}
SlashCmdList = {}
function print(...)
  local parts = {}
  for i = 1, select("#", ...) do parts[#parts + 1] = tostring(select(i, ...)) end
  __chat[#__chat + 1] = table.concat(parts, " ")
end
DEFAULT_CHAT_FRAME = { AddMessage = function(_, msg) __chat[#__chat + 1] = msg end }
GameTooltip = { SetOwner = function() end, AddLine = function() end, Show = function() end, Hide = function() end, ClearLines = function() end }
function wipe(t) for k in pairs(t) do t[k] = nil end return t end
function strsplit(sep, s)
  local out = {}
  for piece in string.gmatch(s, "[^" .. sep .. "]+") do out[#out + 1] = piece end
  return table.unpack(out)
end
function hooksecurefunc() end
function GetCoinTextureString(copper) return tostring(copper) .. "c" end

local function newFontString(frame)
  local fs = { text = nil, color = nil, shown = true }
  function fs:SetText(t) self.text = t end
  function fs:GetText() return self.text end
  function fs:SetTextColor(r, g, b) self.color = { r, g, b } end
  function fs:SetPoint() end
  function fs:SetFontObject() end
  function fs:Show() self.shown = true end
  function fs:Hide() self.shown = false end
  frame.text = fs
  return fs
end

function CreateFrame(kind, name, parent)
  local f = { kind = kind, name = name, parent = parent, shown = true, scripts = {}, hooks = {}, events = {} }
  function f:RegisterEvent(e) self.events[e] = true end
  function f:UnregisterEvent(e) self.events[e] = nil end
  function f:SetScript(k, fn) self.scripts[k] = fn end
  function f:HookScript(k, fn) self.hooks[k] = self.hooks[k] or {}; table.insert(self.hooks[k], fn) end
  function f:RunHooks(k) for _, fn in ipairs(self.hooks[k] or {}) do fn(self) end end
  function f:SetPoint() end
  function f:SetSize() end
  function f:Show() self.shown = true end
  function f:Hide() self.shown = false end
  function f:IsShown() return self.shown end
  function f:EnableMouse() end
  function f:SetFrameStrata() end
  function f:SetParent(p) self.parent = p end
  function f:CreateFontString() return newFontString(self) end
  if name then __frames[name] = f; _G[name] = f end
  return f
end

-- Fake CraftProfit mirroring PriceSources.lua (0.5.15): Register / Get / Resolve / AUTO_ORDER, plus Fire.
function MakeCraftProfit(version)
  local CP = { version = version, settings = { source = "auto" } }
  CP.Sources = { list = {}, byKey = {}, AUTO_ORDER = { "auctionator", "tsm", "craftprofit" } }
  function CP.Sources:Register(def)
    assert(def and def.key, "price source needs a key")
    if self.byKey[def.key] then return end
    self.byKey[def.key] = def
    table.insert(self.list, def)
  end
  function CP.Sources:Get(key) return self.byKey[key] end
  function CP.Sources:Resolve()
    local want = CP.settings.source or "auto"
    if want ~= "auto" then
      local def = self.byKey[want]
      if def and def:IsAvailable() then return def end
      return nil, want .. " not available"
    end
    for _, key in ipairs(self.AUTO_ORDER) do
      local def = self.byKey[key]
      if def and def:IsAvailable() and def:HasData() then return def end
    end
    return nil, "no source"
  end
  function CP:Fire(event, ...) __fired[#__fired + 1] = { event, ... } end
  __meta.CraftProfit = { Version = version }
  _G.CraftProfit = CP
  return CP
end
