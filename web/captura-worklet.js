// Captura de audio en el navegador: recibe el audio a la frecuencia que dé el equipo, lo deja en mono a 16 kHz y lo
// entrega en bloques de 100 ms (PCM de 16 bits) listos para enviar.
const DESTINO = 16000;
const BLOQUE = 1600;

// Filtro paso bajo de segundo orden (para no meter ruido al bajar la frecuencia de muestreo).
function pasoBajo(corte, frecuencia) {
  const w = (2 * Math.PI * corte) / frecuencia;
  const alfa = Math.sin(w) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w);
  const a0 = 1 + alfa;
  return {
    b0: (1 - cos) / 2 / a0, b1: (1 - cos) / a0, b2: (1 - cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alfa) / a0,
    x1: 0, x2: 0, y1: 0, y2: 0,
  };
}

function filtrar(f, x) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
  return y;
}

class Captura extends AudioWorkletProcessor {
  constructor() {
    super();
    this.razon = sampleRate / DESTINO;             // muestras de entrada por cada una de salida
    this.directo = Math.abs(this.razon - 1) < 1e-6;
    this.filtros = this.directo ? [] : [pasoBajo(7000, sampleRate), pasoBajo(7000, sampleRate)];
    this.posicion = 0;                             // dónde cae la siguiente muestra de salida, en muestras de entrada
    this.ultima = 0;
    this.bloque = new Int16Array(BLOQUE);
    this.lleno = 0;
    this.pico = 0;
  }

  sacar(valor) {
    const v = Math.max(-1, Math.min(1, valor));
    const absoluto = Math.abs(v);
    if (absoluto > this.pico) this.pico = absoluto;
    this.bloque[this.lleno] = v < 0 ? v * 32768 : v * 32767;
    this.lleno += 1;
    if (this.lleno === BLOQUE) {
      const listo = this.bloque;
      this.port.postMessage({ pcm: listo.buffer, pico: this.pico }, [listo.buffer]);
      this.bloque = new Int16Array(BLOQUE);
      this.lleno = 0;
      this.pico = 0;
    }
  }

  process(entradas) {
    const canales = entradas[0];
    if (!canales || !canales.length || !canales[0].length) return true;
    const n = canales[0].length;
    for (let i = 0; i < n; i += 1) {
      let x = 0;
      for (let c = 0; c < canales.length; c += 1) x += canales[c][i];
      x /= canales.length;                         // mono: media de los canales
      if (this.directo) { this.sacar(x); continue; }
      for (const f of this.filtros) x = filtrar(f, x);
      // Interpolación lineal entre la muestra anterior y esta.
      while (this.posicion < 1) {
        this.sacar(this.ultima + (x - this.ultima) * this.posicion);
        this.posicion += this.razon;
      }
      this.posicion -= 1;
      this.ultima = x;
    }
    return true;
  }
}

registerProcessor("captura", Captura);
