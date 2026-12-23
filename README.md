# Zerobabel: la página del QR

Es la página que se abre al escanear el QR de una sala que usa Zerobabel por internet. Es la misma para todas las
instalaciones: solo son archivos, no hay ningún servidor detrás y aquí no se guarda nada de nadie.

El código de la sala va detrás de la almohadilla (#) de la dirección, y esa parte los navegadores no la envían. Con ese
código, la página encuentra el ordenador de la sala y habla con él.

These are the static files opened by the QR code of a Zerobabel room. No server, no data stored here.

- No edites estos archivos a mano: se generan con el programa (`python -m herramientas.pagina_fija`).
- Licencia: AGPL-3.0 (`LICENSE`). Letras Inter y Literata: SIL Open Font License 1.1 (`web/fuentes/OFL-*.txt`).
  Iconos Phosphor: MIT (`LICENSE-iconos-phosphor.txt`).
