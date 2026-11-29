-- Forever Crafter: offers the Forever Crafter app's hourly Blizzard API prices to CraftProfit as price source "fc".
-- Data.lua (written by the app's server) is read at login / reload. Everything that touches CraftProfit is pcall-wrapped:
-- if its price-source API changes, we say so in chat and stay out of its way.
local ADDON_NAME = ... or "ForeverCrafter"

local FC = ForeverCrafter or {}
ForeverCrafter = FC

FC.TESTED_CRAFTPROFIT = "0.5.15"
FC.SOURCE_KEY = "fc"
FC.SOURCE_NAME = "Forever Crafter"
FC.DEFAULT_REFRESH_MINUTES = 60
FC.STALE_FACTOR = 3
FC.BASES = { min = 1, p10 = 2, median = 3, market = 4 }
FC.VALID_BASIS = { min = true, p10 = true, market = true }

FC.state = "no-data"
FC.detail = ""
FC.house = nil
FC.houseId = nil
FC.count = 0
FC.craftProfitVersion = nil
FC.registered = false

local function CP()
	return rawget(_G, "CraftProfit")
end

-- pcall wrapper that returns nil on error instead of raising.
local function Try(fn, ...)
	local ok, a, b = pcall(fn, ...)
	if ok then return a, b end
	return nil
end

---------------------------------------------------------------------------
-- Data
---------------------------------------------------------------------------

function FC:LoadData()
	local data = rawget(_G, "ForeverCrafterData")
	self.data = nil
	self.house, self.houseId, self.count = nil, nil, 0
	if type(data) ~= "table" or data.version ~= 1 or type(data.houses) ~= "table" then return false end
	self.data = data
	return true
end

-- Faction and ruleset of the logged-in character, in the data file's spelling.
function FC:CharacterHouse()
	-- nil until the client names the faction (early at login on WoW Forever); callers treat nil as "unknown"
	local faction = Try(function() return (UnitFactionGroup("player")) end)
	if type(faction) ~= "string" or faction == "" then faction = nil end
	local ruleset = "Normal"
	local R = rawget(_G, "Enum") and Enum.GameRule
	local active = rawget(_G, "C_GameRules") and C_GameRules.IsGameRuleActive
	if R and active then
		local function on(rule) return rule ~= nil and Try(active, rule) == true end
		local pvp, rp = on(R.PvPRuleset), on(R.RPRuleset)
		if on(R.HardcoreRuleset) then ruleset = "Hardcore"
		elseif pvp and rp then ruleset = "RP-PvP"
		elseif pvp then ruleset = "PvP"
		elseif rp then ruleset = "RP"
		end
	end
	return faction, ruleset
end

local function houseMatches(h, faction, ruleset)
	if faction == nil then return false end
	if h.faction ~= faction then return false end
	if h.ruleset == nil then return true end
	return h.ruleset == ruleset
end

-- Picks the house matching the character, else the preferred one. Returns true when the pick matched.
function FC:SelectHouse()
	if not self.data then return false end
	local faction, ruleset = self:CharacterHouse()
	local houses = self.data.houses
	local pick, matched = nil, false
	for id, h in pairs(houses) do
		if type(h) == "table" and houseMatches(h, faction, ruleset) then pick, matched = id, true; break end
	end
	if not pick and houses[self.data.preferred] then pick = self.data.preferred end
	if not pick then
		for id in pairs(houses) do pick = id; break end
	end
	self.houseId, self.house = pick, pick and houses[pick] or nil
	self.count = 0
	if self.house and type(self.house.prices) == "table" then
		for _ in pairs(self.house.prices) do self.count = self.count + 1 end
	end
	-- An unknown faction is not a mismatch: use the preferred house without a warning until the client says more.
	self.houseMatched = matched or faction == nil
	return matched
end

function FC:HouseLabel(h)
	if not h then return "?" end
	if h.ruleset then return (h.faction or "?") .. " · " .. h.ruleset end
	return h.faction or "?"
end

-- Copper per unit for one item under a basis ("min" | "p10" | "market"); market 0 falls back to p10. nil when unknown.
function FC:Price(itemID, basis)
	local prices = self.house and self.house.prices
	local row = prices and prices[itemID]
	if type(row) ~= "table" then return nil end
	local idx = self.BASES[basis or "p10"] or self.BASES.p10
	local v = row[idx]
	if (not v or v <= 0) and idx == self.BASES.market then v = row[self.BASES.p10] end
	if type(v) ~= "number" or v <= 0 then return nil end
	return v
end

-- Seconds since the snapshot, never negative; nil without data.
function FC:Age()
	local at = self.house and self.house.fetchedAt
	if type(at) ~= "number" then return nil end
	local age = time() - at
	if age < 0 then age = 0 end
	return age
end

function FC:IsStale()
	local age = self:Age()
	if not age then return false end
	local every = self.data and tonumber(self.data.refreshMinutes) or 0
	if every <= 0 then every = self.DEFAULT_REFRESH_MINUTES end
	return age > self.STALE_FACTOR * every * 60
end

---------------------------------------------------------------------------
-- CraftProfit
---------------------------------------------------------------------------

function FC:SourceDef()
	return {
		key = self.SOURCE_KEY,
		name = self.SOURCE_NAME,
		description = "Hourly Blizzard API prices from the Forever Crafter app",
		IsAvailable = function() return FC.data ~= nil end,
		HasData = function() return FC.count > 0 end,
		GetCostPrice = function(_, itemID) return FC:Price(itemID, FC.db.basis) end,
		GetSalePrice = function(_, itemID) return FC:Price(itemID, FC.db.basis) end,
		GetAge = function() return FC:Age() end,
		GetSoldPerDay = function() return nil end,
	}
end

-- Registers source "fc" and puts it first in the auto order. Returns "ok", "no-craftprofit" or "api-changed".
function FC:RegisterWithCraftProfit()
	local cp = CP()
	if not cp then return "no-craftprofit" end
	local S = cp.Sources
	if type(S) ~= "table" or type(S.Register) ~= "function" or type(S.Get) ~= "function" or type(S.Resolve) ~= "function" then
		return "api-changed"
	end
	local ok = pcall(S.Register, S, self:SourceDef())
	if not ok then return "api-changed" end
	local mine = Try(S.Get, S, self.SOURCE_KEY)
	if type(mine) ~= "table" or mine.name ~= self.SOURCE_NAME then return "api-changed" end
	if type(S.AUTO_ORDER) == "table" then
		local present = false
		for _, k in ipairs(S.AUTO_ORDER) do if k == self.SOURCE_KEY then present = true end end
		if not present then table.insert(S.AUTO_ORDER, 1, self.SOURCE_KEY) end
	end
	self.registered = true
	return "ok"
end

function FC:ReadCraftProfitVersion()
	local cp = CP()
	local v = cp and cp.version
	if type(v) ~= "string" and rawget(_G, "C_AddOns") and C_AddOns.GetAddOnMetadata then
		v = Try(C_AddOns.GetAddOnMetadata, "CraftProfit", "Version")
	end
	self.craftProfitVersion = type(v) == "string" and v or "?"
	return self.craftProfitVersion
end

-- Name of the source CraftProfit currently resolves, or nil.
function FC:ResolvedSourceName()
	local cp = CP()
	local S = cp and cp.Sources
	if type(S) ~= "table" or type(S.Resolve) ~= "function" then return nil end
	local def = Try(S.Resolve, S)
	return type(def) == "table" and def.name or nil
end

function FC:SetBasis(basis)
	if not self.VALID_BASIS[basis] then return false end
	self:CheckSavedVariables()
	self.db.basis = basis
	self.touched.basis = true
	local cp = CP()
	if cp and type(cp.Fire) == "function" then Try(cp.Fire, cp, "PRICES_UPDATED", self.SOURCE_KEY) end
	return true
end

---------------------------------------------------------------------------
-- State
---------------------------------------------------------------------------

local function minutes(seconds)
	return math.floor((seconds or 0) / 60 + 0.5)
end

function FC:BaseLine()
	return string.format("Forever Crafter: %d prices for %s (house %s), %d min old.", self.count, self:HouseLabel(self.house), tostring(self.houseId), minutes(self:Age()))
end

function FC:Evaluate()
	local cp = CP()
	self:SelectHouse() -- the faction and game rules can appear after ADDON_LOADED on this client
	if not self.data or not self.house then
		self.state, self.detail = "no-data", "Forever Crafter: no price data. Is the app's server running and WOW_ADDONS_DIR set? Then /reload."
	elseif not cp then
		self.state, self.detail = "no-craftprofit", "Forever Crafter: CraftProfit is not installed; nothing to show prices in."
	elseif self.registration ~= "ok" then
		self.state = "api-changed"
		self.detail = string.format("Forever Crafter: CraftProfit %s changed its price-source API; prices are not connected. Tested with %s.", self:ReadCraftProfitVersion(), self.TESTED_CRAFTPROFIT)
	else
		local resolved = self:ResolvedSourceName()
		local base = self:BaseLine()
		if not self.houseMatched then
			local faction, ruleset = self:CharacterHouse()
			self.state = "wrong-house"
			self.detail = string.format("%s CraftProfit source: %s. Warning: data is for %s but this character is %s · %s.", base, tostring(resolved or "?"), self:HouseLabel(self.house), tostring(faction), ruleset)
		elseif resolved ~= self.SOURCE_NAME then
			self.state = "not-selected"
			self.detail = string.format("%s CraftProfit is using %s; type /cf source fc to switch.", base, tostring(resolved or "no source"))
		elseif self:IsStale() then
			self.state = "stale"
			self.detail = string.format("%s CraftProfit source: %s. (stale)", base, resolved)
		else
			self.state = "connected"
			self.detail = string.format("%s CraftProfit source: %s.", base, resolved)
		end
	end
	return self.state
end

function FC:StatusLine()
	return self.detail
end


---------------------------------------------------------------------------
-- Slash commands: /fc, /fc status, /fc basis <min|p10|market>, /fc help
---------------------------------------------------------------------------

function FC:PrintStatus()
	self:Evaluate()
	print(self.detail)
	local written = self.data and tonumber(self.data.writtenAt)
	local ago = written and minutes(math.max(0, time() - written)) or nil
	print(string.format("Basis: %s · Data written %s · CraftProfit %s (tested with %s)",
		self.db and self.db.basis or "p10", ago and (ago .. " min ago") or "never", self:ReadCraftProfitVersion(), self.TESTED_CRAFTPROFIT))
end

function FC:Command(msg)
	local cmd, arg = string.match(tostring(msg or ""), "^%s*(%S*)%s*(%S*)")
	cmd = string.lower(cmd or "")
	if cmd == "" or cmd == "status" then
		self:PrintStatus()
	elseif cmd == "basis" then
		if self:SetBasis(string.lower(arg or "")) then
			print("Forever Crafter: price basis is now " .. self.db.basis .. ".")
			self:UpdateBadge()
		else
			print("Forever Crafter: basis must be min, p10 or market.")
		end
	else
		print("Forever Crafter commands: /fc status (connection and data age) · /fc basis min|p10|market (price used for costs and sales) · /fc help")
	end
end

SLASH_FOREVERCRAFTER1 = "/fc"
SlashCmdList.FOREVERCRAFTER = function(msg) FC:Command(msg) end

---------------------------------------------------------------------------
-- Badge in the profession window: "Forever Crafter · 23 min", coloured by state
---------------------------------------------------------------------------

local BADGE_COLOR = {
	connected = { 0.3, 0.9, 0.3 },
	stale = { 1, 0.6, 0.1 },
	["wrong-house"] = { 1, 0.6, 0.1 },
	["not-selected"] = { 1, 0.6, 0.1 },
	["no-data"] = { 0.9, 0.3, 0.3 },
	["api-changed"] = { 0.9, 0.3, 0.3 },
}

function FC:EnsureBadge()
	if self.badge then return self.badge end
	local parent = rawget(_G, "ProfessionsFrame")
	if not parent then return nil end
	local f = CreateFrame("Frame", "ForeverCrafterBadge", parent)
	f:SetSize(160, 16)
	f:SetPoint("TOPRIGHT", parent, "TOPRIGHT", -60, -4)
	f:SetFrameStrata("HIGH")
	f:EnableMouse(true)
	local text = f:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
	text:SetPoint("RIGHT", f, "RIGHT", 0, 0)
	text:SetFontObject("GameFontNormalSmall")
	f.label = text
	f:SetScript("OnEnter", function(frame)
		GameTooltip:SetOwner(frame, "ANCHOR_BOTTOMLEFT")
		GameTooltip:ClearLines()
		GameTooltip:AddLine(FC.detail, 1, 1, 1, true)
		GameTooltip:Show()
	end)
	f:SetScript("OnLeave", function() GameTooltip:Hide() end)
	f:SetScript("OnMouseUp", function() FC:PrintStatus() end)
	self.badge = f
	return f
end

function FC:UpdateBadge()
	local f = self:EnsureBadge()
	if not f then return end
	self:Evaluate()
	if self.state == "no-craftprofit" then f:Hide(); return end
	local age = self:Age()
	f.label:SetText(age and ("Forever Crafter · " .. minutes(age) .. " min") or "Forever Crafter")
	local c = BADGE_COLOR[self.state] or BADGE_COLOR["no-data"]
	f.label:SetTextColor(c[1], c[2], c[3])
	f:Show()
end

function FC:HookProfessions()
	local pf = rawget(_G, "ProfessionsFrame")
	if not pf or self.professionsHooked then return end
	self.professionsHooked = true
	pf:HookScript("OnShow", function() FC:UpdateBadge() end)
	if pf:IsShown() then self:UpdateBadge() end
end

---------------------------------------------------------------------------
-- SavedVariables (WoW Forever quirk, as documented in CraftProfit): the saved table can be assigned to the global
-- after ADDON_LOADED, or not at all. Creating the global ourselves at load would make the client write the stale
-- table back. So: work on a provisional table, adopt the client's table when it shows up (settings changed this
-- session win), and assign the global at PLAYER_LOGOUT if the client never provided one.
---------------------------------------------------------------------------

