// Página del visitante: se conecta, elige idioma sola y va pintando el texto según llega.
//
// Salas: con el QR general (sin ?sala=) la página sigue al culto principal y, cuando empiezan clases en otras salas,
// ofrece elegir una; al acabar la clase, o al continuar el culto principal, vuelve sola. Con el QR de una sala
// (?sala=xxx) se queda en esa sala.
//
// Idiomas: el servidor manda el catálogo entero al conectar (más de 100). El selector busca por el nombre en el
// propio idioma, en el idioma de la página, en inglés y por código, sin importar tildes. En cada sala hay un tope de
// idiomas traduciéndose a la vez: si está lleno, se ofrecen los que ya están en marcha y el original.
import { TEXTOS, textos, ruta as rutaNormal } from "./i18n.js";
import * as lejos from "./lejos.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const PRINCIPAL = "principal";
let fija = params.has("sala") || !!lejos.sala;
let sala = (lejos.sala || params.get("sala") || PRINCIPAL).slice(0, 32);
// En la página fija del QR (lejos.js), los datos vienen del ordenador de la sala y la página, de donde esté.
const ruta = (relativa) => lejos.ruta(relativa) || rutaNormal(relativa);
function rutaWS(relativa) {
  const u = ruta(relativa);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  return u.toString();
}

const LETRAS = [1, 1.12, 1.25, 1.45, 1.7, 2, 2.4];
const SEPARA_PARRAFO = 2.2;      // segundos de pausa que abren párrafo nuevo
const LARGO_PARRAFO = 420;       // o cuando el párrafo ya es largo
const VUELTA_SEGUNDOS = 8;       // aviso antes de volver solo al culto principal
const MAX_RECIENTES = 4;

// Los textos de la página van en el idioma elegido para la traducción (así quien elige inglés lo ve todo en inglés).
// es/en/de/fr/ru/uk están en i18n.js; los demás idiomas del catálogo, en web/textos/<código>.json (generados con
// herramientas/traducir_interfaz.py), y se cargan al elegirlos. Mientras llegan, o si faltara alguno: el idioma del
// móvil, y si tampoco, inglés. (Antes iban siempre en el del móvil, como Google Translate; el 21-11-2026 se cambió
// porque confundía: elegías inglés y todo seguía en español.)
const DISPOSITIVO = (navigator.languages && navigator.languages[0]) || navigator.language || "en";

const e = {
  idiomas: [], destacados: [], idioma: null, base: "es", hayResumen: false, tope: 0,
  salas: [], enDirecto: false, pausada: false, sesion: null,
  segs: [], modo: "directo", hayMas: false, cargando: false,
  pegado: true, voz: false, conectado: false, hayUltimo: false, lleno: false,
  natural: "", naturalServidor: false, preferirNatural: true, vocesNaturales: new Set(), seguirBloqueado: true,
  letra: 2, ofrecidas: "", vuelta: null, original: false, velocidad: 1,
  anuncios: [], anunciosVistos: null,
};
let temporizadorMensaje = null;
let ws = null, reintento = 0, temporizador = null, bloqueo = null, temporizadorBanda = null;
let bloque = null, ultimoT1 = null, letrasParrafo = 0;
let porCodigo = new Map(), minusculas = new Map();
let instalacion = null;
let buscandoLejos = false;

function leer(clave) { try { return localStorage.getItem(lejos.clave(clave)); } catch { return null; } }
function guardar(clave, valor) { try { localStorage.setItem(lejos.clave(clave), valor); } catch { /* modo privado */ } }
function borrar(clave) { try { localStorage.removeItem(lejos.clave(clave)); } catch { /* modo privado */ } }
function conTextos(etiqueta) {
  const c = String(etiqueta || "");
  if (TEXTOS[c]) return c;
  const catalogo = porCodigo.size ? aCatalogo(c) : null;
  if (catalogo && TEXTOS[catalogo]) return catalogo;
  const p = c.toLowerCase().split("-")[0];
  return TEXTOS[p] ? p : null;
}
function paginaMovil() {
  for (const l of navigator.languages || [navigator.language || ""]) { const c = conTextos(l); if (c) return c; }
  return "en";
}
function idiomaPagina() { return conTextos(e.idioma) || paginaMovil(); }
// Para nombres de idiomas, fechas y números: el de la página (o el del móvil con su variante, p. ej. es-ES).
function localeInterfaz() { const p = idiomaPagina(); return conTextos(e.idioma) ? p : DISPOSITIVO; }

// Trae los textos de un idioma que no está en i18n.js (una vez); al llegar, se repinta la página.
const pedidosTextos = new Set();
function cargarTextos(codigo) {
  if (!codigo || TEXTOS[codigo] || pedidosTextos.has(codigo)) return;
  pedidosTextos.add(codigo);
  fetch(ruta(`web/textos/${encodeURIComponent(codigo)}.json`))
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d || typeof d !== "object") return;
      TEXTOS[codigo] = { ...TEXTOS.en, ...d };              // si faltara algún texto nuevo, en inglés
      aplicarTextos();
      if ($("dlg-idioma").open && !$("buscar-idioma").value) pintarIdiomas();
    })
    .catch(() => pedidosTextos.delete(codigo));            // sin red: se reintenta la próxima vez
}
function T() { return textos(idiomaPagina()); }
function boton(texto, alPulsar, clase = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = texto;
  if (clase) b.className = clase;
  b.addEventListener("click", alPulsar);
  return b;
}
function elemento(etiqueta, clase, texto) {
  const x = document.createElement(etiqueta);
  if (clase) x.className = clase;
  if (texto !== undefined) x.textContent = texto;
  return x;
}
// Un icono del sprite de la página (<symbol id="i-…">).
function icono(nombre) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ic");
  svg.setAttribute("aria-hidden", "true");
  const uso = document.createElementNS("http://www.w3.org/2000/svg", "use");
  uso.setAttribute("href", `#i-${nombre}`);
  svg.append(uso);
  return svg;
}
function rellenar(plantilla, datos) { return plantilla.replace(/\{(\w+)\}/g, (_, k) => datos[k] ?? ""); }

// ---------------------------------------------------------------- Catálogo de idiomas
// Etiquetas del navegador que no coinciden tal cual con nuestro catálogo.
const ALIAS = {
  zh: "zh-Hans", "zh-cn": "zh-Hans", "zh-sg": "zh-Hans", "zh-my": "zh-Hans",
  "zh-tw": "zh-Hant", "zh-hk": "zh-Hant", "zh-mo": "zh-Hant",
  "pt-br": "pt-BR", nb: "no", nn: "no", tl: "fil", iw: "he", in: "id", mo: "ro", "sr-latn": "sr",
};

function ponerCatalogo(lista, destacados) {
  e.idiomas = lista;
  e.destacados = destacados || [];
  porCodigo = new Map(lista.map((i) => [i.codigo, i]));
  minusculas = new Map(lista.map((i) => [i.codigo.toLowerCase(), i.codigo]));
}

// «de-AT» -> «de», «zh-Hant-HK» -> «zh-Hant», «pt-BR» -> «pt-BR». Devuelve null si no está en el catálogo.
function aCatalogo(etiqueta) {
  const l = String(etiqueta || "").toLowerCase().replace(/_/g, "-");
  if (!l) return null;
  const partes = l.split("-");
  for (const intento of [l, partes.slice(0, 2).join("-"), partes[0]]) {
    if (minusculas.has(intento)) return minusculas.get(intento);
    if (ALIAS[intento] && porCodigo.has(ALIAS[intento])) return ALIAS[intento];
  }
  if (partes[0] === "zh") return /hant|tw|hk|mo/.test(l) ? "zh-Hant" : "zh-Hans";
  return null;
}

const nombreNativo = (codigo) => (porCodigo.get(codigo) || {}).nombre || codigo;
const esRTL = (codigo) => !!(porCodigo.get(codigo) || {}).rtl;

// Nombre del idioma en el idioma del móvil («Japanese», «Japonés», «ドイツ語»…), con Intl si el navegador lo sabe.
let nombresLocales = null, nombresPara = "";
function nombreLocal(codigo) {
  const pagina = localeInterfaz();
  if (nombresPara !== pagina) {
    nombresPara = pagina;
    try { nombresLocales = new Intl.DisplayNames([pagina], { type: "language" }); } catch { nombresLocales = null; }
  }
  if (nombresLocales) {
    try {
      const n = nombresLocales.of(codigo);
      if (n && n !== codigo) return n.charAt(0).toLocaleUpperCase(pagina) + n.slice(1);
    } catch { /* código raro para Intl */ }
  }
  return (porCodigo.get(codigo) || {}).ingles || codigo;
}

const plano = (s) => String(s || "").normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

function idiomaInicial() {
  const guardado = sigueDispositivo() ? null : leer("trad_idioma");
  const pedidos = [params.get("idioma"), guardado, ...(navigator.languages || [navigator.language || ""])];
  for (const p of pedidos) {
    const c = aCatalogo(p);
    if (c) return c;
  }
  return porCodigo.has("en") ? "en" : e.base;
}

// «Idioma del dispositivo»: la traducción (y la página) en el idioma que tenga puesto el móvil, también si lo cambia.
const idiomaDispositivo = () => (navigator.languages || [navigator.language || ""]).map(aCatalogo).find(Boolean) || null;
const sigueDispositivo = () => leer("trad_idioma_auto") === "1";
function elegirDispositivo() {
  const codigo = idiomaDispositivo();
  if (!codigo) return;
  if (!disponible(codigo)) { avisarHoja(codigo); return; }
  guardar("trad_idioma_auto", "1");
  cerrar($("dlg-idioma"));
  if (codigo === e.idioma) { aplicarTextos(); return; }
  cambiarIdioma(codigo, false);
}

function recientes() {
  try { return (JSON.parse(leer("trad_recientes") || "[]") || []).filter((c) => porCodigo.has(c)); } catch { return []; }
}
function apuntarReciente(codigo) {
  guardar("trad_recientes", JSON.stringify([codigo, ...recientes().filter((c) => c !== codigo)].slice(0, MAX_RECIENTES)));
}

// ---------------------------------------------------------------- Tope de idiomas por sala
const activosSala = () => (salaInfo(sala) || {}).activos || [];
function salaLlena() {
  const activos = activosSala();
  // Si yo ya leo uno de los activos, quizá soy el único y al cambiar se libera: que decida el servidor.
  return e.tope > 0 && activos.length >= e.tope && !activos.includes(e.idioma);
}
const disponible = (codigo) => codigo === e.base || !salaLlena() || activosSala().includes(codigo);

function avisoTope(pedido) {
  const t = T();
  const activos = activosSala();
  const texto = `${rellenar(t.tope_no, { idioma: nombreNativo(pedido) })} ${rellenar(t.tope_lleno, { n: e.tope })}`;
  const botones = [...activos, e.base].filter((c) => c !== e.idioma).map((c) => {
    const b = boton(nombreNativo(c), () => { quitarBanda(); cambiarIdioma(c); });
    b.lang = c;
    return b;
  });
  mostrarBanda(texto, botones, 20);
}

