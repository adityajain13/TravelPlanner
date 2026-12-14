// The trips page's greeting: a hello in the local language of where you are (or where a live trip is),
// picked by the time of day. "{name}" becomes ", Aditya" when there's a name, or nothing.

export interface Greeting {
  text: string;
  /** English meaning, shown after the phrase when the phrase isn't English. */
  meaning?: string;
}

type Part = "morning" | "afternoon" | "evening" | "night";
type Line = [template: string, meaning?: string];
type Table = Record<Part, Line>;

/** Morning 5–11, afternoon 12–16, evening 17–21, night 22–4. */
export function dayPart(hour: number): Part {
  if (hour >= 5 && hour <= 11) return "morning";
  if (hour >= 12 && hour <= 16) return "afternoon";
  if (hour >= 17 && hour <= 21) return "evening";
  return "night";
}

const same = (line: Line): Table => ({ morning: line, afternoon: line, evening: line, night: line });

const GREETINGS: Record<string, Table> = {
  jp: {
    morning: ["Ohayō{name}", "good morning"],
    afternoon: ["Konnichiwa{name}", "hello"],
    evening: ["Konbanwa{name}", "good evening"],
    night: ["Konbanwa{name}", "good evening"],
  },
  kr: same(["Annyeonghaseyo{name}", "hello"]),
  cn: same(["Nǐ hǎo{name}", "hello"]),
  tw: same(["Nǐ hǎo{name}", "hello"]),
  hk: same(["Nǐ hǎo{name}", "hello"]),
  sg: same(["Nǐ hǎo{name}", "hello"]),
  fr: {
    morning: ["Bonjour{name}", "hello"],
    afternoon: ["Bonjour{name}", "hello"],
    evening: ["Bonsoir{name}", "good evening"],
    night: ["Bonsoir{name}", "good evening"],
  },
  be: {
    morning: ["Bonjour{name}", "hello"],
    afternoon: ["Bonjour{name}", "hello"],
    evening: ["Bonsoir{name}", "good evening"],
    night: ["Bonsoir{name}", "good evening"],
  },
  it: {
    morning: ["Buongiorno{name}", "good morning"],
    afternoon: ["Buongiorno{name}", "good day"],
    evening: ["Buonasera{name}", "good evening"],
    night: ["Buonasera{name}", "good evening"],
  },
  de: {
    morning: ["Guten Morgen{name}", "good morning"],
    afternoon: ["Guten Tag{name}", "good day"],
    evening: ["Guten Abend{name}", "good evening"],
    night: ["Guten Abend{name}", "good evening"],
  },
  at: {
    morning: ["Guten Morgen{name}", "good morning"],
    afternoon: ["Guten Tag{name}", "good day"],
    evening: ["Guten Abend{name}", "good evening"],
    night: ["Guten Abend{name}", "good evening"],
  },
  ch: same(["Grüezi{name}", "hello"]),
  pt: {
    morning: ["Bom dia{name}", "good morning"],
    afternoon: ["Boa tarde{name}", "good afternoon"],
    evening: ["Boa noite{name}", "good evening"],
    night: ["Boa noite{name}", "good night"],
  },
  br: {
    morning: ["Bom dia{name}", "good morning"],
    afternoon: ["Boa tarde{name}", "good afternoon"],
    evening: ["Boa noite{name}", "good evening"],
    night: ["Boa noite{name}", "good night"],
  },
  nl: {
    morning: ["Goedemorgen{name}", "good morning"],
    afternoon: ["Goedemiddag{name}", "good afternoon"],
    evening: ["Goedenavond{name}", "good evening"],
    night: ["Goedenavond{name}", "good evening"],
  },
  th: same(["Sawasdee{name}", "hello"]),
  vn: same(["Xin chào{name}", "hello"]),
  in: same(["Namaste{name}", "hello"]),
  gr: {
    morning: ["Kaliméra{name}", "good morning"],
    afternoon: ["Kaliméra{name}", "good afternoon"],
    evening: ["Kalispéra{name}", "good evening"],
    night: ["Kalispéra{name}", "good evening"],
  },
  tr: {
    morning: ["Günaydın{name}", "good morning"],
    afternoon: ["İyi günler{name}", "good afternoon"],
    evening: ["İyi akşamlar{name}", "good evening"],
    night: ["İyi akşamlar{name}", "good evening"],
  },
  ie: same(["Dia duit{name}", "hello"]),
  es: {
    morning: ["Buenos días{name}", "good morning"],
    afternoon: ["Buenas tardes{name}", "good afternoon"],
    evening: ["Buenas noches{name}", "good evening"],
    night: ["Buenas noches{name}", "good night"],
  },
  mx: {
    morning: ["Buenos días{name}", "good morning"],
    afternoon: ["Buenas tardes{name}", "good afternoon"],
    evening: ["Buenas noches{name}", "good evening"],
    night: ["Buenas noches{name}", "good night"],
  },
  ar: {
    morning: ["Buenos días{name}", "good morning"],
    afternoon: ["Buenas tardes{name}", "good afternoon"],
    evening: ["Buenas noches{name}", "good evening"],
    night: ["Buenas noches{name}", "good night"],
  },
  co: {
    morning: ["Buenos días{name}", "good morning"],
    afternoon: ["Buenas tardes{name}", "good afternoon"],
    evening: ["Buenas noches{name}", "good evening"],
    night: ["Buenas noches{name}", "good night"],
  },
  cl: {
    morning: ["Buenos días{name}", "good morning"],
    afternoon: ["Buenas tardes{name}", "good afternoon"],
    evening: ["Buenas noches{name}", "good evening"],
    night: ["Buenas noches{name}", "good night"],
  },
  pe: {
    morning: ["Buenos días{name}", "good morning"],
    afternoon: ["Buenas tardes{name}", "good afternoon"],
    evening: ["Buenas noches{name}", "good evening"],
    night: ["Buenas noches{name}", "good night"],
  },
  // English with a bit of local flavour (no meaning shown)
  au: { morning: ["G'day{name}"], afternoon: ["G'day{name}"], evening: ["G'day{name}"], night: ["Up late{name}?"] },
  nz: { morning: ["G'day{name}"], afternoon: ["G'day{name}"], evening: ["G'day{name}"], night: ["Up late{name}?"] },
  us: { morning: ["Howdy{name}"], afternoon: ["Howdy{name}"], evening: ["Howdy{name}"], night: ["Up late{name}?"] },
  gb: { morning: ["Morning{name}"], afternoon: ["Hiya{name}"], evening: ["Evening{name}"], night: ["Up late{name}?"] },
};

