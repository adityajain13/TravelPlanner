// The trips page's greeting and the sign-out goodbye: a hello in the local language of where you are
// (or where a live trip is), picked by the time of day. "{name}" becomes ", Aditya" when there's a name.
// Countries map to a language; anywhere not listed gets plain English.

export interface Greeting {
  text: string;
  /** English meaning, shown after the phrase when the phrase isn't English. */
  meaning?: string;
}

type Part = "morning" | "afternoon" | "evening" | "night";
type Line = [template: string, meaning?: string];

/** Morning 5–11, afternoon 12–16, evening 17–21, night 22–4. */
export function dayPart(hour: number): Part {
  if (hour >= 5 && hour <= 11) return "morning";
  if (hour >= 12 && hour <= 16) return "afternoon";
  if (hour >= 17 && hour <= 21) return "evening";
  return "night";
}

interface Lang {
  /** Hello by part of the day; missing parts fall back: night → evening → afternoon → morning. */
  hi: Partial<Record<Part, Line>> & { morning: Line };
  /** Goodbye: by day, and at night when it differs. */
  bye: Line;
  byeNight?: Line;
}

const M = (s: string) => s + "{name}";
const all = (t: string, meaning?: string): Lang["hi"] => ({ morning: [M(t), meaning] });
const tod = (morning: string, afternoon: string, evening: string, meanings: [string, string, string] = ["good morning", "good afternoon", "good evening"]): Lang["hi"] => ({
  morning: [M(morning), meanings[0]],
  afternoon: [M(afternoon), meanings[1]],
  evening: [M(evening), meanings[2]],
});