// ---------------------------------------------------------------- Idioma y textos de la página
function aplicarTextos() {
  const t = T();
  document.documentElement.lang = idiomaPagina();
  document.documentElement.dir = esRTL(idiomaPagina()) ? "rtl" : "ltr";
  const caja = $("parrafos");
  caja.lang = e.idioma;
  caja.dir = esRTL(e.idioma) ? "rtl" : "ltr";
  $("provisional").lang = e.base;
  $("idioma-actual").textContent = nombreNativo(e.idioma);
  $("idioma-actual").lang = e.idioma;
  $("btn-idioma").setAttribute("aria-label", `${t.elegir_idioma}: ${nombreNativo(e.idioma)}`);
  $("dlg-idioma-titulo").textContent = t.elegir_idioma;
  $("buscar-idioma").placeholder = t.buscar_idioma;
  $("buscar-idioma").setAttribute("aria-label", t.buscar_idioma);
  for (const id of ["btn-cerrar-idioma", "btn-cerrar-ajustes", "btn-cerrar-avisar", "btn-cerrar-anuncios",
    "btn-cerrar-mensaje"]) $(id).setAttribute("aria-label", t.cerrar);
  // Botones solo con icono: el nombre, para lectores de pantalla y como pista al pasar el ratón.
  for (const [id, clave] of [["btn-voz", "voz"], ["btn-resumen", "resumen"], ["btn-ajustes", "ajustes"],
    ["btn-avisar", "avisar"]]) { $(id).setAttribute("aria-label", t[clave]); $(id).title = t[clave]; }
  $("btn-anuncios").title = t.anuncios;
  $("mensaje").setAttribute("aria-label", t.mensaje_equipo);
  $("dlg-anuncios-titulo").textContent = t.anuncios_titulo;
  pintarAnuncios();
  $("txt-bocadillo-resumen").textContent = t.bocadillo_resumen;
  $("btn-cerrar-bocadillo").setAttribute("aria-label", t.cerrar);
  pintarOjo();
  $("dlg-resumen-titulo").textContent = t.resumen_titulo;
  $("nota-resumen").textContent = t.resumen_auto;
  $("btn-cerrar-resumen").setAttribute("aria-label", t.cerrar);
  $("entrada-etiqueta").textContent = t.traduccion_directo;
  $("mensaje-etiqueta").textContent = t.mensaje_equipo;
  $("nota").textContent = t.nota;
  $("txt-directo").textContent = t.a_directo;
  $("btn-anteriores").textContent = t.anteriores;
  // Ajustes
  $("dlg-ajustes-titulo").textContent = t.ajustes;
  $("txt-letra").textContent = t.tamano_letra;
  $("txt-nombre").textContent = t.tu_nombre;
  $("txt-nombre-detalle").textContent = t.tu_nombre_detalle;
  $("btn-menos").setAttribute("aria-label", t.letra_menor);
  $("btn-mayor").setAttribute("aria-label", t.letra_mayor);
  $("txt-original").textContent = rellenar(t.ver_original, { idioma: nombreNativo(e.base) });
  $("txt-original-detalle").textContent = t.ver_original_detalle;
  $("fila-original").hidden = e.idioma === e.base;
  $("txt-tema").textContent = t.tema;
  $("txt-tema-auto").textContent = t.tema_auto;
  $("txt-tema-claro").textContent = t.tema_claro;
  $("txt-tema-oscuro").textContent = t.tema_oscuro;
  $("txt-contraste").textContent = t.contraste;
  $("txt-quieto").textContent = t.sin_animaciones;
  $("txt-voz-titulo").textContent = t.voz_titulo;
  $("txt-velocidad").textContent = t.velocidad;
  $("txt-voz-elegida").textContent = t.voz_elegida;
  $("btn-probar-voz").textContent = t.probar_voz;
  $("txt-voz-tipo").textContent = t.voz_tipo;
  $("txt-voz-natural").textContent = t.voz_natural;
  $("txt-voz-movil").textContent = t.voz_movil;
  $("txt-bloqueado").textContent = t.bloqueado;
  $("txt-bloqueado-detalle").textContent = t.bloqueado_detalle;
  pintarEstadoVoz();
  $("txt-instalar").textContent = t.instalar;
  $("txt-instalar-ios").textContent = t.instalar_ios;
  // Avisar
  $("dlg-avisar-titulo").textContent = t.avisar_titulo;
  for (const m of ["traduccion", "retraso", "nada", "otro"]) $(`txt-motivo-${m}`).textContent = t[`motivo_${m}`];
  $("txt-nota-aviso").textContent = t.nota_aviso;
  $("btn-cancelar-aviso").textContent = t.cancelar;
  $("btn-enviar-aviso").textContent = t.enviar;
  // Ajustes: cómo funciona y privacidad
  $("txt-tutorial").textContent = t.tutorial;
  $("txt-privacidad").textContent = t.privacidad;
  if ($("dlg-bienvenida").open) pintarBienvenida();
  pintarChip();
  actualizarAviso();
  pintarVoces();
}

// Cada opción: el nombre en su idioma (grande) y, debajo, cómo se llama en el idioma de la página.
function opcionIdioma(codigo, extra) {
  const t = T();
  const b = document.createElement("button");
  b.type = "button";
  b.className = "opcion-idioma";
  b.dataset.codigo = codigo;
  const elegido = codigo === e.idioma && !sigueDispositivo();       // si sigue al móvil, la marca va en esa opción
  if (elegido) { b.classList.add("elegido"); b.setAttribute("aria-current", "true"); }
  const nativo = elemento("span", "nativo", nombreNativo(codigo));
  nativo.lang = codigo;
  nativo.dir = "auto";
  const textosB = elemento("span", "nombres");
  textosB.append(nativo);
  const local = nombreLocal(codigo);
  const notas = [];
  if (plano(local) !== plano(nombreNativo(codigo))) notas.push(local);
  if (codigo === e.base) notas.push(t.sin_traducir);
  if (extra) notas.push(extra);
  if (notas.length) textosB.append(elemento("span", "local", notas.join(" · ")));
  b.append(textosB);
  if (elegido) {
    b.append(icono("check"));
  }
  if (!disponible(codigo)) {
    b.classList.add("no-disponible");
    b.setAttribute("aria-disabled", "true");
  }
  b.addEventListener("click", () => {
    if (!disponible(codigo)) { avisarHoja(codigo); return; }
    cerrar($("dlg-idioma"));
    const seguia = sigueDispositivo();
    borrar("trad_idioma_auto");
    if (codigo === e.idioma) { if (seguia) guardar("trad_idioma", codigo); return; }
    cambiarIdioma(codigo);
  });
  return b;
}

// Primera opción de la lista: seguir el idioma del móvil (con cuál es ahora, debajo).
function opcionDispositivo() {
  const t = T();
  const codigo = idiomaDispositivo();
  const b = document.createElement("button");
  b.type = "button";
  b.className = "opcion-idioma opcion-dispositivo";
  const elegido = sigueDispositivo() && codigo === e.idioma;
  if (elegido) { b.classList.add("elegido"); b.setAttribute("aria-current", "true"); }
  const textosB = elemento("span", "nombres");
  textosB.append(elemento("span", "nativo", t.idioma_dispositivo));
  const notas = [nombreNativo(codigo)];
  if (codigo === e.base) notas.push(t.sin_traducir);
  const local = elemento("span", "local", notas.join(" · "));
  local.lang = codigo;
  textosB.append(local);
  b.append(textosB);
  if (elegido) b.append(icono("check"));
  b.addEventListener("click", elegirDispositivo);
  return b;
}

function avisarHoja(codigo) {
  const nota = $("nota-tope");
  nota.textContent = `${rellenar(T().tope_no, { idioma: nombreNativo(codigo) })} ${rellenar(T().tope_lleno, { n: e.tope })}`;
  nota.hidden = false;
  nota.classList.remove("destello");
  void nota.offsetWidth;          // reinicia la animación
  nota.classList.add("destello");
}

function seccion(titulo, codigos) {
  const s = elemento("section", "seccion-idiomas");
  const h = elemento("h3", "", titulo);
  const lista = elemento("div", "lista-idiomas");
  lista.setAttribute("role", "group");
  lista.setAttribute("aria-label", titulo);
  for (const c of codigos) lista.append(opcionIdioma(c));
  s.append(h, lista);
  return s;
}

function pintarIdiomas() {
  const t = T();
  const cuerpo = $("cuerpo-idiomas");
  const consulta = plano($("buscar-idioma").value.trim());
  const llena = salaLlena();
  const nota = $("nota-tope");
  nota.hidden = !llena;
  if (llena) nota.textContent = rellenar(t.tope_lleno, { n: e.tope });
  nota.classList.remove("destello");
  if (consulta) {
    const encontrados = [];
    for (const i of e.idiomas) {
      const campos = [i.nombre, nombreLocal(i.codigo), i.ingles].map(plano);
      let puntos = 0;
      if (plano(i.codigo) === consulta) puntos = 4;
      else if (campos.some((c) => c.startsWith(consulta))) puntos = 3;
      else if (campos.some((c) => c.split(/[\s()\-,]+/).some((p) => p.startsWith(consulta)))) puntos = 2;
      else if (campos.some((c) => c.includes(consulta))) puntos = 1;
      if (puntos) encontrados.push([puntos, nombreLocal(i.codigo), i.codigo]);
    }
    encontrados.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1], localeInterfaz()));
    if (!encontrados.length) {
      cuerpo.replaceChildren(elemento("p", "sin-resultados", t.sin_resultados));
      return;
    }
    const lista = elemento("div", "lista-idiomas");
    for (const [, , c] of encontrados) lista.append(opcionIdioma(c));
    cuerpo.replaceChildren(lista);
    return;
  }
  const partes = [];
  if (idiomaDispositivo()) {
    const arriba = elemento("div", "lista-idiomas");
    arriba.append(opcionDispositivo());
    partes.push(arriba);
  }
  const vistos = new Set();
  const usar = (lista) => lista.filter((c) => porCodigo.has(c) && !vistos.has(c) && (vistos.add(c), true));
  if (llena) partes.push(seccion(t.disponibles_ahora, usar([e.idioma, ...activosSala(), e.base])));
  const rec = usar([e.idioma, ...recientes()]);
  if (rec.length) partes.push(seccion(t.recientes, rec));
  const delNavegador = (navigator.languages || []).map(aCatalogo).filter(Boolean);
  const sug = usar([...delNavegador, e.base, ...e.destacados]);
  if (sug.length) partes.push(seccion(t.sugeridos, sug));
  const todos = [...e.idiomas].map((i) => i.codigo)
    .sort((a, b) => nombreLocal(a).localeCompare(nombreLocal(b), localeInterfaz()));
  partes.push(seccion(t.todos_idiomas, todos));
  cuerpo.replaceChildren(...partes);
}

function abrirIdiomas() {
  $("buscar-idioma").value = "";
  pintarIdiomas();
  abrir($("dlg-idioma"));
  $("cuerpo-idiomas").scrollTop = 0;
  // En el ordenador se escribe directamente; en el móvil no se abre el teclado hasta tocar el buscador.
  if (matchMedia("(pointer: fine)").matches) $("buscar-idioma").focus();
  else { const b = $("cuerpo-idiomas").querySelector(".elegido"); if (b) b.focus({ preventScroll: true }); }
}

// Flechas para moverse por la lista; Intro o espacio eligen (son botones).
function teclasIdiomas(ev) {
  const opciones = [...$("cuerpo-idiomas").querySelectorAll(".opcion-idioma")];
  if (!opciones.length) return;
  const actual = opciones.indexOf(document.activeElement);
  const enBuscador = document.activeElement === $("buscar-idioma");
  let destino = null;
  if (ev.key === "ArrowDown") destino = enBuscador ? 0 : Math.min(opciones.length - 1, actual + 1);
  else if (ev.key === "ArrowUp") destino = actual <= 0 ? -1 : actual - 1;
  else if (ev.key === "Home" && !enBuscador) destino = 0;
  else if (ev.key === "End" && !enBuscador) destino = opciones.length - 1;
  else if (ev.key === "Enter" && enBuscador) { ev.preventDefault(); opciones[0].click(); return; }
  else return;
  ev.preventDefault();
  if (destino === -1) $("buscar-idioma").focus();
  else if (destino !== null) opciones[destino].focus();
}

