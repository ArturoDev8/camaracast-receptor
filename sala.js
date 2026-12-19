'use strict';
// Decide qué pantalla ve la tele y en qué idioma. Función pura (sin DOM): la usa receptor.js y la prueba dev/sala.test.mjs.
// Sin `?.` ni `??`: los Chromecast y las LG traen un Chrome antiguo.
(function (raiz) {
  var TEXTOS = {
    es: {
      titular: 'Tu sala es el escenario', conectando: 'Conectando con tu teléfono…', reconectando: 'Buscando al teléfono…',
      elige: 'Elige un juego en el teléfono', mientras: 'Mientras tanto',
      paso1: 'Apoya el teléfono horizontal bajo la tele.', paso2: 'Aléjate dos metros.', paso3: 'Que se te vea de la cabeza a los pies.',
      privacidad: 'El video no se graba ni sale de tu Wi-Fi.', errorTitulo: 'Algo salió mal',
      errorAyuda: 'Cierra la app en el teléfono y vuelve a transmitir a esta tele.',
      sinPlay: 'La tele no pudo reproducir el video', sinCast: 'La tele no pudo iniciar el receptor', sinRtc: 'Esta tele no puede recibir video'
    },
    en: {
      titular: 'Your living room is the stage', conectando: 'Connecting to your phone…', reconectando: 'Looking for your phone…',
      elige: 'Pick a game on your phone', mientras: 'Meanwhile',
      paso1: 'Rest the phone sideways under the TV.', paso2: 'Step back two meters.', paso3: 'Make sure we see you from head to toe.',
      privacidad: 'The video is not recorded and never leaves your Wi-Fi.', errorTitulo: 'Something went wrong',
      errorAyuda: 'Close the app on your phone and cast to this TV again.',
      sinPlay: 'The TV could not play the video', sinCast: 'The TV could not start the receiver', sinRtc: 'This TV cannot receive video'
    }
  };

  var Sala = {
    /** Nombre provisional de la app: sale de aquí y de ningún otro lugar. */
    NOMBRE: 'CámaraCast',

    textos: function (idioma) { return TEXTOS[idioma] || TEXTOS.es; },

    /**
     * `e`: `error` (string o null), `hola` (hubo `hola` y no `adios`), `video` (hay pista y se reproduce), `conexion`
     * (`connectionState` o null), `motivo` (lo de `Vigia.motivo`; no nulo = se perdió al teléfono) y `tapado` (el
     * teléfono pidió la sala encima del video). Devuelve 'error' | 'reconectando' | 'video' | 'conectando' | 'espera'.
     */
    pantalla: function (e) {
      if (e.error) return 'error';
      if (!e.hola) return 'espera';
      if (e.motivo || (e.video && (e.conexion === 'disconnected' || e.conexion === 'failed'))) return 'reconectando';
      if (e.video) return e.tapado ? 'espera' : 'video';
      return 'conectando';
    },

    /** `deHola`: `hola.idioma`; `deNavegador`: `navigator.language`. Por defecto español. */
    idioma: function (deHola, deNavegador) {
      var f = function (s) { return typeof s === 'string' ? s.slice(0, 2).toLowerCase() : ''; };
      var h = f(deHola);
      if (h === 'es' || h === 'en') return h;
      return f(deNavegador) === 'en' ? 'en' : 'es';
    }
  };
  if (typeof module === 'object' && module.exports) module.exports = Sala;
  else raiz.Sala = Sala;
})(this);