const LANGS: Record<string, Lang> = {
  // English, plain and with local flavour (no meaning shown)
  en: { hi: { morning: ["Good morning{name}"], afternoon: ["Good afternoon{name}"], evening: ["Good evening{name}"], night: ["Up late{name}?"] }, bye: ["Bye for now"], byeNight: ["Good night"] },
  "en-au": { hi: { morning: ["G'day{name}"], night: ["Up late{name}?"] }, bye: ["Catch ya later"] },
  "en-us": { hi: { morning: ["Howdy{name}"], night: ["Up late{name}?"] }, bye: ["See ya"] },
  "en-gb": { hi: { morning: ["Morning{name}"], afternoon: ["Hiya{name}"], evening: ["Evening{name}"], night: ["Up late{name}?"] }, bye: ["Cheerio"] },
  "en-za": { hi: { morning: ["Howzit{name}"], night: ["Up late{name}?"] }, bye: ["Cheers"] },
  "en-jm": { hi: { morning: ["Wah gwaan{name}"], night: ["Up late{name}?"] }, bye: ["Walk good"] },

  // East and Southeast Asia
  ja: { hi: { morning: ["Ohayō{name}", "good morning"], afternoon: ["Konnichiwa{name}", "hello"], evening: ["Konbanwa{name}", "good evening"] }, bye: ["Sayōnara", "goodbye"], byeNight: ["Oyasumi", "good night"] },
  ko: { hi: all("Annyeonghaseyo", "hello"), bye: ["Annyeonghi gaseyo", "goodbye"], byeNight: ["Jal jayo", "sleep well"] },
  zh: { hi: { morning: ["Zǎoshang hǎo{name}", "good morning"], afternoon: ["Nǐ hǎo{name}", "hello"], evening: ["Wǎnshang hǎo{name}", "good evening"] }, bye: ["Zàijiàn", "goodbye"], byeNight: ["Wǎn'ān", "good night"] },
  yue: { hi: { morning: ["Jóusàn{name}", "good morning"], afternoon: ["Néih hóu{name}", "hello"] }, bye: ["Joigin", "goodbye"], byeNight: ["Jóu tàu", "good night"] },
  mn: { hi: all("Sain baina uu", "hello"), bye: ["Bayartai", "goodbye"] },
  th: { hi: all("Sawasdee", "hello"), bye: ["Laa gòn", "goodbye"], byeNight: ["Ratri sawat", "good night"] },
  vi: { hi: all("Xin chào", "hello"), bye: ["Tạm biệt", "goodbye"], byeNight: ["Chúc ngủ ngon", "good night"] },
  km: { hi: all("Suostei", "hello"), bye: ["Lea suhn hao-y", "goodbye"] },
  lo: { hi: all("Sabaidee", "hello"), bye: ["Sok dee", "good luck"] },
  my: { hi: all("Mingalaba", "hello"), bye: ["Thwa ba ohn mae", "I'll be going"] },
  id: { hi: tod("Selamat pagi", "Selamat siang", "Selamat malam"), bye: ["Sampai jumpa", "see you"], byeNight: ["Selamat tidur", "good night"] },
  ms: { hi: tod("Selamat pagi", "Selamat petang", "Selamat malam"), bye: ["Jumpa lagi", "see you again"], byeNight: ["Selamat malam", "good night"] },
  tl: { hi: tod("Magandang umaga", "Magandang hapon", "Magandang gabi"), bye: ["Paalam", "goodbye"], byeNight: ["Magandang gabi", "good night"] },

  // South Asia
  hi: { hi: all("Namaste", "hello"), bye: ["Phir milenge", "see you again"], byeNight: ["Shubh ratri", "good night"] },
  ne: { hi: all("Namaste", "hello"), bye: ["Pheri bhetaula", "see you again"] },
  si: { hi: all("Ayubowan", "may you live long"), bye: ["Gihin ennam", "I'll go and come back"] },
  ur: { hi: all("Salaam", "hello"), bye: ["Phir milenge", "see you again"], byeNight: ["Shab bakhair", "good night"] },
  bn: { hi: { morning: ["Shubho shokal{name}", "good morning"], afternoon: ["Shubho dupur{name}", "good afternoon"], evening: ["Shubho shondha{name}", "good evening"] }, bye: ["Abar dekha hobe", "see you again"], byeNight: ["Shubho ratri", "good night"] },

  // Middle East, Caucasus, Central Asia
  ar: { hi: { morning: ["Sabah al-khair{name}", "good morning"], afternoon: ["Marhaba{name}", "hello"], evening: ["Masa' al-khair{name}", "good evening"] }, bye: ["Ma'a as-salama", "goodbye"], byeNight: ["Tusbih 'ala khair", "good night"] },
  he: { hi: { morning: ["Boker tov{name}", "good morning"], afternoon: ["Shalom{name}", "hello"], evening: ["Erev tov{name}", "good evening"] }, bye: ["Lehitraot", "see you"], byeNight: ["Laila tov", "good night"] },
  fa: { hi: { morning: ["Sobh bekheir{name}", "good morning"], afternoon: ["Salaam{name}", "hello"] }, bye: ["Khodâhâfez", "goodbye"], byeNight: ["Shab bekheir", "good night"] },
  tr: { hi: tod("Günaydın", "İyi günler", "İyi akşamlar", ["good morning", "good day", "good evening"]), bye: ["Hoşça kal", "goodbye"], byeNight: ["İyi geceler", "good night"] },
  ka: { hi: all("Gamarjoba", "hello"), bye: ["Nakhvamdis", "goodbye"], byeNight: ["Dzili nebisa", "good night"] },
  hy: { hi: all("Barev", "hello"), bye: ["Ts'tesutyun", "goodbye"], byeNight: ["Bari gisher", "good night"] },
  kk: { hi: all("Sälemetsiz be", "hello"), bye: ["Sau bolyñyz", "goodbye"] },
  uz: { hi: all("Salom", "hello"), bye: ["Xayr", "goodbye"] },

  // Europe
  fr: { hi: { morning: ["Bonjour{name}", "hello"], evening: ["Bonsoir{name}", "good evening"] }, bye: ["Au revoir", "goodbye"], byeNight: ["Bonne nuit", "good night"] },
  es: { hi: { ...tod("Buenos días", "Buenas tardes", "Buenas noches"), night: ["Buenas noches{name}", "good night"] }, bye: ["Adiós", "goodbye"], byeNight: ["Buenas noches", "good night"] },
  "es-ar": { hi: { ...tod("Buen día", "Buenas tardes", "Buenas noches"), night: ["Buenas noches{name}", "good night"] }, bye: ["Chau", "bye"], byeNight: ["Buenas noches", "good night"] },
  pt: { hi: { ...tod("Bom dia", "Boa tarde", "Boa noite"), night: ["Boa noite{name}", "good night"] }, bye: ["Adeus", "goodbye"], byeNight: ["Boa noite", "good night"] },
  "pt-br": { hi: { ...tod("Bom dia", "Boa tarde", "Boa noite"), night: ["Boa noite{name}", "good night"] }, bye: ["Tchau", "bye"], byeNight: ["Boa noite", "good night"] },
  it: { hi: { morning: ["Buongiorno{name}", "good morning"], afternoon: ["Buongiorno{name}", "good day"], evening: ["Buonasera{name}", "good evening"] }, bye: ["Arrivederci", "goodbye"], byeNight: ["Buonanotte", "good night"] },
  de: { hi: tod("Guten Morgen", "Guten Tag", "Guten Abend", ["good morning", "good day", "good evening"]), bye: ["Tschüss", "bye"], byeNight: ["Gute Nacht", "good night"] },
  "de-at": { hi: tod("Guten Morgen", "Servus", "Guten Abend", ["good morning", "hello", "good evening"]), bye: ["Servus", "bye"], byeNight: ["Gute Nacht", "good night"] },
  "de-ch": { hi: all("Grüezi", "hello"), bye: ["Uf Wiederluege", "goodbye"], byeNight: ["Guet Nacht", "good night"] },
  lb: { hi: all("Moien", "hello"), bye: ["Äddi", "bye"] },
  nl: { hi: tod("Goedemorgen", "Goedemiddag", "Goedenavond"), bye: ["Doei", "bye"], byeNight: ["Welterusten", "sleep well"] },
  ga: { hi: all("Dia duit", "hello"), bye: ["Slán", "goodbye"], byeNight: ["Oíche mhaith", "good night"] },
  is: { hi: { morning: ["Góðan daginn{name}", "good day"], evening: ["Gott kvöld{name}", "good evening"] }, bye: ["Bless", "bye"], byeNight: ["Góða nótt", "good night"] },
  sv: { hi: { morning: ["God morgon{name}", "good morning"], afternoon: ["Hej{name}", "hello"], evening: ["God kväll{name}", "good evening"] }, bye: ["Hej då", "bye"], byeNight: ["God natt", "good night"] },
  no: { hi: { morning: ["God morgen{name}", "good morning"], afternoon: ["Hei{name}", "hello"], evening: ["God kveld{name}", "good evening"] }, bye: ["Ha det", "bye"], byeNight: ["God natt", "good night"] },
  da: { hi: { morning: ["Godmorgen{name}", "good morning"], afternoon: ["Hej{name}", "hello"], evening: ["Godaften{name}", "good evening"] }, bye: ["Farvel", "goodbye"], byeNight: ["Godnat", "good night"] },
  fi: { hi: { morning: ["Hyvää huomenta{name}", "good morning"], afternoon: ["Hei{name}", "hello"], evening: ["Hyvää iltaa{name}", "good evening"] }, bye: ["Näkemiin", "goodbye"], byeNight: ["Hyvää yötä", "good night"] },
  et: { hi: tod("Tere hommikust", "Tere päevast", "Tere õhtust"), bye: ["Head aega", "goodbye"], byeNight: ["Head ööd", "good night"] },
  lv: { hi: tod("Labrīt", "Labdien", "Labvakar"), bye: ["Uz redzēšanos", "goodbye"], byeNight: ["Ar labu nakti", "good night"] },
  lt: { hi: tod("Labas rytas", "Laba diena", "Labas vakaras"), bye: ["Viso gero", "goodbye"], byeNight: ["Labanakt", "good night"] },
  pl: { hi: { morning: ["Dzień dobry{name}", "good day"], evening: ["Dobry wieczór{name}", "good evening"] }, bye: ["Do widzenia", "goodbye"], byeNight: ["Dobranoc", "good night"] },
  cs: { hi: tod("Dobré ráno", "Dobrý den", "Dobrý večer"), bye: ["Na shledanou", "goodbye"], byeNight: ["Dobrou noc", "good night"] },
  sk: { hi: tod("Dobré ráno", "Dobrý deň", "Dobrý večer"), bye: ["Dovidenia", "goodbye"], byeNight: ["Dobrú noc", "good night"] },
  hu: { hi: tod("Jó reggelt", "Jó napot", "Jó estét"), bye: ["Viszlát", "bye"], byeNight: ["Jó éjszakát", "good night"] },
  ro: { hi: tod("Bună dimineața", "Bună ziua", "Bună seara"), bye: ["La revedere", "goodbye"], byeNight: ["Noapte bună", "good night"] },
  bg: { hi: tod("Dobro utro", "Dobar den", "Dobar vecher"), bye: ["Dovizhdane", "goodbye"], byeNight: ["Leka nosht", "good night"] },
  hr: { hi: tod("Dobro jutro", "Dobar dan", "Dobra večer"), bye: ["Doviđenja", "goodbye"], byeNight: ["Laku noć", "good night"] },
  sr: { hi: tod("Dobro jutro", "Dobar dan", "Dobro veče"), bye: ["Doviđenja", "goodbye"], byeNight: ["Laku noć", "good night"] },
  sl: { hi: tod("Dobro jutro", "Dober dan", "Dober večer"), bye: ["Nasvidenje", "goodbye"], byeNight: ["Lahko noč", "good night"] },
  sq: { hi: tod("Mirëmëngjes", "Mirëdita", "Mirëmbrëma"), bye: ["Mirupafshim", "goodbye"], byeNight: ["Natën e mirë", "good night"] },
  mk: { hi: tod("Dobro utro", "Dobar den", "Dobra večer"), bye: ["Prijatno", "goodbye"], byeNight: ["Dobra nok", "good night"] },
  el: { hi: { morning: ["Kaliméra{name}", "good morning"], afternoon: ["Yia sou{name}", "hello"], evening: ["Kalispéra{name}", "good evening"] }, bye: ["Antío", "goodbye"], byeNight: ["Kaliníchta", "good night"] },
  mt: { hi: { morning: ["Bonġu{name}", "good morning"], evening: ["Bonswa{name}", "good evening"] }, bye: ["Saħħa", "bye"], byeNight: ["Il-lejl it-tajjeb", "good night"] },
  ru: { hi: tod("Dobroye utro", "Dobryy den'", "Dobryy vecher"), bye: ["Do svidaniya", "goodbye"], byeNight: ["Spokoynoy nochi", "good night"] },
  uk: { hi: tod("Dobryi ranok", "Dobryi den'", "Dobryi vechir"), bye: ["Do pobachennia", "goodbye"], byeNight: ["Na dobranich", "good night"] },

  // Africa
  sw: { hi: all("Jambo", "hello"), bye: ["Kwaheri", "goodbye"], byeNight: ["Usiku mwema", "good night"] },
  am: { hi: all("Selam", "hello"), bye: ["Ciao", "bye"] },
  yo: { hi: { morning: ["Ẹ kú àárọ̀{name}", "good morning"], afternoon: ["Ẹ kú ọ̀sán{name}", "good afternoon"], evening: ["Ẹ kú alẹ́{name}", "good evening"] }, bye: ["Ó dàbọ̀", "goodbye"] },
  mg: { hi: all("Manao ahoana", "hello"), bye: ["Veloma", "goodbye"] },

  // Pacific
  mi: { hi: all("Kia ora", "hello"), bye: ["Ka kite anō", "see you again"] },
  fj: { hi: all("Bula", "hello"), bye: ["Moce", "goodbye"] },
  haw: { hi: all("Aloha", "hello"), bye: ["A hui hou", "until we meet again"] },
};