function FC:InitDB()
	self.provisional = { basis = "p10" }
	self.touched = {}
	self.db = self.provisional
	self:CheckSavedVariables()
end

function FC:CheckSavedVariables(logout)
	local saved = rawget(_G, "ForeverCrafterDB")
	if type(saved) == "table" and saved ~= self.db then
		for k in pairs(self.touched) do saved[k] = self.db[k] end
		if not self.VALID_BASIS[saved.basis] then saved.basis = "p10" end
		self.db = saved
	elseif logout and saved == nil then
		ForeverCrafterDB = self.db
	end
end

---------------------------------------------------------------------------
-- Events
---------------------------------------------------------------------------

function FC:HandleEvent(event, arg1)
	if event == "ADDON_LOADED" and arg1 == ADDON_NAME then
		self:InitDB()
		self:LoadData()
		self:SelectHouse()
		self.registration = self:RegisterWithCraftProfit()
	elseif event == "ADDON_LOADED" then
		self:CheckSavedVariables()
		if arg1 == "Blizzard_Professions" then self:HookProfessions() end
	elseif event == "PLAYER_LOGOUT" then
		self:CheckSavedVariables(true)
	elseif event == "PLAYER_LOGIN" then
		self:CheckSavedVariables()
		self:ReadCraftProfitVersion()
		self:Evaluate()
		if not self.announced then
			self.announced = true
			print(self.detail)
		end
		self:HookProfessions()
	end
end

local frame = CreateFrame("Frame", "ForeverCrafterEvents")
frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("PLAYER_LOGIN")
frame:RegisterEvent("PLAYER_LOGOUT")
frame:SetScript("OnEvent", function(_, event, arg1)
	local ok, err = pcall(FC.HandleEvent, FC, event, arg1)
	if not ok then print("Forever Crafter: error: " .. tostring(err)) end
end)