function cambiarIdioma(codigo, recordar = true) {
  if (codigo === e.idioma) return;
  if (!disponible(codigo)) { avisoTope(codigo); return; }
  e.idioma = codigo;
  cargarTextos(codigo);
  if (recordar) { guardar("trad_idioma", codigo); apuntarReciente(codigo); }
  callar();
  e.segs = [];
  pintarTodo();
  aplicarTextos();
  enviar({ t: "idioma", idioma: codigo });
  pedirNatural();
  if (e.modo === "lectura") leerUltimo();
}

function abrir(dialogo) { if (dialogo.showModal) { if (!dialogo.open) dialogo.showModal(); } else dialogo.setAttribute("open", ""); }
function cerrar(dialogo) { if (dialogo.close) dialogo.close(); else dialogo.removeAttribute("open"); }
function enviar(m) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }

// ---------------------------------------------------------------- Salas
const salaInfo = (id) => e.salas.find((s) => s.id === id);
// Las salas ocultas no se enseñan al público; la que tiene abierta (por su enlace o su QR) sí.
const salasVisibles = () => e.salas.filter((s) => !s.oculta || s.id === sala);
const nombreSala = (s) => (s.principal ? T().culto_principal : s.titulo);
const esPrivada = (id) => !!(salaInfo(id) || {}).privada;

// Salas privadas: no se ofrecen solas; al elegirlas se pide la contraseña, y el servidor da un «pase» que se guarda
// en este móvil (vale hasta que el equipo cambie la contraseña). Se manda al entrar y en cada petición de esa sala.
function pases() { try { return JSON.parse(leer("trad_pases") || "{}") || {}; } catch { return {}; } }
const paseDe = (id) => pases()[id] || null;
function guardarPase(id, pase) {
  const p = pases();
  delete p[id];
  // En la página fija el sitio del móvil es de todas las instalaciones: ninguna puede llenarlo.
  if (typeof pase === "string" && pase && pase.length <= 400 && String(id).length <= 32) p[id] = pase;
  guardar("trad_pases", JSON.stringify(Object.fromEntries(Object.entries(p).slice(-40))));
}
const conPase = (id) => (paseDe(id) ? `&pase=${encodeURIComponent(paseDe(id))}` : "");

function pedirClave(id, cambio = false) {
  const info = salaInfo(id);
  if (!info) return;
  const t = T();
  const dlg = $("dlg-clave");
  dlg.dataset.sala = id;
  $("dlg-clave-titulo").textContent = t.clave_titulo;
  $("clave-texto").textContent = rellenar(cambio ? t.clave_cambio : t.clave_texto, { sala: nombreSala(info) });
  $("txt-clave-campo").textContent = t.clave_campo;
  $("clave-sala").value = "";
  $("clave-sala").type = "password";
  pintarOjo();
  $("clave-error").textContent = "";
  $("btn-clave-cancelar").textContent = t.cancelar;
  $("btn-clave-entrar").textContent = t.clave_entrar;
  $("btn-clave-entrar").disabled = false;
  abrir(dlg);
  $("clave-sala").focus();
}
async function enviarClave(ev) {
  ev.preventDefault();
  const dlg = $("dlg-clave");
  const id = dlg.dataset.sala;
  const t = T();
  $("btn-clave-entrar").disabled = true;
  $("clave-error").textContent = "";
  try {
    const r = await fetch(ruta("api/sala/entrar"), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sala: id, clave: $("clave-sala").value }) });
    if (r.status === 429) throw new Error(t.clave_espera);
    if (!r.ok) throw new Error(t.clave_mal);
    const d = await r.json();
    guardarPase(id, d.pase);
    cerrar(dlg);
    irA(id);
  } catch (error) {
    $("clave-error").textContent = error.message || t.clave_mal;
    $("clave-sala").select();
  }
  $("btn-clave-entrar").disabled = false;
}

// El ojo de la contraseña: enseña u oculta lo escrito sin quitar el foco del campo (el teclado no se cierra).
function pintarOjo() {
  const t = T();
  const ver = $("clave-sala").type === "text";
  const boton = $("btn-ver-clave");
  boton.setAttribute("aria-pressed", String(ver));
  boton.setAttribute("aria-label", ver ? t.ocultar_clave : t.mostrar_clave);
  boton.title = ver ? t.ocultar_clave : t.mostrar_clave;
}
function alternarOjo() {
  const campo = $("clave-sala");
  campo.type = campo.type === "password" ? "text" : "password";
  pintarOjo();
  campo.focus();
}

// ---------------------------------------------------------------- Teclado del móvil
// En Android la página se encoge sola (interactive-widget en la etiqueta viewport). En iPhone el teclado tapa la parte de
// abajo sin encogerla: se mide lo que tapa con visualViewport y la hoja abierta sube eso (CSS: .con-teclado y --teclado).
function vigilarTeclado() {
  const vv = window.visualViewport;
  if (!vv) return;
  const raiz = document.documentElement;
  const medir = () => {
    const tapa = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    const hay = tapa > 80;
    raiz.classList.toggle("con-teclado", hay);
    raiz.style.setProperty("--teclado", `${hay ? tapa : 0}px`);
  };
  vv.addEventListener("resize", medir);
  vv.addEventListener("scroll", medir);
  medir();
  // El campo que se está escribiendo, a la vista dentro de la hoja (los botones de enviar ya van pegados abajo).
  document.addEventListener("focusin", (ev) => {
    const campo = ev.target;
    if (!campo.matches || !campo.matches("dialog input:not([type=radio]), dialog textarea")) return;
    setTimeout(() => campo.scrollIntoView({ block: "nearest" }), 350);
  });
}

// ---------------------------------------------------------------- Bocadillo del resumen
// Un aviso de color encima del botón del resumen, una vez por culto y por móvil, cuando el culto lleva unos minutos (antes
// no hay casi nada que resumir). Quien llega tarde lo ve nada más entrar.
const CLAVE_BOCADILLO = "trad_bocadillo_resumen";
const MINUTOS_BOCADILLO = 5;

function comprobarBocadillo() {
  const caja = $("bocadillo-resumen");
  const info = salaInfo(sala);
  const puede = !$("btn-resumen").hidden && e.enDirecto && !e.pausada && info && info.sesion && info.inicio;
  if (!puede) { if (!caja.hidden) ocultarBocadillo(); return; }
  if (!caja.hidden) { colocarBocadillo(); return; }
  if (leer(CLAVE_BOCADILLO) === String(info.sesion)) return;
  if ((Date.now() / 1000 - info.inicio) / 60 < MINUTOS_BOCADILLO) return;
  if (document.querySelector("dialog[open]")) return;          // cuando cierre la ventana que tenga abierta
  caja.dataset.sesion = String(info.sesion);
  caja.hidden = false;
  caja.classList.add("sale");
  $("btn-resumen").classList.add("senalado");
  colocarBocadillo();
}
function colocarBocadillo() {
  const caja = $("bocadillo-resumen");
  const boton = $("btn-resumen").getBoundingClientRect();
  const centro = boton.left + boton.width / 2;
  const ancho = caja.offsetWidth;
  const izquierda = Math.min(Math.max(16, centro - ancho / 2), window.innerWidth - 16 - ancho);
  caja.style.left = `${Math.round(izquierda)}px`;
  caja.style.setProperty("--pico", `${Math.round(centro - izquierda)}px`);
}
// visto = el visitante lo ha tocado o cerrado: ya no sale más en este culto. Si se oculta solo (el culto se para), vuelve.
function ocultarBocadillo(visto = false) {
  const caja = $("bocadillo-resumen");
  if (visto === true && caja.dataset.sesion) guardar(CLAVE_BOCADILLO, caja.dataset.sesion);
  caja.hidden = true;
  caja.classList.remove("sale");
  $("btn-resumen").classList.remove("senalado");
}

function pintarChip() {
  const chip = $("btn-sala");
  const info = salaInfo(sala);
  const nombre = info ? nombreSala(info) : "";
  $("sala-nombre").textContent = nombre;
  chip.disabled = salasVisibles().length < 2;      // con una sola sala no hay nada que elegir
  chip.setAttribute("aria-label", chip.disabled ? nombre : `${T().cambiar_sala}: ${nombre}`);
  pintarVivo();
}

// «En directo · 38 min», «En pausa», «Reconectando…»: el punto de color y el texto bajo el nombre de la sala.
let formatoMinutos = null;
function pintarVivo() {
  const t = T();
  const info = salaInfo(sala);
  const vivo = $("vivo");
  let estado = "parado", texto = t.sala_parada;
  if (!e.conectado) { estado = "cortado"; texto = t.reconectando; }
  else if (e.enDirecto && e.pausada) { estado = "pausa"; texto = t.sala_en_pausa; }
  else if (e.enDirecto) {
    estado = "directo"; texto = t.sala_en_directo;
    if (info && info.inicio) {
      const min = Math.max(1, Math.round((Date.now() / 1000 - info.inicio) / 60));
      try {
        formatoMinutos = new Intl.NumberFormat(localeInterfaz(), { style: "unit", unit: "minute", unitDisplay: "short" });
        texto += ` · ${formatoMinutos.format(min)}`;
      } catch { texto += ` · ${min} min`; }
    }
  }
  vivo.dataset.estado = estado;
  $("vivo-texto").textContent = texto;
}

function abrirSalas(titulo, soloClases) {
  const t = T();
  $("dlg-sala-titulo").textContent = titulo || t.cambiar_sala;
  const lista = $("lista-salas");
  lista.replaceChildren();
  const orden = salasVisibles().sort((a, b) => (b.en_directo - a.en_directo) || (b.principal - a.principal));
  for (const s of orden) {
    if (soloClases && s.principal) continue;
    const estado = !s.en_directo ? t.sala_parada : s.pausada ? t.sala_en_pausa : t.sala_en_directo;
    const b = boton("", () => { cerrar($("dlg-sala")); irA(s.id); }, s.id === sala ? "elegido" : "");
    const nombre = document.createElement("strong");
    nombre.textContent = nombreSala(s);
    if (s.privada) {
      const candado = icono("lock-simple");
      candado.classList.add("candado");
      nombre.append(" ", candado);
    }
    const detalle = document.createElement("span");
    detalle.textContent = s.privada ? `${estado} · ${t.privada}` : estado;
    detalle.className = s.en_directo && !s.pausada ? "vivo" : "";
    b.append(nombre, detalle);
    lista.append(b);
  }
  if (soloClases) {
    lista.append(boton(t.seguir_culto, () => { cerrar($("dlg-sala")); irA(PRINCIPAL); }, "seguir"));
  }
  abrir($("dlg-sala"));
}

function irA(id, aviso) {
  quitarBanda();
  if (id === sala) return;
  if (esPrivada(id) && !paseDe(id)) { pedirClave(id); return; }
  ponerSala(id);
  enviar({ t: "sala", sala: id, pase: paseDe(id) });
  setTimeout(sintonizar, 500);                        // la radio, a la nueva sala (cuando el servidor ya lo sepa)
  if (!e.enDirecto) comprobarUltimo();
  if (aviso) mostrarBanda(aviso, [], 6);
}

