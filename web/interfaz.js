// Idioma del panel, del emisor y de la entrada. Las páginas están escritas en español; este módulo cambia sus textos al
// idioma elegido con un diccionario (web/interfaz/<idioma>.json) sin tocar el resto del código:
//   - "textos": frase exacta en español -> traducción;
//   - "patrones": frases con huecos ({1}, {2}…: números, nombres) -> traducción con los mismos huecos;
//   - "trozos": partes sueltas que se cambian dentro de un texto más largo (plurales compuestos).
// Lo que dicen las personas (transcripción, avisos, nombres de salas) no se toca: va en elementos con su propio
// atributo lang, con translate="no" o con la clase «texto». Si falta una frase en el diccionario, sale en español.

export const IDIOMAS_INTERFAZ = [["es", "Español"], ["en", "English"], ["pt", "Português"], ["fr", "Français"],
  ["de", "Deutsch"], ["it", "Italiano"], ["nl", "Nederlands"], ["pl", "Polski"], ["ro", "Română"], ["ru", "Русский"],
  ["uk", "Українська"], ["zh", "中文"]];
const CLAVE = "zb-idioma-interfaz";
// La ventana del programa de PC abre el panel con ?idioma=xx la primera vez: el idioma elegido al instalar.
try {
  const u = new URL(location.href);
  const pedido = u.searchParams.get("idioma");
  if (pedido !== null) {
    if (IDIOMAS_INTERFAZ.some(([c]) => c === pedido)) localStorage.setItem(CLAVE, pedido);
    u.searchParams.delete("idioma");
    history.replaceState(history.state, "", u.pathname + u.search + u.hash);
  }
} catch { /* sin almacenamiento */ }
const ATRIBUTOS = ["aria-label", "placeholder", "title", "alt"];

export function idiomaInterfaz() {
  const guardado = localStorage.getItem(CLAVE);
  if (guardado && IDIOMAS_INTERFAZ.some(([c]) => c === guardado)) return guardado;
  const del_navegador = (navigator.language || "es").slice(0, 2).toLowerCase();
  return IDIOMAS_INTERFAZ.some(([c]) => c === del_navegador) ? del_navegador : "es";
}

// Para fechas y números: «es-ES» en español, el del navegador si coincide con el idioma elegido.
export function localeInterfaz() {
  const i = idiomaInterfaz();
  if (i === "es") return "es-ES";
  const nav = navigator.language || i;
  return nav.toLowerCase().startsWith(i) ? nav : i;
}

export function cambiarIdiomaInterfaz(codigo) {
  localStorage.setItem(CLAVE, codigo);
  location.reload();
}

const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const limpio = (t) => t.replace(/\s+/g, " ").trim();

function preparar(dic) {
  const textos = new Map(Object.entries(dic.textos || {}).map(([k, v]) => [limpio(k), v]));
  const patrones = Object.entries(dic.patrones || {}).map(([k, v]) => {
    const huecos = [];
    const re = escapar(limpio(k)).replace(/\\\{(\d+)\\\}/g, (_, n) => { huecos.push(Number(n)); return "(.+?)"; });
    return { re: new RegExp(`^${re}$`), huecos, v, fijo: limpio(k).replace(/\{\d+\}/g, "").length };
  }).sort((a, b) => b.fijo - a.fijo);           // primero los más concretos: «Voz a texto: {1}» antes que «Voz {1}»
  const trozos = Object.entries(dic.trozos || {}).map(([k, v]) => [new RegExp(k, "g"), v]);
  return { textos, patrones, trozos };
}

function traducir(d, original) {
  const t = limpio(original);
  if (!t || !/[A-Za-zÁÉÍÓÚáéíóúñÑ¿¡]/.test(t)) return null;
  const exacto = d.textos.get(t);
  if (exacto !== undefined) return exacto;
  for (const p of d.patrones) {
    const m = p.re.exec(t);
    if (!m) continue;
    return p.v.replace(/\{(\d+)\}/g, (_, n) => {
      const valor = m[p.huecos.indexOf(Number(n)) + 1] ?? "";
      return d.textos.get(valor) ?? traducirTrozos(d, valor) ?? valor;
    });
  }
  return traducirTrozos(d, t);
}

