'use strict';
// Decide si la tele debe callar porque perdió al teléfono. Función pura: la usa receptor.js y la prueba
// dev/vigia.test.mjs en Node. Sin `?.` ni `??`: los Chromecast y las LG traen un Chrome antiguo.
(function (raiz) {
  var Vigia = {
    /** `disconnected` de WebRTC más de esto: el teléfono también lo da por cortado a los 2 s (README, «Sesión»). */
    DESCONECTADO_MS: 2000,
    /** Sin ningún mensaje del teléfono (manda un `ping` por segundo) durante esto. */
    SIN_LATIDO_MS: 5000,

    /**
     * `e`: `sesion` (hubo `hola` y no `adios`), `conexion` (`connectionState` o null sin conexión), `desconectadoDesde`
     * (ms en que pasó a `disconnected`), `canal` (`readyState` del canal `ctl` o null sin canal), `ultimoLatido` (ms
     * del último mensaje del teléfono) y `emisorFuera` (Cast avisó que el emisor se fue). Devuelve el motivo para
     * callar o null.
     */
    motivo: function (e, ahora) {
      if (!e.sesion) return null;
      if (e.emisorFuera) return 'emisor-desconectado';
      if (e.conexion === 'failed' || e.conexion === 'closed') return 'conexion-' + e.conexion;
      if (e.conexion === 'disconnected' && e.desconectadoDesde !== null && ahora - e.desconectadoDesde >= Vigia.DESCONECTADO_MS) {
        return 'desconectada';
      }
      if (e.canal === 'closing' || e.canal === 'closed') return 'canal-cerrado';
      if (ahora - e.ultimoLatido >= Vigia.SIN_LATIDO_MS) return 'sin-latido';
      return null;
    }
  };
  if (typeof module === 'object' && module.exports) module.exports = Vigia;
  else raiz.Vigia = Vigia;
})(this);
