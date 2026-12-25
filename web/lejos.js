// «Abrir por internet», del lado del móvil. En la página fija (la del QR) busca dónde está hoy el ordenador de esa
// instalación y comprueba que es él; en la página normal (la que sirve el propio ordenador) no hace nada.
// El formato y las claves son los de servidor/aviso.py: si cambia algo aquí, hay que cambiarlo allí.
//
// Ojo: en la página fija entran visitantes de TODAS las instalaciones. Nada de lo que llega de un ordenador es de
// fiar para los demás: se pinta como texto, y lo que se guarda en el móvil va separado por código (ver `clave`).

const NTFY = "https://ntfy.sh";
const NOSTR = ["wss://nos.lol", "wss://relay.primal.net", "wss://relay.snort.social"];
const DESTINO = /^https:\/\/([a-z0-9]+(?:-[a-z0-9]+){1,8}\.trycloudflare\.com)\/([A-Za-z0-9_-]{22})$/;
const DIRECCION = /^([A-Za-z0-9_-]{22})(?:\.([spm])\.([A-Za-z0-9_-]{1,32}))?$/;
const MAX_AVISOS = 400, MAX_TEXTO = 2048, MAX_TABLON = 1_000_000;

const bytes = (texto) => new TextEncoder().encode(texto);
export const aB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function deB64(texto) {
  if (!/^[A-Za-z0-9_-]*$/.test(texto)) throw new Error("no es base64");
  return Uint8Array.from(atob(texto.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
function juntar(...trozos) {
  const todo = new Uint8Array(trozos.reduce((n, t) => n + t.length, 0));
  let i = 0;
  for (const t of trozos) { todo.set(t, i); i += t.length; }
  return todo;
}

// Lo que va tras la almohadilla: el código y, si acaso, una sala, el código corto de una sala privada o el del micrófono.
export function leerDireccion(texto) {
  const m = DIRECCION.exec(texto || "");
  if (!m || aB64(deB64(m[1])) !== m[1]) return null;
  return { codigo: m[1], sala: m[2] === "s" ? m[3] : "", privada: m[2] === "p" ? m[3] : "",
    ...(m[2] === "m" ? { microfono: m[3] } : {}) };
}

// ---------------------------------------------------------------- Claves que salen del código
const P = 2n ** 256n - 2n ** 32n - 977n;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const mod = (a, m = P) => ((a % m) + m) % m;
function inverso(a) {
  let [r0, r1, s0, s1] = [P, mod(a), 0n, 1n];
  while (r1) { const q = r0 / r1; [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1]; }
  return mod(s0);
}
function suma(a, b) {
  if (!a || !b) return a || b;
  if (a[0] === b[0] && mod(a[1] + b[1]) === 0n) return null;
  const m = a[0] === b[0] ? mod(3n * a[0] * a[0] * inverso(2n * a[1])) : mod((b[1] - a[1]) * inverso(b[0] - a[0]));
  const x = mod(m * m - a[0] - b[0]);
  return [x, mod(m * (a[0] - x) - a[1])];
}
function nostrPublica(k) {
  let total = null;
  let punto = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n,
    0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n];
  for (; k; k >>= 1n) { if (k & 1n) total = suma(total, punto); punto = suma(punto, punto); }
  return total[0].toString(16).padStart(64, "0");
}

const SAL = bytes("zerobabel-1");
export async function derivar(codigo) {
  const base = await crypto.subtle.importKey("raw", deB64(codigo), "HKDF", false, ["deriveBits"]);
  const saca = async (para, cuanto) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: SAL, info: bytes(para) }, base, cuanto * 8));
  return {
    codigo,
    tema: `zb${hex(await saca("tema", 16))}`,
    clave: await crypto.subtle.importKey("raw", await saca("clave", 32), "AES-GCM", false, ["decrypt"]),
    hola: await crypto.subtle.importKey("raw", await saca("hola", 32), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]),
    nostr: nostrPublica(mod(BigInt(`0x${hex(await saca("nostr", 32))}`), N - 1n) + 1n),
  };
}

// Abre un aviso. Solo vale si estaba cifrado para este código Y firmado por la llave de la que sale el código: quien
// tiene el QR puede leer los avisos, pero no hacer uno que nos mande a otro sitio.
export async function abrirAviso(d, texto) {
  try {
    if (typeof texto !== "string" || texto.length > MAX_TEXTO || !texto.startsWith("1.")) return null;
    const crudo = deB64(texto.slice(2));
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: crudo.slice(0, 12), additionalData: SAL }, d.clave, crudo.slice(12));
    const { p, d: datos, s } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(claro));
    const publica = deB64(p), firma = deB64(s);
    const huella = await crypto.subtle.digest("SHA-256", juntar(bytes("zerobabel-id-1"), publica));
    if (aB64(huella.slice(0, 16)) !== d.codigo || firma.length !== 64) return null;
    const llave = await crypto.subtle.importKey("raw", publica, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, llave, firma, bytes(`zerobabel-aviso-1\n${datos}`))) return null;
    const { t, u, n } = JSON.parse(datos);
    if (!Number.isSafeInteger(t) || typeof u !== "string" || (u !== "" && !DESTINO.test(u))) return null;
    return { t, u, n: /^[0-9a-f]{64}$/.test(n) ? n : "" };
  } catch { return null; }
}