function traducirTrozos(d, t) {
  let r = t, cambio = false;
  for (const [re, v] of d.trozos) {
    re.lastIndex = 0;
    if (re.test(r)) { re.lastIndex = 0; r = r.replace(re, v); cambio = true; }
  }
  return cambio ? r : null;
}

// ¿Este elemento es contenido de las personas (no se traduce)?
function esContenido(el, deTexto = true) {
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    if (e.getAttribute("translate") === "no" || e.hasAttribute("lang") || e.classList.contains("texto")) return true;
    if (deTexto && (e.tagName === "SCRIPT" || e.tagName === "STYLE" || e.tagName === "TEXTAREA")) return true;
  }
  return false;
}

function cambiarTexto(d, nodo) {
  if (!nodo.parentElement || esContenido(nodo.parentElement)) return;
  const nuevo = traducir(d, nodo.data);
  if (nuevo === null) return;
  const inicio = nodo.data.match(/^\s*/)[0], fin = nodo.data.match(/\s*$/)[0];
  const completo = inicio + nuevo + fin;
  if (completo !== nodo.data) nodo.data = completo;
}

function cambiarAtributos(d, el) {
  if (esContenido(el, false)) return;
  for (const a of ATRIBUTOS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const nuevo = traducir(d, v);
    if (nuevo !== null && nuevo !== v) el.setAttribute(a, nuevo);
  }
  if (el.tagName === "INPUT" && (el.type === "button" || el.type === "submit") && el.value) {
    const nuevo = traducir(d, el.value);
    if (nuevo !== null) el.value = nuevo;
  }
}

function recorrer(d, raiz) {
  if (raiz.nodeType === Node.TEXT_NODE) { cambiarTexto(d, raiz); return; }
  if (raiz.nodeType !== Node.ELEMENT_NODE) return;
  cambiarAtributos(d, raiz);
  const paseo = document.createTreeWalker(raiz, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = paseo.nextNode(); n; n = paseo.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) cambiarTexto(d, n);
    else cambiarAtributos(d, n);
  }
}

let listo = null;

// Carga el diccionario y deja la página traduciéndose sola (también lo que se pinte después).
export function instalarInterfaz() {
  if (listo) return listo;
  const idioma = idiomaInterfaz();
  if (idioma === "es") return (listo = Promise.resolve(null));
  listo = fetch(new URL(`interfaz/${idioma}.json`, import.meta.url))
    .then((r) => (r.ok ? r.json() : null))
    .then((dic) => {
      if (!dic) return null;
      const d = preparar(dic);
      document.documentElement.lang = idioma;
      document.title = traducir(d, document.title) ?? document.title;
      recorrer(d, document.body);
      new MutationObserver((cambios) => {
        for (const c of cambios) {
          if (c.type === "characterData") cambiarTexto(d, c.target);
          else if (c.type === "attributes") cambiarAtributos(d, c.target);
          else for (const n of c.addedNodes) recorrer(d, n);
        }
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
      const titulo = document.querySelector("title");
      if (titulo) new MutationObserver(() => {
        const t = traducir(d, document.title);
        if (t !== null && t !== document.title) document.title = t;
      }).observe(titulo, { childList: true, characterData: true, subtree: true });
      window.zbTraducir = (t) => traducir(d, t) ?? t;
      return d;
    })
    .catch(() => null);
  return listo;
}

// Para textos que no pasan por la página o que hay que partir antes de ponerlos (web/confirmar.js).
export const tr = (t) => (window.zbTraducir ? window.zbTraducir(t) : t);

// Un desplegable para elegir el idioma; se pone dentro de `caja`.
export function selectorIdioma(caja, etiqueta = "Idioma del panel") {
  const sel = document.createElement("select");
  sel.className = "selector-idioma";
  sel.setAttribute("aria-label", etiqueta);
  const actual = idiomaInterfaz();
  for (const [c, n] of IDIOMAS_INTERFAZ) {
    const o = document.createElement("option");
    o.value = c; o.textContent = n; o.selected = c === actual;
    o.setAttribute("translate", "no");
    sel.append(o);
  }
  sel.addEventListener("change", () => cambiarIdiomaInterfaz(sel.value));
  caja.append(sel);
  return sel;
}
