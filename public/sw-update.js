/* Runs inside the service worker. A copy of the app from before it could update itself never notices a new version:
   once one takes over, every open page is asked if it handles updates, and one that doesn't answer is reloaded. */
let replacing = false;
self.addEventListener("install", () => {
  replacing = !!self.registration.active;
});
const answers = (client) =>
  new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve(true);
    client.postMessage({ type: "atlas-new-version" }, [ch.port2]);
    setTimeout(() => resolve(false), 1500);
  });
self.addEventListener("activate", (event) => {
  if (!replacing) return;
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const pages = await self.clients.matchAll({ type: "window" });
      await Promise.all(
        pages.map(async (page) => {
          // Not waited for: the reload itself waits for this event to finish
          if (!(await answers(page))) page.navigate(page.url).catch(() => undefined);
        }),
      );
    })(),
  );
});
