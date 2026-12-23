import { verifyShareToken, type Role } from "./trips";
import { DETAILS_SCHEMA, formatBookingNotes } from "./bookingNotes";
import { Budget, countryAt, GENERIC_PLACE, geocode, OUT_OF_BUDGET, search, type Hit } from "./geocode";
import { cardsOf, EXPENSE_CATEGORIES, render, RES_TYPES, type Item, type ItemInput, type Op, type Rec } from "./tripOps";
import { json, type Env } from "./util";

/*
 * Claude connector: a stateless MCP server over Streamable HTTP (plain JSON responses).
 * Add https://adityajain.ca/travelplanner/mcp as a custom connector in claude.ai.
 *
 * There is no login on the connector itself: every tool takes a trip share link, and the link
 * is the credential. A view link unlocks reading; an edit link also unlocks the write tools.
 * Write tools are annotated as non-read-only so claude.ai can ask for approval on each call.
 */

const SERVER_INFO = { name: "atlas-journeys", title: "Atlas Journeys", version: "1.0.0" };
const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `Reads and edits trips in Atlas Journeys, Aditya's trip planner (adityajain.ca/travelplanner).
Every tool needs a trip share link (https://adityajain.ca/travelplanner/s/...). Ask the user to paste one if you don't have it.
Call get_trip first: it returns days, lists and the item ids the edit tools need.
Sections are addressed as "day 3", a date like "2026-12-03", or a list name like "Places to visit".
Use search_places to get real coordinates before add_place when possible, so the place appears on the map.
For single edits, make one change per call and say what you changed. To import a whole itinerary (e.g. a Wanderlog PDF the user attached), add everything with one add_items call, using the trip's day numbers or dates; set the trip dates first with update_trip if they differ. Put flights, hotels, car rentals, trains and restaurant bookings in add_reservations (not as places), and any budget expenses in add_expenses.`;

const linkProp = {
  trip_link: { type: "string", description: "The trip's share link (https://adityajain.ca/travelplanner/s/<token>) or just the token." },
};
const sectionProp = {
  section: { type: "string", description: 'Where it goes: "day 3", a date ("2026-12-03"), or a list name ("Places to visit").' },
};
const positionProp = {
  position: { type: "integer", minimum: 1, description: "1-based position within the section. Omit to append at the end." },
};
const itemFields = {
  notes: { type: "string", description: "Free text: tips, booking refs, links. Optional formatting: **bold**, *italic*, ++underline++, ~~strike~~, lines starting \"- \" or \"1. \" are lists (a leading tab nests them)." },
  start_time: { type: "string", pattern: "^\\d{2}:\\d{2}$", description: "HH:MM, 24-hour, local time." },
  end_time: { type: "string", pattern: "^\\d{2}:\\d{2}$", description: "HH:MM, 24-hour, local time." },
  cost: { type: "number", description: "Entry fee, meal, tickets; counted in the budget." },
  cost_currency: { type: "string", description: "ISO code, e.g. JPY. Defaults to the trip currency." },
};

