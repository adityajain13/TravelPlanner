const words = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * How well a result answers what was typed. 5: that's its name. 4: its name starts that way. 3: every word is in
 * its name or whereabouts ("paris texas"). Below 1: only some of the words ("Empire" for "empire state building").
 */
export function nameMatch(q: string, name: string, where = ""): number {
  const typed = words(q);
  const own = words(name);
  if (!typed.length) return 0;
  if (typed.join(" ") === own.join(" ")) return 5;
  if (own.join(" ").startsWith(typed.join(" "))) return 4;
  const all = [...own, ...words(where)];
  // The last word may still be half typed
  const hits = typed.filter((w, i) => all.some((x) => x === w || (i === typed.length - 1 && x.startsWith(w)))).length;
  return hits === typed.length ? 3 : hits / typed.length;
}