/** Country (lowercase ISO) → language key in LANGS. Not listed (Canada included): plain English. */
const COUNTRY_LANG: Record<string, string> = {
  us: "en-us", gb: "en-gb", au: "en-au", nz: "mi", za: "en-za", jm: "en-jm", ie: "ga",
  jp: "ja", kr: "ko", kp: "ko", cn: "zh", tw: "zh", sg: "zh", hk: "yue", mo: "yue", mn: "mn",
  th: "th", vn: "vi", kh: "km", la: "lo", mm: "my", id: "id", my: "ms", bn: "ms", ph: "tl",
  in: "hi", np: "ne", lk: "si", pk: "ur", bd: "bn",
  ae: "ar", sa: "ar", qa: "ar", kw: "ar", bh: "ar", om: "ar", ye: "ar", jo: "ar", lb: "ar", sy: "ar", iq: "ar",
  eg: "ar", ly: "ar", tn: "ar", dz: "ar", ma: "ar", sd: "ar",
  il: "he", ir: "fa", af: "fa", tr: "tr", cy: "el", ge: "ka", am: "hy", kz: "kk", uz: "uz",
  fr: "fr", be: "fr", mc: "fr", sn: "fr", ci: "fr", ml: "fr", ht: "fr", cm: "fr", pf: "fr", nc: "fr",
  es: "es", mx: "es", co: "es", cl: "es", pe: "es", ve: "es", ec: "es", bo: "es", py: "es", cr: "es",
  pa: "es", gt: "es", hn: "es", sv: "es", ni: "es", cu: "es", do: "es", pr: "es", ar: "es-ar", uy: "es-ar",
  pt: "pt", ao: "pt", mz: "pt", cv: "pt", br: "pt-br",
  it: "it", sm: "it", va: "it", de: "de", li: "de", at: "de-at", ch: "de-ch", lu: "lb",
  nl: "nl", sr: "nl", is: "is", se: "sv", no: "no", dk: "da", fi: "fi", ee: "et", lv: "lv", lt: "lt",
  pl: "pl", cz: "cs", sk: "sk", hu: "hu", ro: "ro", md: "ro", bg: "bg", hr: "hr", ba: "hr", rs: "sr", me: "sr",
  si: "sl", al: "sq", xk: "sq", mk: "mk", gr: "el", mt: "mt", ru: "ru", by: "ru", ua: "uk",
  ke: "sw", tz: "sw", ug: "sw", et: "am", ng: "yo", mg: "mg", fj: "fj",
};

