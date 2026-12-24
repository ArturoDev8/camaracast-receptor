'use strict';
// Receptor de Cast del prototipo: muestra el video que el teléfono ya compuso (cámara + juego) y le llega por WebRTC.
// Protocolo en README.md. Con ?dev el transporte es el relevo local (dev/relevo.mjs) en lugar del canal de Cast.
// Sin `?.` ni `??`: los Chromecast viejos traen un Chrome antiguo.
(function () {
  var ESPACIO = 'urn:x-cast:com.jzkstudios.camaracast';
  var VERSION = 1;
  var CAF = 'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';
  var DEV = /[?&]dev\b/.test(location.search);
  // ?idioma=en|es fuerza el idioma de la sala de espera (pruebas); un `hola.idioma` lo sustituye.
  var IDIOMA_URL = /[?&]idioma=([a-z]{2})/.exec(location.search);
  // ?dev&protector=5: el protector entra a los 5 s (pruebas en Chrome).
  var PLAZO_URL = DEV ? /[?&]protector=(\d+)/.exec(location.search) : null;
  var PLAZO_PROTECTOR = PLAZO_URL ? PLAZO_URL[1] * 1000 : Protector.MS;
  var VISTOS_POR_SEGUNDO = { canal: 10, senal: 5 };

  var video = document.getElementById('video');
  var estado = document.getElementById('estado');
  var detalle = document.getElementById('detalle');
  var datos = document.getElementById('datos');
  var lienzo = document.createElement('canvas');
  var pincel = lienzo.getContext('2d', { willReadFrequently: true });

  var transporte = null;
  var pc = null;
  var canal = null;
  var barras = null;
  var candidatosEnEspera = [];
  var descripcionPuesta = false;
  var ultimaSeq = -1;
  var ultimoVisto = 0;
  var previo = null;
  var ultimoEstado = '';
  var ultimaLatencia = '';
  // Estado de la sala: solo lo cambia `sucede` con Sala.suceso (sala.js, probado); aquí solo se cablea y se pinta.
  var sala = Sala.inicial(navigator.language, IDIOMA_URL ? IDIOMA_URL[1] : undefined);
  var pantalla = '';

  // --- Protector de pantalla (protector.js): `ultima` actividad, `raf` del rebote y `quieta` (el teléfono está en un menú
  // sin mano levantada). `quieto.estado`: lo último que se le contó al teléfono. ---
  var protector = { capa: document.getElementById('protector'), nombre: document.getElementById('rebote'), ultima: ahora(), raf: 0, quieta: false };
  var quieto = { video: document.getElementById('quieto'), estado: '' };

  // --- Sonido: efectos y música que pide el teléfono (`son`, `musica`); la tele cuenta si puede sonar (`audio`). ---
  var MUSICA_GANANCIA = 0.35;
  var RAMPA_S = 0.15;
  var audio = {
    ctx: null, efectos: {}, musicas: {}, cargados: 0, total: 0, sonados: {},
    musica: null, fuente: null, ganancia: null, sesion: false, enCurso: []
  };
  // Lo que vigia.js necesita y no está en `pc`/`canal`/`sala`. `ofertaDesde`: cuándo se tomó la oferta de `pc`;
  // `destapadaDesde`: cuándo la sala pasó de tapada a destapada (el plazo sin cuadros cuenta desde lo último).
  var vigia = { desconectadoDesde: null, ultimoLatido: 0, emisorFuera: false, ofertaDesde: null, destapadaDesde: null };
  // `of` de la oferta de `pc`, para lo que la tele cuenta de esa conexión fuera de sus eventos.
  var ofDePc;
  /** La tele perdió al teléfono (vigia.js) y no suena aunque haya música pedida; el motivo vive solo en `sala`. */
  function callada() { return sala.motivo !== null; }
  var VIGILAR_CADA_MS = 250;
  /** Reloj monótono del vigía: un salto del reloj de la tele (NTP) no debe callarla en falso. */
  function ahora() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }

  function exponerAudio() {
    if (!DEV) return;
    window.audio = {
      estado: audio.ctx ? audio.ctx.state : 'sin-audio', cargados: audio.cargados, total: audio.total,
      sonados: audio.sonados, musica: audio.musica, suena: audio.fuente !== null, callada: callada(),
      motivo: sala.motivo
    };
  }

  /** Solo con sesión abierta: antes del `hola` no hay a quién contarlo. Callada cuenta como `ok: false`. */
  function informarAudio() {
    exponerAudio();
    if (!audio.sesion) return;
    var estado = audio.ctx ? audio.ctx.state : 'sin-audio';
    enviarControl({
      t: 'audio', ok: estado === 'running' && audio.total > 0 && audio.cargados === audio.total && !callada(),
      estado: estado, cargados: audio.cargados, total: audio.total
    });
  }

  /** Cualquier mensaje del teléfono, por la señal o por el canal. */
  function latido() {
    vigia.ultimoLatido = ahora();
    vigia.emisorFuera = false;
  }

  /**
   * Calla la música y los efectos en curso si se perdió al teléfono (y le dice `audio` con `ok: false` por si aún lo
   * oye). Solo el `hola` (o `adios`) la deja sonar otra vez: el teléfono cortado ya suena él, y si la conexión vieja
   * revive antes de su `hola` (medido: Wi-Fi de vuelta) sonarían los dos.
   * Una conexión que no da cuadros (`sin-cuadros`) además se cierra y se le dice al teléfono con `conexion` `closed`,
   * que él ya trata como corte y reintenta (MaquinaSesion).
   */
  function vigilar() {
    if (callada()) return;
    var motivo = Vigia.motivo({
      sesion: audio.sesion, conexion: pc ? pc.connectionState : null, desconectadoDesde: vigia.desconectadoDesde,
      canal: canal ? canal.readyState : null, ultimoLatido: vigia.ultimoLatido, emisorFuera: vigia.emisorFuera,
      ofertaDesde: vigia.ofertaDesde, cuadros: sala.video, tapado: sala.tapado, destapadaDesde: vigia.destapadaDesde
    }, ahora());
    if (motivo === null) return;
    sucede({ t: 'vigia', motivo: motivo });
    if (motivo === 'sin-cuadros') {
      var of = ofDePc;
      cerrar();
      transporte.enviar({ t: 'conexion', estado: 'closed', of: of });
    }
    if (audio.ctx) {
      detenerMusica();
      audio.enCurso.forEach(function (f) { try { f.stop(); } catch (e) { /* ya terminó */ } });
    }
    audio.enCurso = [];
    contar();
  }

  /** Con el teléfono perdido el envío puede fallar (Cast sin emisor); callar no depende de que llegue. */
  function contar() {
    try { informarAudio(); } catch (e) { exponerAudio(); }
  }

  function decodificar(datos) {
    return new Promise(function (bien, mal) {
      // La forma con callbacks: los Chrome viejos de los Chromecast no devuelven promesa.
      var p = audio.ctx.decodeAudioData(datos, bien, mal);
      if (p && p.catch) p.catch(function () {});
    });
  }

  function cargarAudio() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { exponerAudio(); return; }
    audio.ctx = new Ctx();
    audio.ctx.onstatechange = informarAudio;
    fetch('sonidos/lista.json').then(function (r) { return r.json(); }).then(function (lista) {
      var pedidos = lista.efectos.map(function (id) { return [audio.efectos, id, 'son_' + id]; })
        .concat(lista.musicas.map(function (id) { return [audio.musicas, id, 'mus_' + id]; }));
      audio.total = pedidos.length;
      exponerAudio();
      pedidos.forEach(function (p) {
        fetch('sonidos/' + p[2] + '.ogg')
          .then(function (r) { return r.arrayBuffer(); })
          .then(decodificar)
          .then(function (bufer) {
            p[0][p[1]] = bufer;
            audio.cargados++;
            if (p[0] === audio.musicas && p[1] === audio.musica) arrancarMusica();
            if (audio.cargados === audio.total) informarAudio();
            else exponerAudio();
          })
          .catch(function () {});
      });
    }).catch(function () {});
  }

  function sonar(id) {
    var bufer = audio.ctx && audio.efectos.hasOwnProperty(id) ? audio.efectos[id] : null;
    if (!bufer || callada()) return;
    var fuente = audio.ctx.createBufferSource();
    fuente.buffer = bufer;
    fuente.connect(audio.ctx.destination);
    fuente.onended = function () {
      var i = audio.enCurso.indexOf(fuente);
      if (i >= 0) audio.enCurso.splice(i, 1);
    };
    audio.enCurso.push(fuente);
    fuente.start(0);
    audio.sonados[id] = (audio.sonados[id] || 0) + 1;
    exponerAudio();
  }

  function detenerMusica() {
    if (!audio.fuente) return;
    var t = audio.ctx.currentTime;
    var g = audio.ganancia.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + RAMPA_S);
    audio.fuente.stop(t + RAMPA_S);
    audio.fuente = null;
    audio.ganancia = null;
  }

  function arrancarMusica() {
    var bufer = audio.musica !== null && audio.musicas.hasOwnProperty(audio.musica) ? audio.musicas[audio.musica] : null;
    if (!bufer || audio.fuente || callada()) return;
    var t = audio.ctx.currentTime;
    audio.ganancia = audio.ctx.createGain();
    audio.ganancia.gain.setValueAtTime(0, t);
    audio.ganancia.gain.linearRampToValueAtTime(MUSICA_GANANCIA, t + RAMPA_S);
    audio.ganancia.connect(audio.ctx.destination);
    audio.fuente = audio.ctx.createBufferSource();
    audio.fuente.buffer = bufer;
    audio.fuente.loop = true;
    audio.fuente.connect(audio.ganancia);
    audio.fuente.start(t);
  }

  /** La misma música que ya suena no se reinicia; `null` calla. */
  function ponerMusica(id) {
    if (id === undefined) id = null;
    if (id === audio.musica) return;
    audio.musica = id;
    if (audio.ctx) {
      detenerMusica();
      arrancarMusica();
    }
    exponerAudio();
  }

  function canalAbierto() { return canal !== null && canal.readyState === 'open'; }

  /** Lo que no es negociación va por el canal de datos si abrió; si no, por la señalización. */
  function enviarControl(m) {
    if (canalAbierto()) canal.send(JSON.stringify(m));
    else transporte.enviar(m);
  }

  function pintarDatos() { datos.textContent = [ultimoEstado, ultimaLatencia].filter(Boolean).join('\n'); }

  /** Deja una línea en el registro del teléfono: en la tele no hay consola que mirar. */
  function registrar(texto) {
    try { transporte.enviar({ t: 'registro', m: texto }); } catch (e) { /* sin emisor no hay a quién contarlo */ }
  }

  function hayActividad() {
    protector.ultima = ahora();
    if (protector.capa.hidden) return;
    protector.capa.hidden = true;
    cancelAnimationFrame(protector.raf);
    registrar('protector off');
  }

  function ponerProtector() {
    var dpr = window.devicePixelRatio || 1;
    var nombre = protector.nombre;
    nombre.textContent = Sala.NOMBRE;
    protector.capa.hidden = false;
    var tam = { ancho: Math.ceil(nombre.offsetWidth * dpr), alto: Math.ceil(nombre.offsetHeight * dpr) };
    var e = { x: Math.round(tam.ancho / 4), y: Math.round(tam.alto / 4), dx: 1, dy: 1 };
    var color = 0;
    function cuadro() {
      e = Protector.rebotar(e, Protector.PASO_PX, { ancho: Math.round(innerWidth * dpr), alto: Math.round(innerHeight * dpr) }, tam);
      if (e.choque) color++;
      nombre.style.color = 'var(--' + Protector.color(color) + ')';
      nombre.style.transform = 'translate3d(' + e.x / dpr + 'px, ' + e.y / dpr + 'px, 0)';
      protector.raf = requestAnimationFrame(cuadro);
    }
    cuadro();
    registrar('protector on');
  }

  /** El video quieto corre siempre, también con el del teléfono puesto; si la tele lo paró, se reintenta en la siguiente vuelta. */
  function mantenerQuieto() {
    if (!quieto.video.paused) return;
    var p = quieto.video.play();
    if (p && p.catch) p.catch(function () {});
  }

  function cadaSegundo() {
    mantenerQuieto();
    var estado = 'quieto ' + (quieto.video.paused ? 'parado' : 'reproduciendo') + ' err=' + (quieto.video.error ? quieto.video.error.code : 0);
    if (audio.sesion && estado !== quieto.estado) {
      quieto.estado = estado;
      registrar(estado);
    }
    if (protector.capa.hidden && Protector.activo(pantalla, protector.quieta, protector.ultima, ahora(), PLAZO_PROTECTOR)) ponerProtector();
  }

  function sucede(m) {
    var antes = sala.tapado;
    sala = Sala.suceso(sala, m);
    if (antes && !sala.tapado) vigia.destapadaDesde = ahora();
    pintarSala();
  }

  /** Pinta lo que decide Sala.ver. */
  function pintarSala() {
    var v = Sala.ver(sala);
    if (v.pantalla !== pantalla) {
      pantalla = v.pantalla;
      hayActividad();
    }
    document.body.setAttribute('data-sala', v.pantalla);
    var t = Sala.textos(v.idioma);
    var textos = document.querySelectorAll('[data-t]');
    for (var i = 0; i < textos.length; i++) textos[i].textContent = t[textos[i].getAttribute('data-t')];
    document.getElementById('marca').textContent = Sala.NOMBRE;
    document.title = Sala.NOMBRE;
    document.documentElement.lang = v.idioma;
    estado.textContent = v.frase;
    detalle.textContent = v.detalle;
  }

  function cerrar() {
    if (canal) { canal.onmessage = null; canal = null; }
    if (pc) { pc.close(); pc = null; }
    candidatosEnEspera = [];
    descripcionPuesta = false;
    previo = null;
    ultimaSeq = -1;
    vigia.desconectadoDesde = null;
    vigia.ofertaDesde = null;
    video.srcObject = null;
    sucede({ t: 'cerrar' });
    ultimoEstado = '';
    ultimaLatencia = '';
    pintarDatos();
  }

  /** Lee el número de cuadro pintado arriba a la izquierda: [blanco][negro][bits, el más alto primero][paridad]. */
  function leerSeq() {
    if (!barras || !video.videoWidth) return null;
    var n = barras.bits + 3;
    var lado = barras.celda * video.videoWidth / barras.ancho;
    lienzo.width = n;
    lienzo.height = 1;
    // La mitad central de la franja, reducida a un píxel por celda: el navegador promedia cada celda.
    pincel.drawImage(video, 0, lado * 0.25, lado * n, lado * 0.5, 0, 0, n, 1);
    var px = pincel.getImageData(0, 0, n, 1).data;
    function luz(i) { return px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]; }
    var blanco = luz(0);
    var negro = luz(1);
    if (blanco - negro < 300) return null;
    var umbral = (blanco + negro) / 2;
    var seq = 0;
    var paridad = 0;
    for (var i = 0; i < barras.bits; i++) {
      var bit = luz(2 + i) > umbral ? 1 : 0;
      seq = seq * 2 + bit;
      paridad ^= bit;
    }
    return (luz(2 + barras.bits) > umbral ? 1 : 0) === paridad ? seq : null;
  }

  function alCuadro(_ahora, meta) {
    programarCuadro();
    // Con requestVideoFrameCallback (trae `meta`) la llamada misma es un cuadro presentado; sin él, que avance el video.
    if (pc && !sala.video && (meta || (video.readyState >= 2 && video.currentTime > 0))) sucede({ t: 'cuadro', gen: sala.gen });
    if (!pc || !barras) return;
    var t = performance.now();
    var tope = canalAbierto() ? VISTOS_POR_SEGUNDO.canal : VISTOS_POR_SEGUNDO.senal;
    if (t - ultimoVisto < 1000 / tope) return;
    var seq = leerSeq();
    if (seq === null || seq === ultimaSeq) return;
    ultimaSeq = seq;
    ultimoVisto = t;
    // `falta`: lo que aún tarda este cuadro en salir en pantalla, según el navegador.
    var falta = meta && meta.expectedDisplayTime ? Math.max(0, meta.expectedDisplayTime - t) : 0;
    enviarControl({ t: 'visto', seq: seq, falta: Math.round(falta * 10) / 10 });
  }

  function programarCuadro() {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(alCuadro);
    else requestAnimationFrame(function (t) { alCuadro(t, null); });
  }

  function alControl(m) {
    if (Protector.cuenta(m.t)) hayActividad();
    if (m.t === 'ping') enviarControl({ t: 'pong', n: m.n });
    else if (m.t === 'lat') {
      ultimaLatencia = 'latencia p50 ' + m.p50 + ' ms  p95 ' + m.p95 + ' ms  (n=' + m.n + ', ' + m.via + ')';
      pintarDatos();
    } else if (m.t === 'son') sonar(m.id);
    else if (m.t === 'musica') ponerMusica(m.id);
    else if (m.t === 'sala') sucede(m);
    else if (m.t === 'quieta') protector.quieta = m.on === true;
  }

  // `of`: número de la oferta del teléfono; se repite en lo que contesta esta conexión para que el teléfono descarte lo
  // de una conexión vieja. Sin número (teléfono anterior) no se manda nada nuevo.
  async function atenderOferta(sdp, of) {
    cerrar();
    var mia = new RTCPeerConnection({ iceServers: [] });
    pc = mia;
    ofDePc = of;
    vigia.ofertaDesde = ahora();
    // Lo que llega tarde de una conexión ya cerrada no toca la sala: Sala.suceso descarta otra generación.
    var gen = sala.gen;
    mia.ontrack = function (e) {
      if (pc !== mia) return;
      // Sin colchón: se prefiere perder un cuadro a retrasarlos todos.
      if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0;
      if ('playoutDelayHint' in e.receiver) e.receiver.playoutDelayHint = 0;
      video.srcObject = e.streams[0] || new MediaStream([e.track]);
      var arranque = video.play();
      if (arranque) arranque.catch(function (err) {
        sucede({ t: 'falloPlay', gen: gen, nombre: err && err.name, texto: String(err) });
        transporte.enviar({ t: 'error', m: 'play: ' + err });
      });
    };
    mia.ondatachannel = function (e) {
      if (pc !== mia) return;
      var mio = e.channel;
      canal = mio;
      canal.onmessage = function (msg) { latido(); alControl(JSON.parse(msg.data)); };
      canal.onclose = function () { if (canal === mio) vigilar(); };
    };
    mia.onicecandidate = function (e) { if (e.candidate) transporte.enviar({ t: 'ice', c: e.candidate.toJSON(), of: of }); };
    mia.onconnectionstatechange = function () {
      if (pc !== mia) return;
      if (mia.connectionState !== 'disconnected') vigia.desconectadoDesde = null;
      else if (vigia.desconectadoDesde === null) vigia.desconectadoDesde = ahora();
      vigilar();
      sucede({ t: 'conexion', estado: mia.connectionState, gen: gen });
      transporte.enviar({ t: 'conexion', estado: mia.connectionState, of: of });
    };
    await mia.setRemoteDescription({ type: 'offer', sdp: sdp });
    if (pc !== mia) return;
    descripcionPuesta = true;
    var enEspera = candidatosEnEspera;
    candidatosEnEspera = [];
    enEspera.forEach(agregarCandidato);
    var respuesta = await mia.createAnswer();
    await mia.setLocalDescription(respuesta);
    if (pc === mia) transporte.enviar({ t: 'respuesta', sdp: mia.localDescription.sdp, of: of });
  }

  function agregarCandidato(c) {
    pc.addIceCandidate(c).catch(function (err) { transporte.enviar({ t: 'error', m: 'ice: ' + err }); });
  }

  /** Lo que esta tele sabe recibir por WebRTC: el teléfono lo deja en su registro. */
  function codecsDeVideo() {
    try {
      return RTCRtpReceiver.getCapabilities('video').codecs
        .filter(function (c) { return !/rtx|red|ulpfec|flexfec/.test(c.mimeType); })
        .map(function (c) { return c.mimeType.replace('video/', '') + (c.sdpFmtpLine ? ' ' + c.sdpFmtpLine : ''); });
    } catch (e) {
      return ['error: ' + e];
    }
  }

  function alMensaje(m) {
    latido();
    if (Protector.cuenta(m.t)) hayActividad();
    if (m.t === 'hola') {
      cerrar();
      ponerMusica(null);
      barras = m.barras || null;
      protector.quieta = m.quieta === true;
      sucede(m);
      transporte.enviar({ t: 'listo', v: VERSION, ua: navigator.userAgent, rvfc: !!video.requestVideoFrameCallback, codecs: codecsDeVideo() });
      audio.sesion = true;
      informarAudio();
      if (audio.ctx && audio.ctx.state !== 'running') {
        var reanudar = audio.ctx.resume();
        if (reanudar) reanudar.then(informarAudio, informarAudio);
      }
    } else if (m.t === 'son' || m.t === 'musica' || m.t === 'sala' || m.t === 'quieta') {
      alControl(m);
    } else if (m.t === 'oferta') {
      atenderOferta(m.sdp, m.of).catch(function (err) { transporte.enviar({ t: 'error', m: 'oferta: ' + err }); });
    } else if (m.t === 'ice') {
      if (pc && descripcionPuesta) agregarCandidato(m.c);
      else candidatosEnEspera.push(m.c);
    } else if (m.t === 'ping') {
      transporte.enviar({ t: 'pong', n: m.n });
    } else if (m.t === 'lat') {
      alControl(m);
    } else if (m.t === 'adios') {
      cerrar();
      sucede(m);
      ponerMusica(null);
      audio.sesion = false;
      exponerAudio();
    }
  }

  /** Cada 2 s le cuenta al teléfono cómo va la recepción (promedios del intervalo, no acumulados). */
  async function informar() {
    if (!pc) return;
    var mia = pc;
    var informe = await mia.getStats();
    if (pc !== mia) return;
    var v = null;
    informe.forEach(function (r) { if (r.type === 'inbound-rtp' && r.kind === 'video') v = r; });
    if (!v) return;
    var codec = v.codecId && informe.get(v.codecId);
    function media(total, cuenta) {
      if (!previo || v[cuenta] === previo[cuenta]) return 0;
      return Math.round((v[total] - previo[total]) / (v[cuenta] - previo[cuenta]) * 10000) / 10;
    }
    var m = {
      t: 'estado',
      sala: pantalla,
      fps: v.framesPerSecond || 0,
      w: v.frameWidth || 0,
      h: v.frameHeight || 0,
      bufferMs: media('jitterBufferDelay', 'jitterBufferEmittedCount'),
      decodMs: media('totalDecodeTime', 'framesDecoded'),
      perdidos: v.packetsLost || 0,
      descartados: v.framesDropped || 0,
      codec: codec ? codec.mimeType : '',
      decod: v.decoderImplementation || '',
      canal: canalAbierto()
    };
    previo = v;
    ultimoEstado = m.w + 'x' + m.h + '  ' + m.fps + ' fps  ' + m.codec + '  colchón ' + m.bufferMs + ' ms  decod ' + m.decodMs + ' ms';
    pintarDatos();
    enviarControl(m);
  }

  function cargarGuion(src) {
    return new Promise(function (bien, mal) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = bien;
      s.onerror = function () { mal(new Error('no cargó ' + src)); };
      document.head.appendChild(s);
    });
  }

  async function transporteCast() {
    await cargarGuion(CAF);
    var marco = cast.framework;
    var ctx = marco.CastReceiverContext.getInstance();
    var emisor = null;
    var opciones = new marco.CastReceiverOptions();
    opciones.customNamespaces = {};
    opciones.customNamespaces[ESPACIO] = marco.system.MessageType.STRING;
    // No hay reproductor de Cast en marcha: sin esto el receptor se cerraría solo a los 5 min.
    opciones.disableIdleTimeout = true;
    opciones.skipPlayersLoad = true;
    // start() antes que el oyente: al revés el marco da el espacio por JSON y rechaza el tipo STRING.
    ctx.start(opciones);
    ctx.addCustomMessageListener(ESPACIO, function (e) {
      emisor = e.senderId;
      alMensaje(JSON.parse(e.data));
    });
    // Si se va el teléfono con el que habla, calla; sin teléfonos conectados la tele vuelve a su pantalla.
    ctx.addEventListener(marco.system.EventType.SENDER_DISCONNECTED, function (e) {
      if (e && e.senderId === emisor) {
        vigia.emisorFuera = true;
        vigilar();
      }
      if (ctx.getSenders().length === 0) window.close();
    });
    return { enviar: function (m) { if (emisor) ctx.sendCustomMessage(ESPACIO, emisor, JSON.stringify(m)); } };
  }

  function transporteDev() {
    var cola = Promise.resolve();
    (async function escuchar() {
      for (;;) {
        try {
          var r = await fetch('/recibir?soy=tv');
          (await r.json()).forEach(alMensaje);
        } catch (e) {
          await new Promise(function (ok) { setTimeout(ok, 500); });
        }
      }
    })();
    // En fila: dos POST sueltos pueden llegar al revés.
    return { enviar: function (m) {
      cola = cola.then(function () { return fetch('/enviar?para=tel', { method: 'POST', body: JSON.stringify(m) }); })
        .catch(function () {});
    } };
  }

  (async function () {
    pintarSala();
    if (typeof RTCPeerConnection === 'undefined') sucede({ t: 'sinRtc' });
    cargarAudio();
    transporte = DEV ? transporteDev() : await transporteCast();
    programarCuadro();
    setInterval(function () { informar().catch(function () {}); }, 2000);
    setInterval(vigilar, VIGILAR_CADA_MS);
    setInterval(cadaSegundo, 1000);
  })().catch(function (err) {
    sucede({ t: 'sinCast', texto: err.message });
  });
})();
