// "Places you've been" lists places worth having been to: sights, nature, neighbourhoods, things you did. Not shops,
// restaurants, hotels or stops along the way. Decided from the map's type for the place when it says something
// useful, else from its name; when neither gives it away, it stays.

const any = (...ws: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${ws.join("|")})(?![\\p{L}\\p{N}])`, "iu");

/** Types (Google's wording, or OpenStreetMap tag values) that are errands, meals, beds or transport. */
const DROP_TYPE = any(
  // Shops. A bare OSM value like "clothes" or "books" is a shop's tag
  "\\p{L}*shops?", "\\p{L}*stores?", "shopping \\p{L}+", "mall", "supermarket", "convenience", "boutique", "outlet", "retail\\p{L}*", "wholesaler", "dealer", "department store",
  "clothes", "clothing", "shoes", "books", "electronics", "toys", "gift", "variety", "cosmetics", "chemist", "jewelry", "watches", "games", "video games", "anime", "music", "sports", "outdoor", "bag", "beauty", "hairdresser", "hair care", "beauty salon", "stationery", "kiosk", "optician", "computer", "mobile phone", "second hand", "antiques?", "building", "alcohol", "tea", "tobacco", "florist", "furniture", "hardware", "car", "bicycle", "greengrocer", "seafood", "butcher", "vending machine",
  // Food and drink
  "\\p{L}*restaurants?", "cafes?", "cafés?", "coffee", "bar", "pub", "bistro", "diner", "bakery", "pastry", "confectionery", "deli", "fast food", "food", "food court", "food court.*", "ice cream", "izakaya", "steak house", "steakhouse", "brewery", "brewpub", "winery", "tea house", "nightclub", "night club", "biergarten", "meal takeaway", "caterer", "juice bar",
  // Beds
  "\\p{L}*hotel", "hostel", "motel", "inn", "ryokan", "guest house", "bed and breakfast", "lodging", "resort", "resort hotel", "apartments?", "chalet", "villa.*", "campground", "vacation rental", "holiday home", "house", "residential", "home",
  // Getting around, errands
  "station", "train station", "subway station", "metro station", "bus stop", "bus station", "bus terminal", "transit \\p{L}+", "stop", "halt", "platform", "airport", "international airport", "aerodrome", "terminal", "ferry terminal", "taxi", "parking", "parking lot", "gas station", "fuel", "charging station", "car rental", "rest stop", "toilets?", "public bathroom", "bank", "atm", "bureau de change", "currency exchange.*", "pharmacy", "drugstore", "hospital", "clinic", "doctor", "dentist", "police", "post office", "laundry", "laundromat", "gym", "fitness centre", "office", "company", "corporate office", "travel agency", "storage", "luggage locker", "embassy", "consulate",
  // Bookings turned into stops
  "flight", "train", "bus", "car", "stay", "dining",
);

const KEEP_TYPE = any(
  "\\p{L}*temple", "\\p{L}*shrine", "museum", "castle", "palace", "ruins", "monument", "memorial", "landmark", "historical \\p{L}+", "historic\\p{L}*", "archaeological site", "attraction", "tourist attraction", "viewpoint", "scenic \\p{L}+", "observation deck", "tower", "bridge", "church", "cathedral", "mosque", "synagogue", "place of worship", "gallery", "art gallery", "artwork", "art \\p{L}+", "sculpture", "fort", "statue", "theme park", "amusement park", "water park", "zoo", "aquarium", "garden", "botanical garden", "park", "national park", "state park", "nature reserve", "protected area", "mountain", "volcano", "peak", "waterfall", "lake", "beach", "island", "river", "hot spring", "geyser", "glacier", "cave", "cave entrance", "forest", "wood", "hiking area", "trail", "stadium", "arena", "theat(?:re|er)", "concert hall", "opera house", "planetarium", "cultural \\p{L}+", "plaza", "square", "neighbou?rhood", "quarter", "suburb", "public bath", "spa", "marketplace", "market",
);

const DROP_NAME = any(
  "restaurants?", "caf[eé]s?", "coffee", "bar", "pub", "bistro", "diner", "bakery", "ramen", "sushi", "izakaya", "udon", "soba", "tempura", "yakitori", "yakiniku", "tonkatsu", "okonomiyaki", "takoyaki", "gyoza", "curry", "steak", "burgers?", "pizza", "pizzeria", "trattoria", "ristorante", "kitchen", "grill", "bbq", "eatery", "brewery", "food court", "gelato", "ice cream", "creamery", "donuts?", "matcha", "tea house", "patisserie", "boulangerie",
  "shop", "store", "mall", "outlets?", "supermarket", "mart", "boutique", "pharmacy", "drugstore", "bookstore", "books",
  "hotel", "hostel", "inn", "ryokan", "guest ?house", "airbnb", "apartments?", "capsule", "residence", "check[- ]?in", "check[- ]?out", "home",
  "station", "airport", "bus stop", "bus terminal", "terminal \\p{N}", "car rental", "rent[- ]?a[- ]?car", "parking", "gas station",
  // Chains
  "7[- ]?eleven", "seven[- ]eleven", "lawson", "family ?mart", "ministop", "daily yamazaki", "circle k", "newdays", "don quijote", "donki", "mega don quijote", "uniqlo", "muji", "daiso", "loft", "tokyu hands", "hands", "yodobashi", "bic ?camera", "yamada denki", "labi", "sofmap", "mandarake", "animate", "surugaya", "book ?off", "hard ?off", "parco", "lumine", "isetan", "takashimaya", "daimaru", "mitsukoshi", "aeon", "pok[eé]mon cent(?:er|re)", "nintendo (?:tokyo|osaka|kyoto|store)", "jump shop", "matsumoto kiyoshi", "matsukiyo", "sugi", "welcia", "costco", "walmart", "target", "ikea", "h&m", "zara",
  "mcdonald'?s", "burger king", "kfc", "mos burger", "starbucks", "tim hortons", "doutor", "tully'?s", "komeda", "blue bottle", "ichiran", "ippudo", "afuri", "sukiya", "yoshinoya", "matsuya", "coco ?ichi(?:banya)?", "saizeriya", "sushiro", "kura", "b[oó]nus", "kr[oó]nan", "hagkaup", "ol[ií]s", "orkan",
);

/** Japanese names: "…branch", restaurant, ramen, sushi, izakaya, café, coffee, hotel, inn, station, airport, convenience store */
const DROP_JA = /[店駅]$|食堂|ラーメン|らーめん|寿司|鮨|居酒屋|酒場|焼肉|焼鳥|うどん|そば処|カフェ|珈琲|コーヒー|レストラン|ホテル|旅館|空港|コンビニ|薬局|百貨店/u;

/** "36 Elm Dr W": somebody's address, not a sight. */
const STREET_ADDRESS = /^\d+\s.*\b(?:street|st|drive|dr|road|rd|avenue|ave|boulevard|blvd|crescent|cres|court|crt|lane|ln|terrace|trail)\b\.?(?:\s[nsew]{1,2})?$/i;

/** Somebody's home, going by its address or type. */
export const isHome = (name: string, type?: string) => STREET_ADDRESS.test(name.trim()) || /^(?:house|home|residential|apartments?|residence)$/i.test(type ?? "");

export interface PlaceLike {
  name: string;
  /** Google's type ("ramen restaurant") or the map's category ("convenience"). */
  type?: string;
  /** Google gives it a price level: that's somewhere to eat or drink. */
  priced?: boolean;
  /** What you sorted it under yourself on the ideas board: beats any guess. */
  group?: string;
}

/** Worth listing as a place you've been: not a shop, a meal, a bed or a stop on the way. */
export function isSight(p: PlaceLike): boolean {
  if (p.group === "food" || p.group === "shopping") return false;
  if (p.group === "sights" || p.group === "nature" || p.group === "experiences") return true;
  if (p.type) {
    if (DROP_TYPE.test(p.type)) return false;
    if (KEEP_TYPE.test(p.type)) return true;
  }
  return !p.priced && !STREET_ADDRESS.test(p.name.trim()) && !DROP_NAME.test(p.name) && !DROP_JA.test(p.name);
}

/** The same for a Google search suggestion, which carries a list of types ("museum", "tourist_attraction", "store"). */
export function isGoogleSight(name: string, types: string[] = []): boolean {
  const said = types.map((t) => t.replace(/_/g, " ")).filter((t) => t !== "point of interest" && t !== "establishment");
  // A museum with a café is still a museum. "Tourist attraction" alone proves little: famous restaurants have it too
  if (said.some((t) => t !== "tourist attraction" && KEEP_TYPE.test(t) && !DROP_TYPE.test(t))) return true;
  if (said.some((t) => DROP_TYPE.test(t))) return false;
  return said.includes("tourist attraction") || isSight({ name });
}