// Cambia de sala en esta página (sin avisar al servidor: irA lo hace, o ya lo hizo el servidor).
function ponerSala(id) {
  sala = id;
  e.sesion = null; e.segs = []; e.hayMas = false; e.modo = "directo"; e.pegado = true;
  const info = salaInfo(id);
  e.enDirecto = !!(info && info.en_directo);
  e.pausada = !!(info && info.pausada);
  callar();
  pintarTodo();
  pintarChip();
}

// Se llama con cada «estado» del servidor: decide si ofrecer clases o volver al culto principal.
function revisarSalas(antes) {
  pintarChip();
  if (fija) return;
  const principal = salaInfo(PRINCIPAL);
  const clases = e.salas.filter((s) => !s.principal && s.en_directo && !s.privada && !s.oculta);   // privadas y ocultas, nunca solas
  if (sala === PRINCIPAL) {
    const clave = clases.map((s) => s.id).sort().join(",");
    if (clases.length && clave !== e.ofrecidas && !$("dlg-sala").open) {
      e.ofrecidas = clave;
      abrirSalas(T().clases_ahora, true);
    }
    if (!clases.length) e.ofrecidas = "";
    return;
  }
  const mia = salaInfo(sala);
  if (!mia || !mia.en_directo) {                                    // la clase ha terminado
    irA(PRINCIPAL, T().clase_terminada);
    return;
  }
  const previa = antes.find((s) => s.id === PRINCIPAL);
  const activaAntes = previa && previa.en_directo && !previa.pausada;
  const activaAhora = principal && principal.en_directo && !principal.pausada;
  if (activaAhora && !activaAntes && !e.vuelta) {                  // el culto principal continúa
    let quedan = VUELTA_SEGUNDOS;
    const t = T();
    const pintar = () => mostrarBanda(`${t.culto_continua} ${quedan}`, [
      boton(t.ir_culto, () => irA(PRINCIPAL), "principal"),
      boton(t.quedarme, () => quitarBanda())]);
    pintar();
    e.vuelta = setInterval(() => {
      quedan -= 1;
      if (quedan <= 0) irA(PRINCIPAL); else pintar();
    }, 1000);
  }
}

function mostrarBanda(texto, botones, segundos) {
  clearTimeout(temporizadorBanda);
  $("banda-texto").textContent = texto;
  $("banda-botones").replaceChildren(...botones);
  $("banda").hidden = false;
  if (segundos) temporizadorBanda = setTimeout(quitarBanda, segundos * 1000);
}

function quitarBanda() {
  clearInterval(e.vuelta);
  e.vuelta = null;
  clearTimeout(temporizadorBanda);
  $("banda").hidden = true;
}

// ---------------------------------------------------------------- Pintar el texto
// Cada párrafo es un bloque con la traducción y, debajo, el original (que solo se ve si se activa en ajustes).
function alFondo() { const caja = $("texto"); caja.scrollTop = caja.scrollHeight; }

function anadir(seg, nuevo) {
  const pausa = ultimoT1 === null ? 0 : seg.t0 - ultimoT1;
  if (!bloque || pausa > SEPARA_PARRAFO || pausa < 0 || letrasParrafo > LARGO_PARRAFO) {
    bloque = elemento("div", "bloque");
    const trad = elemento("p", "trad");
    const orig = elemento("p", "orig");
    orig.lang = e.base;
    orig.dir = "auto";
    bloque.append(trad, orig);
    $("parrafos").append(bloque);
    letrasParrafo = 0;
  }
  const trozo = document.createElement("span");
  trozo.textContent = seg.texto + " ";
  if (seg.sin_traducir) { trozo.className = "original"; trozo.lang = e.base; }
  if (nuevo) trozo.classList.add("nuevo");
  bloque.firstChild.append(trozo);
  if (seg.orig) {
    const o = document.createElement("span");
    o.textContent = seg.orig + " ";
    if (seg.orig_idioma && seg.orig_idioma !== e.base) o.lang = seg.orig_idioma;
    bloque.lastChild.append(o);
  }
  letrasParrafo += seg.texto.length;
  ultimoT1 = seg.t1;
}

function pintarTodo() {
  $("parrafos").replaceChildren();
  bloque = null; ultimoT1 = null; letrasParrafo = 0;
  for (const seg of e.segs) anadir(seg, false);
  $("mas").hidden = !(e.hayMas && e.segs.length);
  provisional("");
  actividad(false);
  actualizarAviso();
}

function recibir(seg, nuevo) {
  const ultimo = e.segs[e.segs.length - 1];
  if (!ultimo || seg.seq > ultimo.seq) {
    e.segs.push(seg);
    anadir(seg, nuevo);
  } else {
    const i = e.segs.findIndex((s) => s.seq === seg.seq);
    if (i >= 0) e.segs[i] = seg; else { e.segs.push(seg); e.segs.sort((a, b) => a.seq - b.seq); }
    pintarTodo();
  }
  provisional("");
  actualizarAviso();
  if (e.pegado) alFondo();
  if (nuevo && e.voz && !seg.sin_traducir) leerFrase(seg);
}

function provisional(texto) {
  const p = $("provisional");
  p.hidden = !texto;
  p.textContent = texto;
  if (texto) { $("puntos").hidden = true; if (e.pegado) alFondo(); }
}

function actividad(activa) {
  $("puntos").hidden = !activa;
  if (activa && e.pegado) alFondo();
}

function actualizarAviso() {
  const t = T();
  pintarVivo();
  $("btn-resumen").hidden = !(e.hayResumen && (e.enDirecto || e.hayUltimo));
  comprobarBocadillo();
  const aviso = $("aviso");
  const botones = [];
  if (e.lleno) {
    aviso.hidden = false;
    $("aviso-titulo").textContent = t.lleno;
    $("aviso-detalle").textContent = "";
  } else if (e.modo === "lectura" || e.segs.length) {
    aviso.hidden = true;
  } else if (e.enDirecto) {
    aviso.hidden = false;
    $("aviso-titulo").textContent = e.pausada ? t.pausa : t.esperando;
    $("aviso-detalle").textContent = "";
  } else {
    aviso.hidden = false;
    $("aviso-titulo").textContent = e.conectado ? t.no_directo : t.reconectando;
    $("aviso-detalle").textContent = e.conectado ? t.no_directo_detalle : "";
    if (e.hayUltimo) botones.push(boton(e.cargando ? t.cargando : t.ultimo, leerUltimo, "principal"));
    const principal = salaInfo(PRINCIPAL);
    if (sala !== PRINCIPAL && principal && principal.en_directo) botones.push(boton(t.ir_culto, () => irA(PRINCIPAL)));
    const otras = e.salas.filter((s) => s.id !== sala && !s.principal && s.en_directo && !s.privada && !s.oculta);
    if (otras.length) botones.push(boton(t.cambiar_sala, () => abrirSalas()));
  }
  $("aviso-botones").replaceChildren(...botones);
}

function lineaFin() {
  const p = document.createElement("p");
  p.className = "linea-fin";
  p.textContent = T().fin;
  $("parrafos").append(p);
  bloque = null;
  if (e.pegado) alFondo();
}

// ---------------------------------------------------------------- Conexión en directo
async function conectar() {
  clearTimeout(temporizador);
  if (lejos.activo) {                         // si se cortó, puede que el ordenador esté ahora en otra dirección
    if (buscandoLejos) return;
    buscandoLejos = true;
    try { await lejos.asegurar(reintento > 0); } finally { buscandoLejos = false; }
  }
  ws = new WebSocket(rutaWS("ws/oyente"));
  ws.addEventListener("open", () => {
    reintento = 0;
    const ultimo = e.modo === "directo" && e.segs.length ? e.segs[e.segs.length - 1].seq : null;
    ws.send(JSON.stringify({ t: "hola", sala, idioma: e.idioma, sesion: e.sesion, desde: ultimo, pase: paseDe(sala),
      nombre: leer("trad_nombre") || "", visible: document.visibilityState === "visible", voz: !!e.voz }));
    e.natural = "";
    pedirNatural();
  });
  ws.addEventListener("message", (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    manejar(m);
  });
  ws.addEventListener("close", () => {
    e.conectado = false;
    actividad(false);
    actualizarAviso();
    if (e.lleno) return;
    reintento += 1;
    temporizador = setTimeout(conectar, Math.min(10000, 800 * 2 ** Math.min(reintento, 4)));
  });
}

function manejar(m) {
  switch (m.t) {
    case "estado": {
      e.conectado = true;
      e.hayResumen = !!m.resumen;
      if (typeof m.tope === "number") e.tope = m.tope;
      if (m.voces_naturales) e.vocesNaturales = new Set(m.voces_naturales);
      if (typeof m.voz_natural === "boolean" && m.voz_natural !== e.naturalServidor) {
        e.naturalServidor = m.voz_natural;
        mostrarBotonVoz();
        pedirNatural();
      }
      if (m.idiomas) ponerCatalogo(m.idiomas, m.destacados);
      if (m.anuncios) ponerAnuncios(m.anuncios);
      const antes = e.salas;
      e.salas = m.salas || [];
      if (!salaInfo(sala)) { sala = PRINCIPAL; enviar({ t: "sala", sala }); }   // la sala se borró
      const mia = salaInfo(sala);
      const estabaEnDirecto = e.enDirecto;
      e.enDirecto = !!(mia && mia.en_directo);
      e.pausada = !!(mia && mia.pausada);
      if (e.enDirecto && mia.sesion !== e.sesion && e.sesion !== null) {   // otra sesión: página en blanco
        e.sesion = mia.sesion; e.segs = []; e.modo = "directo"; e.hayMas = false;
        pintarTodo();
      } else if (e.enDirecto && e.sesion === null) {
        e.sesion = mia.sesion;
      }
      if (!e.enDirecto && estabaEnDirecto) comprobarUltimo();
      actualizarAviso();
      revisarSalas(antes);
      if ($("dlg-idioma").open && !$("buscar-idioma").value) pintarIdiomas();
      break;
    }
    case "tope":
      // El servidor no tenía hueco para ese idioma: seguimos con el que diga (el que había o el original).
      if (m.activos) { const s = salaInfo(sala); if (s) s.activos = m.activos; }
      if (m.idioma && m.idioma !== e.idioma) {
        e.idioma = m.idioma;
        cargarTextos(m.idioma);
        e.segs = [];
        pintarTodo();
        aplicarTextos();
        enviar({ t: "idioma", idioma: m.idioma });
      }
      avisoTope(m.pedido);
      break;
    case "mensaje": mostrarMensaje(m); break;
    case "voz_natural": e.natural = m.estado; pintarEstadoVoz(); sintonizar(); break;
    case "voz": llegaVoz(m); break;
    case "sala": break;                    // confirmación del cambio de sala; el texto llega con «hist»
    case "sin_acceso":                     // sala privada sin pase válido: al principal, y se pide la contraseña
      guardarPase(m.sala, null);
      if (sala === m.sala) { ponerSala(PRINCIPAL); if (!e.enDirecto) comprobarUltimo(); }
      pedirClave(m.sala, m.motivo === "cambio");
      break;
    case "hist":
      e.sesion = m.sesion; e.modo = "directo"; e.pausada = !!m.pausada;
      if (m.continua) { for (const s of m.segs) recibir(s, false); }
      else { e.segs = m.segs; e.hayMas = e.segs.length > 0 && e.segs[0].seq > 0; pintarTodo(); alFondo(); }
      break;
    case "seg":
      if (e.modo !== "directo") break;
      if (!e.hayMas && e.segs.length === 0 && m.seq > 0) e.hayMas = true;
      recibir(m, true);
      $("mas").hidden = !e.hayMas;
      break;
    case "prov": if (e.modo === "directo") provisional(m.texto); break;
    case "act": if (e.modo === "directo") actividad(m.activa); break;
    case "pausa": e.pausada = !!m.activa; actualizarAviso(); break;
    case "fin":
      e.enDirecto = false; e.pausada = false; provisional(""); actividad(false);
      if (e.segs.length) lineaFin();
      e.hayUltimo = e.segs.length > 0 || e.hayUltimo;
      actualizarAviso();
      break;
    case "error": if (m.motivo === "lleno") { e.lleno = true; actualizarAviso(); } break;
    default: break;
  }
}

