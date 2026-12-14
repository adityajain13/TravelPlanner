// Which continent a country is in (lowercase ISO codes). Transcontinental countries go where most people
// would put them: Russia and Turkey in Europe, Egypt in Africa, Mexico and the Caribbean in North America.
const BY_CONTINENT: Record<string, string> = {
  Africa:
    "dz ao bj bw bf bi cv cm cf td km cg cd ci dj eg gq er sz et ga gm gh gn gw ke ls lr ly mg mw ml mr mu yt ma mz na ne ng re rw sh st sn sc sl so za ss sd tz tg tn ug eh zm zw",
  Antarctica: "aq bv gs hm tf",
  Asia:
    "af am az bh bd bt bn kh cn cy ge hk in id ir iq il jo jp kz kw kg la lb mo my mv mn mm np kp om pk ps ph qa sa sg kr lk sy tw tj th tl tm ae uz vn ye io cc cx",
  Europe:
    "ax al ad at by be ba bg hr cz dk ee fo fi fr de gi gr gg va hu is ie im it je xk lv li lt lu mt md mc me nl mk no pl pt ro ru sm rs sk si es sj se ch tr ua gb",
  "North America":
    "ai ag aw bs bb bz bm bq vg ca ky cr cu cw dm do sv gl gd gp gt ht hn jm mq mx ms ni pa pr bl kn lc mf pm vc sx tt tc us vi um",
  Oceania: "as au ck fj pf gu ki mh fm nr nc nz nu nf mp pw pg pn ws sb tk to tv vu wf",
  "South America": "ar bo br cl co ec fk gf gy py pe sr uy ve",
};

const CONTINENT: Record<string, string> = Object.fromEntries(
  Object.entries(BY_CONTINENT).flatMap(([name, codes]) => codes.split(" ").map((cc) => [cc, name])),
);

/** Continent name for a country code, or undefined when unknown. */
export const continentOf = (cc?: string) => (cc ? CONTINENT[cc.toLowerCase()] : undefined);