/** Regions inside a country with their own hello, by time zone (Hawaii says aloha). */
const ZONE_LANG: Record<string, string> = { "Pacific/Honolulu": "haw" };

function lineFor(lang: Lang, part: Part): Line {
  const h = lang.hi;
  if (part === "night") return h.night ?? h.evening ?? h.afternoon ?? h.morning;
  if (part === "evening") return h.evening ?? h.afternoon ?? h.morning;
  if (part === "afternoon") return h.afternoon ?? h.morning;
  return h.morning;
}

const langOf = (cc: string | undefined, zone?: string): Lang =>
  LANGS[(zone && ZONE_LANG[zone]) || (cc && COUNTRY_LANG[cc.toLowerCase()]) || "en"] ?? LANGS.en;

const toGreeting = ([text, meaning]: Line): Greeting => (meaning ? { text, meaning } : { text });

/** The greeting for a country (lowercase ISO, or undefined), an hour of the day (0–23), an optional first name and time zone. */
export function greeting(cc: string | undefined, hour: number, name?: string, zone?: string): Greeting {
  const [template, meaning] = lineFor(langOf(cc, zone), dayPart(hour));
  return toGreeting([template.replace("{name}", name ? `, ${name}` : ""), meaning]);
}

/** What the sign-in page says after you sign out: a goodbye for the same place the greeting uses. */
export function farewell(cc: string | undefined, hour: number, zone?: string): Greeting {
  const lang = langOf(cc, zone);
  return toGreeting(dayPart(hour) === "night" && lang.byeNight ? lang.byeNight : lang.bye);
}

