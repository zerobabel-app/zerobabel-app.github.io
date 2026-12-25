// El enlace del panel de un servidor sin dirección propia (en la página fija, panel.html). Busca dónde está hoy el
// servidor, comprueba que es él y lleva allí. Aquí no se escribe ninguna contraseña: eso se hace ya en el servidor.
import * as lejos from "./lejos.js";
import { instalarInterfaz } from "./interfaz.js";
instalarInterfaz();

const $ = (id) => document.getElementById(id);
function decir(estado, detalle) { $("estado").textContent = estado; $("detalle").textContent = detalle; }

if (!lejos.codigo) decir("A este enlace le falta un trozo", "Cópialo entero: termina en unas letras después de una almohadilla (#).");
else {
  lejos.asegurar(false, () => decir("Buscando tu servidor…", "Si está apagado o sin internet, se abrirá solo cuando vuelva."))
    .then(() => { location.replace(lejos.puertaDelPanel()); });
}