const ENGLISH_DEFAULT: Table = {
  morning: ["Good morning{name}"],
  afternoon: ["Good afternoon{name}"],
  evening: ["Good evening{name}"],
  night: ["Up late{name}?"],
};

/** Country (lowercase ISO) from the device's time zone; undefined when it isn't one we know. */
export function countryFromTimeZone(tz: string | undefined): string | undefined {
  if (!tz) return undefined;
  if (tz.startsWith("Australia/")) return "au";
  switch (tz) {
    case "America/Toronto":
    case "America/Vancouver":
    case "America/Edmonton":
    case "America/Winnipeg":
    case "America/Halifax":
    case "America/Regina":
    case "America/St_Johns":
      return "ca";
    case "America/New_York":
    case "America/Chicago":
    case "America/Denver":
    case "America/Los_Angeles":
    case "America/Phoenix":
    case "America/Anchorage":
    case "Pacific/Honolulu":
      return "us";
    case "Europe/London":
      return "gb";
    case "Europe/Dublin":
      return "ie";
    case "Pacific/Auckland":
      return "nz";
    case "Asia/Tokyo":
      return "jp";
    case "Asia/Seoul":
      return "kr";
    case "Europe/Paris":
      return "fr";
    case "Europe/Berlin":
      return "de";
    case "Europe/Rome":
      return "it";
    case "Europe/Madrid":
      return "es";
    default:
      return undefined;
  }
}

/** The greeting for a country (lowercase ISO, or undefined), an hour of the day (0–23) and an optional first name. */
export function greeting(cc: string | undefined, hour: number, name?: string): Greeting {
  const table = (cc && GREETINGS[cc.toLowerCase()]) || ENGLISH_DEFAULT;
  const part = dayPart(hour);
  const [template, meaning] = table[part] ?? table.morning;
  const text = template.replace("{name}", name ? `, ${name}` : "");
  return meaning ? { text, meaning } : { text };
}

/** Goodbyes by country, [day, night]; the meaning is shown when it isn't English. */
const FAREWELLS: Record<string, [[string, string?], [string, string?]?]> = {
  jp: [["Sayōnara", "goodbye"], ["Oyasumi", "good night"]],
  kr: [["Annyeonghi gaseyo", "goodbye"]],
  cn: [["Zàijiàn", "goodbye"]],
  tw: [["Zàijiàn", "goodbye"]],
  hk: [["Zàijiàn", "goodbye"]],
  sg: [["Zàijiàn", "goodbye"]],
  fr: [["Au revoir", "goodbye"], ["Bonne nuit", "good night"]],
  be: [["Au revoir", "goodbye"], ["Bonne nuit", "good night"]],
  es: [["Adiós", "goodbye"], ["Buenas noches", "good night"]],
  mx: [["Adiós", "goodbye"], ["Buenas noches", "good night"]],
  ar: [["Chau", "bye"], ["Buenas noches", "good night"]],
  co: [["Adiós", "goodbye"], ["Buenas noches", "good night"]],
  cl: [["Chao", "bye"], ["Buenas noches", "good night"]],
  pe: [["Adiós", "goodbye"], ["Buenas noches", "good night"]],
  it: [["Arrivederci", "goodbye"], ["Buonanotte", "good night"]],
  de: [["Tschüss", "bye"], ["Gute Nacht", "good night"]],
  at: [["Servus", "bye"], ["Gute Nacht", "good night"]],
  ch: [["Uf Wiederluege", "goodbye"]],
  pt: [["Adeus", "goodbye"], ["Boa noite", "good night"]],
  br: [["Tchau", "bye"], ["Boa noite", "good night"]],
  nl: [["Doei", "bye"], ["Welterusten", "sleep well"]],
  th: [["Laa gòn", "goodbye"]],
  vn: [["Tạm biệt", "goodbye"]],
  in: [["Phir milenge", "see you again"]],
  gr: [["Antío", "goodbye"], ["Kaliníchta", "good night"]],
  tr: [["Hoşça kal", "goodbye"], ["İyi geceler", "good night"]],
  ie: [["Slán", "goodbye"]],
  au: [["Catch ya later"]],
  nz: [["Catch ya later"]],
  us: [["See ya"]],
  gb: [["Cheerio"]],
};

/** What the sign-in page says after you sign out: a goodbye for the same place the greeting uses. */
export function farewell(cc: string | undefined, hour: number): Greeting {
  const row = cc ? FAREWELLS[cc.toLowerCase()] : undefined;
  const night = dayPart(hour) === "night";
  const [text, meaning] = (row && (night && row[1] ? row[1] : row[0])) ?? (night ? ["Good night"] : ["Bye for now"]);
  return meaning ? { text, meaning } : { text };
}
