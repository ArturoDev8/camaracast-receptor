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
     * `e`: `error` (string o null), `hola` (hubo `hola` y no `adios`), `video` (la conexión ya presentó un cuadro), `conexion`
     * (`connectionState` o null), `motivo` (lo de `Vigia.motivo`; no nulo = se perdió al teléfono) y `tapado` (el
     * teléfono pidió la sala encima del video). Devuelve 'error' | 'reconectando' | 'video' | 'conectando' | 'espera'.
     */
    pantalla: function (e) {
      if (e.error) return 'error';
      if (!e.hola) return 'espera';
      if (e.motivo || (e.video && (e.conexion === 'disconnected' || e.conexion === 'failed'))) return 'reconectando';
      if (e.video) return e.tapado ? 'espera' : 'video';
      // Tapada no se esperan cuadros (cámara apagada en los menús): con la conexión hecha basta.
      return e.tapado && e.conexion === 'connected' ? 'espera' : 'conectando';
    },

    /** `deHola`: `hola.idioma`; `deNavegador`: `navigator.language`. Por defecto español. */
    idioma: function (deHola, deNavegador) {
      var f = function (s) { return typeof s === 'string' ? s.slice(0, 2).toLowerCase() : ''; };
      var h = f(deHola);
      if (h === 'es' || h === 'en') return h;
      return f(deNavegador) === 'en' ? 'en' : 'es';
    },

    /**
     * Estado de la sala antes de cualquier mensaje. `error`/`fijo`: `{clave, texto}` (clave de TEXTOS); `fijo` no lo
     * borra ningún `hola` (tele sin WebRTC). `gen`: generación de la conexión; sube en cada `cerrar`, y los sucesos de
     * una conexión (`conexion`, `cuadro`, `falloPlay`) traen la suya para descartar los que llegan tarde de una vieja.
     */
    inicial: function (navegador, idiomaUrl) {
      return {
        error: null, fijo: null, hola: false, video: false, tapado: false, conexion: null, motivo: null, gen: 0,
        navegador: navegador, idioma: Sala.idioma(idiomaUrl, navegador)
      };
    },

    /** Devuelve el estado nuevo tras el suceso `m` (un mensaje del teléfono o algo que pasó en la tele); no toca `s`. */
    suceso: function (s, m) {
      var n = {};
      for (var k in s) if (s.hasOwnProperty(k)) n[k] = s[k];
      var vigente = m.gen === s.gen;
      if (m.t === 'hola') {
        n.hola = true;
        n.tapado = m.sala === true;
        n.idioma = Sala.idioma(m.idioma, s.navegador);
        n.error = null;
        n.motivo = null;
      } else if (m.t === 'sala') n.tapado = m.on === true;
      else if (m.t === 'adios') {
        n.hola = false;
        n.tapado = false;
        n.motivo = null;
      } else if (m.t === 'cerrar') {
        n.gen = s.gen + 1;
        n.video = false;
        n.conexion = null;
      } else if (m.t === 'conexion') {
        if (vigente) n.conexion = m.estado;
      } else if (m.t === 'cuadro') {
        // Solo un cuadro presentado es video: la pista (`ontrack`) llega al aplicar la oferta, aunque nunca conecte.
        if (vigente) n.video = true;
      } else if (m.t === 'falloPlay') {
        // AbortError: otra carga (oferta u `hola` nuevos) interrumpió ese play(); no es un fallo de la tele.
        if (vigente && m.nombre !== 'AbortError') {
          n.video = false;
          n.error = { clave: 'sinPlay', texto: m.texto };
        }
      } else if (m.t === 'vigia') n.motivo = m.motivo;
      else if (m.t === 'sinRtc') n.fijo = { clave: 'sinRtc', texto: '' };
      else if (m.t === 'sinCast') n.error = { clave: 'sinCast', texto: m.texto };
      return n;
    },

    /** Lo que se pinta: pantalla, frase bajo el titular, detalle del error e idioma. */
    ver: function (s) {
      var t = Sala.textos(s.idioma);
      var falla = s.fijo || s.error;
      var pantalla = Sala.pantalla({
        error: falla ? 'si' : null, hola: s.hola, video: s.video, conexion: s.conexion, motivo: s.motivo, tapado: s.tapado
      });
      var frase = { reconectando: t.reconectando, conectando: t.conectando, espera: s.hola ? t.elige : '' };
      return {
        pantalla: pantalla,
        frase: frase[pantalla] || '',
        detalle: falla ? t[falla.clave] + (falla.texto ? ': ' + falla.texto : '') : '',
        idioma: s.idioma
      };
    }
  };
  if (typeof module === 'object' && module.exports) module.exports = Sala;
  else raiz.Sala = Sala;
})(this);
