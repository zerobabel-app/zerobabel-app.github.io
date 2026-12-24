// Trabajador de la app instalable. El servidor lo sirve en la raíz (…/sw.js) con la versión puesta, para que cada
// despliegue estrene caché. Siempre se pide primero a la red (el texto es en directo y la página cambia con cada
// versión); la copia guardada solo se usa sin conexión, para que la app abra y muestre «Reconectando…».
const VERSION = "0.9.1-8bdda57c37";
const CACHE = `traductor-${VERSION}`;
const BASICOS = ["./", "web/oyente.css", "web/fuentes.css", "web/tema.js", "web/oyente.js", "web/lejos.js", "web/i18n.js", "web/icono.svg",
  "web/icono-192.png", "web/icono-512.png", "web/cristal/desplazamiento.png", "web/cristal/brillo.png",
  "web/fuentes/literata-normal-latin.woff2", "web/fuentes/inter-normal-latin.woff2", "manifest.webmanifest"];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASICOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(caches.keys()
    .then((claves) => Promise.all(claves.filter((k) => k.startsWith("traductor-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (ev) => {
  const peticion = ev.request;
  if (peticion.method !== "GET") return;
  const url = new URL(peticion.url);
  if (url.origin !== location.origin) return;
  const base = new URL("./", self.registration.scope).pathname;
  const relativa = url.pathname.startsWith(base) ? url.pathname.slice(base.length) : null;
  // Solo la página del visitante y sus archivos; la API, el directo, el panel y el emisor van siempre a la red.
  const esPagina = peticion.mode === "navigate" && relativa === "";
  if (!esPagina && !BASICOS.includes(relativa)) return;
  ev.respondWith(fetch(peticion).then((resp) => {
    if (resp.ok) {
      const copia = resp.clone();
      caches.open(CACHE).then((c) => c.put(esPagina ? "./" : peticion, copia)).catch(() => {});
    }
    return resp;
  }).catch(() => caches.match(esPagina ? "./" : peticion).then((r) => r || Response.error())));
});
