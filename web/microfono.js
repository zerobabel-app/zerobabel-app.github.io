// El móvil que hace de micrófono de una sala: se abre con el «QR del micrófono» del panel y manda el sonido.
// Vale igual en la página fija de «Abrir por internet» (el ordenador se busca con lejos.js) que servida por él mismo.
import * as lejos from "./lejos.js";
import { idiomaInterfaz, instalarInterfaz } from "./interfaz.js";

const $ = (id) => document.getElementById(id);
const hoja = document.querySelector("main");
const GUARDADO = "zb_microfono";
const MAX_PENDIENTES = 300;                  // 30 s de sonido si se corta la conexión
const SIN_VOZ = 80;                          // 8 s sin oír nada: se avisa
const ruta = (relativa) => lejos.ruta(relativa) || new URL(relativa, document.baseURI);

let codigo = lejos.microfono;
if (!lejos.activo) {                         // servida por el propio ordenador: tras la almohadilla va solo el código
  codigo = location.hash.slice(1);
  try {
    if (codigo) sessionStorage.setItem(GUARDADO, codigo); else codigo = sessionStorage.getItem(GUARDADO) || "";
  } catch { /* sin almacenamiento */ }
  if (location.hash) history.replaceState(null, "", location.pathname);
  window.addEventListener("hashchange", () => location.reload());
}

let ctx = null, nodo = null, flujo = null, ws = null;
let emitiendo = false, lista = false, pausada = false, reintento = 0, temporizador = null;
let pendientes = [], silencios = 0, inicio = 0, bloqueo = null;

// ---------------------------------------------------------------- Lo que se ve
const DETALLE = {
  listo: "Pulsa el botón y deja el móvil cerca de quien habla.",
  vivo: "Deja la pantalla encendida y esta página abierta.",
  pausa: "No se traduce ni se guarda nada.",
  mal: "El sonido se guarda unos segundos y se reintenta solo.",
};
const NOMBRE = { listo: "Empezar", vivo: "Pausa", pausa: "Seguir" };       // qué hace el botón grande en cada estado
function pintar(estado, texto, detalle = DETALLE[estado] || "", ojo = false) {
  hoja.dataset.estado = estado;
  if ($("estado").textContent !== texto) $("estado").textContent = texto;
  if ($("detalle").textContent !== detalle) $("detalle").textContent = detalle;
  $("detalle").classList.toggle("ojo", ojo);
  const nombre = NOMBRE[estado];
  $("mando").disabled = !nombre;
  $("mando").setAttribute("aria-label", nombre || texto);
  $("dibujo").setAttribute("href", estado === "vivo" ? "#i-pause" : "#i-microphone");
  $("terminar").hidden = !emitiendo;
  $("reloj").hidden = !emitiendo;
  $("oido").hidden = !emitiendo || !$("oido").textContent;
}
function pintarDirecto() {
  if (pausada) pintar("pausa", "En pausa");
  else if (silencios > SIN_VOZ) pintar("vivo", "En directo", "No se oye a nadie. Acerca el móvil a quien habla.", true);
  else pintar("vivo", "En directo");
}
setInterval(() => {
  if (!emitiendo) return;
  const s = Math.floor((Date.now() - inicio) / 1000);
  $("reloj").textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}, 500);

function noVale() {
  try { sessionStorage.removeItem(GUARDADO); } catch { /* da igual */ }
  $("ver-qr").hidden = true;
  pintar("mal", "Este QR ya no vale", "Pide uno nuevo a quien lleva el panel.");
}

