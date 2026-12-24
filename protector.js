'use strict';
// Protector de pantalla propio (el de Mi Baraja Lotería y Dadivoso): plazo, rebote y color siguiente. Puro, sin DOM:
// lo cablea receptor.js y lo prueba dev/protector.test.mjs. Sin `?.` ni `??`: las teles traen un Chrome antiguo.
(function (raiz) {
  // Lo que cuenta como que alguien usa la app; `ping`, `lat` e `ice` llegan solos y no cuentan.
  var ACTIVIDAD = { hola: 1, oferta: 1, sala: 1, son: 1, musica: 1, quieta: 1, adios: 1 };
  var COLORES = ['coral', 'mango', 'menta'];

  /** Un eje: recorta al límite vigente, avanza `paso` y se refleja en [0, max]. */
  function eje(p, d, paso, max) {
    p = Math.min(Math.max(p, 0), max);
    var n = p + d * paso;
    var choque = n < 0 || n > max;
    if (n < 0) { n = -n; d = 1; } else if (n > max) { n = 2 * max - n; d = -1; }
    return { p: Math.min(Math.max(n, 0), max), d: d, choque: choque };
  }

  var Protector = {
    MS: 300000,
    /** Por cuadro, en px físicos: enteros, para no emborronar el texto. */
    PASO_PX: 1,

    cuenta: function (tipo) { return ACTIVIDAD.hasOwnProperty(tipo); },

    /** Nunca sobre una partida; sobre el video, solo si el teléfono dijo `quieta` (un menú sin mano levantada). */
    activo: function (pantalla, quieta, ultimaMs, ahoraMs, plazoMs) {
      return (pantalla !== 'video' || quieta) && ahoraMs - ultimaMs >= plazoMs;
    },

    /** `e`: {x, y, dx, dy}; `lim` y `tam`: {ancho, alto}; todo en px físicos. */
    rebotar: function (e, paso, lim, tam) {
      var x = eje(e.x, e.dx, paso, Math.max(0, lim.ancho - tam.ancho));
      var y = eje(e.y, e.dy, paso, Math.max(0, lim.alto - tam.alto));
      return { x: x.p, y: y.p, dx: x.d, dy: y.d, choque: x.choque || y.choque };
    },

    color: function (n) { return COLORES[n % COLORES.length]; }
  };
  if (typeof module === 'object' && module.exports) module.exports = Protector;
  else raiz.Protector = Protector;
})(this);
