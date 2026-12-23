// Página de privacidad: el texto completo está en español y en inglés. Se muestra el del móvil (español si el móvil
// está en español, inglés en cualquier otro caso) y se puede cambiar con los dos botones. Sin JavaScript se ven los dos.
import * as lejos from "./lejos.js";

// En la página fija del QR, los datos del responsable los da el ordenador de la sala. Traen algo de formato, pero esa
// página es de todas las instalaciones y no se fía: no se interpreta como HTML. Se trocea a mano y se crean solo unas
// pocas etiquetas, sin ningún atributo (salvo el correo de contacto); lo demás se queda en texto.
const PERMITIDAS = new Set(["p", "ul", "li", "strong", "br", "span"]);
const ENTIDADES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&amp;": "&" };
function montar(texto) {
  const raiz = document.createDocumentFragment();
  const pila = [{ etiqueta: "", nodo: raiz }];
  for (const trozo of texto.slice(0, 20000).split(/(<[^<>]*>)/)) {
    const dentro = pila[pila.length - 1].nodo;
    const m = /^<(\/?)([a-z]+)([^<>]*)>$/i.exec(trozo);
    if (!m) { dentro.append(trozo.replace(/&(?:lt|gt|quot|amp|#x27);/g, (x) => ENTIDADES[x])); continue; }
    const etiqueta = m[2].toLowerCase();
    if (m[1]) { if (pila.length > 1 && pila[pila.length - 1].etiqueta === etiqueta) pila.pop(); continue; }
    const correo = etiqueta === "a" && /^ href="mailto:([^"\s?&<>]+@[^"\s?&<>]+)"$/.exec(m[3]);
    if ((!correo && !PERMITIDAS.has(etiqueta)) || pila.length > 6) continue;
    const nuevo = document.createElement(etiqueta);
    if (correo) nuevo.href = `mailto:${correo[1]}`;
    dentro.append(nuevo);
    if (etiqueta !== "br") pila.push({ etiqueta, nodo: nuevo });
  }
  return raiz;
}
async function rellenar() {
  await lejos.asegurar();
  const r = await fetch(lejos.ruta("api/privacidad"), { credentials: "omit" });
  if (!r.ok) return;
  const datos = await r.json();
  for (const hueco of document.querySelectorAll("[data-dato]")) {
    const valor = Object.hasOwn(datos, hueco.dataset.dato) ? datos[hueco.dataset.dato] : null;
    if (typeof valor === "string") hueco.replaceChildren(montar(valor));
  }
}

const TEXTOS = {
  es: { volver: "Volver a la traducción", titulo: "Privacidad y aviso legal" },
  en: { volver: "Back to the translation", titulo: "Privacy and legal notice" },
};

function elegido() {
  const pedido = new URLSearchParams(location.search).get("idioma");
  if (pedido === "es" || pedido === "en") return pedido;
  for (const l of navigator.languages || [navigator.language || ""]) {
    if (String(l).toLowerCase().startsWith("es")) return "es";
  }
  return "en";
}

function mostrar(idioma) {
  document.documentElement.lang = idioma;
  document.title = TEXTOS[idioma].titulo;
  document.getElementById("txt-volver").textContent = TEXTOS[idioma].volver;
  for (const a of document.querySelectorAll("main.doc > article")) a.hidden = a.lang !== idioma;
  for (const b of document.querySelectorAll(".doc-idiomas button")) {
    b.setAttribute("aria-pressed", String(b.dataset.idioma === idioma));
  }
}

const grupo = document.querySelector(".doc-idiomas");
grupo.hidden = false;
for (const b of grupo.querySelectorAll("button")) b.addEventListener("click", () => mostrar(b.dataset.idioma));
mostrar(elegido());
if (lejos.activo) {
  document.getElementById("volver").hash = lejos.enlace();
  rellenar().catch(() => {});
}