// ---------------------------------------------------------------- Sonido
function oir({ data: { pcm, pico } }) {
  $("onda").style.setProperty("--voz", String(1 + Math.min(1, Math.sqrt(pico) * 1.1) * 0.3));
  if (!emitiendo) return;
  silencios = pico < 0.01 ? silencios + 1 : 0;
  if (lista && (silencios === 0 || silencios === SIN_VOZ + 1)) pintarDirecto();
  if (ws && ws.readyState === WebSocket.OPEN && lista && ws.bufferedAmount < 1_000_000) {
    while (pendientes.length) ws.send(pendientes.shift());
    ws.send(pcm);
  } else {
    pendientes.push(pcm);
    if (pendientes.length > MAX_PENDIENTES) pendientes.shift();
  }
}
async function contexto(frecuencia) {
  const c = new AudioContext(frecuencia ? { sampleRate: frecuencia } : {});
  try {
    await c.audioWorklet.addModule(new URL("web/captura-worklet.js", document.baseURI));
    return { c, origen: c.createMediaStreamSource(flujo) };
  } catch (error) { c.close().catch(() => {}); throw error; }
}
async function abrirSonido() {
  flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  let partes;
  // Algún navegador no deja trabajar a 16 kHz: se usa su frecuencia y la captura la convierte.
  try { partes = await contexto(16000); } catch { partes = await contexto(0); }
  ctx = partes.c;
  nodo = new AudioWorkletNode(ctx, "captura", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  nodo.port.onmessage = oir;
  const mudo = ctx.createGain();
  mudo.gain.value = 0;                                 // se conecta a la salida, en silencio, para que procese
  partes.origen.connect(nodo);
  nodo.connect(mudo);
  mudo.connect(ctx.destination);
  // Una llamada u otra app pueden quitarle el micrófono: se dice, en vez de seguir «en directo» sin sonido.
  flujo.getAudioTracks()[0].addEventListener("ended", quitado);
  ctx.addEventListener("statechange", () => { if (emitiendo && ctx && ctx.state !== "running") volverAOir(); });
  if (ctx.state !== "running") await ctx.resume();
}
async function volverAOir() {
  if (document.visibilityState !== "visible") return;          // al volver a la página se intenta otra vez
  try { await Promise.race([ctx.resume(), new Promise((_, no) => { setTimeout(no, 1500); })]); } catch { quitado(); }
}
function quitado() {
  if (emitiendo) parar("El móvil ha cerrado el micrófono", "Quizá por una llamada u otra aplicación. Pulsa el botón para seguir.");
}
async function soltarSonido() {
  if (nodo) nodo.port.onmessage = null;
  if (flujo) for (const pista of flujo.getTracks()) pista.stop();
  const c = ctx;
  ctx = nodo = flujo = null;
  if (c) await c.close().catch(() => {});
}
async function pantallaEncendida() {
  try { bloqueo = await navigator.wakeLock.request("screen"); } catch { bloqueo = null; }
}

// ---------------------------------------------------------------- Conexión
async function conectar() {
  clearTimeout(temporizador);
  lista = false;
  const esta = reintento;
  if (lejos.activo) await lejos.asegurar(reintento > 0);        // puede que el ordenador esté ahora en otra dirección
  if (!emitiendo || esta !== reintento) return;
  const u = ruta("ws/microfono");
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  const w = ws = new WebSocket(u);
  w.addEventListener("open", () => w.send(JSON.stringify({ t: "hola", codigo })));
  w.addEventListener("message", (ev) => {
    if (ws !== w || typeof ev.data !== "string") return;
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    manejar(m);
  });
  w.addEventListener("close", () => {
    if (ws !== w || !emitiendo) return;
    lista = false;
    reintento += 1;
    pintar("mal", "Sin conexión, reintentando…");
    temporizador = setTimeout(conectar, Math.min(8000, 700 * 2 ** Math.min(reintento, 4)));
  });
}
function manejar(m) {
  if (m.t === "listo") { lista = true; reintento = 0; pausada = !!m.pausada; pintarDirecto(); }
  else if (m.t === "pausa") { pausada = !!m.activa; pintarDirecto(); }
  else if (m.t === "seg" || m.t === "prov") {
    if (m.texto) $("oido").textContent = m.texto;
    if (lista) $("oido").hidden = !$("oido").textContent;
  } else if (m.t === "fin") parar("La traducción ha terminado", DETALLE.listo);
  else if (m.t === "sustituido") parar("Ahora hay otro micrófono en esta sala", "Este se ha parado. Pulsa el botón para volver a ponerlo.");
  else if (m.t === "quitado") { parar(); noVale(); }
  else if (m.t === "error") { parar(m.motivo === "permiso" ? "" : "No se pudo empezar", m.motivo); if (m.motivo === "permiso") noVale(); }
}

// ---------------------------------------------------------------- Empezar, pausar, terminar
async function empezar() {
  $("mando").disabled = true;
  try { await abrirSonido(); } catch (error) {
    await soltarSonido();
    const negado = error && (error.name === "NotAllowedError" || error.name === "SecurityError");
    pintar("listo", negado ? "Falta el permiso del micrófono" : "No se pudo abrir el micrófono",
      negado ? "Permítelo en el navegador y vuelve a pulsar el botón." : "Cierra otras aplicaciones que lo usen y vuelve a pulsar el botón.", true);
    return;
  }
  emitiendo = true; pausada = false; reintento = 0; pendientes = []; silencios = 0; inicio = Date.now();
  $("oido").textContent = "";
  pintar("conectando", "Conectando…");
  pantallaEncendida();
  conectar();
}
function parar(texto = "", detalle = "") {
  emitiendo = lista = false;
  clearTimeout(temporizador);
  const w = ws;
  ws = null;
  if (w) w.close();
  pendientes = [];
  soltarSonido();
  if (bloqueo) { bloqueo.release().catch(() => {}); bloqueo = null; }
  $("hoja-fin").close();
  if (texto) pintar("listo", texto, detalle);
}
$("mando").addEventListener("click", () => {
  if (!emitiendo) empezar();
  else if (lista) ws.send(JSON.stringify({ t: "pausa", activa: !pausada }));
});
$("terminar").addEventListener("click", () => $("hoja-fin").showModal());
$("si-terminar").addEventListener("click", () => {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "terminar" }));
  parar("La traducción ha terminado", DETALLE.listo);
});
$("ver-qr").addEventListener("click", () => { mirar().catch(() => {}); $("hoja-qr").showModal(); });
for (const d of document.querySelectorAll("dialog")) {
  d.addEventListener("click", (ev) => { if (ev.target === d || ev.target.classList.contains("cerrar")) d.close(); });
}
window.addEventListener("beforeunload", (ev) => { if (emitiendo) ev.preventDefault(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !emitiendo) return;
  pantallaEncendida();                                          // al salir de la página el móvil la suelta
  if (ctx && ctx.state !== "running") volverAOir();
});