// ---------------------------------------------------------------- Historial, último culto y resumen
async function pedir(camino) {
  const r = await fetch(ruta(camino), { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

async function comprobarUltimo() {
  const pedida = sala;
  try {
    const d = await pedir(`api/historial?sala=${encodeURIComponent(pedida)}&idioma=${e.base}&n=1${conPase(pedida)}`);
    if (pedida === sala) e.hayUltimo = !!(d.sesion && d.segs.length);
  } catch { e.hayUltimo = false; }
  actualizarAviso();
}

async function leerUltimo() {
  if (e.cargando) return;
  e.cargando = true;
  actualizarAviso();
  try {
    const d = await pedir(`api/historial?sala=${encodeURIComponent(sala)}&idioma=${encodeURIComponent(e.idioma)}&n=30${conPase(sala)}`);
    if (d.sesion && d.segs.length) {
      e.modo = "lectura"; e.segs = d.segs; e.hayMas = d.mas; e.sesion = d.sesion.id;
      pintarTodo();
      alFondo();
    }
  } catch { /* se queda como estaba */ }
  e.cargando = false;
  actualizarAviso();
}

async function anteriores() {
  if (e.cargando || !e.segs.length) return;
  e.cargando = true;
  const b = $("btn-anteriores");
  b.disabled = true;
  b.textContent = T().cargando;
  const caja = $("texto");
  try {
    const d = await pedir(`api/historial?sala=${encodeURIComponent(sala)}&idioma=${encodeURIComponent(e.idioma)}&antes=${e.segs[0].seq}&n=12${conPase(sala)}`);
    const conocidos = new Set(e.segs.map((s) => s.seq));
    const nuevos = d.segs.filter((s) => !conocidos.has(s.seq));
    const altoAntes = caja.scrollHeight;
    e.segs = [...nuevos, ...e.segs].sort((x, y) => x.seq - y.seq);
    e.hayMas = d.mas && nuevos.length > 0;
    pintarTodo();
    caja.scrollTop += caja.scrollHeight - altoAntes;      // que lo que estaba leyendo no se mueva
  } catch { /* se queda como estaba */ }
  e.cargando = false;
  b.disabled = false;
  b.textContent = T().anteriores;
}

async function verResumen() {
  const cuerpo = $("cuerpo-resumen");
  cuerpo.textContent = T().cargando;
  cuerpo.lang = e.idioma;
  cuerpo.dir = esRTL(e.idioma) ? "rtl" : "ltr";
  abrir($("dlg-resumen"));
  try {
    const d = await pedir(`api/resumen?sala=${encodeURIComponent(sala)}&idioma=${encodeURIComponent(e.idioma)}${conPase(sala)}`);
    cuerpo.textContent = d.texto || T().resumen_no;
  } catch { cuerpo.textContent = T().resumen_no; }
}

// ---------------------------------------------------------------- Voz natural (la genera el servidor)
// Se prefiere si el servidor la ofrece para este idioma y hay sitio (lo decide el servidor: cupo de idiomas y de
// personas). Si no, o si una frase no llega a tiempo, se lee con la voz del móvil. Todo pasa por una sola cola, para
// que nunca suenen dos cosas a la vez, y si se acumula se salta a lo último (mejor que ir cada vez más atrasado).
const reproductor = new Audio();                    // uno solo: iOS solo deja sonar el que se desbloqueó con un toque
reproductor.preload = "auto";
const SILENCIO = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const ESPERA_VOZ = 5000;                             // ms que se espera la voz natural antes de usar la del móvil
const COLA_MAX = 3;
let colaVoz = [];                                    // {url} o {texto}
let sonando = false;
const esperandoVoz = new Map();                      // seq -> temporizador del respaldo con la voz del móvil

function naturalPosible() {
  return e.preferirNatural && e.naturalServidor && e.vocesNaturales.has(e.idioma);
}
function pedirNatural() {
  if (e.voz && naturalPosible()) enviar({ t: "voz_natural", activa: true, radio: radioId });
  else if (e.natural === "ok") { enviar({ t: "voz_natural", activa: false }); e.natural = ""; sintonizar(); }
  pintarEstadoVoz();
}
function leerFrase(seg) {
  if (enRadio) return;                                // con el móvil bloqueado ya la está diciendo la radio
  if (e.natural !== "ok") { encolarVoz({ texto: seg.texto }); return; }
  // Se espera su audio; si no llega a tiempo (el servidor va justo), se lee con la voz del móvil.
  esperandoVoz.set(seg.seq, setTimeout(() => {
    esperandoVoz.delete(seg.seq);
    encolarVoz({ texto: seg.texto });
  }, ESPERA_VOZ));
}
function llegaVoz(m) {
  const t = esperandoVoz.get(m.seq);
  if (t === undefined) return;                        // ya se leyó con la del móvil, o no se esperaba
  clearTimeout(t);
  esperandoVoz.delete(m.seq);
  if (!enRadio) encolarVoz({ url: ruta(m.url).toString() });
}
function encolarVoz(cosa) {
  if (!e.voz) return;
  colaVoz.push(cosa);
  if (colaVoz.length > COLA_MAX) colaVoz = colaVoz.slice(-2);
  if (!sonando) siguienteVoz();
}
function siguienteVoz() {
  const cosa = colaVoz.shift();
  if (!cosa || !e.voz) { sonando = false; return; }
  sonando = true;
  if (cosa.url) {
    reproductor.src = cosa.url;
    reproductor.playbackRate = e.velocidad;
    reproductor.play().catch(() => siguienteVoz());
  } else if (hayVoz) {
    hablar(cosa.texto, false, siguienteVoz);
  } else siguienteVoz();
}
reproductor.addEventListener("ended", () => siguienteVoz());
reproductor.addEventListener("error", () => { if (sonando && reproductor.src !== SILENCIO) siguienteVoz(); });
function vaciarVoz() {
  for (const t of esperandoVoz.values()) clearTimeout(t);
  esperandoVoz.clear();
  colaVoz = [];
  sonando = false;
  reproductor.pause();
}
function mostrarBotonVoz() {
  const algo = hayVoz || e.naturalServidor;
  $("btn-voz").hidden = !algo;
  $("seccion-voz").hidden = !algo;
}
function pintarEstadoVoz() {
  const t = T();
  const tiene = e.naturalServidor && e.vocesNaturales.has(e.idioma);
  $("bloque-voz-tipo").hidden = !tiene;
  for (const r of document.querySelectorAll('input[name="voz-tipo"]')) r.checked = (r.value === "natural") === e.preferirNatural;
  const texto = !e.preferirNatural ? ""
    : e.natural === "ok" ? t.voz_natural_ok
      : e.natural === "lleno" ? t.voz_natural_lleno
        : e.natural === "idioma" ? t.voz_natural_idioma
          : e.natural === "no" ? t.voz_natural_no : "";
  $("txt-voz-estado").textContent = texto;
  $("txt-voz-estado").hidden = !texto;
  $("fila-bloqueado").hidden = !e.preferirNatural;
  $("chk-bloqueado").checked = e.seguirBloqueado;
}

// ---------------------------------------------------------------- Con el móvil bloqueado: la voz como una radio
// Un móvil bloqueado (o con otra app delante) congela la página: ya no puede arrancar cada frase. Pero sí deja seguir
// sonando un audio que ya estaba en marcha, como una radio por internet. Por eso, con la voz natural puesta, se abre
// además un flujo continuo (servidor/radio.py) que suena SIN VOLUMEN mientras se mira la pantalla (ahí manda la voz
// frase a frase, que va antes: 0,6 s tras el texto frente a ~3,4 s) y se oye en cuanto se bloquea el móvil.
// Medido el 21-11-2026: Chrome pasa el MP3 a su reproductor en bloques de 32 kB, así que hay que dejar al menos uno
// por delante (2 s a 128 kbps) o se corta; si se acumula más, se salta hacia delante.
const radio = $("radio");
const RADIO_KBPS = 128;
const RADIO_DEJAR = 32768 / (RADIO_KBPS * 125) + 0.4;
const RADIO_SALTAR = RADIO_DEJAR + 1.2;
const radioId = (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID().replaceAll("-", "")
  : Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 24);
let radioClave = "";                                 // dirección que está sonando ("" = apagada)
let enRadio = false;                                 // pantalla apagada: se oye la radio y no la voz frase a frase
let radioReintento = null, radioFallos = 0;

function radioQuerida() { return e.voz && e.seguirBloqueado && e.preferirNatural && e.natural === "ok"; }

function sintonizar() {
  let clave = "";
  if (radioQuerida()) {
    try { clave = ruta(`api/radio?sala=${encodeURIComponent(sala)}&idioma=${encodeURIComponent(e.idioma)}&kbps=${RADIO_KBPS}&id=${radioId}${conPase(sala)}`).toString(); }
    catch { radioClave = ""; return; }                // aún no se sabe dónde está: se pondrá al volver a conectar
  }
  if (clave === radioClave) return;
  radioClave = clave;
  clearTimeout(radioReintento);
  if (!clave) {
    enRadio = false;
    radio.pause();
    radio.removeAttribute("src");
    radio.load();
    return;
  }
  radio.muted = !document.hidden;
  radio.src = clave;
  radio.play().catch(() => {});
  ponerMediaSession();
}

// Si se corta (red, servidor reiniciado, sin sitio), se vuelve a intentar cada vez más espaciado.
function reconectarRadio() {
  if (!radioClave) return;
  radioClave = "";
  clearTimeout(radioReintento);
  radioFallos += 1;
  radioReintento = setTimeout(sintonizar, Math.min(30000, 1000 * 2 ** Math.min(radioFallos, 5)));
}
radio.addEventListener("error", () => { if (radio.getAttribute("src")) reconectarRadio(); });
radio.addEventListener("ended", reconectarRadio);
radio.addEventListener("playing", () => { radioFallos = 0; });

// Que no se vaya acumulando retraso: si hay más audio esperando de la cuenta, se salta a lo último.
setInterval(() => {
  if (!radioClave || radio.paused || radio.readyState < 3 || !radio.buffered.length) return;
  const fin = radio.buffered.end(radio.buffered.length - 1);
  if (fin - radio.currentTime > RADIO_SALTAR) radio.currentTime = fin - RADIO_DEJAR;
}, 1000);

function alOcultar() {
  if (!radioClave || radio.paused) return;           // sin radio en marcha, como siempre
  enRadio = true;
  radio.muted = false;
  if (hayVoz) speechSynthesis.cancel();
  vaciarVoz();
}
function alVolver() {
  if (radioClave && radio.paused) radio.play().catch(() => {});   // si se pausó (llamada, mando), que esté lista
  if (!enRadio) return;
  enRadio = false;
  radio.muted = true;                                 // vuelve a mandar la voz frase a frase, que va antes
}

// En la pantalla de bloqueo: qué suena y un botón para pararlo.
function ponerMediaSession() {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: $("nombre").textContent || document.title, artist: nombreNativo(e.idioma),
      artwork: [{ src: ruta("web/icono-512.png").toString(), sizes: "512x512", type: "image/png" }],
    });
    // Solo pausa la radio (el sistema también lo pide solo, p. ej. al entrar una llamada): no apaga la voz entera.
    navigator.mediaSession.setActionHandler("play", () => { if (radioClave) radio.play().catch(() => {}); });
    for (const accion of ["pause", "stop"]) navigator.mediaSession.setActionHandler(accion, () => radio.pause());
  } catch { /* no todos los navegadores aceptan todas las acciones */ }
}