// ¿Contesta ahí el ordenador bueno? Le mandamos un número al azar y miramos la respuesta.
async function contesta(d, destino) {
  const [, ordenador, ficha] = DESTINO.exec(destino) || [];
  if (!ordenador) return false;
  const reto = aB64(crypto.getRandomValues(new Uint8Array(16)));
  try {
    const r = await fetch(`${destino}/api/hola?n=${reto}`, { signal: AbortSignal.timeout(7000), credentials: "omit", cache: "no-store" });
    if (!r.ok) return false;
    return await crypto.subtle.verify("HMAC", d.hola, deB64((await r.json()).r), bytes(`${ordenador}\n${ficha}\n${reto}`));
  } catch { return false; }
}

// ---------------------------------------------------------------- En la página fija
export const activo = typeof document !== "undefined" && !!document.querySelector('meta[name="zerobabel-pagina"]');
const ULTIMA = "zb_ultima", MEMORIA = "zb_aviso";
const lee = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const pon = (k, v) => { try { localStorage.setItem(k, v); } catch { /* modo privado */ } };

// Al abrirla desde el icono de la pantalla de inicio no hay almohadilla: vale la última que se usó.
// En la del micrófono (microfono.html) no: su código no se queda en el móvil, solo en esta pestaña por si se recarga.
export const esMicrofono = activo && !!document.querySelector('meta[name="zerobabel-microfono"]');
// La del panel (panel.html) tampoco se mezcla con las del público: ni usa la última ni se apunta como tal.
export const esPanel = activo && !!document.querySelector('meta[name="zerobabel-panel"]');
const direccion = !activo ? null : leerDireccion(location.hash.slice(1)) || (esPanel ? null : leerDireccion(esMicrofono ? pestana() : lee(ULTIMA)));
function pestana(valor) {
  try { if (valor) sessionStorage.setItem("zb_microfono", valor); return sessionStorage.getItem("zb_microfono"); } catch { return null; }
}
export const microfono = (direccion && direccion.microfono) || "";
if (esMicrofono && location.hash.length > 1) {
  if (microfono) pestana(location.hash.slice(1));
  history.replaceState(null, "", location.pathname + location.search);      // que no quede a la vista ni en el historial
}
export const sala = direccion ? direccion.sala : "";
export const privada = direccion ? direccion.privada : "";
export const codigo = direccion ? direccion.codigo : "";
// Para volver a esta misma instalación (y no a la última que se abrió en otra pestaña). El código corto de una sala
// privada solo está hasta que se cambia por su pase: no debe quedar en el historial ni irse al copiar la dirección.
let almohadilla = direccion ? `#${codigo}${sala ? `.s.${sala}` : privada ? `.p.${privada}` : ""}` : "";
export const enlace = () => (privada && almohadilla.includes(".p.") ? `#${codigo}` : almohadilla);
export function yaTienePase(suSala) {
  const nueva = `#${codigo}.s.${suSala}`;
  if (!leerDireccion(nueva.slice(1))) return;
  almohadilla = nueva;
  history.replaceState(null, "", location.pathname + location.search + nueva);
  pon(ULTIMA, nueva.slice(1));
}

// Lo que cada instalación guarda en el móvil no lo puede ver ni recibir otra: pases de salas privadas, nombre, leídos.
const DE_CADA_UNA = new Set(["trad_pases", "trad_nombre", "trad_mensajes_cerrados", "trad_anuncios_leidos", "trad_bocadillo_resumen"]);
export const clave = (k) => (activo && DE_CADA_UNA.has(k) ? `${k}@${codigo}` : k);

let d = null, base = "", mejor = null, buscando = null, alCambiar = null, propia = "";
const abiertos = new Set();                  // conexiones con los repetidores
const probados = new Map();                 // dirección → cuándo falló

