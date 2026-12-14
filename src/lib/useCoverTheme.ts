import { useEffect } from "react";
import type * as Y from "yjs";
import { AUTO, updateMeta, type TripMeta } from "./trips";
import { readHue } from "./coverHue";

/**
 * Reads the colour of a trip's cover photo once per cover and saves it on the trip (-1 when the photo has
 * no usable colour, so it isn't read again). The trips page inks the trip's passport stamp with it.
 * The app's accent stays green everywhere.
 */
export function useCoverTheme(doc: Y.Doc | null | undefined, meta: TripMeta | undefined, readOnly: boolean) {
  const coverUrl = meta?.cover?.url;
  const coverSrc = meta?.cover?.thumb || meta?.cover?.url;
  const saved = meta?.coverHue && coverUrl && meta.coverHue.url === coverUrl ? meta.coverHue.h : undefined;

  // (a) Read the colour once per cover photo, and save it to the trip (background write, not in history)
  const needsRead = !!doc && !!coverUrl && !readOnly && saved === undefined;
  useEffect(() => {
    if (!needsRead || !doc || !coverUrl || !coverSrc) return;
    void readHue(coverSrc).then((hue) => updateMeta(doc, { coverHue: { url: coverUrl, h: hue ?? -1 } }, AUTO));
  }, [needsRead, doc, coverUrl, coverSrc]);
}