// ---------------------------------------------------------------- Voz del propio móvil
const hayVoz = "speechSynthesis" in window;
function callar() { if (hayVoz) speechSynthesis.cancel(); vaciarVoz(); }

function vocesDelIdioma() {
  if (!hayVoz) return [];
  const etiqueta = ((porCodigo.get(e.idioma) || {}).voz || e.idioma).toLowerCase();
  const primaria = etiqueta.split("-")[0];
  const todas = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().replace("_", "-").split("-")[0] === primaria);
  // Primero las de la variante exacta (pt-BR antes que pt-PT si se eligió brasileño).
  return todas.sort((a, b) => (b.lang.toLowerCase().replace("_", "-") === etiqueta) - (a.lang.toLowerCase().replace("_", "-") === etiqueta)
    || (b.localService - a.localService));
}

function vozElegida() {
  const voces = vocesDelIdioma();
  const nombre = leer(`trad_voz_${e.idioma}`);
  return voces.find((v) => v.name === nombre) || voces[0] || null;
}

function hablar(texto, inmediato = false, alAcabar = null) {
  if (!hayVoz) { if (alAcabar) alAcabar(); return; }
  if (inmediato || speechSynthesis.pending) speechSynthesis.cancel();   // si se acumula, se salta a lo último
  const frase = new SpeechSynthesisUtterance(texto);
  if (alAcabar) { frase.onend = alAcabar; frase.onerror = alAcabar; }
  frase.lang = (porCodigo.get(e.idioma) || {}).voz || e.idioma;
  const voz = vozElegida();
  if (voz) frase.voice = voz;
  frase.rate = e.velocidad;
  speechSynthesis.speak(frase);
}

// Nombre opcional: se guarda solo en este móvil y se le manda al servidor, que lo enseña al equipo en el panel
// mientras la persona está conectada. Los dos campos (bienvenida y Ajustes) son el mismo dato.
function vigilarNombre() {
  const campos = [$("aj-nombre"), $("bv-nombre")];
  const poner = (valor) => { for (const c of campos) if (c.value !== valor) c.value = valor; };
  poner(leer("trad_nombre") || "");
  for (const c of campos) {
    c.addEventListener("change", () => {
      const valor = c.value.replace(/\s+/g, " ").trim().slice(0, 30);
      if (valor) guardar("trad_nombre", valor); else borrar("trad_nombre");
      poner(valor);
      enviar({ t: "yo", nombre: valor });
    });
    c.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); c.blur(); } });
  }
}

function alternarVoz() {
  e.voz = !e.voz;
  $("btn-voz").setAttribute("aria-pressed", String(e.voz));
  enviar({ t: "yo", voz: e.voz });
  if (e.voz) {
    // El primer sonido tiene que salir de un toque (sobre todo en iPhone): se desbloquean las voces y la radio.
    reproductor.src = SILENCIO;
    reproductor.play().catch(() => {});
    if (!radioClave) { radio.muted = false; radio.src = SILENCIO; radio.play().catch(() => {}); }
    hablar(" ");
  } else callar();
  pedirNatural();
}

function pintarVoces() {
  if (!hayVoz) return;
  const sel = $("sel-voz");
  const voces = vocesDelIdioma();
  const elegida = vozElegida();
  const opciones = [];
  for (const v of voces) {
    const o = document.createElement("option");
    o.value = v.name;
    o.textContent = `${v.name} (${v.lang})`;
    o.selected = elegida && v.name === elegida.name;
    opciones.push(o);
  }
  if (!opciones.length) {
    const o = document.createElement("option");
    o.textContent = T().voz_auto;
    opciones.push(o);
  }
  sel.replaceChildren(...opciones);
  sel.disabled = voces.length < 2;
}

function probarVoz() {
  const ultimo = [...e.segs].reverse().find((s) => !s.sin_traducir);
  hablar(ultimo ? ultimo.texto : nombreNativo(e.idioma), true);
}

function ponerVelocidad(valor) {
  e.velocidad = Math.max(0.6, Math.min(1.6, Number(valor) || 1));
  $("rng-velocidad").value = String(e.velocidad);
  $("out-velocidad").textContent = `${e.velocidad.toFixed(1)}×`;
  guardar("trad_voz_vel", String(e.velocidad));
}

// ---------------------------------------------------------------- Ajustes: letra, original, tema y accesibilidad
function ponerLetra(indice) {
  e.letra = Math.max(0, Math.min(LETRAS.length - 1, indice));
  document.documentElement.style.setProperty("--letra", `${LETRAS[e.letra]}rem`);
  guardar("trad_letra", String(e.letra));
  $("btn-menos").disabled = e.letra === 0;
  $("btn-mayor").disabled = e.letra === LETRAS.length - 1;
  if (e.pegado) alFondo();
}

function ponerOriginal(activo) {
  e.original = !!activo;
  document.body.classList.toggle("ver-original", e.original);
  $("chk-original").checked = e.original;
  guardar("trad_original", e.original ? "1" : "0");
  if (e.pegado) alFondo();
}

function ponerTema(tema) {
  const raiz = document.documentElement;
  if (tema === "claro" || tema === "oscuro") { raiz.dataset.tema = tema; guardar("trad_tema", tema); }
  else { delete raiz.dataset.tema; borrar("trad_tema"); tema = "auto"; }
  for (const r of document.querySelectorAll('input[name="tema"]')) r.checked = r.value === tema;
  colorBarra();
}

function ponerMarca(clave, atributo, activo) {
  if (activo) { document.documentElement.setAttribute(atributo, ""); guardar(clave, "1"); }
  else { document.documentElement.removeAttribute(atributo); borrar(clave); }
}

function colorBarra() {
  const fondo = getComputedStyle(document.documentElement).getPropertyValue("--fondo").trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && fondo) meta.content = fondo;
}

// ---------------------------------------------------------------- App instalable
function prepararInstalacion() {
  const yaInstalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (yaInstalada) return;
  if (ios) { $("seccion-instalar").hidden = false; $("txt-instalar-ios").hidden = false; }
  window.addEventListener("beforeinstallprompt", (ev) => {
    ev.preventDefault();
    instalacion = ev;
    $("seccion-instalar").hidden = false;
    $("btn-instalar").hidden = false;
  });
  window.addEventListener("appinstalled", () => { instalacion = null; $("seccion-instalar").hidden = true; });
  $("btn-instalar").addEventListener("click", async () => {
    if (!instalacion) return;
    instalacion.prompt();
    try { await instalacion.userChoice; } catch { /* nada */ }
    instalacion = null;
    $("btn-instalar").hidden = true;
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register(lejos.trabajador()).catch(() => {});
}

// ---------------------------------------------------------------- Avisar de un problema
function abrirAvisar() {
  $("form-avisar").reset();
  $("resultado-aviso").textContent = "";
  $("btn-enviar-aviso").disabled = false;
  abrir($("dlg-avisar"));
}

async function enviarAviso(ev) {
  ev.preventDefault();
  const datos = new FormData($("form-avisar"));
  const motivo = datos.get("motivo");
  if (!motivo) return;
  const ultimo = e.segs[e.segs.length - 1];
  const b = $("btn-enviar-aviso");
  b.disabled = true;
  try {
    const r = await fetch(ruta("api/aviso"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ sala, sesion: e.sesion, seq: ultimo ? ultimo.seq : null, idioma: e.idioma, motivo,
        nota: String(datos.get("nota") || "").slice(0, 300) }),
    });
    if (!r.ok && r.status !== 429) throw new Error(String(r.status));
    $("resultado-aviso").textContent = T().aviso_gracias;
    setTimeout(() => cerrar($("dlg-avisar")), 1800);
  } catch {
    $("resultado-aviso").textContent = T().aviso_error;
    b.disabled = false;
  }
}

// ---------------------------------------------------------------- Bienvenida y tutorial (primera visita)
// Paso 1: el idioma (ya puesto el del móvil; «Cambiar» abre el selector). Pasos 2-4: cómo se usa, con ejemplos hechos
// con las mismas piezas de la página. Es un carrusel con desplazamiento nativo y «scroll snap»: se pasa deslizando o con
// los botones, y los puntos y el aviso para lectores de pantalla siguen la posición real, no un contador aparte.
// Al cerrarla de cualquier forma (Empezar, Saltar, Esc) queda apuntado que ya se vio y el idioma queda elegido.
const bv = { destino: null, desde: 0, asentado: 0, escribir: null, preparada: false };
const pasosBv = () => [...$("bv-pista").children];
const sinMovimiento = () => document.documentElement.hasAttribute("data-quieto")
  || matchMedia("(prefers-reduced-motion: reduce)").matches;

function pasoBvVisible() {
  const pista = $("bv-pista");
  const i = Math.round(Math.abs(pista.scrollLeft) / Math.max(1, pista.clientWidth));
  return Math.max(0, Math.min(pasosBv().length - 1, i));
}