// ---------------------------------------------------------------- Arranque
// De qué sala es este código. false si ya no vale.
async function mirar() {
  const r = await fetch(ruta("api/microfono"), { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codigo }), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(String(r.status));
  const d = await r.json();
  if (!d.vale) return false;
  $("sala").textContent = d.titulo;
  $("qr").src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.qr)}`;
  $("ver-qr").hidden = false;
  return d;
}
async function arrancar() {
  instalarInterfaz();
  document.documentElement.lang = idiomaInterfaz();
  if (!codigo) { noVale(); return; }
  if (!window.isSecureContext || !navigator.mediaDevices || !window.AudioWorkletNode) {
    pintar("mal", "Este navegador no deja usar el micrófono", "Actualízalo o prueba con otro móvil.");
    return;
  }
  for (;;) {
    try {
      if (lejos.activo) {
        await lejos.asegurar(false, () => pintar("buscando", "Buscando el ordenador…", "Zerobabel tiene que estar abierto por internet."));
      }
      const d = await mirar();
      if (!d) { noVale(); return; }
      pintar("listo", "Todo listo", d.ocupado ? "Ya hay otro micrófono en esta sala. Si empiezas, este ocupa su lugar." : DETALLE.listo);
      return;
    } catch { await new Promise((r) => { setTimeout(r, 3000); }); }
  }
}
arrancar();