const TOOLS = [
  {
    name: "get_trip",
    title: "Read trip",
    description: "Returns the whole trip: title, dates, every day and list, with each item's id, time, address, coordinates and notes.",
    inputSchema: { type: "object", properties: { ...linkProp }, required: ["trip_link"] },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "search_places",
    title: "Search places",
    description: "Searches OpenStreetMap (Photon) for real places. Results include coordinates and address to pass to add_place. Biased toward the trip's area when trip_link is given.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: 'e.g. "Ichiran Shibuya" or "ramen near Kyoto station"' }, ...linkProp },
      required: ["query"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "add_place",
    title: "Add place",
    description: "Adds a place to a day or list. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: {
        ...linkProp,
        ...sectionProp,
        name: { type: "string" },
        lat: { type: "number" },
        lng: { type: "number" },
        address: { type: "string" },
        category: { type: "string", description: 'Short type, e.g. "restaurant", "shrine", "museum".' },
        osm_id: { type: "string", description: "From search_places, if used." },
        ...itemFields,
        ...positionProp,
      },
      required: ["trip_link", "section", "name"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "add_note",
    title: "Add note",
    description: "Adds a text note (not a map pin) to a day or list, e.g. a reminder or transit tip. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: { ...linkProp, ...sectionProp, text: { type: "string" }, ...positionProp },
      required: ["trip_link", "section", "text"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "add_items",
    title: "Add many items",
    description:
      "Adds many places and notes in one call, e.g. when importing a whole itinerary (a Wanderlog PDF, a list from a website). Items are appended to their sections in the order given. Places without lat/lng are geocoded automatically near the trip's destination; check the result for any that weren't found. Needs an edit link. Prefer this over repeated add_place calls.",
    inputSchema: {
      type: "object",
      properties: {
        ...linkProp,
        items: {
          type: "array",
          maxItems: 300,
          items: {
            type: "object",
            properties: {
              ...sectionProp,
              kind: { type: "string", enum: ["place", "note"], description: "place = map pin (default); note = text only." },
              name: { type: "string", description: "Place name, or the note text." },
              address: { type: "string" },
              city: { type: "string", description: "Helps geocoding when there's no full address." },
              lat: { type: "number" },
              lng: { type: "number" },
              category: { type: "string" },
              ...itemFields,
            },
            required: ["section", "name"],
          },
        },
      },
      required: ["trip_link", "items"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "add_reservations",
    title: "Add reservations",
    description:
      "Adds bookings to the trip's Reservations tab: flights, lodging, rental cars, trains/buses, restaurants, other. They also appear as chips on the matching days, and their cost counts toward the budget. Use for confirmations and when importing a Wanderlog trip. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: {
        ...linkProp,
        reservations: {
          type: "array",
          maxItems: 100,
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: [...RES_TYPES] },
              title: { type: "string", description: 'e.g. "AC1 Air Canada", "Hotel Granvia Kyoto", "Toyota Rent a Car".' },
              confirmation: { type: "string" },
              start_date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Depart / check-in / pick-up / reservation date, local." },
              start_time: { type: "string", pattern: "^\\d{2}:\\d{2}$" },
              end_date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Arrive / check-out / drop-off." },
              end_time: { type: "string", pattern: "^\\d{2}:\\d{2}$" },
              from: { type: "string", description: "Origin airport/station or car pick-up location." },
              to: { type: "string", description: "Destination or car drop-off location." },
              address: { type: "string", description: "For lodging/restaurants; used to place a map pin." },
              cost: { type: "number" },
              cost_currency: { type: "string", description: "ISO code, e.g. JPY. Defaults to the trip currency." },
              details: DETAILS_SCHEMA,
              notes: { type: "string", description: "Anything that fits none of the details fields." },
            },
            required: ["type", "title"],
          },
        },
      },
      required: ["trip_link", "reservations"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "add_expenses",
    title: "Add expenses",
    description: "Adds expenses to the trip's Budget tab. Don't add reservation costs here; they're counted automatically. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: {
        ...linkProp,
        expenses: {
          type: "array",
          maxItems: 300,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              amount: { type: "number" },
              currency: { type: "string", description: "ISO code. Defaults to the trip currency." },
              category: { type: "string", enum: [...EXPENSE_CATEGORIES] },
              date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
              paid_by: { type: "string", description: "Traveler name, if the trip splits costs." },
              notes: { type: "string" },
            },
            required: ["title", "amount"],
          },
        },
      },
      required: ["trip_link", "expenses"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "pin_missing",
    title: "Pin unpinned places",
    description:
      "Finds map coordinates for places in the trip that don't have a pin yet, in itinerary order, preferring places near the previous stop and in countries the trip visits. Handles a batch per call; call again while it says places remain. Needs an edit link.",
    inputSchema: { type: "object", properties: { ...linkProp }, required: ["trip_link"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "update_item",
    title: "Edit item",
    description: "Changes fields on an existing item. Pass only what should change; pass an empty string to clear a field. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: {
        ...linkProp,
        item_id: { type: "string" },
        name: { type: "string" },
        address: { type: "string" },
        category: { type: "string" },
        ...itemFields,
      },
      required: ["trip_link", "item_id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "move_item",
    title: "Move item",
    description: "Moves an item to another day/list and/or position. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: { ...linkProp, item_id: { type: "string" }, ...sectionProp, ...positionProp },
      required: ["trip_link", "item_id", "section"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "remove_item",
    title: "Remove item",
    description: "Deletes an item from the trip, or an expense or prepaid card, by the id get_trip lists. Several expenses: their ids separated by commas (all or nothing). A card still in use is refused. Needs an edit link.",
    inputSchema: { type: "object", properties: { ...linkProp, item_id: { type: "string" } }, required: ["trip_link", "item_id"] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "remove_expenses",
    title: "Remove expenses",
    description: "Deletes expenses, receipts or prepaid card top-ups from the Budget, by the ids get_trip lists. All or nothing. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: { ...linkProp, expense_ids: { type: "array", minItems: 1, maxItems: 100, items: { type: "string" } } },
      required: ["trip_link", "expense_ids"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "remove_prepaid_card",
    title: "Remove prepaid card",
    description: "Deletes a prepaid card (Suica, cash…) from the trip, by the id get_trip lists. Refused while any expense or top-up still uses it. Needs an edit link.",
    inputSchema: { type: "object", properties: { ...linkProp, card_id: { type: "string" } }, required: ["trip_link", "card_id"] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "update_trip",
    title: "Edit trip details",
    description: "Renames the trip or changes its dates. Shortening dates moves that day's items to 'Outside trip dates'; they are not deleted. Needs an edit link.",
    inputSchema: {
      type: "object",
      properties: {
        ...linkProp,
        title: { type: "string" },
        destination: { type: "string" },
        start_date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
        end_date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      },
      required: ["trip_link"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

type Args = Record<string, unknown>;
class ToolError extends Error {}

const str = (a: Args, k: string, required = false): string | undefined => {
  const v = a[k];
  if (v == null || v === "") {
    if (required) throw new ToolError(`Missing "${k}".`);
    return v === "" ? "" : undefined;
  }
  if (typeof v !== "string") throw new ToolError(`"${k}" must be a string.`);
  return v.trim();
};
const num = (a: Args, k: string): number | undefined => {
  const v = a[k];
  if (v == null) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ToolError(`"${k}" must be a number.`);
  return n;
};
const time = (a: Args, k: string) => {
  const v = str(a, k);
  if (v && !/^\d{2}:\d{2}$/.test(v)) throw new ToolError(`"${k}" must be HH:MM.`);
  return v;
};

async function access(env: Env, a: Args, need: Role) {
  const raw = str(a, "trip_link", true)!;
  const token = raw.includes("/s/") ? raw.split("/s/")[1].split(/[?#/]/)[0] : raw;
  const v = await verifyShareToken(env, token);
  if (!v) throw new ToolError("That trip link is invalid or was reset. Ask the user for a fresh share link from the app (Share button).");
  if (need === "edit" && v.role !== "edit")
    throw new ToolError("This is a view-only link, so the trip can't be changed. Ask the user for the edit link (Share → Can edit).");
  return { ...v, room: env.TRIP_ROOM.get(env.TRIP_ROOM.idFromName(v.tripId)) };
}

const describe = (it: Item | null) =>
  it ? `"${it.name}" {id: ${it.id}}${it.startTime ? ` at ${it.startTime}` : ""}${it.lat == null && it.kind === "place" ? " (no coordinates, so no map pin)" : ""}` : "";

async function mutate(env: Env, a: Args, op: Op, verb: string) {
  const { room } = await access(env, a, "edit");
  const r = await room.mutate(op);
  if (!r.ok) throw new ToolError(r.error);
  return `${verb} ${describe(r.item)}`.trim() + ". The app shows the change live.";
}

type Room = Awaited<ReturnType<typeof access>>["room"];

/** The trip's country keeps lookups from landing abroad. Derived once from the centre and saved. */
async function tripCountry(room: Room, meta: { countryCode?: string; center?: number[] }, budget: Budget) {
  if (meta.countryCode) return meta.countryCode;
  if (meta.center?.length !== 2) return undefined;
  const cc = await countryAt(meta.center[0], meta.center[1], budget);
  if (cc) await room.mutate({ type: "meta", patch: { countryCode: cc } });
  return cc;
}

// ~45 outbound requests per call stays inside the Workers free-plan subrequest limit (50)
const LOOKUPS_PER_CALL = 38;

/** Pin places in order, each biased to the previous pin in its section. */
async function pinPlaces(
  places: { key: string; name: string; query: string; section: string }[],
  o: { countryCode?: string; center?: number[]; budget: Budget; prevBySection?: Map<string, number[]> },
) {
  const countries = new Set<string>(o.countryCode ? [o.countryCode] : []);
  const found = new Map<string, Hit>();
  const notFound: string[] = [];
  const deferred: string[] = [];
  const prev = o.prevBySection ?? new Map<string, number[]>();
  for (const p of places) {
    if (GENERIC_PLACE.test(p.name.trim()) || p.name.replace(/[^\p{L}\p{N}]/gu, "").length < 2) {
      notFound.push(p.name);
      continue;
    }
    const near = prev.get(p.section) ?? o.center;
    const hit = await geocode(p.query, { countries: [...countries], near, budget: o.budget });
    if (hit === OUT_OF_BUDGET) deferred.push(p.name);
    else if (hit) found.set(p.key, hit), prev.set(p.section, [hit.lng, hit.lat]), hit.countryCode && countries.add(hit.countryCode);
    else notFound.push(p.name);
  }
  return { found, notFound, deferred };
}

function pinSummary(notFound: string[], deferred: string[]) {
  return [
    notFound.length ? `No confident match (left unpinned): ${notFound.join("; ")}. Generic names like parking lots are skipped on purpose; use search_places + update_item for any that matter.` : "",
    deferred.length ? `${deferred.length} places still need pins (lookup limit per call reached). Call pin_missing with the same trip_link to continue.` : "",
  ].filter(Boolean);
}

async function toolGetTrip(env: Env, a: Args): Promise<string> {
  const { room, role } = await access(env, a, "view");
  const snap = await room.read();
  if (!snap.meta.title) return "This trip has no data on the server yet. The owner needs to open it once in the app while online.";
  return render(snap, role);
}

async function toolSearchPlaces(env: Env, a: Args): Promise<string> {
  const q = str(a, "query", true)!;
  const budget = new Budget(LOOKUPS_PER_CALL);
  let near: number[] | undefined;
  let countryCode: string | undefined;
  if (a.trip_link) {
    const { room } = await access(env, a, "view");
    const meta = (await room.read()).meta;
    near = meta.center;
    countryCode = meta.countryCode;
  }
  const hits = await search(q, { near, countryCode, budget });
  if (!hits.length) return "No places found (both Photon and Nominatim). Try a different spelling or add the city name.";
  return hits
    .map(
      (h, i) =>
        `${i + 1}. ${h.name}${h.category ? ` (${h.category})` : ""}${countryCode && h.countryCode && h.countryCode !== countryCode ? " [different country from the trip]" : ""}\n   address: ${h.address ?? "?"}\n   lat: ${h.lat}, lng: ${h.lng}${h.osmId ? `, osm_id: ${h.osmId}` : ""}`,
    )
    .join("\n");
}

async function toolAddPlace(env: Env, a: Args): Promise<string> {
  const lat = num(a, "lat");
  const lng = num(a, "lng");
  if ((lat == null) !== (lng == null)) throw new ToolError("Pass both lat and lng, or neither.");
  const item: ItemInput = {
    kind: "place",
    name: str(a, "name", true)!,
    lat,
    lng,
    address: str(a, "address"),
    category: str(a, "category"),
    osmId: str(a, "osm_id"),
    notes: str(a, "notes"),
    startTime: time(a, "start_time"),
    endTime: time(a, "end_time"),
    cost: num(a, "cost"),
    costCurrency: str(a, "cost_currency")?.toUpperCase() || undefined,
  };
  return mutate(env, a, { type: "add", section: str(a, "section", true)!, item, position: num(a, "position") }, "Added");
}

async function toolAddNote(env: Env, a: Args): Promise<string> {
  return mutate(env, a, { type: "add", section: str(a, "section", true)!, item: { kind: "note", name: str(a, "text", true)! }, position: num(a, "position") }, "Added note");
}

async function toolAddItems(env: Env, a: Args): Promise<string> {
  const list = a.items;
  if (!Array.isArray(list) || list.length === 0) throw new ToolError('"items" must be a non-empty array.');
  if (list.length > 300) throw new ToolError("At most 300 items per call; split the import.");
  const { room } = await access(env, a, "edit");
  const center = (await room.read()).meta.center;
  const items = list.map((raw, i) => {
    const x = (raw ?? {}) as Args;
    try {
      const kind = str(x, "kind") === "note" ? "note" : "place";
      return {
        section: str(x, "section", true)!,
        city: str(x, "city"),
        item: {
          kind,
          name: str(x, "name", true)!,
          lat: num(x, "lat"),
          lng: num(x, "lng"),
          address: str(x, "address") || undefined,
          category: str(x, "category") || undefined,
          notes: str(x, "notes") || undefined,
          startTime: time(x, "start_time") || undefined,
          endTime: time(x, "end_time") || undefined,
          cost: num(x, "cost"),
          costCurrency: str(x, "cost_currency")?.toUpperCase() || undefined,
        } as ItemInput,
      };
    } catch (e) {
      throw new ToolError(`Item ${i + 1}: ${(e as Error).message}`);
    }
  });

  const budget = new Budget(LOOKUPS_PER_CALL);
  const snap = await room.read();
  const countryCode = await tripCountry(room, snap.meta, budget);
  const missing = items
    .map((x, i) => ({ x, key: String(i) }))
    .filter(({ x }) => x.item.kind === "place" && (x.item.lat == null || x.item.lng == null));
  const { found, notFound, deferred } = await pinPlaces(
    missing.map(({ x, key }) => ({ key, name: x.item.name, query: [x.item.name, x.item.address, x.city].filter(Boolean).join(", "), section: x.section })),
    { countryCode, center: center ?? snap.meta.center, budget },
  );
  for (const { x, key } of missing) {
    const hit = found.get(key);
    if (hit) Object.assign(x.item, { lat: hit.lat, lng: hit.lng, osmId: hit.osmId, address: x.item.address ?? hit.address });
    else (x.item.lat = undefined), (x.item.lng = undefined);
  }

  const r = await room.mutate({ type: "addMany", items: items.map(({ section, item }) => ({ section, item })) });
  if (!r.ok) throw new ToolError(r.error);
  const pinned = items.filter((x) => x.item.lat != null).length;
  return [`Added ${items.length} items (${pinned} with map pins). The app shows them live.`, ...pinSummary(notFound, deferred)].join("\n");
}

async function toolPinMissing(env: Env, a: Args): Promise<string> {
  const { room } = await access(env, a, "edit");
  const snap = await room.read();
  if (!snap.meta.title) throw new ToolError("This trip has no data on the server yet.");
  const budget = new Budget(LOOKUPS_PER_CALL);
  const countryCode = await tripCountry(room, snap.meta, budget);
  const prevBySection = new Map<string, number[]>();
  const todo: { key: string; name: string; query: string; section: string }[] = [];
  for (const s of [...snap.sections, { key: "outside", label: "", items: snap.outsideDates }]) {
    for (const it of s.items) {
      if (it.kind !== "place") continue;
      if (it.lat != null && it.lng != null) {
        if (!todo.some((t) => t.section === s.key)) prevBySection.set(s.key, [it.lng, it.lat]);
        continue;
      }
      todo.push({ key: it.id, name: it.name, query: [it.name, it.address].filter(Boolean).join(", "), section: s.key });
    }
  }
  if (!todo.length) return "Every place already has a map pin.";
  const { found, notFound, deferred } = await pinPlaces(todo, { countryCode, center: snap.meta.center, budget, prevBySection });
  if (found.size) {
    const r = await room.mutate({
      type: "updateMany",
      updates: [...found].map(([id, h]) => ({ id, patch: { lat: h.lat, lng: h.lng, osmId: h.osmId, address: h.address } })),
    });
    if (!r.ok) throw new ToolError(r.error);
  }
  return [`Pinned ${found.size} of ${todo.length} unpinned places.`, ...pinSummary(notFound, deferred)].join("\n");
}

async function toolAddReservations(env: Env, a: Args): Promise<string> {
  const list = a.reservations;
  if (!Array.isArray(list) || !list.length) throw new ToolError('"reservations" must be a non-empty array.');
  const { room } = await access(env, a, "edit");
  const snap = await room.read();
  if (!snap.meta.title) throw new ToolError("This trip has no data on the server yet. Open it once in the app while online.");
  const resBudget = new Budget(LOOKUPS_PER_CALL);
  const resCountry = await tripCountry(room, snap.meta, resBudget);
  const records = [];
  for (const [i, raw] of list.entries()) {
    const x = (raw ?? {}) as Args;
    try {
      const type = str(x, "type", true)!;
      if (!(RES_TYPES as readonly string[]).includes(type)) throw new ToolError(`type must be one of ${RES_TYPES.join(", ")}`);
      const rec: Omit<Rec, "id"> = {
        type,
        title: str(x, "title", true),
        confirmation: str(x, "confirmation"),
        startDate: str(x, "start_date"),
        startTime: time(x, "start_time"),
        endDate: str(x, "end_date"),
        endTime: time(x, "end_time"),
        from: str(x, "from"),
        to: str(x, "to"),
        address: str(x, "address"),
        cost: num(x, "cost"),
        costCurrency: str(x, "cost_currency")?.toUpperCase(),
        // Same standard layout as emailed bookings
        notes: formatBookingNotes(type, x.details, str(x, "notes")),
      };
      if ((type === "lodging" || type === "restaurant") && (rec.address || rec.title)) {
        const hit = await geocode(String(rec.address ?? rec.title), { countries: resCountry ? [resCountry] : [], near: snap.meta.center, budget: resBudget });
        if (hit && hit !== OUT_OF_BUDGET) Object.assign(rec, { lat: hit.lat, lng: hit.lng, address: rec.address ?? hit.address });
      }
      records.push(rec);
    } catch (e) {
      throw new ToolError(`Reservation ${i + 1}: ${(e as Error).message}`);
    }
  }
  const r = await room.mutate({ type: "addRecords", map: "reservations", records });
  if (!r.ok) throw new ToolError(r.error);
  return `Added ${records.length} reservation${records.length > 1 ? "s" : ""}. They show in the Reservations tab and on their days.`;
}

async function toolAddExpenses(env: Env, a: Args): Promise<string> {
  const list = a.expenses;
  if (!Array.isArray(list) || !list.length) throw new ToolError('"expenses" must be a non-empty array.');
  const { room } = await access(env, a, "edit");
  const snap = await room.read();
  if (!snap.meta.title) throw new ToolError("This trip has no data on the server yet. Open it once in the app while online.");
  const records = list.map((raw, i) => {
    const x = (raw ?? {}) as Args;
    try {
      const amount = num(x, "amount");
      if (amount == null) throw new ToolError('Missing "amount".');
      const category = str(x, "category") ?? "other";
      if (!(EXPENSE_CATEGORIES as readonly string[]).includes(category)) throw new ToolError(`category must be one of ${EXPENSE_CATEGORIES.join(", ")}`);
      return {
        title: str(x, "title", true)!,
        amount,
        currency: (str(x, "currency") || snap.meta.currency || "CAD").toUpperCase(),
        category,
        date: str(x, "date"),
        paidBy: str(x, "paid_by"),
        notes: str(x, "notes"),
      };
    } catch (e) {
      throw new ToolError(`Expense ${i + 1}: ${(e as Error).message}`);
    }
  });
  const r = await room.mutate({ type: "addRecords", map: "expenses", records });
  if (!r.ok) throw new ToolError(r.error);
  return `Added ${records.length} expense${records.length > 1 ? "s" : ""} to the budget.`;
}

async function toolUpdateItem(env: Env, a: Args): Promise<string> {
  const patch: Record<string, unknown> = {
    name: str(a, "name"),
    address: str(a, "address"),
    category: str(a, "category"),
    notes: str(a, "notes"),
    startTime: time(a, "start_time"),
    endTime: time(a, "end_time"),
    cost: a.cost === "" ? "" : num(a, "cost"),
    costCurrency: str(a, "cost_currency")?.toUpperCase(),
  };
  if (patch.name === "") throw new ToolError("name can't be empty.");
  return mutate(env, a, { type: "update", id: str(a, "item_id", true)!, patch }, "Updated");
}

async function toolMoveItem(env: Env, a: Args): Promise<string> {
  return mutate(env, a, { type: "move", id: str(a, "item_id", true)!, section: str(a, "section", true)!, position: num(a, "position") }, "Moved");
}

async function toolRemoveItem(env: Env, a: Args): Promise<string> {
  const ids = str(a, "item_id", true)!.split(",").map((x) => x.trim()).filter(Boolean);
  const { room } = await access(env, a, "edit");
  const snap = await room.read();
  if (ids.length > 1 || snap.expenses.some((e) => e.id === ids[0])) return toolRemoveExpenses(env, { ...a, expense_ids: ids });
  if (cardsOf(snap.meta).some((c) => c.id === ids[0])) return toolRemoveCard(env, { ...a, card_id: ids[0] });
  return mutate(env, a, { type: "remove", id: ids[0] }, "Removed the item");
}

async function toolRemoveExpenses(env: Env, a: Args): Promise<string> {
  const ids = a.expense_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some((x) => typeof x !== "string" || !x)) throw new ToolError('"expense_ids" must be 1 to 100 expense ids.');
  const { room } = await access(env, a, "edit");
  const unique = [...new Set(ids as string[])];
  const r = await room.mutate({ type: "removeExpenses", ids: unique });
  if (!r.ok) throw new ToolError(r.error);
  return `Removed ${unique.length} expense${unique.length > 1 ? "s" : ""}.`;
}

async function toolRemoveCard(env: Env, a: Args): Promise<string> {
  return mutate(env, a, { type: "removeCard", id: str(a, "card_id", true)! }, "Removed the prepaid card");
}

async function toolUpdateTrip(env: Env, a: Args): Promise<string> {
  return mutate(
    env,
    a,
    { type: "meta", patch: { title: str(a, "title"), destination: str(a, "destination"), startDate: str(a, "start_date"), endDate: str(a, "end_date") } },
    "Updated the trip details",
  );
}

type ToolHandler = (env: Env, a: Args) => Promise<string>;

// A Map rather than an object literal, so names like "constructor" never hit a prototype property.
const TOOL_HANDLERS = new Map<string, ToolHandler>([
  ["get_trip", toolGetTrip],
  ["search_places", toolSearchPlaces],
  ["add_place", toolAddPlace],
  ["add_note", toolAddNote],
  ["add_items", toolAddItems],
  ["pin_missing", toolPinMissing],
  ["add_reservations", toolAddReservations],
  ["add_expenses", toolAddExpenses],
  ["update_item", toolUpdateItem],
  ["move_item", toolMoveItem],
  ["remove_item", toolRemoveItem],
  ["remove_expenses", toolRemoveExpenses],
  ["remove_prepaid_card", toolRemoveCard],
  ["update_trip", toolUpdateTrip],
]);

async function callTool(env: Env, name: string, a: Args): Promise<string> {
  const handler = TOOL_HANDLERS.get(name);
  if (!handler) throw new ToolError(`Unknown tool "${name}".`);
  return handler(env, a);
}

interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

async function handleRpc(env: Env, msg: RpcRequest): Promise<object | null> {
  const reply = (result: object) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined) return null; // notification (e.g. notifications/initialized)

  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Args;
      try {
        return reply({ content: [{ type: "text", text: await callTool(env, name, args) }] });
      } catch (e) {
        if (e instanceof ToolError) return reply({ content: [{ type: "text", text: e.message }], isError: true });
        console.error(e);
        return reply({ content: [{ type: "text", text: "Server error while running the tool." }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Authorization",
};

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  // Stateless server: no server-initiated stream
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST", ...CORS } });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: CORS });
  }
  const batch = Array.isArray(body);
  const msgs = (batch ? body : [body]) as RpcRequest[];
  const out = (await Promise.all(msgs.map((m) => handleRpc(env, m)))).filter(Boolean);
  if (out.length === 0) return new Response(null, { status: 202, headers: CORS });
  return json(batch ? out : out[0], { headers: CORS });
}