function pintarBienvenida() {
  const t = T();
  const total = pasosBv().length;
  $("bv-carrusel").setAttribute("aria-roledescription", t.bv_rol);
  $("bv-carrusel").setAttribute("aria-label", t.bv_hola);
  $("bv-pista").setAttribute("aria-label", t.bv_pasos);
  pasosBv().forEach((paso, i) => {
    paso.setAttribute("aria-roledescription", t.bv_rol_paso);
    paso.setAttribute("aria-label", rellenar(t.bv_paso, { n: i + 1, total }));
  });
  $("bv-marcas").setAttribute("aria-label", t.bv_pasos);
  for (const b of $("bv-marcas").children) b.setAttribute("aria-label", rellenar(t.bv_ir_paso, { n: Number(b.dataset.paso) + 1 }));
  $("bv-atras").setAttribute("aria-label", t.bv_atras);
  $("bv-saltar").textContent = t.bv_saltar;
  // Paso 1: idioma
  $("bv-iglesia").textContent = $("nombre").textContent;
  $("bv-titulo").textContent = t.bv_hola;
  $("bv-intro").textContent = t.bv_intro;
  $("bv-tu-idioma").textContent = t.bv_tu_idioma;
  $("bv-txt-cambiar").textContent = t.bv_cambiar;
  const nativo = $("bv-idioma-nativo");
  nativo.textContent = nombreNativo(e.idioma);
  nativo.lang = e.idioma;
  nativo.dir = "auto";
  const notas = [];
  const local = nombreLocal(e.idioma);
  if (plano(local) !== plano(nombreNativo(e.idioma))) notas.push(local);
  if (e.idioma === e.base) notas.push(t.sin_traducir);
  $("bv-idioma-local").textContent = notas.join(" · ");
  $("bv-idioma").setAttribute("aria-label", `${t.bv_tu_idioma}: ${nombreNativo(e.idioma)}. ${t.bv_cambiar}`);
  const delMovil = (navigator.languages || [navigator.language || ""]).map(aCatalogo).find(Boolean);
  $("bv-detectado").textContent = e.idioma === delMovil && !leer("trad_idioma") ? t.bv_detectado : "";
  $("bv-priv-corta").textContent = t.bv_priv_corta;
  $("bv-txt-nombre").textContent = t.tu_nombre;
  $("bv-txt-nombre-detalle").textContent = t.tu_nombre_detalle;
  $("bv-enlace-priv").textContent = t.privacidad_corta;
  // Paso 2: así se lee
  $("ej-viejo").textContent = t.ej_viejo;
  $("ej-directo").textContent = t.a_directo;
  $("bv-leer-titulo").textContent = t.bv_leer_titulo;
  $("bv-leer-texto").textContent = t.bv_leer_texto;
  $("bv-leer-subir").textContent = rellenar(t.bv_leer_subir, { boton: t.a_directo });
  // Paso 3: los botones (solo los que hay en este móvil)
  $("bv-botones-titulo").textContent = t.bv_botones_titulo;
  const filas = [["globe-simple", t.bv_idioma_nombre, t.bv_d_idioma]];
  if (hayVoz) filas.push(["speaker-high", t.voz, t.bv_d_voz]);
  if (e.hayResumen) filas.push(["notebook", t.resumen, t.bv_d_resumen]);
  filas.push(["megaphone", t.anuncios, t.bv_d_anuncios, "1"], ["text-aa", t.ajustes, t.bv_d_ajustes],
    ["flag", t.avisar, t.bv_d_avisar]);
  $("bv-lista").replaceChildren(...filas.map(([nombreIcono, nombre, detalle, insignia]) => {
    const tecla = elemento("span", "tecla");
    tecla.setAttribute("aria-hidden", "true");
    tecla.append(icono(nombreIcono));
    if (insignia) tecla.append(elemento("span", "insignia", insignia));
    const textosFila = elemento("span");
    textosFila.append(elemento("strong", "", nombre), elemento("span", "d", detalle));
    const li = elemento("li");
    li.append(tecla, textosFila);
    return li;
  }));
  // Paso 4: traducción automática (con la página en español, el ejemplo traducido va en inglés)
  const idiomaEjemplo = idiomaPagina() === e.base ? "en" : idiomaPagina();
  $("ej-trad").textContent = textos(idiomaEjemplo).ej_nuevo;
  $("ej-trad").lang = idiomaEjemplo;
  $("ej-orig").textContent = textos(e.base).ej_nuevo;
  $("ej-orig").lang = e.base;
  $("bv-ia-titulo").textContent = t.bv_ia_titulo;
  $("bv-ia-texto").textContent = t.bv_ia_texto;
  $("bv-consejo").textContent = t.bv_consejo;
  ajustarBotonesBv(bv.asentado);
  if (bv.asentado === 1) escribirEjemplo(true);
}

// El ejemplo del paso 2 se va escribiendo palabra a palabra, como el directo. Sin animaciones, la frase entera.
function escribirEjemplo(activo) {
  clearInterval(bv.escribir);
  bv.escribir = null;
  const destino = $("ej-escribe");
  const puntos = document.querySelector(".ej-puntos");
  const frase = T().ej_nuevo;
  if (!activo || sinMovimiento()) { destino.textContent = frase; puntos.hidden = true; return; }
  const palabras = frase.split(" ");
  let n = 0, pausa = 0;
  destino.textContent = "";
  puntos.hidden = false;
  bv.escribir = setInterval(() => {
    if (n < palabras.length) {
      n += 1;
      destino.textContent = palabras.slice(0, n).join(" ");
      puntos.hidden = n === palabras.length;
    } else if (++pausa > 9) {                 // ~3 s con la frase completa y vuelta a empezar
      n = 0; pausa = 0;
      destino.textContent = "";
      puntos.hidden = false;
    }
  }, 320);
}

function marcarBv(i) {
  for (const b of $("bv-marcas").children) {
    if (Number(b.dataset.paso) === i) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  }
}

function ajustarBotonesBv(i) {
  const t = T();
  const total = pasosBv().length;
  const atras = $("bv-atras");
  if (i === 0 && document.activeElement === atras) $("bv-siguiente").focus();   // no perder el foco al ocultarlo
  atras.classList.toggle("oculto", i === 0);
  atras.disabled = i === 0;
  $("bv-txt-siguiente").textContent = i === 0 ? t.bv_continuar : i === total - 1 ? t.bv_empezar : t.bv_siguiente;
  const saltar = $("bv-saltar");
  if (i === total - 1 && document.activeElement === saltar) $("bv-siguiente").focus();
  saltar.classList.toggle("oculto", i === total - 1);
  saltar.disabled = i === total - 1;
  $("bv-contador").textContent = rellenar(t.bv_paso, { n: i + 1, total });
}

function irPasoBv(i) {
  const pista = $("bv-pista");
  const izquierda = i * pista.clientWidth;
  bv.destino = i;
  bv.desde = pista.scrollLeft;
  marcarBv(i);                                          // los puntos cambian al decidir, no al llegar
  if (Math.abs(Math.abs(pista.scrollLeft) - izquierda) < 2) { asentarBv(); return; }
  pista.scrollTo({ left: izquierda, behavior: sinMovimiento() ? "instant" : "smooth" });
}

function asentarBv() {
  const pista = $("bv-pista");
  const i = pasoBvVisible();
  // Un «scrollend» de un desplazamiento anterior que llega justo donde se pidió ir a otro paso: no cuenta.
  if (bv.destino !== null && bv.destino !== i && Math.abs(pista.scrollLeft - bv.desde) < 2) return;
  bv.destino = null;
  marcarBv(i);
  const cambio = i !== bv.asentado;
  bv.asentado = i;
  ajustarBotonesBv(i);
  if (cambio) $("bv-estado").textContent = rellenar(T().bv_paso, { n: i + 1, total: pasosBv().length });
  escribirEjemplo(i === 1);
}

function prepararBienvenida() {
  if (bv.preparada) return;
  bv.preparada = true;
  const pista = $("bv-pista");
  pasosBv().forEach((_, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.paso = String(i);
    b.addEventListener("click", () => irPasoBv(i));
    $("bv-marcas").append(b);
  });
  $("bv-siguiente").addEventListener("click", () => {
    const actual = bv.destino ?? pasoBvVisible();      // clics seguidos: desde el paso al que ya se va
    if (actual >= pasosBv().length - 1) cerrar($("dlg-bienvenida"));
    else irPasoBv(actual + 1);
  });
  $("bv-atras").addEventListener("click", () => {
    const actual = bv.destino ?? pasoBvVisible();
    if (actual > 0) irPasoBv(actual - 1);
  });
  $("bv-saltar").addEventListener("click", () => cerrar($("dlg-bienvenida")));
  $("bv-idioma").addEventListener("click", abrirIdiomas);
  $("dlg-bienvenida").addEventListener("close", () => {
    escribirEjemplo(false);
    guardar("trad_bienvenida", "1");
    if (!leer("trad_idioma")) { guardar("trad_idioma", e.idioma); apuntarReciente(e.idioma); }
  });
  // Puntos al momento mientras se desliza (una cuenta por fotograma); botones y aviso, cuando se asienta.
  let fotograma = 0;
  pista.addEventListener("scroll", () => {
    if (bv.destino !== null || fotograma) return;
    fotograma = requestAnimationFrame(() => { fotograma = 0; marcarBv(pasoBvVisible()); });
  }, { passive: true });
  if ("onscrollend" in window) pista.addEventListener("scrollend", asentarBv);
  else {
    let espera = 0;
    pista.addEventListener("scroll", () => { clearTimeout(espera); espera = setTimeout(asentarBv, 150); }, { passive: true });
  }
  // Al girar el móvil cambia el ancho: que siga en el mismo paso.
  window.addEventListener("resize", () => {
    if ($("dlg-bienvenida").open) pista.scrollTo({ left: bv.asentado * pista.clientWidth, behavior: "instant" });
  });
}

function abrirBienvenida(paso = 0) {
  prepararBienvenida();
  bv.asentado = paso;
  bv.destino = null;
  pintarBienvenida();
  marcarBv(paso);
  $("bv-estado").textContent = "";
  abrir($("dlg-bienvenida"));
  const pista = $("bv-pista");
  pista.scrollTo({ left: paso * pista.clientWidth, behavior: "instant" });
  escribirEjemplo(paso === 1);
}

// ---------------------------------------------------------------- Pantalla encendida
async function despierto() {
  if (!("wakeLock" in navigator) || bloqueo || document.visibilityState !== "visible") return;
  try {
    bloqueo = await navigator.wakeLock.request("screen");
    bloqueo.addEventListener("release", () => { bloqueo = null; });
  } catch { /* el móvil no deja: no pasa nada */ }
}

// ---------------------------------------------------------------- Arranque
// Página fija y el ordenador de la sala, apagado: se dice, y se sigue esperando.
function avisoCerrado() {
  const t = T();
  $("aviso").hidden = false;
  $("aviso-titulo").textContent = t.no_directo;
  $("aviso-detalle").textContent = lejos.codigo ? t.no_directo_detalle : "";
}