/** Time zone → country (lowercase ISO). Most countries have one main zone; the big ones are also matched by prefix. */
const ZONES: Record<string, string> = {
  "America/Toronto": "ca", "America/Vancouver": "ca", "America/Edmonton": "ca", "America/Winnipeg": "ca", "America/Halifax": "ca",
  "America/Regina": "ca", "America/St_Johns": "ca", "America/Moncton": "ca", "America/Whitehorse": "ca", "America/Montreal": "ca",
  "America/New_York": "us", "America/Chicago": "us", "America/Denver": "us", "America/Los_Angeles": "us", "America/Phoenix": "us",
  "America/Anchorage": "us", "America/Detroit": "us", "America/Boise": "us", "Pacific/Honolulu": "us",
  "America/Mexico_City": "mx", "America/Cancun": "mx", "America/Tijuana": "mx", "America/Monterrey": "mx", "America/Merida": "mx",
  "America/Bogota": "co", "America/Lima": "pe", "America/Santiago": "cl", "America/Caracas": "ve", "America/Guayaquil": "ec",
  "America/La_Paz": "bo", "America/Asuncion": "py", "America/Montevideo": "uy", "America/Costa_Rica": "cr", "America/Panama": "pa",
  "America/Guatemala": "gt", "America/Tegucigalpa": "hn", "America/El_Salvador": "sv", "America/Managua": "ni", "America/Havana": "cu",
  "America/Santo_Domingo": "do", "America/Puerto_Rico": "pr", "America/Jamaica": "jm", "America/Port-au-Prince": "ht",
  "America/Sao_Paulo": "br", "America/Manaus": "br", "America/Fortaleza": "br", "America/Recife": "br", "America/Bahia": "br",
  "America/Paramaribo": "sr",
  "Europe/London": "gb", "Europe/Dublin": "ie", "Europe/Lisbon": "pt", "Atlantic/Madeira": "pt", "Atlantic/Azores": "pt",
  "Europe/Madrid": "es", "Atlantic/Canary": "es", "Europe/Paris": "fr", "Europe/Brussels": "be", "Europe/Luxembourg": "lu",
  "Europe/Monaco": "mc", "Europe/Amsterdam": "nl", "Europe/Berlin": "de", "Europe/Zurich": "ch", "Europe/Vienna": "at",
  "Europe/Vaduz": "li", "Europe/Rome": "it", "Europe/San_Marino": "sm", "Europe/Vatican": "va", "Europe/Malta": "mt",
  "Europe/Copenhagen": "dk", "Europe/Stockholm": "se", "Europe/Oslo": "no", "Europe/Helsinki": "fi", "Atlantic/Reykjavik": "is",
  "Europe/Tallinn": "ee", "Europe/Riga": "lv", "Europe/Vilnius": "lt", "Europe/Warsaw": "pl", "Europe/Prague": "cz",
  "Europe/Bratislava": "sk", "Europe/Budapest": "hu", "Europe/Bucharest": "ro", "Europe/Chisinau": "md", "Europe/Sofia": "bg",
  "Europe/Zagreb": "hr", "Europe/Ljubljana": "si", "Europe/Sarajevo": "ba", "Europe/Belgrade": "rs", "Europe/Podgorica": "me",
  "Europe/Skopje": "mk", "Europe/Tirane": "al", "Europe/Athens": "gr", "Asia/Nicosia": "cy", "Europe/Istanbul": "tr",
  "Europe/Kyiv": "ua", "Europe/Kiev": "ua", "Europe/Minsk": "by", "Europe/Moscow": "ru",
  "Asia/Tokyo": "jp", "Asia/Seoul": "kr", "Asia/Pyongyang": "kp", "Asia/Shanghai": "cn", "Asia/Urumqi": "cn", "Asia/Hong_Kong": "hk",
  "Asia/Macau": "mo", "Asia/Taipei": "tw", "Asia/Ulaanbaatar": "mn", "Asia/Bangkok": "th", "Asia/Ho_Chi_Minh": "vn", "Asia/Saigon": "vn",
  "Asia/Phnom_Penh": "kh", "Asia/Vientiane": "la", "Asia/Yangon": "mm", "Asia/Rangoon": "mm", "Asia/Singapore": "sg",
  "Asia/Kuala_Lumpur": "my", "Asia/Brunei": "bn", "Asia/Jakarta": "id", "Asia/Makassar": "id", "Asia/Jayapura": "id",
  "Asia/Manila": "ph", "Asia/Kolkata": "in", "Asia/Calcutta": "in", "Asia/Kathmandu": "np", "Asia/Colombo": "lk",
  "Asia/Karachi": "pk", "Asia/Dhaka": "bd", "Asia/Kabul": "af", "Asia/Tehran": "ir", "Asia/Dubai": "ae", "Asia/Riyadh": "sa",
  "Asia/Qatar": "qa", "Asia/Kuwait": "kw", "Asia/Bahrain": "bh", "Asia/Muscat": "om", "Asia/Aden": "ye", "Asia/Amman": "jo",
  "Asia/Beirut": "lb", "Asia/Damascus": "sy", "Asia/Baghdad": "iq", "Asia/Jerusalem": "il", "Asia/Tel_Aviv": "il",
  "Asia/Tbilisi": "ge", "Asia/Yerevan": "am", "Asia/Almaty": "kz", "Asia/Tashkent": "uz",
  "Africa/Cairo": "eg", "Africa/Tripoli": "ly", "Africa/Tunis": "tn", "Africa/Algiers": "dz", "Africa/Casablanca": "ma",
  "Africa/Khartoum": "sd", "Africa/Dakar": "sn", "Africa/Abidjan": "ci", "Africa/Bamako": "ml", "Africa/Lagos": "ng",
  "Africa/Douala": "cm", "Africa/Nairobi": "ke", "Africa/Dar_es_Salaam": "tz", "Africa/Kampala": "ug",
  "Africa/Addis_Ababa": "et", "Africa/Luanda": "ao", "Africa/Maputo": "mz", "Africa/Johannesburg": "za", "Indian/Antananarivo": "mg",
  "Atlantic/Cape_Verde": "cv",
  "Pacific/Auckland": "nz", "Pacific/Fiji": "fj", "Pacific/Tahiti": "pf", "Pacific/Noumea": "nc",
};

/** Country (lowercase ISO) from the device's time zone; undefined when it isn't one we know. */
export function countryFromTimeZone(tz: string | undefined): string | undefined {
  if (!tz) return undefined;
  if (ZONES[tz]) return ZONES[tz];
  if (tz.startsWith("Australia/")) return "au";
  if (tz.startsWith("America/Argentina/") || tz === "America/Buenos_Aires") return "ar";
  if (tz.startsWith("America/Indiana/") || tz.startsWith("America/Kentucky/") || tz.startsWith("America/North_Dakota/")) return "us";
  if (tz.startsWith("Canada/")) return "ca";
  if (tz.startsWith("US/")) return "us";
  return undefined;
}