async function llega(texto) {
  const a = await abrirAviso(d, texto);
  if (!a || (mejor && a.t <= mejor.t)) return;
  mejor = a;
  pon(`${MEMORIA}@${codigo}`, texto);
  if (a.n && a.n !== propia) { propia = a.n; for (const w of abiertos) pedirA(w); }
  if (alCambiar) alCambiar();
}
async function mirarNtfy() {
  try {
    const r = await fetch(`${NTFY}/${d.tema}/json?poll=1&since=all`, { signal: AbortSignal.timeout(8000), credentials: "omit" });
    const lector = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let texto = "", leido = 0;                  // vienen del más viejo al más nuevo: nos quedamos con el final
    while (leido < 16 * MAX_TABLON) {
      const { done, value } = await lector.read();
      if (done) break;
      leido += value.length;
      texto = (texto + value).slice(-MAX_TABLON);
    }
    lector.cancel().catch(() => {});
    for (const linea of texto.split("\n").slice(-MAX_AVISOS)) {
      let m;
      try { m = JSON.parse(linea); } catch { continue; }
      if (m && m.event === "message") await llega(m.message);
    }
  } catch { /* están los demás */ }
}
// Los repetidores avisan solos cuando cambia: la conexión se queda abierta y no hace falta ir preguntando.
function pedirA(w) {
  const tema = { kinds: [30078], "#d": [d.tema] };
  w.send(JSON.stringify(["REQ", "z",
    { ...tema, authors: [d.nostr], limit: 2 },                               // aquí no escribe quien no tenga el código
    ...(propia ? [{ ...tema, authors: [propia], limit: 2 }] : []),           // aquí, solo la propia instalación
    { ...tema, limit: 50 }]));                                               // para la primera vez, que aún no se sabe
}
function escuchar(url) {
  let espera = 5000;
  const abrir = () => {
    let w, recibidos = 0;
    try { w = new WebSocket(url); } catch { return; }
    w.onopen = () => { abiertos.add(w); pedirA(w); };
    w.onmessage = (ev) => {
      if (typeof ev.data !== "string" || ev.data.length > 4 * MAX_TEXTO || (recibidos += 1) > MAX_AVISOS) { w.close(); return; }
      try { const m = JSON.parse(ev.data); if (m[0] === "EVENT") llega(m[2].content); else if (m[0] === "EOSE") espera = 5000; } catch { /* otra cosa */ }
    };
    w.onclose = () => {
      abiertos.delete(w);
      espera = Math.min(60000, espera * 2);
      setTimeout(abrir, espera * (0.7 + Math.random() * 0.6));               // que no vuelvan todos los móviles a la vez
    };
  };
  abrir();
}

async function preparar() {
  if (d) return;
  d = await derivar(codigo);
  const guardado = lee(`${MEMORIA}@${codigo}`);
  if (guardado) await llega(guardado);
  for (const url of NOSTR) escuchar(url);
  mirarNtfy();
  const otra = () => { setTimeout(() => { if (!base) mirarNtfy(); otra(); }, 90000 + Math.random() * 60000); };
  otra();
}

// Deja `base` lista (dirección comprobada). Si `dudar`, la que había puede no valer: se comprueba otra vez.
// Si no hay nadie, espera: cuando el ordenador se abra, llegará el aviso. `esperando` se llama una vez si va para largo.
export function asegurar(dudar = false, esperando = null) {
  if (base && !dudar) return Promise.resolve();
  if (!codigo) { if (esperando) esperando(); return new Promise(() => {}); }
  const aviso = esperando && setTimeout(esperando, 4000);
  if (!buscando) {
    buscando = (async () => {
      await preparar();
      if (base && await contesta(d, base)) return;
      base = "";
      for (;;) {
        const a = mejor;
        if (a && a.u && !(Date.now() - (probados.get(a.u) || 0) < 8000)) {
          if (await contesta(d, a.u)) {
            base = a.u;
            if (!esMicrofono && !esPanel) pon(ULTIMA, almohadilla.slice(1));      // solo si existe: un enlace inventado no la cambia
            return;
          }
          probados.set(a.u, Date.now());
        }
        if (a === mejor) await new Promise((r) => { alCambiar = r; setTimeout(r, 8000 + Math.random() * 4000); });
      }
    })().finally(() => { buscando = null; });
  }
  return buscando.finally(() => clearTimeout(aviso));
}

// Las rutas de datos van al ordenador de la sala; las de la página (web/…), a donde está la página.
export function ruta(relativa) {
  if (!activo || !/^(api|ws)\//.test(relativa)) return null;
  if (!base) throw new Error("aún no se sabe dónde está");
  return new URL(`${base}/${relativa}`);
}

// El panel no se pinta aquí: se abre en el propio servidor, que cambia esta ficha por una cookie (servidor/puerta.py).
export const puertaDelPanel = () => (esPanel && base ? `${base}/entrar` : null);

// Las páginas prohíben al navegador ejecutar nada que venga como texto; lo único que se carga así es su trabajador.
export function trabajador() {
  const permiso = window.trustedTypes ? trustedTypes.createPolicy("zerobabel", { createScriptURL: () => "sw.js" }) : null;
  return permiso ? permiso.createScriptURL("") : "sw.js";
}

if (activo) {
  // Escanear otro QR con la página abierta solo cambia la almohadilla: hay que empezar de cero.
  window.addEventListener("hashchange", () => { if (leerDireccion(location.hash.slice(1))) location.reload(); });
  if (window.top !== window.self) document.documentElement.hidden = true;     // nadie nos mete dentro de otra web
}