async function arrancar() {
  ponerLetra(Number(leer("trad_letra") ?? 2));
  let datos = null;
  if (lejos.activo) {
    for (const id of ["enlace-privacidad", "bv-enlace-priv"]) $(id).addEventListener("click", (ev) => { ev.currentTarget.hash = lejos.enlace(); });
    await lejos.asegurar(false, avisoCerrado);
    if (lejos.privada) {                                     // QR de una sala privada, con su contraseña
      try {
        const p = await pedir(`api/pase/${lejos.privada}`);
        guardarPase(p.sala, p.pase);
        sala = String(p.sala).slice(0, 32);
        fija = true;
        if (paseDe(sala)) lejos.yaTienePase(sala);
      }
      catch { /* ya no vale (cambiaron la contraseña): a la sala principal */ }
    }
  }
  for (let intento = 0; !datos; intento += 1) {
    try { datos = await pedir("api/estado"); }
    catch {
      await new Promise((r) => setTimeout(r, Math.min(8000, 1000 * (intento + 1))));
      if (lejos.activo) await lejos.asegurar(true, avisoCerrado);      // puede que ya esté en otra dirección
    }
  }
  ponerCatalogo(datos.idiomas, datos.destacados);
  ponerAnuncios(datos.anuncios || []);
  e.base = datos.base;
  e.tope = datos.tope || 0;
  e.hayResumen = !!datos.resumen;
  e.salas = datos.salas || [];
  if (!salaInfo(sala)) sala = PRINCIPAL;
  $("nombre").textContent = datos.nombre;
  document.title = datos.nombre;
  e.idioma = idiomaInicial();
  cargarTextos(e.idioma);
  cargarTextos(aCatalogo(DISPOSITIVO));                    // por si el elegido no tuviera textos
  ponerOriginal(leer("trad_original") === "1");
  ponerTema(leer("trad_tema") || "auto");
  $("chk-contraste").checked = document.documentElement.hasAttribute("data-contraste");
  $("chk-quieto").checked = document.documentElement.hasAttribute("data-quieto");
  ponerVelocidad(leer("trad_voz_vel") || 1);
  aplicarTextos();
  e.vocesNaturales = new Set(datos.voces_naturales || []);
  e.naturalServidor = !!datos.voz_natural;
  e.preferirNatural = leer("trad_voz_tipo") !== "movil";
  e.seguirBloqueado = leer("trad_bloqueado") !== "0";
  mostrarBotonVoz();
  pintarEstadoVoz();
  if (hayVoz) speechSynthesis.addEventListener?.("voiceschanged", pintarVoces);
  if (!e.salas.some((s) => s.id === sala && s.en_directo)) comprobarUltimo();
  // QR de sala privada «con contraseña»: trae el pase tras la almohadilla. Se guarda y se quita de la dirección
  // (que no quede en el historial ni se comparta sin querer al copiar el enlace).
  const tras = new URLSearchParams(location.hash.slice(1));
  if (tras.get("pase") && !lejos.activo) {
    guardarPase(sala, tras.get("pase"));
    history.replaceState(null, "", location.pathname + location.search);
  }
  conectar();
  prepararInstalacion();
  setInterval(() => { pintarVivo(); comprobarBocadillo(); }, 30000);   // «En directo · N min» al día
  vigilarTeclado();
  $("btn-ver-clave").addEventListener("pointerdown", (ev) => ev.preventDefault());   // que no se cierre el teclado
  $("btn-ver-clave").addEventListener("click", alternarOjo);
  $("btn-bocadillo-resumen").addEventListener("click", () => { ocultarBocadillo(true); verResumen(); });
  $("btn-cerrar-bocadillo").addEventListener("click", () => ocultarBocadillo(true));
  $("btn-resumen").addEventListener("click", () => ocultarBocadillo(true));
  window.addEventListener("resize", () => { if (!$("bocadillo-resumen").hidden) colocarBocadillo(); });
  for (const dlg of document.querySelectorAll("dialog")) dlg.addEventListener("close", comprobarBocadillo);

  $("btn-idioma").addEventListener("click", abrirIdiomas);
  $("btn-cerrar-idioma").addEventListener("click", () => cerrar($("dlg-idioma")));
  $("buscar-idioma").addEventListener("input", () => { pintarIdiomas(); $("cuerpo-idiomas").scrollTop = 0; });
  $("dlg-idioma").addEventListener("keydown", teclasIdiomas);
  $("btn-sala").addEventListener("click", () => abrirSalas());
  $("btn-voz").addEventListener("click", alternarVoz);
  $("btn-resumen").addEventListener("click", verResumen);
  $("btn-cerrar-resumen").addEventListener("click", () => cerrar($("dlg-resumen")));
  $("btn-ajustes").addEventListener("click", () => { pintarVoces(); abrir($("dlg-ajustes")); });
  $("btn-cerrar-ajustes").addEventListener("click", () => cerrar($("dlg-ajustes")));
  $("btn-menos").addEventListener("click", () => ponerLetra(e.letra - 1));
  $("btn-mayor").addEventListener("click", () => ponerLetra(e.letra + 1));
  $("chk-original").addEventListener("change", (ev) => ponerOriginal(ev.target.checked));
  for (const r of document.querySelectorAll('input[name="tema"]')) r.addEventListener("change", () => ponerTema(r.value));
  $("chk-contraste").addEventListener("change", (ev) => { ponerMarca("trad_contraste", "data-contraste", ev.target.checked); colorBarra(); });
  $("chk-quieto").addEventListener("change", (ev) => ponerMarca("trad_quieto", "data-quieto", ev.target.checked));
  $("rng-velocidad").addEventListener("input", (ev) => ponerVelocidad(ev.target.value));
  $("sel-voz").addEventListener("change", (ev) => guardar(`trad_voz_${e.idioma}`, ev.target.value));
  $("btn-probar-voz").addEventListener("click", probarVoz);
  for (const r of document.querySelectorAll('input[name="voz-tipo"]')) {
    r.addEventListener("change", () => {
      e.preferirNatural = r.value === "natural";
      guardar("trad_voz_tipo", e.preferirNatural ? "natural" : "movil");
      vaciarVoz();
      pedirNatural();
    });
  }
  $("chk-bloqueado").addEventListener("change", (ev) => {
    e.seguirBloqueado = ev.target.checked;
    guardar("trad_bloqueado", e.seguirBloqueado ? "1" : "0");
    sintonizar();
  });
  $("btn-avisar").addEventListener("click", abrirAvisar);
  $("form-clave").addEventListener("submit", enviarClave);
  $("btn-clave-cancelar").addEventListener("click", () => cerrar($("dlg-clave")));
  $("btn-cerrar-clave").addEventListener("click", () => cerrar($("dlg-clave")));
  $("btn-cerrar-avisar").addEventListener("click", () => cerrar($("dlg-avisar")));
  $("btn-cancelar-aviso").addEventListener("click", () => cerrar($("dlg-avisar")));
  $("form-avisar").addEventListener("submit", enviarAviso);
  $("btn-anuncios").addEventListener("click", abrirAnuncios);
  $("btn-cerrar-anuncios").addEventListener("click", () => cerrar($("dlg-anuncios")));
  $("btn-cerrar-mensaje").addEventListener("click", cerrarMensaje);
  $("btn-anteriores").addEventListener("click", anteriores);
  $("btn-directo").addEventListener("click", () => { e.pegado = true; alFondo(); $("btn-directo").hidden = true; });
  $("btn-tutorial").addEventListener("click", () => { cerrar($("dlg-ajustes")); abrirBienvenida(1); });
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const fuera = (ev, d) => {
      const r = d.getBoundingClientRect();
      return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
    };
    for (const d of document.querySelectorAll('dialog[closedby="any"]')) {
      let pulsadoFuera = false;
      d.addEventListener("pointerdown", (ev) => { pulsadoFuera = fuera(ev, d); });
      d.addEventListener("pointerup", (ev) => { if (pulsadoFuera && fuera(ev, d)) cerrar(d); });
    }
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", colorBarra);
  const caja = $("texto");
  caja.addEventListener("scroll", () => {
    e.pegado = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 90;
    $("btn-directo").hidden = e.pegado || e.modo !== "directo" || !e.enDirecto;
  }, { passive: true });
  document.addEventListener("click", despierto, { passive: true });
  document.addEventListener("visibilitychange", () => {
    enviar({ t: "yo", visible: document.visibilityState === "visible" });
    if (document.visibilityState !== "visible") { alOcultar(); return; }
    alVolver();
    despierto();
    if (ws && ws.readyState === WebSocket.CLOSED && !e.lleno) conectar();   // al volver a la página, sin esperar
  });
  window.addEventListener("pagehide", callar);
  vigilarNombre();
  if (!leer("trad_bienvenida")) abrirBienvenida();    // primera visita: idioma y tutorial
}

arrancar();

// ---------------------------------------------------------------- Mensaje en directo del equipo (3.8)
function vistos(clave) {
  try { return JSON.parse(leer(clave) || "[]") || []; } catch { return []; }
}

function mostrarMensaje(m) {
  clearTimeout(temporizadorMensaje);
  if (!m.id) { $("mensaje").hidden = true; return; }
  if (vistos("trad_mensajes_cerrados").includes(m.id)) return;
  const texto = $("mensaje-texto");
  texto.textContent = m.texto;
  texto.lang = m.idioma || e.base;
  texto.dir = esRTL(m.idioma) ? "rtl" : "auto";
  const orig = $("mensaje-orig");
  orig.textContent = m.orig || "";
  orig.lang = e.base;
  orig.hidden = !(m.orig && e.original);            // el original, igual que en el texto: solo si se pidió
  $("mensaje").dataset.id = String(m.id);
  $("mensaje").hidden = false;
  const queda = m.caduca * 1000 - Date.now();
  if (queda > 0) temporizadorMensaje = setTimeout(() => { $("mensaje").hidden = true; }, Math.min(queda, 2 ** 31 - 1));
  if (e.pegado) alFondo();
}

function cerrarMensaje() {
  const id = Number($("mensaje").dataset.id);
  if (Number.isSafeInteger(id)) guardar("trad_mensajes_cerrados", JSON.stringify([id, ...vistos("trad_mensajes_cerrados")].slice(0, 30)));
  $("mensaje").hidden = true;
}

// ---------------------------------------------------------------- Anuncios de la organización (3.9)
// El botón está apagado si no hay ninguno. Cuando se publica uno, se enciende con un número en un círculo rojo
// (los que aún no ha abierto), como un mensaje nuevo en el móvil.
function ponerAnuncios(lista) {
  const ahora = Date.now() / 1000;
  const vigentes = (lista || []).filter((a) => !a.caduca || a.caduca > ahora);
  const conocidos = new Set(e.anuncios.map((a) => a.id));
  const llegaUnoNuevo = e.anunciosVistos !== null && vigentes.some((a) => !conocidos.has(a.id));
  e.anuncios = vigentes;
  e.anunciosVistos = true;
  pintarAnuncios();
  if (llegaUnoNuevo && sinLeer().length) {
    const b = $("btn-anuncios");
    b.classList.remove("llega");
    void b.offsetWidth;
    b.classList.add("llega");
    if (navigator.vibrate && !document.documentElement.hasAttribute("data-quieto")) navigator.vibrate(120);
  }
}

const sinLeer = () => { const leidos = vistos("trad_anuncios_leidos"); return e.anuncios.filter((a) => !leidos.includes(a.id)); };

function pintarAnuncios() {
  const b = $("btn-anuncios");
  const n = sinLeer().length;
  b.disabled = e.anuncios.length === 0;
  const insignia = $("insignia-anuncios");
  insignia.hidden = n === 0;
  insignia.textContent = n > 9 ? "9+" : String(n);
  const t = T();
  b.setAttribute("aria-label", n ? `${t.anuncios} (${n})` : t.anuncios);
  if ("setAppBadge" in navigator) {                 // el número también en el icono de la app instalada
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  }
}

async function abrirAnuncios() {
  const lista = $("lista-anuncios");
  lista.replaceChildren(elemento("p", "detalle", T().cargando));
  abrir($("dlg-anuncios"));
  try {
    const d = await pedir(`api/anuncios?idioma=${encodeURIComponent(e.idioma)}`);
    if (!d.anuncios.length) { lista.replaceChildren(elemento("p", "detalle", T().sin_anuncios)); return; }
    const formato = new Intl.DateTimeFormat(localeInterfaz(), { weekday: "long", hour: "2-digit", minute: "2-digit" });
    lista.replaceChildren(...d.anuncios.map((a) => {
      const art = elemento("article", "anuncio");
      const cuerpo = elemento("p", "texto-anuncio", a.texto);
      cuerpo.lang = a.idioma;
      cuerpo.dir = esRTL(a.idioma) ? "rtl" : "auto";
      art.append(elemento("span", "etiqueta", formato.format(new Date(a.publicado * 1000))), cuerpo);
      if (a.orig && e.original) {
        const o = elemento("p", "orig-anuncio", a.orig);
        o.lang = e.base;
        art.append(o);
      }
      return art;
    }));
    const leidos = vistos("trad_anuncios_leidos");
    guardar("trad_anuncios_leidos", JSON.stringify([...d.anuncios.map((a) => a.id).filter((i) => Number.isSafeInteger(i) && !leidos.includes(i)),
      ...leidos].slice(0, 60)));
    pintarAnuncios();
  } catch { lista.replaceChildren(elemento("p", "detalle", T().aviso_error)); }
}
