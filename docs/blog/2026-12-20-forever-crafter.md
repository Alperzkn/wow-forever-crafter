# Forever Crafter: a price tracker for WoW Forever's auction house

*December 2026*

World of Warcraft: Forever came out on November 4th. It is Blizzard's "Classic+" take on the game: no realms, one
auction house per ruleset and faction, and a slowly growing set of new recipes and items on top of the 2006 game. I
rolled an Alliance character on a Normal server and, as every time I come back to WoW, I ended up at the profession
trainer wondering whether any of this is actually worth making.

The honest answer in vanilla-style WoW is "sometimes, for a few hours, until someone else notices". Crafting profit
depends on reagent prices that move during the day, on a product price that can be set by a single seller who wants
out fast, and on whether the thing sells at all. Working that out in game means scanning the auction house, writing
numbers down, and tabbing out to a calculator. I did that for about two evenings and then did what I usually do
instead: I wrote a tool.

## What it does

Forever Crafter is a small web app that runs on my Mac. Every hour it downloads all auctions of my auction house
from Blizzard's API, stores a compact per-item summary, and shows me:

- **Crafting**: every recipe in the game with its reagent cost (auction house or vendor, whichever is cheaper), the
  product's sale price after the auction house cut, and the profit per craft. Sort by profit, filter by
  profession, or load your character and see only recipes you know.
- **Prices**: the current price of every traded item, about 7,500 of them, with a 24-hour trend.
- **Item**: click any item name and you get a 24h / 7d / 30d / 1y chart, a "typical" 30-day price, a verdict of
  cheap, normal or expensive, and how the price behaves by weekday and hour of day.
- **Market**: which recipes are unusually profitable today compared with their own 30-day history, which materials
  are cheap right now, which products are expensive, and per recipe the best window to buy and to sell.
- **Shopping list**: add crafts, get the total reagents to buy.

It only reads data. Nothing happens in the game client on its own, I still walk to the auctioneer and make my own
decisions. There is one bridge into the game, though: the server writes the current prices into a tiny Lua addon,
which hands them to CraftProfit as a price source. So the
profession window in game shows the same numbers as the web app, without me scanning the auction house.

## Why hourly numbers matter more than one scan

The single most useful thing in the app turned out not to be the profit column but the "typical" price next to it. A
scan tells you the price now. A history tells you whether now is a good time. A herb at 2 gold looks like a bargain
until you see it has been 2 gold for three weeks, and a staff listed 40 % above its usual price is probably
not going to sell.

So every item carries a 30-day median of its daily 10th-percentile price, and the current price gets a percentile
rank against those 30 days. "Cheap" means bottom quarter and at least 10 % under typical, "expensive" the opposite. A
recipe's profit is computed both with today's prices and with typical prices, and the Market page lists the ones
where today beats typical by at least 1 gold and 20 %. Those are the crafts worth doing this evening rather than
any evening.

The weekday and hour profiles are the experimental part. After a week of hourly snapshots the app knows the average
price of an item for each hour of the day, after two weeks for each weekday, and picks the cheapest three adjacent
hours to buy and the dearest to sell. Whether those patterns are real on a server with a few thousand players is
something I'm still checking against the data; the panels say "Learning" until they have enough days.

## The parts that were harder than expected

**The API is undocumented.** Blizzard's Game Data API works for Forever, but nothing about it is written down.
The community mapped it in the first weeks: new namespaces (`dynamic-forever-eu`), rulesets instead of realms, and
an auction house list where the trailing slash is mandatory or you get a 404. The ruleset in the URL is ignored
entirely, every ruleset returns the same houses, so only the house ID matters. Finding out that my character trades
on house 111 took a Sunday of comparing in-game prices with API responses.

**The item names aren't all there.** Blizzard's item endpoint 404s for about 40 % of Forever's item IDs, and the
client's own item table has 19,000 names for 32,000 items. In practice that meant 3,000 nameless items in my auction
house, including things as basic as the Elemental Mage Staff. The fix was to load the client database tables from
[wago.tools](https://wago.tools) for Forever and, for the IDs it lacks, from the newest Classic Era build. Forever-only
items without any name get a placeholder with their class and subclass.

**Recipes come from the client, not the API.** Which spell makes which item, from which reagents, lives in the
game's DB2 tables (SpellReagents, SpellEffect, SkillLineAbility). Forever's build stores created-item counts in a
float column that didn't exist in older clients, which is why my first import claimed that every smelt yielded one
bar and every Heavy Shot craft one bullet instead of 200.

**Wowhead is blocked in Turkey.** Linking items to Wowhead is the standard thing to do, and I can't open it at
home. So item tooltips are built from the same client tables: stats, use effects, requirements, sell price, and the
recipes that make or use the item. Icons come from Blizzard's render CDN, which does work here.

**Addons can't talk to the network.** A WoW addon is Lua in a sandbox with no HTTP. The only way to get prices in is
to write a file the game reads at login, which is what TradeSkillMaster's desktop app has always done. Forever
Crafter writes `Data.lua` into the AddOns folder after each snapshot and `/reload` picks it up. The addon code is
tested outside the game with [fengari](https://fengari.io/), a Lua VM in JavaScript, with a stub of the WoW API.

**Node's built-in SQLite is enough.** The price history started as one JSON file per house. At 7,500 items and
hourly snapshots that is 180,000 new rows a day, and loading the whole file per request was already slow. Node 22 ships
`node:sqlite`, so the history became two tables (hourly, kept 30 days, and daily, kept 400) with no dependency to
install. Hour-of-day statistics over all items are still the expensive query; they are limited to seven days and
cached per snapshot.

## Stack, for the curious

TypeScript throughout. React 19 with Vite, Tailwind v4 and shadcn/ui in the browser, zustand for persisted settings,
TanStack Query for data, Recharts for the charts. The server is Hono on Node, run with tsx, and the data directory
is JSON files plus one SQLite database. Profit and statistics are pure functions in a `shared/` folder used by the
server, the browser and the tests, so the "vs typical" column on the Crafting page and the server's Market page
can't disagree. There are around 150 tests, including the Lua ones.

The project started as a conversation with Claude and has been built with Claude Code since, spec first, then a
task-by-task plan, then the code. Most of the time went into the data problems above rather than into the UI.

## What's next

The patterns need real data: two weeks of hourly snapshots before the hour and weekday panels say anything, then a
check that the predicted buy and sell windows hold up. The vendor reagent list is still Classic's and needs
verifying against Forever's vendors. And I still have to open the game, type `/fc`, and confirm that the addon
reports the same price for a Mageroyal as the web page does.

The code is on GitHub: [Alperzkn/wow-forever-crafter](https://github.com/Alperzkn/wow-forever-crafter). You need a
free Battle.net API client to run it, and Node 22.13 or newer for the built-in SQLite.
