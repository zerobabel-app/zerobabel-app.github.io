// Se carga antes que el estilo para que el tema elegido (claro, oscuro, contraste…) no parpadee al abrir.
(function () {
  try {
    var raiz = document.documentElement;
    var tema = localStorage.getItem("trad_tema");
    if (tema === "claro" || tema === "oscuro") raiz.setAttribute("data-tema", tema);
    if (localStorage.getItem("trad_contraste") === "1") raiz.setAttribute("data-contraste", "");
    if (localStorage.getItem("trad_quieto") === "1") raiz.setAttribute("data-quieto", "");
  } catch (e) { /* sin almacenamiento: tema automático */ }
  // La barra «cristal líquido» refracta con un filtro SVG que solo entienden los navegadores Chromium (Chrome, Edge,
  // Android); en los demás se queda en cristal esmerilado. ?barra=solida|cristal la cambia para comparar.
  var raiz2 = document.documentElement;
  try {
    var marcas = navigator.userAgentData && navigator.userAgentData.brands;
    if (marcas && marcas.some(function (m) { return /Chromium/.test(m.brand); })) raiz2.classList.add("filtro-svg");
    var barra = new URLSearchParams(location.search).get("barra");
    if (barra === "solida" || barra === "cristal") raiz2.setAttribute("data-barra", barra);
  } catch (e) { /* navegador antiguo: barra por defecto */ }
})();
