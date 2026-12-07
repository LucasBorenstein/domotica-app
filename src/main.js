// --- CONFIGURACIÓN INICIAL, SANITIZACIÓN Y VALIDACIÓN DE ROL EN SERVIDOR ---
let stackPantallas = ['inicio'];
const idiomasDisponibles = ['es', 'en', 'pt', 'de', 'fr', 'it', 'zh'];
let esAdminVerificadoServidor = false;

function escaparHTML(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function normalizarNexoID(rawId, fallbackUid = "") {
    let limpio = String(rawId || "").trim().replace(/[^a-zA-Z0-9_.-]/g, '_');
    if (limpio) return limpio;
    if (fallbackUid) {
        return `hogar_${String(fallbackUid).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
    }
    return "";
}

function obtenerIdInvitadoTemporal() {
    let guestId = sessionStorage.getItem('nexo_guest_id');
    if (!guestId) {
        guestId = "invitado_" + Math.random().toString(16).slice(2, 10);
        sessionStorage.setItem('nexo_guest_id', guestId);
    }
    return guestId;
}

function esUsuarioMaestro() {
    return esAdminVerificadoServidor === true;
}

async function verificarRolServidorFirebase(uid) {
    if (!uid) {
        esAdminVerificadoServidor = false;
        return false;
    }
    try {
        const doc = await firebase.firestore().collection("usuarios").doc(uid).get();
        if (doc.exists) {
            const data = doc.data();
            esAdminVerificadoServidor = (data.rol === "admin");
            if (data.mqttUser && data.mqttPass) {
                sessionStorage.setItem('nexo_mqtt_u', data.mqttUser);
                sessionStorage.setItem('nexo_mqtt_p', data.mqttPass);
            }
        } else {
            esAdminVerificadoServidor = false;
        }
    } catch (e) {
        esAdminVerificadoServidor = false;
    }

    const panelMaestro = document.getElementById('panel-usuario-maestro');
    if (panelMaestro) {
        panelMaestro.style.display = esAdminVerificadoServidor ? 'block' : 'none';
    }
    if (!esAdminVerificadoServidor) {
        localStorage.removeItem('nexoSandboxActivo');
        const badge = document.getElementById('badge-modo-maestro');
        if (badge) badge.style.display = 'none';
    }
    return esAdminVerificadoServidor;
}

function obtenerNexoIDActivo() {
    if (esUsuarioMaestro() && localStorage.getItem('nexoSandboxActivo') === 'true') {
        return "master_sandbox";
    }
    const guardado = localStorage.getItem('nexoID');
    if (guardado && guardado !== "null" && guardado !== "undefined") {
        return guardado;
    }
    return "";
}

function obtenerTopicoNexoID() {
    return obtenerNexoIDActivo() || obtenerIdInvitadoTemporal();
}

function limpiarEstadoHogarEnPantalla() {
    ['lista-escenas', 'lista-tomas', 'lista-termicos', 'lista-cerraduras'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = "";
    });
    dispositivosDetectados = {};
    idsVinculadosEnHogar.clear();
    estadoOnlineDispositivos = {};
    renderizarRadarDetectados();
}

async function sincronizarPerfilYDispositivosCliente(user, nombreSugerido = "", fotoSugerida = "") {
    if (!user) return "";
    const db = firebase.firestore();
    const docRef = db.collection("usuarios").doc(user.uid);
    const docSnap = await docRef.get();

    const emailActual = user.email || localStorage.getItem('nexoEmail') || "";
    const emailNormalizado = normalizarNexoID(emailActual);
    const idPorDefecto = emailNormalizado || normalizarNexoID("", user.uid);

    let nexoFinal = "";
    let nombreFinal = nombreSugerido || user.displayName || localStorage.getItem('nexoNombre') || emailActual || "Usuario NEXO";
    let fotoFinal = fotoSugerida || user.photoURL || localStorage.getItem('nexoFoto') || "";

    if (docSnap.exists) {
        const data = docSnap.data() || {};
        nombreFinal = data.nombre || nombreFinal;
        fotoFinal = data.foto || fotoFinal;
        nexoFinal = normalizarNexoID(data.nexoID, user.uid);
    }

    if (!nexoFinal) {
        nexoFinal = idPorDefecto;
        await docRef.set({
            nombre: nombreFinal,
            email: emailActual,
            nexoID: nexoFinal,
            foto: fotoFinal,
            actualizadoEn: new Date().toISOString()
        }, { merge: true });
    } else if (!docSnap.exists) {
        await docRef.set({
            nombre: nombreFinal,
            email: emailActual,
            nexoID: nexoFinal,
            rol: "cliente",
            foto: fotoFinal,
            fechaRegistro: new Date().toISOString()
        }, { merge: true });
    }

    const nexoAnterior = localStorage.getItem('nexoID');
    localStorage.setItem('nexoID', nexoFinal);
    localStorage.setItem('nexoNombre', nombreFinal);
    if (emailActual) localStorage.setItem('nexoEmail', emailActual);
    if (fotoFinal) localStorage.setItem('nexoFoto', fotoFinal);

    await verificarRolServidorFirebase(user.uid);
    window.actualizarVistaRegistro();
    window.actualizarInfoUsuarioConfig();

    if (nexoAnterior && nexoAnterior !== nexoFinal) {
        limpiarEstadoHogarEnPantalla();
    }

    if (mqttClient && mqttClient.isConnected()) {
        mqttClient.disconnect();
    } else {
        conectarMQTT();
    }

    await window.cargarDispositivosNube();
    return nexoFinal;
}

window.toggleModoSandboxMaestro = function () {
    if (!esUsuarioMaestro()) return;
    const actual = localStorage.getItem('nexoSandboxActivo') === 'true';
    const nuevo = !actual;
    localStorage.setItem('nexoSandboxActivo', nuevo ? 'true' : 'false');

    const badge = document.getElementById('badge-modo-maestro');
    if (badge) badge.style.display = nuevo ? 'block' : 'none';

    const btn = document.getElementById('btn-toggle-sandbox');
    if (btn) {
        btn.innerText = nuevo ? "VOLVER A MODO PRODUCCIÓN" : "ACTIVAR ENTORNO SANDBOX DE PRUEBAS";
    }

    limpiarEstadoHogarEnPantalla();
    window.actualizarInfoUsuarioConfig();

    if (mqttClient && mqttClient.isConnected()) {
        mqttClient.disconnect();
    } else {
        conectarMQTT();
    }
    window.cargarDispositivosNube();
    registrarEventoHistorial("SISTEMA", nuevo ? "Activado Entorno Maestro Sandbox" : "Vuelta a Entorno Producción");
};

const checkModo = document.getElementById('modoOscuro');
const temaGuardado = localStorage.getItem('nexo-tema');
if (temaGuardado === 'oscuro') {
    document.body.classList.add('dark-mode');
    if (checkModo) checkModo.checked = true;
}

if (checkModo) {
    checkModo.addEventListener('change', function () {
        if (this.checked) {
            document.body.classList.add('dark-mode');
            localStorage.setItem('nexo-tema', 'oscuro');
        } else {
            document.body.classList.remove('dark-mode');
            localStorage.setItem('nexo-tema', 'claro');
        }
    });
}

// --- CANAL DE NOTIFICACIONES DE ALTA PRIORIDAD (ANDROID + WEB) ---
async function inicializarCanalNotificacionesNexo() {
    try {
        if (window.Capacitor?.Plugins?.LocalNotifications) {
            const { LocalNotifications } = Capacitor.Plugins;
            const perm = await LocalNotifications.checkPermissions();
            if (perm.display !== 'granted') {
                await LocalNotifications.requestPermissions();
            }
            if (LocalNotifications.createChannel) {
                await LocalNotifications.createChannel({
                    id: 'nexo_alertas_criticas_v2',
                    name: 'Alertas Críticas NEXO',
                    description: 'Notifica cortes de luz y desconexión en tiempo real',
                    importance: 5,
                    visibility: 1,
                    sound: 'default',
                    vibration: true,
                    lights: true,
                    lightColor: '#FF4B4B'
                });
            }
        } else if ("Notification" in window && Notification.permission === "default") {
            await Notification.requestPermission();
        }
    } catch (e) {
        console.warn("Error inicializando canal de notificaciones:", e);
    }
}
inicializarCanalNotificacionesNexo();

function mostrarToastAlertaNexo(titulo, cuerpo, esCritico = true) {
    let contenedor = document.getElementById('nexo-toast-container');
    if (!contenedor) {
        contenedor = document.createElement('div');
        contenedor.id = 'nexo-toast-container';
        contenedor.style.cssText = "position:fixed; top:calc(env(safe-area-inset-top, 24px) + 56px); left:50%; transform:translateX(-50%); z-index:99999; width:92%; max-width:400px; display:flex; flex-direction:column; gap:8px; pointer-events:none;";
        document.body.appendChild(contenedor);
    }

    contenedor.innerHTML = "";

    const toast = document.createElement('div');
    const colorBorde = esCritico ? '#ff4b4b' : '#4ade80';
    toast.style.cssText = `background:rgba(15, 20, 35, 0.97); backdrop-filter:blur(12px); border:1px solid ${colorBorde}; border-left:5px solid ${colorBorde}; color:#fff; padding:13px 15px; border-radius:14px; box-shadow:0 12px 28px rgba(0,0,0,0.65); pointer-events:auto; animation: fadeIn 0.25s ease;`;
    toast.innerHTML = `
        <div style="font-size:13px; font-weight:800; color:${colorBorde}; margin-bottom:3px;">${escaparHTML(titulo)}</div>
        <div style="font-size:12px; line-height:1.35; opacity:0.92;">${escaparHTML(cuerpo)}</div>
    `;
    contenedor.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 5500);
}

async function notificarUsuarioNexo(titulo, cuerpo, esCritico = true) {
    mostrarToastAlertaNexo(titulo, cuerpo, esCritico);
    if (navigator.vibrate) {
        navigator.vibrate(esCritico ? [250, 100, 250] : [80]);
    }

    try {
        if (window.Capacitor?.Plugins?.LocalNotifications) {
            const { LocalNotifications } = Capacitor.Plugins;
            const perm = await LocalNotifications.checkPermissions();
            if (perm.display !== 'granted') {
                await LocalNotifications.requestPermissions();
            }

            await LocalNotifications.schedule({
                notifications: [{
                    title: titulo,
                    body: cuerpo,
                    id: Math.floor(Date.now() % 2147483647),
                    channelId: 'nexo_alertas_criticas_v2',
                    smallIcon: 'ic_launcher',
                    iconColor: esCritico ? '#FF4B4B' : '#52D1EB',
                    schedule: { at: new Date(Date.now() + 150), allowWhileIdle: true }
                }]
            });
        } else if ("Notification" in window && Notification.permission === "granted") {
            new Notification(titulo, { body: cuerpo });
        }
    } catch (e) {
        console.warn("Error disparando notificación nativa:", e);
    }
}

// --- PERMISOS EN SEGUNDO PLANO (BLUETOOTH, UBICACIÓN Y NOTIFICACIONES) ---
window.solicitarPermisosNexo = async function (mostrarAviso = false) {
    try {
        if (window.Capacitor?.Plugins?.BluetoothLe) {
            await Capacitor.Plugins.BluetoothLe.initialize({ androidNeverForLocation: false });
            if (Capacitor.Plugins.BluetoothLe.requestPermissions) {
                await Capacitor.Plugins.BluetoothLe.requestPermissions();
            }
        }
        await inicializarCanalNotificacionesNexo();
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(() => { }, () => { }, { timeout: 3000 });
        }
        if (mostrarAviso) {
            alert("✅ Permisos de Bluetooth, Ubicación y Notificaciones verificados.");
        }
    } catch (e) {
        console.log("Aviso permisos:", e);
    }
};

// --- AUTOLOGIN SEGURO ---
function verificarSesion() {
    const idGuardado = obtenerNexoIDActivo();
    if (!history.state) {
        history.replaceState({ pantallaId: 'inicio' }, "", "#inicio");
    }
    if (idGuardado) {
        mostrar('inicio', false);
    }
}

const traducciones = {
    es: {
        conectar: "Mis Dispositivos", soporte: "Servicio Técnico", perfil: "Crear Perfil", seguridad: "Seguridad Nexo", titulo: "Panel de Control", luces: "Iluminación", tomas: "Enchufes", termo: "Sistemas", soporte_btn: "Soporte", estado_btn: "Estado", estado_titulo: "Estado del Ecosistema", apagarTodo: "APAGAR TODO", restaurar: "RESTABLECER", cerrarSesion: "Cerrar Sesión", btn: "ES",
        bot_opt_escenas: "🩺 Diagnóstico", bot_opt_bombas: "💡 Mis Luces", bot_opt_error: "⚡ Corte de Luz", bot_opt_soporte: "🚨 Soporte"
    },
    en: {
        conectar: "My Devices", soporte: "Technical Service", perfil: "Create Profile", seguridad: "Nexo Security", titulo: "Control Panel", luces: "Lighting", tomas: "Outlets", termo: "Systems", soporte_btn: "Support", estado_btn: "Status", estado_titulo: "Ecosystem Status", apagarTodo: "TURN OFF ALL", restaurar: "RESTORE", cerrarSesion: "Logout", btn: "EN",
        bot_opt_escenas: "🩺 Diagnostics", bot_opt_bombas: "💡 My Lights", bot_opt_error: "⚡ Power Outage", bot_opt_soporte: "🚨 Support"
    },
    pt: {
        conectar: "Meus Dispositivos", soporte: "Suporte Técnico", perfil: "Criar Perfil", segurança: "Segurança Nexo", titulo: "Painel de Controle", luces: "Iluminação", tomas: "Tomadas", termo: "Sistemas", soporte_btn: "Suporte", estado_btn: "Estado", estado_titulo: "Status do Ecossistema", apagarTodo: "DESLIGAR TUDO", restaurar: "RESTAURAR", cerrarSesion: "Sair", btn: "PT",
        bot_opt_escenas: "🩺 Diagnóstico", bot_opt_bombas: "💡 Minhas Luzes", bot_opt_error: "⚡ Queda de Luz", bot_opt_soporte: "🚨 Suporte"
    },
    de: {
        conectar: "Meine Geräte", soporte: "Technischer Dienst", perfil: "Profil erstellen", seguridad: "Nexo Sicherheit", titulo: "Schalttafel", luces: "Licht", tomas: "Steckdosen", termo: "Systeme", soporte_btn: "Support", estado_btn: "Status", estado_titulo: "Systemstatus", apagarTodo: "ALLES AUS", restaurar: "WIEDERHERSTELLEN", cerrarSesion: "Abmelden", btn: "DE",
        bot_opt_escenas: "🩺 Diagnose", bot_opt_bombas: "💡 Meine Lichter", bot_opt_error: "⚡ Stromausfall", bot_opt_soporte: "🚨 Support"
    },
    fr: {
        conectar: "Mes Appareils", soporte: "Service Technique", perfil: "Créer Profil", seguridad: "Sécurité Nexo", titulo: "Panneau de Contrôle", luces: "Éclairage", tomas: "Prises", termo: "Systèmes", soporte_btn: "Support", estado_btn: "État", estado_titulo: "État du Système", apagarTodo: "TOUT ÉTEINDRE", restaurar: "RESTAURER", cerrarSesion: "Déconnexion", btn: "FR",
        bot_opt_escenas: "🩺 Diagnostic", bot_opt_bombas: "💡 Mes Lumières", bot_opt_error: "⚡ Coupure", bot_opt_soporte: "🚨 Support"
    },
    it: {
        conectar: "I Miei Dispositivi", soporte: "Servizio Tecnico", perfil: "Crea Profilo", seguridad: "Sicurezza Nexo", titulo: "Pannello di Controllo", luces: "Luci", tomas: "Prese", termo: "Sistemi", soporte_btn: "Supporto", estado_btn: "Stato", estado_titulo: "Stato Sistema", apagarTodo: "SPEGNI TUTTO", restaurar: "RIPRISTINA", cerrarSesion: "Esci", btn: "IT",
        bot_opt_escenas: "🩺 Diagnostica", bot_opt_bombas: "💡 Le Mie Luci", bot_opt_error: "⚡ Blackout", bot_opt_soporte: "🚨 Supporto"
    },
    zh: {
        conectar: "我的设备", soporte: "技术服务", perfil: "创建个人资料", seguridad: "Nexo 安全", titulo: "控制面板", luces: "照明", tomas: "插座", termo: "系统", soporte_btn: "技术支持", estado_btn: "状态", estado_titulo: "系统状态", apagarTodo: "全关", restaurar: "恢复", cerrarSesion: "登出", btn: "ZH",
        bot_opt_escenas: "🩺 诊断", bot_opt_bombas: "💡 我的灯光", bot_opt_error: "⚡ 停电模式", bot_opt_soporte: "🚨 支持"
    }
};

// --- SISTEMA DE NAVEGACIÓN CON TRANSICIONES FLUIDAS ---
window.mostrar = function (idPantalla, guardarEnHistorial = true, esRetroceso = false) {
    const pantallas = document.querySelectorAll('.pantalla');
    pantallas.forEach(p => {
        p.classList.remove('activa', 'entrando-adelante', 'volviendo-atras');
    });

    const destino = document.getElementById(idPantalla);
    if (destino) {
        destino.classList.add('activa');
        destino.classList.add(esRetroceso ? 'volviendo-atras' : 'entrando-adelante');
        window.scrollTo(0, 0);

        if (idPantalla === 'seguridad') {
            const nexoID = obtenerNexoIDActivo();
            const displayID = document.getElementById('display-nexo-id-security');
            if (displayID) displayID.innerText = nexoID || "Sin sesión";
            window.iniciarEscuchaAccesos();
        }

        if (idPantalla === 'registro') {
            window.actualizarVistaRegistro();
        }

        if (idPantalla === 'estado-sistema') {
            window.actualizarPantallaEstadoSistema();
        }

        const btnApagar = document.getElementById('btnApagarTodo');
        if (btnApagar) {
            if (idPantalla === 'conectar' || idPantalla === 'seguridad' || idPantalla.includes('detalles')) {
                btnApagar.style.display = 'block';
            } else {
                btnApagar.style.display = 'none';
            }
        }

        if (idPantalla === 'conectar') {
            window.forzarEscaneo();
        }

        if (idPantalla.includes('detalles') || idPantalla === 'seguridad' || idPantalla === 'conectar' || idPantalla === 'estado-sistema') {
            window.cargarDispositivosNube();
        }

        if (guardarEnHistorial) {
            if (idPantalla === 'inicio') {
                stackPantallas = ['inicio'];
                history.replaceState({ pantallaId: 'inicio' }, "", "#inicio");
            } else {
                if (stackPantallas[stackPantallas.length - 1] !== idPantalla) {
                    stackPantallas.push(idPantalla);
                    history.pushState({ pantallaId: idPantalla }, "", "#" + idPantalla);
                }
            }
        }
    }
};

window.volverAtras = function () {
    if (navigator.vibrate) navigator.vibrate(10);
    if (stackPantallas.length > 1) {
        stackPantallas.pop();
        const anterior = stackPantallas[stackPantallas.length - 1] || 'inicio';
        history.replaceState({ pantallaId: anterior }, "", "#" + anterior);
        window.mostrar(anterior, false, true);
    } else {
        window.mostrar('inicio', true, true);
    }
};

// --- PERSISTENCIA LOCAL + NUBE + REGISTRO ANTI-DUPLICADOS ---
let estadoOnlineDispositivos = {};
let idsVinculadosEnHogar = new Set();

function actualizarRegistroVinculados() {
    idsVinculadosEnHogar.clear();
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;
    try {
        const raw = localStorage.getItem(`nexo_cache_devs_${nexoID}`);
        if (raw) {
            const mapa = JSON.parse(raw);
            Object.keys(mapa).forEach(id => idsVinculadosEnHogar.add(id));
        }
    } catch (e) { }
    document.querySelectorAll('.card-luz.premium').forEach(card => {
        if (card.id) idsVinculadosEnHogar.add(card.id);
    });
}

function guardarCacheLocalDispositivos(listaObj) {
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;
    localStorage.setItem(`nexo_cache_devs_${nexoID}`, JSON.stringify(listaObj));
    Object.keys(listaObj).forEach(id => idsVinculadosEnHogar.add(id));
}

function cargarDesdeCacheLocal() {
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;
    try {
        const raw = localStorage.getItem(`nexo_cache_devs_${nexoID}`);
        if (!raw) return;
        const mapa = JSON.parse(raw);
        Object.keys(mapa).forEach(idDoc => {
            idsVinculadosEnHogar.add(idDoc);
            const d = mapa[idDoc];
            if (!document.getElementById(idDoc)) {
                renderizarPastillaEnPantalla(d.contenedor, d.tipo, idDoc, d.nombrePersonalizado, d.estado, d.temporizador, d.powerMode || 'OFF');
            }
        });
    } catch (e) { }
}

window.cargarDispositivosNube = async function () {
    cargarDesdeCacheLocal();
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;

    try {
        const db = firebase.firestore();
        const snapshot = await db.collection("casas").doc(nexoID).collection("dispositivos").get();
        const cacheMapa = {};

        snapshot.forEach((doc) => {
            const d = doc.data();
            const idDoc = doc.id;
            cacheMapa[idDoc] = d;
            idsVinculadosEnHogar.add(idDoc);
            const pildoraExistente = document.getElementById(idDoc);

            if (pildoraExistente) {
                const input = pildoraExistente.querySelector('.input-nombre');
                if (input && d.nombrePersonalizado) {
                    input.value = d.nombrePersonalizado;
                }

                const checkbox = pildoraExistente.querySelector('input[type="checkbox"]');
                if (checkbox && d.estado) {
                    checkbox.checked = (d.estado === "ON");
                    pildoraExistente.classList.toggle('activa', d.estado === "ON");
                }

                window.actualizarBadgeTemporizador(idDoc, d.temporizador);
            } else {
                renderizarPastillaEnPantalla(d.contenedor, d.tipo, idDoc, d.nombrePersonalizado, d.estado, d.temporizador, d.powerMode || 'OFF');
            }
        });

        guardarCacheLocalDispositivos(cacheMapa);
        window.actualizarPantallaEstadoSistema();
    } catch (error) {
        console.log("Error al sincronizar datos de la nube (usando caché local):", error);
    }
};

window.onpopstate = function (event) {
    if (event.state && event.state.pantallaId) {
        const destino = event.state.pantallaId;
        const indice = stackPantallas.indexOf(destino);
        if (indice !== -1) {
            stackPantallas = stackPantallas.slice(0, indice + 1);
        } else {
            stackPantallas = [destino];
        }
        window.mostrar(destino, false, true);
    } else {
        stackPantallas = ['inicio'];
        window.mostrar('inicio', false, true);
    }
};

// --- IDIOMAS ---
window.aplicarIdioma = function () {
    const lang = localStorage.getItem('nexo-idioma') || 'es';
    const t = traducciones[lang];
    if (!t) return;

    const mapeo = {
        'lang-conectar': 'conectar', 'lang-soporte': 'soporte', 'lang-perfil': 'perfil',
        'lang-seguridad': 'seguridad', 'lang-titulo': 'titulo', 'lang-luces': 'luces',
        'lang-tomas': 'tomas', 'lang-termo': 'termo', 'lang-soporte-btn': 'soporte_btn',
        'lang-estado-btn': 'estado_btn', 'lang-estado-titulo': 'estado_titulo',
        'lang-cerrar': 'cerrarSesion',
        'lang-bot-escenas': 'bot_opt_escenas', 'lang-bot-bombas': 'bot_opt_bombas',
        'lang-bot-error': 'bot_opt_error', 'lang-bot-soporte': 'bot_opt_soporte'
    };

    Object.keys(mapeo).forEach(clase => {
        document.querySelectorAll('.' + clase).forEach(el => {
            if (el.tagName === 'SPAN' && el.innerText.includes(' ')) {
                const icono = el.innerText.split(' ')[0];
                el.innerText = icono + ' ' + t[mapeo[clase]];
            } else {
                el.innerText = t[mapeo[clase]];
            }
        });
    });

    const btnApagar = document.getElementById('btnApagarTodo');
    if (btnApagar) {
        const esRestaurar = btnApagar.classList.contains('modo-restaurar');
        btnApagar.innerText = esRestaurar ? t.restaurar : t.apagarTodo;
    }
};

window.fijarIdiomaApp = function (lang) {
    localStorage.setItem('nexo-idioma', lang);
    window.aplicarIdioma();
    if (typeof window.sintonizarBotonesIdiomaUI === 'function') {
        window.sintonizarBotonesIdiomaUI();
    }
};

window.sintonizarBotonesIdiomaUI = function () {
    const langActual = localStorage.getItem('nexo-idioma') || 'es';
    idiomasDisponibles.forEach(l => {
        const b = document.getElementById('lang-btn-' + l);
        if (b) {
            if (l === langActual) {
                b.style.background = 'rgba(82,209,235,0.25)';
                b.style.borderColor = '#52D1EB';
                b.style.color = '#52D1EB';
                b.style.opacity = '1';
            } else {
                b.style.background = 'rgba(255,255,255,0.04)';
                b.style.borderColor = 'rgba(255,255,255,0.15)';
                b.style.color = '#fff';
                b.style.opacity = '0.7';
            }
        }
    });
};

window.toggleChat = function () {
    const chat = document.getElementById('chat-window');
    if (chat) {
        const actual = window.getComputedStyle(chat).display;
        chat.style.display = (actual === 'none' || actual === '') ? 'flex' : 'none';
    }
};

// --- CHATBOT IA NEXO PERSONALIZADO ---
function generarRespuestaInteligenteBot(consultaRaw) {
    const q = consultaRaw.toLowerCase();
    const totalPildoras = document.querySelectorAll('.card-luz.premium').length;
    const encendidas = document.querySelectorAll('.card-luz.premium input[type="checkbox"]:checked').length;
    const onlineCount = Object.values(estadoOnlineDispositivos).filter(x => x.online).length;
    const offlineList = [];

    document.querySelectorAll('.card-luz.premium').forEach(card => {
        const st = estadoOnlineDispositivos[card.id];
        if (!st || !st.online) {
            const nom = card.querySelector('.input-nombre')?.value || card.id;
            offlineList.push(escaparHTML(nom));
        }
    });

    if (q.includes('diagnostico') || q.includes('diagnóstico') || q.includes('estado') || q.includes('offline') || q.includes('anda') || q.includes('funciona')) {
        if (totalPildoras === 0) {
            return "Todavía no tenés dispositivos vinculados en este hogar. Tocá <b>+ Nuevo</b> en el Radar NEXO para enlazar tu primer equipo por Bluetooth.";
        }
        if (offlineList.length === 0) {
            return `✅ <b>Todo óptimo:</b> Tus ${totalPildoras} dispositivos están en línea y respondiendo por TLS. Actualmente hay ${encendidas} encendido(s).`;
        }
        return `⚠️ Detecté <b>${offlineList.length} equipo(s) sin conexión</b> (${offlineList.join(', ')}). Revisá que tengan tensión o tocá el botón <b>Buscando...</b> junto al punto rojo 🔴 en su píldora.`;
    }

    if (q.includes('luz') || q.includes('luces') || q.includes('prendid') || q.includes('encendid')) {
        return `💡 Tenés <b>${encendidas} de ${totalPildoras}</b> dispositivo(s) encendido(s) en este momento. Podés apagar todo de golpe con el botón superior <b>APAGAR TODO</b>.`;
    }

    if (q.includes('corte') || q.includes('tension') || q.includes('tensión') || q.includes('rele') || q.includes('relé')) {
        return "⚡ Cada dispositivo tiene un selector <b>NA / NC / MEM</b> en su tarjeta:<br>• <b>NA (Normal Abierto):</b> queda apagado al volver la luz.<br>• <b>NC (Normal Cerrado):</b> enciende automático al volver la luz.<br>• <b>MEM:</b> recupera el estado que tenía antes del corte.";
    }

    if (q.includes('wifi') || q.includes('wi-fi') || q.includes('bluetooth') || q.includes('vincular')) {
        return "📶 Para vincular un módulo nuevo tocá <b>+ Nuevo</b> en el Radar NEXO (asegurate de tener Bluetooth y Ubicación activos). Si ya está instalado y querés cambiarle la clave de Wi-Fi, tocá el ícono 📶 dentro de su tarjeta.";
    }

    if (q.includes('cisterna') || q.includes('tanque') || q.includes('agua') || q.includes('bomba')) {
        const nivel = escaparHTML(document.getElementById('valor-porcentaje')?.innerText || "80");
        return `💧 El nivel actual de cisterna es <b>${nivel}%</b> y la electrónica reporta estado normal. Si ocurre un desborde o falta de agua, NEXO te enviará una alerta automática.`;
    }

    if (q.includes('temporizador') || q.includes('horario') || q.includes('programar')) {
        return "⏱️ Tocá el ícono del reloj ⏱️ en cualquier luz o enchufe, elegí los días de la semana y horarios de encendido/apagado. El horario se guarda directo en la memoria interna del ESP32.";
    }

    return `Entendido. Tu cuenta está operando bajo el hogar <b>${escaparHTML(obtenerTopicoNexoID())}</b> con ${onlineCount} equipo(s) en línea. Podés preguntarme por <i>diagnóstico, luces encendidas, cortes de luz, temporizador o cisterna</i>.`;
}

window.enviarMensajeBotLibre = function () {
    const input = document.getElementById('chat-input-usuario');
    const chatBody = document.getElementById('chat-body');
    if (!input || !chatBody) return;

    const texto = input.value.trim();
    if (!texto) return;

    chatBody.innerHTML += `<div class="msg-user">${escaparHTML(texto)}</div>`;
    input.value = "";
    chatBody.scrollTo({ top: chatBody.scrollHeight, behavior: 'smooth' });

    setTimeout(() => {
        const resp = generarRespuestaInteligenteBot(texto);
        chatBody.innerHTML += `<div class="msg-bot">${resp}</div>`;
        chatBody.scrollTo({ top: chatBody.scrollHeight, behavior: 'smooth' });
    }, 350);
};

window.botRespuesta = function (opcion) {
    const chatBody = document.getElementById('chat-body');
    if (!chatBody) return;

    if (opcion === 'soporte') {
        chatBody.innerHTML += `<div class="msg-user">🚨 Soporte Técnico</div>`;
        setTimeout(() => {
            chatBody.innerHTML += `<div class="msg-bot">Abriendo enlace directo con soporte técnico NEXO... 🚀</div>`;
            chatBody.scrollTo({ top: chatBody.scrollHeight, behavior: 'smooth' });
            setTimeout(() => {
                window.open("https://wa.me/5491159373211?text=Asistencia%20NEXO", "_blank");
            }, 900);
        }, 300);
        return;
    }

    const etiquetas = {
        diagnostico: "🩺 Diagnóstico general",
        luces: "💡 Estado de mis luces",
        corte: "⚡ Configuración ante corte de luz"
    };
    const pregunta = etiquetas[opcion] || opcion;
    chatBody.innerHTML += `<div class="msg-user">${escaparHTML(pregunta)}</div>`;
    setTimeout(() => {
        chatBody.innerHTML += `<div class="msg-bot">${generarRespuestaInteligenteBot(opcion)}</div>`;
        chatBody.scrollTo({ top: chatBody.scrollHeight, behavior: 'smooth' });
    }, 350);
};

// --- HISTORIAL DE EVENTOS (AUDITORÍA EN TIEMPO REAL) ---
function registrarEventoHistorial(origen, detalle) {
    const nexoID = obtenerTopicoNexoID();
    const clave = `nexo_eventos_${nexoID}`;
    let eventos = [];
    try {
        eventos = JSON.parse(localStorage.getItem(clave)) || [];
    } catch (e) { eventos = []; }

    const ahora = new Date();
    const hora = ahora.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const fecha = ahora.toLocaleDateString([], { day: '2-digit', month: '2-digit' });

    eventos.unshift({
        fechaHora: `${fecha} ${hora}`,
        origen: String(origen),
        detalle: String(detalle)
    });

    if (eventos.length > 60) eventos = eventos.slice(0, 60);
    localStorage.setItem(clave, JSON.stringify(eventos));

    if (document.getElementById('estado-sistema')?.classList.contains('activa')) {
        window.actualizarPantallaEstadoSistema();
    }
}

window.limpiarHistorialEventos = function () {
    const nexoID = obtenerTopicoNexoID();
    localStorage.removeItem(`nexo_eventos_${nexoID}`);
    window.actualizarPantallaEstadoSistema();
};

// --- RADAR MINIMALISTA Y DETECCIÓN DE CORTE DE LUZ ---
let dispositivosDetectados = {};
let macPendienteAutoVincular = null;
let ultimaNotificacionOffline = {};

function actualizarAnimacionRadar(pausar) {
    const radar = document.getElementById('radar-animacion');
    if (!radar) return;
    if (pausar) {
        radar.classList.add('pausado');
    } else {
        radar.classList.remove('pausado');
    }
}

window.forzarEscaneo = function () {
    const status = document.getElementById('radar-status');
    actualizarAnimacionRadar(false);
    if (status) status.innerText = "Escaneando dispositivos...";
    enviarComando("nexo/escanear", "PING");
};

window.marcarTodosDispositivosOffline = function () {
    document.querySelectorAll('.card-luz.premium').forEach(card => {
        const id = card.id;
        if (!id) return;
        estadoOnlineDispositivos[id] = {
            online: false,
            ultimoVisto: 0
        };
        const dot = card.querySelector('.dot-estado-dev');
        const btnRec = card.querySelector('.btn-reconectar-mini');
        const switchLabel = card.querySelector('.switch');
        if (dot) {
            dot.classList.remove('online');
            dot.classList.add('offline');
        }
        if (btnRec) {
            btnRec.style.display = 'inline-block';
            btnRec.innerText = 'Buscando...';
        }
        if (switchLabel) {
            switchLabel.style.opacity = '0.45';
        }
    });

    if (document.getElementById('estado-sistema')?.classList.contains('activa')) {
        window.actualizarPantallaEstadoSistema();
    }
};

window.marcarDispositivoOnline = function (id, estaOnline) {
    const appConSenal = navigator.onLine && mqttClient && mqttClient.isConnected();
    const estadoFinal = estaOnline && appConSenal;

    const estadoAnterior = estadoOnlineDispositivos[id]?.online;
    estadoOnlineDispositivos[id] = {
        online: estadoFinal,
        ultimoVisto: estadoFinal ? Date.now() : 0
    };

    const pildora = document.getElementById(id);
    if (pildora) {
        const dot = pildora.querySelector('.dot-estado-dev');
        const btnRec = pildora.querySelector('.btn-reconectar-mini');
        const switchLabel = pildora.querySelector('.switch');
        if (dot) {
            dot.classList.toggle('online', estadoFinal);
            dot.classList.toggle('offline', !estadoFinal);
        }
        if (btnRec) {
            btnRec.style.display = estadoFinal ? 'none' : 'inline-block';
            btnRec.innerText = 'Buscando...';
        }
        if (switchLabel) {
            switchLabel.style.opacity = estadoFinal ? '1' : '0.45';
        }
    }

    const nombre = pildora?.querySelector('.input-nombre')?.value || id;
    const ahora = Date.now();

    if (!estadoFinal && estadoAnterior !== false) {
        if (!ultimaNotificacionOffline[id] || (ahora - ultimaNotificacionOffline[id] > 20000)) {
            ultimaNotificacionOffline[id] = ahora;
            registrarEventoHistorial(nombre, "🔴 Corte de energía o desconexión detectada");
            notificarUsuarioNexo(
                "⚠️ Revisar conexión",
                `El dispositivo "${nombre}" se quedó sin luz o sin señal. Buscando conexión automáticamente...`,
                true
            );
        }
    }

    if (estadoFinal && estadoAnterior === false) {
        delete ultimaNotificacionOffline[id];
        registrarEventoHistorial(nombre, "🟢 Energía y conexión restablecidas");
        notificarUsuarioNexo(
            "✅ Dispositivo Reconectado",
            `"${nombre}" volvió a tener energía y está en línea.`,
            false
        );
    }

    if (document.getElementById('estado-sistema')?.classList.contains('activa')) {
        window.actualizarPantallaEstadoSistema();
    }
};

window.reconectarDispositivoManual = function (id) {
    const nexoID = obtenerNexoIDActivo();
    const pildora = document.getElementById(id);
    const nombre = pildora?.querySelector('.input-nombre')?.value || id;

    mostrarToastAlertaNexo(
        "⚠️ Revisar conexión",
        `Buscando señal de "${nombre}"... Verificá que el equipo tenga energía.`,
        true
    );

    if (!mqttClient || !mqttClient.isConnected()) {
        conectarMQTT();
    }
    enviarComando("nexo/escanear", "PING");
    if (nexoID) enviarComando(`nexo/${nexoID}/dispositivos/${id}`, "PING");
    registrarEventoHistorial(nombre, "🔄 Búsqueda manual de conexión desde la App");
};

window.ciclarModoRetornoTension = async function (id) {
    const orden = ["OFF", "ON", "LAST"];
    const etiquetas = { OFF: "NA", ON: "NC", LAST: "MEM" };
    const descripciones = {
        OFF: "Normal Abierto (Apagado al volver la luz)",
        ON: "Normal Cerrado (Encendido al volver la luz)",
        LAST: "Memoria (Mantiene estado previo al corte)"
    };

    const pildora = document.getElementById(id);
    const btn = pildora?.querySelector('.btn-powermode-mini');
    const actual = btn?.dataset.mode || "OFF";
    const siguiente = orden[(orden.indexOf(actual) + 1) % orden.length];

    if (btn) {
        btn.dataset.mode = siguiente;
        btn.innerText = etiquetas[siguiente];
        btn.title = descripciones[siguiente];
    }

    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;
    enviarComando(`nexo/${nexoID}/powermode/${id}`, siguiente);

    const nombre = pildora?.querySelector('.input-nombre')?.value || id;
    registrarEventoHistorial(nombre, `⚡ Modo retorno tensión: ${descripciones[siguiente]}`);

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(nexoID).collection("dispositivos").doc(id).set({
            powerMode: siguiente
        }, { merge: true });
    } catch (e) { }
};

window.togglePower = async function (id) {
    const elemento = document.getElementById(id);
    if (!elemento) return;

    const check = elemento.querySelector('input[type="checkbox"]');
    const nombreDisp = elemento.querySelector('.input-nombre')?.value || id;
    const estaOnline = estadoOnlineDispositivos[id]?.online === true && navigator.onLine && mqttClient?.isConnected();

    if (!estaOnline) {
        check.checked = !check.checked;
        elemento.classList.toggle('activa', check.checked);
        mostrarToastAlertaNexo(
            "⚠️ Revisar conexión",
            `"${nombreDisp}" está sin luz o sin señal. La app sigue buscando conexión...`,
            true
        );
        if (!mqttClient || !mqttClient.isConnected()) {
            conectarMQTT();
        } else {
            enviarComando("nexo/escanear", "PING");
        }
        return;
    }

    const estado = check.checked ? "ON" : "OFF";
    const miNexoID = obtenerNexoIDActivo();
    if (!miNexoID) return;
    const usuario = localStorage.getItem('nexoNombre') || "Usuario";

    elemento.classList.toggle('activa', check.checked);

    const topicoPrivado = `nexo/${miNexoID}/dispositivos/${id}`;
    enviarComando(topicoPrivado, estado);
    registrarEventoHistorial(nombreDisp, `${estado === "ON" ? "💡 Encendido" : "🌑 Apagado"} por ${usuario}`);

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(miNexoID)
            .collection("dispositivos").doc(id).set({
                estado: estado,
                ultimaActualizacion: new Date().toISOString()
            }, { merge: true });
    } catch (e) {
        console.error("Error guardando estado en nube:", e);
    }
};

function enviarComando(topico, mensaje) {
    if (typeof mqttClient !== 'undefined' && mqttClient && mqttClient.isConnected()) {
        const message = new Paho.MQTT.Message(mensaje);
        message.destinationName = topico;
        mqttClient.send(message);
    } else {
        mostrarBannerRed(true);
        window.marcarTodosDispositivosOffline();
        conectarMQTT();
    }
}

function mostrarBannerRed(desconectado) {
    const banner = document.getElementById('banner-red-nexo');
    if (banner) {
        banner.style.display = desconectado ? 'block' : 'none';
    }
    const estadoBroker = document.getElementById('estado-broker-txt');
    if (estadoBroker) {
        estadoBroker.innerText = desconectado ? "🔴 RECONECTANDO..." : "🟢 TLS ACTIVO";
        estadoBroker.style.color = desconectado ? "#ff4b4b" : "#4ade80";
    }
}

// --- CONEXIÓN MQTT EMQX CLOUD TLS/WSS (4 PARÁMETROS COMPATIBLE CON ANDROID WEBVIEW) ---
const BROKER_URL = "fcb79bb6.aka.eu-central-1.emqxsl.com";
const PORT = 8084;
const CLIENT_ID = "NexoApp_" + Math.random().toString(16).substr(2, 8);
const mqttClient = new Paho.MQTT.Client(BROKER_URL, PORT, "/mqtt", CLIENT_ID);
let reconectandoMQTT = false;

mqttClient.onConnectionLost = function () {
    mostrarBannerRed(true);
    window.marcarTodosDispositivosOffline();
    registrarEventoHistorial("Red NEXO", "🔴 App sin señal / desconectada del servidor");
    if (!reconectandoMQTT) {
        reconectandoMQTT = true;
        setTimeout(() => {
            reconectandoMQTT = false;
            conectarMQTT();
        }, 2500);
    }
};

async function conectarMQTT() {
    if (mqttClient.isConnected()) {
        mostrarBannerRed(false);
        return;
    }

    const miID = obtenerTopicoNexoID();

    let mqttUser = sessionStorage.getItem('nexo_mqtt_u');
    let mqttPass = sessionStorage.getItem('nexo_mqtt_p');

    if (!mqttUser || !mqttPass) {
        try {
            const uid = firebase.auth?.().currentUser?.uid;
            if (uid) {
                await verificarRolServidorFirebase(uid);
                mqttUser = sessionStorage.getItem('nexo_mqtt_u');
                mqttPass = sessionStorage.getItem('nexo_mqtt_p');
            }
        } catch (e) { }
    }

    if (!mqttUser || !mqttPass) {
        mqttUser = "nexo_cliente";
        mqttPass = "NexoCliente2026";
    }

    const opcionesConexion = {
        useSSL: true,
        timeout: 10,
        keepAliveInterval: 15,
        cleanSession: true,
        userName: mqttUser,
        password: mqttPass,
        onSuccess: () => {
            mostrarBannerRed(false);
            const idActual = obtenerTopicoNexoID();
            mqttClient.subscribe(`nexo/${idActual}/dispositivos/#`);
            mqttClient.subscribe(`nexo/${idActual}/termicos/#`);
            mqttClient.subscribe(`nexo/${idActual}/online/#`);
            mqttClient.subscribe(`nexo/${idActual}/eventos`);
            mqttClient.subscribe(`nexo/${idActual}/estado/#`);
            mqttClient.subscribe(`nexo/${idActual}/redes/#`);
            mqttClient.subscribe(`nexo/${idActual}/termico/telemetria`);
            mqttClient.subscribe(`nexo/${idActual}/cisterna/telemetria`);
            mqttClient.subscribe(`nexo/${idActual}/alertas`);
            mqttClient.subscribe("nexo/descubrimiento");

            enviarComando("nexo/escanear", "PING");
        },
        onFailure: (err) => {
            mostrarBannerRed(true);
            const banner = document.getElementById('banner-red-nexo');
            const motivo = err?.errorMessage || err?.errorCode || "Revisá usuario/clave o red";
            if (banner) {
                banner.innerText = `⚠️ Reconectando con NEXO Cloud (${motivo})...`;
            }
            window.marcarTodosDispositivosOffline();
            if (!mqttClient.isConnected()) setTimeout(conectarMQTT, 4000);
        }
    };

    try {
        mqttClient.connect(opcionesConexion);
    } catch (e) {
        mostrarBannerRed(true);
        const banner = document.getElementById('banner-red-nexo');
        if (banner) {
            banner.innerText = `⚠️ Error al iniciar MQTT: ${e?.message || e}`;
        }
        setTimeout(conectarMQTT, 4000);
    }
}

window.addEventListener('online', () => {
    mostrarBannerRed(true);
    conectarMQTT();
});

window.addEventListener('offline', () => {
    mostrarBannerRed(true);
    window.marcarTodosDispositivosOffline();
});

// Watchdog de heartbeat + Búsqueda continua mientras haya algún equipo en rojo
let ultimoPingBusqueda = 0;
setInterval(() => {
    if (!navigator.onLine || !mqttClient || !mqttClient.isConnected()) {
        window.marcarTodosDispositivosOffline();
        return;
    }

    const ahora = Date.now();
    let hayAlgunoOffline = false;

    document.querySelectorAll('.card-luz.premium').forEach(card => {
        const id = card.id;
        if (!id) return;
        const info = estadoOnlineDispositivos[id];
        if (!info || (info.online && (ahora - info.ultimoVisto > 30000))) {
            window.marcarDispositivoOnline(id, false);
        }
        if (!estadoOnlineDispositivos[id]?.online) {
            hayAlgunoOffline = true;
        }
    });

    if (hayAlgunoOffline && (ahora - ultimoPingBusqueda > 6000)) {
        ultimoPingBusqueda = ahora;
        enviarComando("nexo/escanear", "PING");
    }
}, 3000);

// --- REACCIÓN A MENSAJES MQTT ---
mqttClient.onMessageArrived = function (message) {
    const topic = message.destinationName;
    const payload = message.payloadString;
    const miID = obtenerNexoIDActivo();

    // 1. Anuncio directo desde el ESP32 filtrado por hogar
    if (topic === "nexo/descubrimiento") {
        try {
            const info = JSON.parse(payload);
            if (!info.id || info.id === "000000000000") return;
            if (!miID && !esUsuarioMaestro()) return;
            if (info.nexoID && info.nexoID !== miID && !esUsuarioMaestro()) return;

            actualizarRegistroVinculados();
            const pildoraExistente = document.getElementById(info.id);

            if (pildoraExistente || idsVinculadosEnHogar.has(info.id)) {
                delete dispositivosDetectados[info.id];
                renderizarRadarDetectados();
                window.marcarDispositivoOnline(info.id, true);

                if (pildoraExistente && info.estado) {
                    const chk = pildoraExistente.querySelector('input[type="checkbox"]');
                    if (chk && chk.checked !== (info.estado === "ON")) {
                        chk.checked = (info.estado === "ON");
                        pildoraExistente.classList.toggle('activa', chk.checked);
                    }
                }
                return;
            }

            if (macPendienteAutoVincular && info.id === macPendienteAutoVincular) {
                macPendienteAutoVincular = null;
                dispositivosDetectados[info.id] = info;
                const contenedorDestino = info.tipo === "enchufe" ? "lista-tomas" : (info.tipo === "termico" ? "lista-termicos" : "lista-escenas");
                window.vincularDispositivo(info.id, contenedorDestino, info.tipo);
                return;
            }

            if (!dispositivosDetectados[info.id]) {
                dispositivosDetectados[info.id] = info;
                renderizarRadarDetectados();
            }
        } catch (e) { }
        return;
    }

    // 1.2 Estado Online/Offline LWT real desde el broker/ESP32
    if (topic.includes("/online/")) {
        const partesOn = topic.split('/');
        const macOn = partesOn[partesOn.length - 1];
        const estaVivo = (payload === "ONLINE") && navigator.onLine && mqttClient.isConnected();
        window.marcarDispositivoOnline(macOn, estaVivo);
        return;
    }

    // 1.3 Eventos desde el hardware
    if (topic.endsWith("/eventos")) {
        try {
            const ev = JSON.parse(payload);
            registrarEventoHistorial(ev.id || "Módulo", ev.evento || payload);
        } catch (e) { }
        return;
    }

    // 1.5 Lista de redes Wi-Fi cercanas desde el ESP32 seleccionado
    if (topic === `nexo/${obtenerTopicoNexoID()}/redes/${dispositivoWifiObjetivo}`) {
        const redes = payload.split('|').filter(r => r.trim() !== "");
        window.renderizarListaRedesWifi(redes);
        return;
    }

    // 2. Telemetría de energía en tiempo real
    if (topic.includes("termico/telemetria")) {
        try {
            const data = JSON.parse(payload);
            window.actualizarLecturaEnergia(data.watts, data.voltaje, data.amperaje, data.id);
        } catch (e) { }
        return;
    }

    // 2.5 Telemetría de cisterna
    if (topic.includes("cisterna/telemetria")) {
        try {
            const data = JSON.parse(payload);
            const nivelNum = Number(data.nivel);
            if (isNaN(nivelNum) || nivelNum < 0 || nivelNum > 100) {
                const tag = document.getElementById('cisterna-status-tag');
                const rev = document.getElementById('cisterna-rev-sensor');
                if (tag) { tag.innerText = "⚠️ FALLO DE SENSOR"; tag.style.color = "#ff4b4b"; }
                if (rev) { rev.innerText = "SENSOR: LECTURA INVÁLIDA"; rev.style.color = "#ff4b4b"; }
                registrarEventoHistorial("Cisterna", "⚠️ Lectura extrema o fallo de sensor detectado");
                return;
            }
            window.actualizarNivelCisterna(nivelNum);
            if (nivelNum <= 15) {
                registrarEventoHistorial("Cisterna", `🚨 Nivel crítico de agua (${nivelNum}%)`);
                notificarUsuarioNexo("💧 Alerta Cisterna", `Nivel bajo detectado: ${nivelNum}%`, true);
            }
        } catch (e) { }
        return;
    }

    // 3. Sincronización visual de estado ON/OFF
    const partes = topic.split('/');
    const idDispositivo = partes[partes.length - 1];
    const pastilla = document.getElementById(idDispositivo);

    if (pastilla && estadoOnlineDispositivos[idDispositivo]?.online) {
        const checkbox = pastilla.querySelector('input[type="checkbox"]');
        if (checkbox) {
            const estaPrendido = (payload === "ON" || payload === "EN" || payload === "ENCENDIDO");
            if (checkbox.checked !== estaPrendido) {
                checkbox.checked = estaPrendido;
                pastilla.classList.toggle('activa', estaPrendido);
                window.actualizarPantallaEstadoSistema();
            }
        }
    }

    if (topic.endsWith("/alertas")) {
        registrarEventoHistorial("Alerta NEXO", payload);
        notificarUsuarioNexo("🚨 Alerta NEXO", payload, true);
    }
};

function renderizarRadarDetectados() {
    const contenedor = document.getElementById('lista-detectados');
    const status = document.getElementById('radar-status');
    if (!contenedor) return;

    const ids = Object.keys(dispositivosDetectados);
    if (ids.length === 0) {
        contenedor.innerHTML = "";
        actualizarAnimacionRadar(false);
        if (status) status.innerText = "Buscando dispositivos cercanos...";
        return;
    }

    actualizarAnimacionRadar(true);
    if (status) status.innerText = `${ids.length} equipo(s) detectado(s)`;
    contenedor.innerHTML = "";

    ids.forEach(id => {
        const dev = dispositivosDetectados[id];
        const idSafe = escaparHTML(dev.id);
        const nomSafe = escaparHTML(dev.nombre);
        const icono = dev.tipo === "enchufe" ? "🔌" : (dev.tipo === "termico" ? "⚡" : "💡");
        const destinoSugerido = dev.tipo === "enchufe" ? "lista-tomas" : (dev.tipo === "termico" ? "lista-termicos" : "lista-escenas");

        const card = document.createElement('div');
        card.className = "card-detectado";
        card.innerHTML = `
            <div style="text-align: left;">
                <div style="font-size: 13px; font-weight: 700;">${icono} ${nomSafe}</div>
                <small style="font-size: 9px; opacity: 0.6;">ID: ${idSafe}</small>
            </div>
            <div style="display: flex; gap: 5px; flex-wrap: wrap; justify-content: flex-end;">
                <button onclick="window.vincularDispositivo('${idSafe}', 'lista-escenas', 'luz')" 
                        style="background: ${destinoSugerido === 'lista-escenas' ? '#52D1EB' : 'rgba(255,255,255,0.1)'}; color: ${destinoSugerido === 'lista-escenas' ? '#000' : '#fff'}; border: none; border-radius: 6px; padding: 5px 8px; font-size: 10px; font-weight: 800; cursor: pointer;">
                    + Luz
                </button>
                <button onclick="window.vincularDispositivo('${idSafe}', 'lista-tomas', 'enchufe')" 
                        style="background: ${destinoSugerido === 'lista-tomas' ? '#52D1EB' : 'rgba(255,255,255,0.1)'}; color: ${destinoSugerido === 'lista-tomas' ? '#000' : '#fff'}; border: none; border-radius: 6px; padding: 5px 8px; font-size: 10px; font-weight: 800; cursor: pointer;">
                    + Enchufe
                </button>
                <button onclick="window.vincularDispositivo('${idSafe}', 'lista-termicos', 'termico')" 
                        style="background: ${destinoSugerido === 'lista-termicos' ? '#ffcc00' : 'rgba(255,204,0,0.15)'}; color: ${destinoSugerido === 'lista-termicos' ? '#000' : '#ffcc00'}; border: 1px solid rgba(255,204,0,0.4); border-radius: 6px; padding: 5px 8px; font-size: 10px; font-weight: 800; cursor: pointer;">
                    + Térmico
                </button>
            </div>
        `;
        contenedor.appendChild(card);
    });
}

window.vincularDispositivo = async function (macId, idContenedor, tipo) {
    const nexoID = obtenerNexoIDActivo();
    const dev = dispositivosDetectados[macId];
    if (!nexoID || !dev || idsVinculadosEnHogar.has(macId)) return;

    idsVinculadosEnHogar.add(macId);

    try {
        const db = firebase.firestore();
        const datosNuevo = {
            tipo: tipo,
            nombrePersonalizado: dev.nombre,
            contenedor: idContenedor,
            estado: dev.estado || "OFF",
            powerMode: dev.modo || "OFF",
            fechaCreacion: new Date().toISOString()
        };

        await db.collection("casas").doc(nexoID)
            .collection("dispositivos").doc(macId).set(datosNuevo);

        const cacheRaw = localStorage.getItem(`nexo_cache_devs_${nexoID}`);
        const cacheObj = cacheRaw ? JSON.parse(cacheRaw) : {};
        cacheObj[macId] = datosNuevo;
        guardarCacheLocalDispositivos(cacheObj);

        delete dispositivosDetectados[macId];
        renderizarRadarDetectados();
        actualizarAnimacionRadar(true);
        renderizarPastillaEnPantalla(idContenedor, tipo, macId, dev.nombre, datosNuevo.estado, null, datosNuevo.powerMode);
        window.marcarDispositivoOnline(macId, true);
        registrarEventoHistorial(dev.nombre, `✅ Vinculado en el hogar (${nexoID})`);

        const seccionTxt = tipo === 'luz' ? 'Iluminación' : (tipo === 'enchufe' ? 'Enchufes' : 'Térmicos');
        alert(`✅ "${dev.nombre}" vinculado en ${seccionTxt}.`);
    } catch (error) {
        idsVinculadosEnHogar.delete(macId);
        console.error("❌ Error vinculando dispositivo:", error);
    }
};

window.agregarPastilla = async function () {
    window.mostrar('conectar');
};

window.renderizarPastillaEnPantalla = function (idContenedor, tipo, id, nombre, estado = "OFF", temporizador = null, powerMode = "OFF") {
    if (document.getElementById(id)) return;

    const contenedor = document.getElementById(idContenedor);
    if (!contenedor) return;

    idsVinculadosEnHogar.add(id);

    const idSafe = escaparHTML(id);
    const nomSafe = escaparHTML(nombre);
    const estaPrendido = (estado === "ON");
    const claseActiva = estaPrendido ? 'activa' : '';
    const tieneTemp = temporizador && temporizador.activo;
    const esTermico = (tipo === 'termico');
    const accionSwitch = esTermico ? `window.togglePowerTermico('${idSafe}')` : `window.togglePower('${idSafe}')`;
    const isOnline = estadoOnlineDispositivos[id]?.online === true && navigator.onLine && mqttClient?.isConnected();
    const etiquetasModo = { OFF: "NA", ON: "NC", LAST: "MEM" };

    const nuevaPastilla = document.createElement('div');
    nuevaPastilla.className = `card-luz premium ${claseActiva}`;
    nuevaPastilla.id = id;

    nuevaPastilla.innerHTML = `
        <div class="info-luz" style="display: flex; flex-direction: column; text-align: left; min-width: 0; flex: 1;">
            <div style="display: flex; align-items: center;">
                <span class="dot-estado-dev ${isOnline ? 'online' : 'offline'}" title="${isOnline ? 'Conectado' : 'Sin conexión'}"></span>
                <input type="text" value="${nomSafe}" readonly class="input-nombre">
            </div>
            <div style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-top: 2px;">
                <small style="font-size: 9px; opacity: 0.45; letter-spacing: 0.5px;">ID: ${idSafe}</small>
                <button type="button" class="btn-reconectar-mini" onclick="window.reconectarDispositivoManual('${idSafe}')" style="display: ${isOnline ? 'none' : 'inline-block'};">Buscando...</button>
                ${!esTermico ? `<button type="button" class="btn-powermode-mini" data-mode="${escaparHTML(powerMode)}" onclick="window.ciclarModoRetornoTension('${idSafe}')" title="Estado al volver la luz: NA / NC / MEM">${etiquetasModo[powerMode] || 'NA'}</button>` : ''}
            </div>
            <small class="badge-temp-pildora" style="font-size: 9px; color: #52D1EB; margin-top: 2px; display: ${tieneTemp ? 'block' : 'none'};"></small>
        </div>
        <div class="acciones" style="margin-left: auto; display: flex; align-items: center; gap: 7px; flex-shrink: 0;">
            ${esTermico ? `<span class="badge-watts-termico" data-watts="0" data-amps="0" style="font-size: 10px; font-weight: 800; color: #ffcc00; background: rgba(255,204,0,0.12); padding: 3px 7px; border-radius: 6px; border: 1px solid rgba(255,204,0,0.3);">0W</span>` : ''}
            ${!esTermico ? `<span class="btn-wifi" onclick="window.abrirModalWifi('${idSafe}')" title="Cambiar red Wi-Fi" style="cursor:pointer; font-size: 14px;">📶</span>` : ''}
            <span class="btn-temp ${tieneTemp ? 'programado' : ''}" onclick="window.abrirModalTemporizador('${idSafe}')" title="Programar horario" style="cursor:pointer;">⏱️</span>
            <span class="btn-edit" onclick="window.editarNombre('${idSafe}')" style="cursor:pointer;">✏️</span>
            <span class="btn-borrar" onclick="window.eliminarDispositivo('${idSafe}')" style="cursor:pointer; opacity:0.6;">🗑️</span>
            <label class="switch" style="opacity: ${isOnline ? '1' : '0.45'};">
                <input type="checkbox" ${estaPrendido ? 'checked' : ''} onchange="${accionSwitch}">
                <span class="slider"></span>
            </label>
        </div>
    `;
    contenedor.appendChild(nuevaPastilla);

    if (temporizador) {
        window.actualizarBadgeTemporizador(id, temporizador);
    }
};

window.eliminarDispositivo = async function (id) {
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID || !confirm("¿Seguro que quieres eliminar este dispositivo?")) return;

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(nexoID).collection("dispositivos").doc(id).delete();

        idsVinculadosEnHogar.delete(id);
        delete estadoOnlineDispositivos[id];
        try {
            const cacheRaw = localStorage.getItem(`nexo_cache_devs_${nexoID}`);
            if (cacheRaw) {
                const cacheObj = JSON.parse(cacheRaw);
                delete cacheObj[id];
                localStorage.setItem(`nexo_cache_devs_${nexoID}`, JSON.stringify(cacheObj));
            }
        } catch (e) { }

        const pastilla = document.getElementById(id);
        const nom = pastilla?.querySelector('.input-nombre')?.value || id;
        if (pastilla) pastilla.remove();
        registrarEventoHistorial(nom, "🗑️ Dispositivo eliminado del hogar");
        enviarComando("nexo/escanear", "PING");
    } catch (error) {
        console.error("❌ Error al eliminar:", error);
    }
};

window.editarNombre = async function (id) {
    const pastilla = document.getElementById(id);
    if (!pastilla) return;

    const input = pastilla.querySelector('.input-nombre');
    const btn = pastilla.querySelector('.btn-edit');
    const nexoID = obtenerNexoIDActivo();

    if (input.readOnly) {
        input.readOnly = false;
        input.classList.add('editando');
        input.focus();
        input.select();
        btn.innerText = "✅";
    } else {
        input.readOnly = true;
        input.classList.remove('editando');
        btn.innerText = "✏️";
        const nuevoNombre = input.value.trim().slice(0, 40) || input.placeholder || "Dispositivo";
        input.value = nuevoNombre;

        if (nexoID) {
            try {
                const db = firebase.firestore();
                const idContenedor = pastilla.parentElement.id;
                const tipo = idContenedor === 'lista-tomas' ? 'enchufe' : (idContenedor === 'lista-termicos' ? 'termico' : 'luz');

                await db.collection("casas").doc(nexoID)
                    .collection("dispositivos").doc(id).set({
                        tipo: tipo,
                        nombrePersonalizado: nuevoNombre,
                        contenedor: idContenedor,
                        fechaModificacion: new Date().toISOString()
                    }, { merge: true });
                registrarEventoHistorial(nuevoNombre, "✏️ Nombre actualizado");
            } catch (error) { }
        }
    }
};

// --- PANTALLA ESTADO DEL ECOSISTEMA ---
window.actualizarPantallaEstadoSistema = function () {
    const todasLasPildoras = document.querySelectorAll('.card-luz.premium');
    let encendidas = 0;
    let onlineCount = 0;

    const listaDevEl = document.getElementById('lista-estado-dispositivos');
    if (listaDevEl) listaDevEl.innerHTML = "";

    todasLasPildoras.forEach(card => {
        const id = card.id;
        const idSafe = escaparHTML(id);
        const nombre = escaparHTML(card.querySelector('.input-nombre')?.value || id);
        const chk = card.querySelector('input[type="checkbox"]');
        const isOn = chk?.checked === true;
        const isOnline = estadoOnlineDispositivos[id]?.online === true;

        if (isOn) encendidas++;
        if (isOnline) onlineCount++;

        if (listaDevEl) {
            const row = document.createElement('div');
            row.style.cssText = "display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.04); border:1px solid rgba(255,255,255,0.1); border-radius:12px; padding:10px 12px;";
            row.innerHTML = `
                <div style="display:flex; align-items:center; gap:8px;">
                    <span class="dot-estado-dev ${isOnline ? 'online' : 'offline'}"></span>
                    <div>
                        <div style="font-size:12px; font-weight:700; color:#fff;">${nombre}</div>
                        <small style="font-size:9px; opacity:0.55;">${isOnline ? 'En línea' : 'Revisar conexión'} · ${isOn ? 'ENCENDIDO' : 'APAGADO'}</small>
                    </div>
                </div>
                ${!isOnline ? `<button onclick="window.reconectarDispositivoManual('${idSafe}')" style="background:rgba(255,75,75,0.18); border:1px solid #ff4b4b; color:#ff6b6b; border-radius:8px; padding:4px 8px; font-size:10px; font-weight:800; cursor:pointer;">Buscando...</button>` : `<span style="font-size:10px; font-weight:800; color:${isOn ? '#52D1EB' : 'rgba(255,255,255,0.4)'};">${isOn ? 'ON' : 'OFF'}</span>`}
            `;
            listaDevEl.appendChild(row);
        }
    });

    if (listaDevEl && todasLasPildoras.length === 0) {
        listaDevEl.innerHTML = `<small style="opacity:0.5; font-size:11px; text-align:center;">No hay dispositivos vinculados todavía.</small>`;
    }

    const elLuces = document.getElementById('estado-luces-activas');
    const elOnline = document.getElementById('estado-equipos-online');
    if (elLuces) elLuces.innerText = `${encendidas} / ${todasLasPildoras.length}`;
    if (elOnline) elOnline.innerText = `${onlineCount} / ${todasLasPildoras.length}`;

    const listaEvEl = document.getElementById('lista-historial-eventos');
    if (listaEvEl) {
        const nexoID = obtenerTopicoNexoID();
        let eventos = [];
        try {
            eventos = JSON.parse(localStorage.getItem(`nexo_eventos_${nexoID}`)) || [];
        } catch (e) { }

        if (eventos.length === 0) {
            listaEvEl.innerHTML = `<small style="opacity:0.5; font-size:11px; text-align:center;">Sin eventos registrados.</small>`;
        } else {
            listaEvEl.innerHTML = eventos.map(ev => `
                <div style="font-size:11px; padding:6px 8px; border-bottom:1px solid rgba(255,255,255,0.06); display:flex; justify-content:space-between; gap:8px;">
                    <span><b style="color:#52D1EB;">${escaparHTML(ev.origen)}:</b> ${escaparHTML(ev.detalle)}</span>
                    <small style="opacity:0.45; font-size:9px; white-space:nowrap;">${escaparHTML(ev.fechaHora)}</small>
                </div>
            `).join('');
        }
    }
};

// --- LÓGICA DEL TEMPORIZADOR INDEPENDIENTE POR PÍLDORA ---
let dispositivoTempActual = null;
const nombresDiasCortos = { 1: "Lun", 2: "Mar", 3: "Mié", 4: "Jue", 5: "Vie", 6: "Sáb", 0: "Dom" };
const ordenDiasSemana = [1, 2, 3, 4, 5, 6, 0];

window.abrirModalTemporizador = async function (id) {
    dispositivoTempActual = id;
    const pastilla = document.getElementById(id);
    const nombreDisp = pastilla ? pastilla.querySelector('.input-nombre').value : id;

    document.getElementById('temp-titulo-dispositivo').innerText = nombreDisp;
    document.getElementById('temp-id-dispositivo').innerText = "ID: " + id;

    document.querySelectorAll('.btn-dia-temp').forEach(btn => btn.classList.remove('seleccionado'));
    document.getElementById('temp-hora-inicio').value = "19:00";
    document.getElementById('temp-hora-fin').value = "23:00";

    const nexoID = obtenerNexoIDActivo();
    if (nexoID) {
        try {
            const db = firebase.firestore();
            const doc = await db.collection("casas").doc(nexoID).collection("dispositivos").doc(id).get();
            if (doc.exists && doc.data().temporizador) {
                const temp = doc.data().temporizador;
                if (temp.inicio) document.getElementById('temp-hora-inicio').value = temp.inicio;
                if (temp.fin) document.getElementById('temp-hora-fin').value = temp.fin;
                if (Array.isArray(temp.dias)) {
                    temp.dias.forEach(d => {
                        const btnDia = document.querySelector(`.btn-dia-temp[data-dia="${d}"]`);
                        if (btnDia) btnDia.classList.add('seleccionado');
                    });
                }
            }
        } catch (e) { }
    }

    window.actualizarResumenTemp();
    document.getElementById('modal-temporizador').style.display = 'flex';
};

window.cerrarModalTemporizador = function () {
    document.getElementById('modal-temporizador').style.display = 'none';
    dispositivoTempActual = null;
};

window.toggleDiaTemp = function (btn) {
    btn.classList.toggle('seleccionado');
    window.actualizarResumenTemp();
};

window.actualizarResumenTemp = function () {
    const inicio = document.getElementById('temp-hora-inicio').value;
    const fin = document.getElementById('temp-hora-fin').value;
    const diasSeleccionados = Array.from(document.querySelectorAll('.btn-dia-temp.seleccionado'))
        .map(b => parseInt(b.dataset.dia));

    const resumenBox = document.getElementById('temp-resumen-box');
    if (diasSeleccionados.length === 0) {
        resumenBox.innerText = "⚠️ Seleccioná al menos un día de la semana";
        return;
    }

    const textoDias = ordenDiasSemana
        .filter(d => diasSeleccionados.includes(d))
        .map(d => nombresDiasCortos[d])
        .join(", ");

    resumenBox.innerHTML = `📅 <b>${textoDias}</b><br>⏰ Encendido de <b>${escaparHTML(inicio)}</b> a <b>${escaparHTML(fin)}</b> hs`;
};

window.guardarTemporizador = async function () {
    if (!dispositivoTempActual) return;
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;

    const inicio = document.getElementById('temp-hora-inicio').value;
    const fin = document.getElementById('temp-hora-fin').value;
    const dias = Array.from(document.querySelectorAll('.btn-dia-temp.seleccionado'))
        .map(b => parseInt(b.dataset.dia));

    if (dias.length === 0) {
        alert("⚠️ Seleccioná al menos un día para programar.");
        return;
    }

    const configTemp = {
        activo: true,
        dias: dias,
        inicio: inicio,
        fin: fin,
        tzOffset: new Date().getTimezoneOffset() * -60
    };

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(nexoID)
            .collection("dispositivos").doc(dispositivoTempActual).set({
                temporizador: configTemp
            }, { merge: true });

        enviarComando(`nexo/${nexoID}/temporizador/${dispositivoTempActual}`, JSON.stringify(configTemp));
        registrarEventoHistorial(dispositivoTempActual, `⏱️ Temporizador programado (${inicio} - ${fin})`);

        window.actualizarBadgeTemporizador(dispositivoTempActual, configTemp);
        window.cerrarModalTemporizador();
        alert("✅ Temporizador guardado y sincronizado con el dispositivo.");
    } catch (e) {
        alert("❌ No se pudo guardar el horario.");
    }
};

window.desactivarTemporizador = async function () {
    if (!dispositivoTempActual) return;
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;
    const configOff = { activo: false, dias: [], inicio: "00:00", fin: "00:00" };

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(nexoID)
            .collection("dispositivos").doc(dispositivoTempActual).set({
                temporizador: configOff
            }, { merge: true });

        enviarComando(`nexo/${nexoID}/temporizador/${dispositivoTempActual}`, JSON.stringify(configOff));
        window.actualizarBadgeTemporizador(dispositivoTempActual, configOff);
        window.cerrarModalTemporizador();
    } catch (e) { }
};

window.actualizarBadgeTemporizador = function (id, temp) {
    const pastilla = document.getElementById(id);
    if (!pastilla) return;

    const icono = pastilla.querySelector('.btn-temp');
    const badge = pastilla.querySelector('.badge-temp-pildora');

    if (temp && temp.activo && Array.isArray(temp.dias) && temp.dias.length > 0) {
        if (icono) icono.classList.add('programado');
        const textoDias = ordenDiasSemana
            .filter(d => temp.dias.includes(d))
            .map(d => nombresDiasCortos[d])
            .join("-");
        if (badge) {
            badge.innerText = `⏱️ ${textoDias} (${temp.inicio} - ${temp.fin})`;
            badge.style.display = 'block';
        }
    } else {
        if (icono) icono.classList.remove('programado');
        if (badge) badge.style.display = 'none';
    }
};

// --- AUTENTICACIÓN Y GESTIÓN DE CUENTAS (HÍBRIDO WEB + CAPACITOR) ---
async function ejecutarRegistro() {
    const btn = document.getElementById('btn-auth-main');
    if (btn.disabled) return;

    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const inputNexoRaw = document.getElementById('reg-nexoID')?.value.trim() || "";
    const usuario = document.getElementById('reg-usuario').value.trim();

    if (!email || !password || !usuario) {
        alert("⚠️ Por favor, completá nombre, correo y contraseña.");
        return;
    }

    if (password.length < 6) {
        alert("❌ La contraseña debe tener al menos 6 caracteres.");
        return;
    }

    const nexoID = normalizarNexoID(inputNexoRaw) || normalizarNexoID(email);
    const textoOriginal = btn.innerText;
    btn.disabled = true;
    btn.innerText = "PROCESANDO...";

    try {
        const resultado = await registrarUsuario(email, password, nexoID);

        if (resultado.success) {
            const db = firebase.firestore();
            await db.collection("usuarios").doc(resultado.uid).set({
                nombre: usuario,
                email: email,
                nexoID: nexoID,
                rol: "cliente",
                fechaRegistro: new Date().toISOString(),
                tipoAcceso: "Manual"
            }, { merge: true });

            localStorage.setItem('nexoID', nexoID);
            localStorage.setItem('nexoNombre', usuario);
            localStorage.setItem('nexoEmail', email);
            await verificarRolServidorFirebase(resultado.uid);
            window.actualizarVistaRegistro();
            window.actualizarInfoUsuarioConfig();

            alert("¡Bienvenido a NEXO, " + usuario + "!");
            if (mqttClient && mqttClient.isConnected()) {
                mqttClient.disconnect();
            } else {
                conectarMQTT();
            }
            mostrar('conectar');
        } else {
            throw new Error(resultado.error || "Error desconocido en el registro.");
        }
    } catch (error) {
        alert("Hubo un problema: " + error.message);
    } finally {
        btn.innerText = textoOriginal;
        btn.disabled = false;
    }
}

async function ejecutarLogin() {
    const btn = document.getElementById('btn-auth-main');
    if (btn.disabled) return;

    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;

    if (!email || !password) {
        alert("⚠️ Ingresá email y contraseña.");
        return;
    }

    btn.disabled = true;
    btn.innerText = "ENTRANDO...";

    try {
        const resultado = await loginUsuario(email, password);

        if (resultado.success) {
            const authUser = firebase.auth?.().currentUser || {
                uid: resultado.uid,
                email: email,
                displayName: email
            };
            const nombreFinal = await sincronizarPerfilYDispositivosCliente(authUser, email);
            alert("¡Hola de nuevo, " + (localStorage.getItem('nexoNombre') || nombreFinal) + "!");
            mostrar('conectar');
        } else {
            throw new Error(resultado.error || "Error en el inicio de sesión");
        }
    } catch (error) {
        alert("Error: " + error.message);
    } finally {
        btn.disabled = false;
        btn.innerText = "INICIAR SESIÓN";
    }
}

window.ejecutarLoginGoogle = async function () {
    try {
        if (typeof Capacitor !== 'undefined' && Capacitor.Plugins && Capacitor.Plugins.GoogleAuth) {
            const { GoogleAuth } = Capacitor.Plugins;
            await GoogleAuth.initialize({
                clientId: '890935631128-07jlpai1j1fkbft6anh2lnk2je19bjj4.apps.googleusercontent.com',
                scopes: ['profile', 'email'],
                grantOfflineAccess: true,
            });
            const googleUser = await GoogleAuth.signIn();

            const credential = firebase.auth.GoogleAuthProvider.credential(googleUser.authentication.idToken);
            const firebaseResult = await firebase.auth().signInWithCredential(credential);
            const fbUser = firebaseResult.user;

            const nombreGoogle = fbUser.displayName || googleUser.displayName || fbUser.email || googleUser.email;
            const fotoGoogle = fbUser.photoURL || googleUser.imageUrl || "";
            await sincronizarPerfilYDispositivosCliente(fbUser, nombreGoogle, fotoGoogle);

            alert("¡Bienvenido a NEXO, " + nombreGoogle + "!");
            mostrar('conectar');
            return;
        }

        const provider = new firebase.auth.GoogleAuthProvider();
        const result = await firebase.auth().signInWithPopup(provider);
        const user = result.user;
        const nombreWeb = user.displayName || user.email;
        await sincronizarPerfilYDispositivosCliente(user, nombreWeb, user.photoURL || "");

        alert("¡Bienvenido a NEXO, " + nombreWeb + "!");
        mostrar('conectar');

    } catch (error) {
        alert("Error de Google: " + (error.message || "Error de configuración"));
    }
};

window.cambiarIdViviendaCliente = async function () {
    const actual = localStorage.getItem('nexoID') || "";
    const nuevo = prompt("Ingresá el nuevo ID de Vivienda para vincular tus dispositivos:", actual);
    if (!nuevo || nuevo.trim() === "") return;

    const idLimpio = normalizarNexoID(nuevo);
    if (!idLimpio || idLimpio === actual) return;

    localStorage.setItem('nexoID', idLimpio);
    limpiarEstadoHogarEnPantalla();

    try {
        const uid = firebase.auth?.().currentUser?.uid;
        if (uid) {
            await firebase.firestore().collection("usuarios").doc(uid).set({ nexoID: idLimpio }, { merge: true });
        }
    } catch (e) { }

    window.actualizarInfoUsuarioConfig();
    if (mqttClient && mqttClient.isConnected()) {
        mqttClient.disconnect();
    } else {
        conectarMQTT();
    }
    await window.cargarDispositivosNube();
    alert(`✅ Hogar cambiado a: ${idLimpio}`);
};

window.enviarResetPasswordCliente = async function () {
    const email = localStorage.getItem('nexoEmail') || firebase.auth?.().currentUser?.email;
    if (!email) {
        alert("ℹ️ Si iniciaste sesión con Google, gestionás tu contraseña desde tu cuenta de Google.");
        return;
    }
    try {
        await firebase.auth().sendPasswordResetEmail(email);
        alert(`📧 Te enviamos un enlace para restablecer tu contraseña a: ${email}`);
    } catch (e) {
        alert("❌ No se pudo enviar el correo: " + e.message);
    }
};

window.cerrarSesion = async function () {
    try {
        if (mqttClient && mqttClient.isConnected()) {
            mqttClient.disconnect();
        }
        try { await firebase.auth().signOut(); } catch (e) { }
        esAdminVerificadoServidor = false;
        sessionStorage.removeItem('nexo_mqtt_u');
        sessionStorage.removeItem('nexo_mqtt_p');
        localStorage.removeItem('nexoID');
        localStorage.removeItem('nexoNombre');
        localStorage.removeItem('nexoEmail');
        localStorage.removeItem('nexoFoto');
        localStorage.removeItem('nexoSandboxActivo');
        const badge = document.getElementById('badge-modo-maestro');
        if (badge) badge.style.display = 'none';

        limpiarEstadoHogarEnPantalla();
        window.actualizarInfoUsuarioConfig();
        alert("Sesión cerrada.");
        actualizarVistaRegistro();
        mostrar('inicio');
    } catch (error) {
        mostrar('inicio');
    }
};

let esModoLogin = false;

window.toggleModoAuth = function () {
    esModoLogin = !esModoLogin;

    const camposExtra = document.getElementById('campos-solo-registro');
    const btnMain = document.getElementById('btn-auth-main');
    const toggleTxt = document.getElementById('toggle-auth-text');
    const titulo = document.getElementById('titulo-auth');

    if (esModoLogin) {
        if (camposExtra) camposExtra.style.display = 'none';
        btnMain.innerText = "INICIAR SESIÓN";
        toggleTxt.innerText = "¿No tienes cuenta? Regístrate";
        titulo.innerText = "Iniciar Sesión";
    } else {
        if (camposExtra) camposExtra.style.display = 'block';
        btnMain.innerText = "REGISTRARSE";
        toggleTxt.innerText = "¿Ya tienes cuenta? Inicia Sesión";
        titulo.innerText = "Crear Perfil Nexo";
    }
};

window.ejecutarAccionAuth = function () {
    if (esModoLogin) {
        ejecutarLogin();
    } else {
        ejecutarRegistro();
    }
};

window.actualizarVistaRegistro = function () {
    const sesionID = obtenerNexoIDActivo();
    const nombreUsuario = localStorage.getItem('nexoNombre');

    const form = document.getElementById('form-registro');
    const perfil = document.getElementById('perfil-logueado');
    const displayName = document.getElementById('user-display-name');

    if (sesionID) {
        if (form) form.style.setProperty('display', 'none');
        if (perfil) perfil.style.setProperty('display', 'block');
        if (displayName) displayName.innerText = nombreUsuario || "Usuario Nexo";
    } else {
        if (form) form.style.setProperty('display', 'block');
        if (perfil) perfil.style.setProperty('display', 'none');
    }
};

document.addEventListener('DOMContentLoaded', async () => {
    const savedLang = localStorage.getItem('nexo-idioma') || 'es';
    window.fijarIdiomaApp(savedLang);

    const checkModoFinal = document.getElementById('modoOscuro');
    if (checkModoFinal) {
        checkModoFinal.checked = document.body.classList.contains('dark-mode');
    }

    mostrar('inicio', false);
    verificarSesion();
    window.solicitarPermisosNexo(false);
    conectarMQTT();

    if (obtenerNexoIDActivo()) {
        window.cargarDispositivosNube();
    }

    if (typeof firebase !== 'undefined' && firebase.auth) {
        firebase.auth().onAuthStateChanged(async (user) => {
            if (user) {
                await sincronizarPerfilYDispositivosCliente(user);
            }
        });
    }
});

document.addEventListener('keypress', function (e) {
    if (e.key === 'Enter' && e.target.classList.contains('input-nombre')) {
        const card = e.target.closest('.card-luz');
        if (card) {
            window.editarNombre(card.id);
        }
    }
});

// --- APAGADO GENERAL Y RESTAURACIÓN ---
let memoriaEncendidos = [];
window.apagarTodoGral = async function () {
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;
    const btn = document.getElementById('btnApagarTodo');
    const db = firebase.firestore();
    const batch = db.batch();
    const todosLosSwitches = document.querySelectorAll('.card-luz input[type="checkbox"]:checked');

    if (todosLosSwitches.length === 0) return;

    memoriaEncendidos = [];
    todosLosSwitches.forEach((check) => {
        const pastilla = check.closest('.card-luz');
        const id = pastilla.id;
        if (!estadoOnlineDispositivos[id]?.online) return;

        memoriaEncendidos.push(id);
        check.checked = false;
        pastilla.classList.remove('activa');
        const docRef = db.collection("casas").doc(nexoID).collection("dispositivos").doc(id);
        batch.set(docRef, { estado: "OFF" }, { merge: true });

        const esTermico = pastilla.parentElement && pastilla.parentElement.id === 'lista-termicos';
        const topico = esTermico ? `nexo/${nexoID}/termicos/${id}` : `nexo/${nexoID}/dispositivos/${id}`;
        enviarComando(topico, "OFF");
    });

    if (memoriaEncendidos.length === 0) {
        mostrarToastAlertaNexo("⚠️ Revisar conexión", "Los dispositivos están sin conexión.", true);
        return;
    }

    registrarEventoHistorial("Panel General", `🌑 Apagado general (${memoriaEncendidos.length} equipo(s))`);

    try {
        await batch.commit();
        localStorage.setItem('memoriaNexo', JSON.stringify(memoriaEncendidos));

        const lang = localStorage.getItem('nexo-idioma') || 'es';
        btn.innerText = traducciones[lang].restaurar;
        btn.classList.add('modo-restaurar');
        btn.onclick = window.restaurarEstadoPrevio;
        btn.style.borderColor = "#52D1EB";
        btn.style.color = "#52D1EB";
        btn.style.background = "rgba(82, 209, 235, 0.15)";
    } catch (e) { }
};

window.restaurarEstadoPrevio = async function () {
    const nexoID = obtenerNexoIDActivo();
    const guardados = JSON.parse(localStorage.getItem('memoriaNexo'));

    if (!nexoID || !guardados || guardados.length === 0) return;

    const db = firebase.firestore();
    const batch = db.batch();

    guardados.forEach(id => {
        if (!estadoOnlineDispositivos[id]?.online) return;
        const pastilla = document.getElementById(id);
        let esTermico = false;
        if (pastilla) {
            esTermico = pastilla.parentElement && pastilla.parentElement.id === 'lista-termicos';
            const check = pastilla.querySelector('input[type="checkbox"]');
            if (check) {
                check.checked = true;
                pastilla.classList.add('activa');
            }
        }
        const docRef = db.collection("casas").doc(nexoID).collection("dispositivos").doc(id);
        batch.set(docRef, { estado: "ON" }, { merge: true });

        const topico = esTermico ? `nexo/${nexoID}/termicos/${id}` : `nexo/${nexoID}/dispositivos/${id}`;
        enviarComando(topico, "ON");
    });

    registrarEventoHistorial("Panel General", `💡 Restauración de estado previo (${guardados.length} equipo(s))`);

    try {
        await batch.commit();
        localStorage.removeItem('memoriaNexo');

        const lang = localStorage.getItem('nexo-idioma') || 'es';
        const btn = document.getElementById('btnApagarTodo');
        btn.innerText = traducciones[lang].apagarTodo;
        btn.classList.remove('modo-restaurar');
        btn.onclick = window.apagarTodoGral;
        btn.style.borderColor = "";
        btn.style.color = "";
        btn.style.background = "";
    } catch (e) { }
};

// --- CERRADURA INTELIGENTE (AISLADA POR HOGAR + ANTI-REPLAY) ---
window.abrirModalClave = async function () {
    const modal = document.getElementById('modal-clave');
    const inputClave = document.getElementById('nueva-clave-input');
    const nexoID = obtenerNexoIDActivo();

    if (!nexoID) return alert("❌ Error: No se encontró ID de Vivienda");

    try {
        const db = firebase.firestore();
        const doc = await db.collection("casas").doc(nexoID).get();

        if (doc.exists && doc.data().configuracion && doc.data().configuracion.clave_cerradura) {
            inputClave.value = doc.data().configuracion.clave_cerradura;
        } else {
            inputClave.value = "";
        }
        modal.style.display = 'flex';
        inputClave.focus();
    } catch (e) {
        modal.style.display = 'flex';
    }
};

window.cerrarModalClave = function () {
    const modal = document.getElementById('modal-clave');
    if (modal) modal.style.display = 'none';
    document.getElementById('nueva-clave-input').value = "";
};

window.procesarCambioClave = async function () {
    const inputClave = document.getElementById('nueva-clave-input');
    const nuevaClave = inputClave.value.trim();
    const nexoID = obtenerNexoIDActivo();

    if (!nexoID) return alert("❌ Error: No se encontró ID de Vivienda");
    if (!/^\d{4,8}$/.test(nuevaClave)) return alert("⚠️ La clave debe contener entre 4 y 8 dígitos numéricos.");

    const payloadSeguro = JSON.stringify({
        clave: nuevaClave,
        ts: Date.now()
    });
    window.enviarComando(`nexo/${nexoID}/config/clave`, payloadSeguro);

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(nexoID).set({
            configuracion: {
                clave_cerradura: nuevaClave,
                ultima_modificacion: new Date().toISOString(),
                estado_sistema: "ACTIVO"
            }
        }, { merge: true });

        registrarEventoHistorial("Cerradura NEXO", "🔐 Clave de acceso actualizada");
        alert("🚀 Clave sincronizada con éxito");
        window.cerrarModalClave();
    } catch (e) {
        alert("❌ Error de conexión con Firebase");
    }
};

window.iniciarEscuchaAccesos = function () {
    const nexoID = obtenerNexoIDActivo();
    if (!nexoID) return;

    const db = firebase.firestore();
    db.collection("casas").doc(nexoID).onSnapshot((doc) => {
        if (doc.exists) {
            const data = doc.data();
            if (data.ultimo_acceso) {
                const nombreAcceso = document.getElementById('display-acceso');
                const fechaAcceso = document.getElementById('display-fecha-acceso');

                if (nombreAcceso) nombreAcceso.innerText = data.ultimo_acceso.nombre || "Desconocido";
                if (fechaAcceso) fechaAcceso.innerText = data.ultimo_acceso.hora || "--:--";
            }
        }
    });
};

// --- CISTERNA ---
window.actualizarNivelCisterna = function (porcentaje) {
    const water = document.getElementById('water-level');
    const label = document.getElementById('valor-porcentaje');
    const nivel = Math.min(100, Math.max(0, porcentaje));
    if (water) water.style.height = nivel + '%';
    if (label) label.innerText = nivel;

    const estadoCis = document.getElementById('estado-cisterna-txt');
    if (estadoCis) estadoCis.innerText = `${nivel}% · OK`;
};

window.voltearTarjeta = function () {
    const card = document.getElementById('card-cisterna');
    if (card) card.classList.toggle('flipped');
    if (navigator.vibrate) navigator.vibrate(15);
};

// --- TÉRMICOS (TONGOU / DIN RAIL) ---
window.togglePowerTermico = async function (idElemento) {
    const card = document.getElementById(idElemento);
    if (!card) return;

    const check = card.querySelector('input[type="checkbox"]');
    const nombreDisp = card.querySelector('.input-nombre')?.value || idElemento;
    const estaOnline = estadoOnlineDispositivos[idElemento]?.online === true && navigator.onLine && mqttClient?.isConnected();

    if (!estaOnline) {
        check.checked = !check.checked;
        card.classList.toggle('activa', check.checked);
        mostrarToastAlertaNexo(
            "⚠️ Revisar conexión",
            `El térmico "${nombreDisp}" está sin señal. Buscando conexión automáticamente...`,
            true
        );
        return;
    }

    const estado = check.checked ? "ON" : "OFF";
    const miNexoID = obtenerNexoIDActivo();
    if (!miNexoID) return;

    card.classList.toggle('activa', check.checked);

    const topicoTermico = `nexo/${miNexoID}/termicos/${idElemento}`;
    window.enviarComando(topicoTermico, estado);

    try {
        const db = firebase.firestore();
        await db.collection("casas").doc(miNexoID)
            .collection("dispositivos").doc(idElemento).set({
                estado: estado,
                ultimaActualizacion: new Date().toISOString()
            }, { merge: true });
    } catch (e) { }
};

window.actualizarLecturaEnergia = function (watts, voltaje, amperaje, idTermico = null) {
    const elWatts = document.getElementById('main-consumption');
    const elVolts = document.getElementById('val-voltage');
    const elAmps = document.getElementById('val-amperage');

    if (idTermico) {
        const cardTermico = document.getElementById(idTermico);
        const badgeW = cardTermico ? cardTermico.querySelector('.badge-watts-termico') : null;
        if (badgeW) {
            badgeW.innerText = watts + "W";
            badgeW.dataset.watts = Number(watts) || 0;
            badgeW.dataset.amps = Number(amperaje) || 0;
        }

        const todosBadges = document.querySelectorAll('#lista-termicos .badge-watts-termico');
        if (todosBadges.length > 0) {
            let sumaWatts = 0;
            let sumaAmps = 0;
            todosBadges.forEach(b => {
                sumaWatts += Number(b.dataset.watts) || 0;
                sumaAmps += Number(b.dataset.amps) || 0;
            });
            if (elWatts) elWatts.innerText = (sumaWatts / 1000).toFixed(2);
            if (elVolts && voltaje) elVolts.innerText = voltaje + "V";
            if (elAmps) elAmps.innerText = sumaAmps.toFixed(1) + "A";
            return;
        }
    }

    if (elWatts) elWatts.innerText = (watts / 1000).toFixed(2);
    if (elVolts) elVolts.innerText = voltaje + "V";
    if (elAmps) elAmps.innerText = amperaje + "A";
};

// --- CONFIGURACIÓN Y CAMBIO DE WI-FI POR BLUETOOTH + MQTT ---
const NEXO_BLE_SERVICE = "4fafc201-1fb5-459e-8fcc-c5c9c331914b";
const NEXO_BLE_CHAR_REDES = "beb5483e-36e1-4688-b7f5-ea07361b26a8";
const NEXO_BLE_CHAR_CONFIG = "1c95d5e3-d8f7-413a-bf3d-7a2e5d7be87e";

let dispositivoWifiObjetivo = null;
let bleDeviceConectado = null;
let escaneandoBLE = false;

window.renderizarListaRedesWifi = function (redes) {
    const listaRedesDiv = document.getElementById('lista-redes-wifi');
    if (!listaRedesDiv) return;

    listaRedesDiv.innerHTML = "";
    redes.forEach(ssid => {
        const item = document.createElement('button');
        item.type = "button";
        item.style.cssText = "text-align:left; background:rgba(82,209,235,0.1); border:1px solid rgba(82,209,235,0.25); color:#fff; padding:8px 10px; border-radius:8px; font-size:12px; font-weight:600; cursor:pointer; display:flex; justify-content:space-between; align-items:center;";
        item.innerHTML = `<span>📡 ${escaparHTML(ssid)}</span><span style="font-size:10px; color:#52D1EB;">Elegir</span>`;
        item.onclick = () => {
            document.getElementById('wifi-ssid-input').value = ssid;
            document.getElementById('wifi-pass-input').focus();
        };
        listaRedesDiv.appendChild(item);
    });
};

window.abrirModalWifi = function (idDispositivo = null) {
    dispositivoWifiObjetivo = idDispositivo;
    const titulo = document.getElementById('wifi-titulo-modal');
    const subtitulo = document.getElementById('wifi-subtitulo-modal');
    const redesBox = document.getElementById('wifi-redes-container');
    const listaRedesDiv = document.getElementById('lista-redes-wifi');
    const btnBle = document.getElementById('btn-escanear-ble');

    document.getElementById('wifi-ssid-input').value = "";
    document.getElementById('wifi-pass-input').value = "";
    if (redesBox) redesBox.style.display = 'block';
    document.getElementById('modal-wifi').style.display = 'flex';

    if (idDispositivo) {
        const pastilla = document.getElementById(idDispositivo);
        const nombre = pastilla ? pastilla.querySelector('.input-nombre').value : idDispositivo;
        const miNexoID = obtenerTopicoNexoID();

        if (titulo) titulo.innerText = `Cambiar Wi-Fi: ${nombre}`;
        if (subtitulo) subtitulo.innerText = "El dispositivo se reiniciará y conectará a la nueva red";
        if (btnBle) btnBle.style.display = 'none';
        if (listaRedesDiv) listaRedesDiv.innerHTML = `<small style="opacity:0.6; font-size:11px;">Buscando redes Wi-Fi cercanas...</small>`;

        enviarComando(`nexo/${miNexoID}/dispositivos/${idDispositivo}`, "ESCANEAR_REDES");
    } else {
        if (titulo) titulo.innerText = "Enlazar Dispositivo NEXO";
        if (subtitulo) subtitulo.innerText = "Seleccioná tu equipo NEXO en la ventana...";
        if (btnBle) btnBle.style.display = 'flex';
        if (listaRedesDiv) listaRedesDiv.innerHTML = "";
        window.buscarDispositivoBLE();
    }
};

window.cerrarModalWifi = async function () {
    document.getElementById('modal-wifi').style.display = 'none';
    dispositivoWifiObjetivo = null;
    escaneandoBLE = false;
    if (window.Capacitor?.Plugins?.BluetoothLe) {
        if (bleDeviceConectado) {
            try { await Capacitor.Plugins.BluetoothLe.disconnect({ deviceId: bleDeviceConectado }); } catch (e) { }
            bleDeviceConectado = null;
        }
    }
};

window.conectarModuloDetectado = async function (devId, nombre) {
    const subtitulo = document.getElementById('wifi-subtitulo-modal');
    const listaRedesDiv = document.getElementById('lista-redes-wifi');
    const { BluetoothLe } = Capacitor.Plugins;

    try {
        escaneandoBLE = false;

        if (subtitulo) subtitulo.innerText = `🔗 Conectando con ${nombre}...`;
        if (listaRedesDiv) listaRedesDiv.innerHTML = `<small style="opacity:0.6; font-size:11px;">Leyendo redes Wi-Fi del módulo...</small>`;

        await new Promise(r => setTimeout(r, 400));

        try {
            await BluetoothLe.connect({ deviceId: devId, timeout: 10000 });
        } catch (errPrimerIntento) {
            await new Promise(r => setTimeout(r, 600));
            await BluetoothLe.connect({ deviceId: devId, timeout: 10000 });
        }

        bleDeviceConectado = devId;
        await new Promise(r => setTimeout(r, 800));

        const resultado = await BluetoothLe.read({
            deviceId: devId,
            service: NEXO_BLE_SERVICE,
            characteristic: NEXO_BLE_CHAR_REDES
        });

        let rawTexto = "";
        if (resultado.value instanceof DataView) {
            rawTexto = new TextDecoder().decode(resultado.value.buffer);
        } else if (resultado.value instanceof ArrayBuffer) {
            rawTexto = new TextDecoder().decode(resultado.value);
        } else if (typeof resultado.value === "string") {
            const hex = resultado.value.replace(/\s+/g, '');
            for (let i = 0; i < hex.length; i += 2) {
                rawTexto += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
            }
        } else if (resultado.value && resultado.value.buffer) {
            rawTexto = new TextDecoder().decode(resultado.value.buffer);
        }

        const partes = rawTexto.split(';');
        const macLeida = (partes[0] || "").trim();
        macPendienteAutoVincular = (macLeida && macLeida !== "000000000000") ? macLeida : null;
        const redes = (partes[1] || "").split('|').filter(r => r.trim() !== "");

        if (subtitulo) subtitulo.innerText = `✅ Conectado a ${nombre} (${macLeida})`;
        window.renderizarListaRedesWifi(redes);

    } catch (error) {
        if (bleDeviceConectado) {
            try { await BluetoothLe.disconnect({ deviceId: bleDeviceConectado }); } catch (e) { }
            bleDeviceConectado = null;
        }
        if (subtitulo) subtitulo.innerText = "❌ Error al leer módulo: " + (error.message || "Reintentá");
    }
};

window.buscarDispositivoBLE = async function () {
    if (escaneandoBLE) return;

    const subtitulo = document.getElementById('wifi-subtitulo-modal');

    if (!window.Capacitor || !Capacitor.Plugins || !Capacitor.Plugins.BluetoothLe) {
        if (subtitulo) subtitulo.innerText = "❌ ERROR: El plugin BluetoothLe no está instalado.";
        return;
    }

    const { BluetoothLe } = Capacitor.Plugins;
    escaneandoBLE = true;
    if (subtitulo) subtitulo.innerText = "🔵 Seleccioná tu dispositivo NEXO en la ventana...";

    try {
        await BluetoothLe.initialize({ androidNeverForLocation: true });

        if (bleDeviceConectado) {
            try { await BluetoothLe.disconnect({ deviceId: bleDeviceConectado }); } catch (e) { }
            bleDeviceConectado = null;
        }

        const device = await BluetoothLe.requestDevice({
            services: [NEXO_BLE_SERVICE]
        });

        const devId = device.deviceId;
        const nombre = device.name || "Dispositivo NEXO";
        await window.conectarModuloDetectado(devId, nombre);

    } catch (error) {
        if (subtitulo) {
            subtitulo.innerText = "⚠️ No se seleccionó ningún equipo. Tocá 🔵 ESCANEAR para reintentar.";
        }
    } finally {
        escaneandoBLE = false;
    }
};

window.enviarConfiguracionWifi = async function () {
    const ssid = document.getElementById('wifi-ssid-input').value.trim();
    const pass = document.getElementById('wifi-pass-input').value;
    const btn = document.getElementById('btn-enviar-wifi');
    let nexoID = obtenerNexoIDActivo();

    if (!nexoID) {
        const uid = firebase.auth?.().currentUser?.uid || "";
        const email = localStorage.getItem('nexoEmail') || firebase.auth?.().currentUser?.email || "";
        nexoID = normalizarNexoID(email, uid) || obtenerIdInvitadoTemporal();
        localStorage.setItem('nexoID', nexoID);
        window.actualizarInfoUsuarioConfig();
    }

    if (!ssid) {
        alert("⚠️ Seleccioná o escribí el nombre de la red Wi-Fi.");
        return;
    }

    btn.disabled = true;
    btn.innerText = "ENVIANDO...";

    if (dispositivoWifiObjetivo) {
        const payload = JSON.stringify({ ssid: ssid, pass: pass });
        enviarComando(`nexo/${nexoID}/wifi/${dispositivoWifiObjetivo}`, payload);

        btn.disabled = false;
        btn.innerText = "CONECTAR WI-FI";
        window.cerrarModalWifi();
        alert(`✅ Nueva red "${ssid}" enviada. El dispositivo se reiniciará y conectará en unos segundos.`);
        return;
    }

    if (!bleDeviceConectado) {
        alert("⚠️ Primero seleccioná tu dispositivo NEXO tocando 🔵 ESCANEAR.");
        btn.disabled = false;
        btn.innerText = "CONECTAR WI-FI";
        return;
    }

    try {
        const { BluetoothLe } = Capacitor.Plugins;
        const encoder = new TextEncoder();
        const bytesTotales = encoder.encode(`${ssid}|${pass}|${nexoID}\n`);

        const bytesAHex = (arr) => Array.from(arr)
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');

        for (let i = 0; i < bytesTotales.length; i += 20) {
            const trozo = bytesTotales.slice(i, i + 20);
            const valorHex = bytesAHex(trozo);

            if (BluetoothLe.writeWithoutResponse) {
                await BluetoothLe.writeWithoutResponse({
                    deviceId: bleDeviceConectado,
                    service: NEXO_BLE_SERVICE,
                    characteristic: NEXO_BLE_CHAR_CONFIG,
                    value: valorHex
                });
            } else {
                await BluetoothLe.write({
                    deviceId: bleDeviceConectado,
                    service: NEXO_BLE_SERVICE,
                    characteristic: NEXO_BLE_CHAR_CONFIG,
                    value: valorHex
                });
            }
            await new Promise(r => setTimeout(r, 80));
        }

        alert(`🚀 ¡Listo! El dispositivo recibió tu Wi-Fi "${ssid}" y quedó vinculado a tu hogar (${nexoID}).\n\nEn unos segundos aparecerá automáticamente en el Radar NEXO.`);
        await window.cerrarModalWifi();

        setTimeout(() => {
            window.forzarEscaneo();
        }, 6000);
    } catch (error) {
        alert("❌ Error BLE: " + (error.message || JSON.stringify(error)));
    } finally {
        btn.disabled = false;
        btn.innerText = "CONECTAR WI-FI";
    }
};

// --- MODAL CONFIGURACIÓN Y PERFIL GOOGLE ---
window.abrirConfiguracion = function () {
    const modal = document.getElementById('modal-configuracion');
    if (modal) {
        modal.style.display = 'flex';
        window.actualizarInfoUsuarioConfig();
        window.sintonizarBotonesIdiomaUI();
    }
};

window.cerrarConfiguracion = function () {
    const modal = document.getElementById('modal-configuracion');
    if (modal) modal.style.display = 'none';
};

window.actualizarInfoUsuarioConfig = function () {
    const nameEl = document.getElementById('config-user-name');
    const emailEl = document.getElementById('config-user-email');
    const hogarEl = document.getElementById('config-user-nexoid');
    const avatarEl = document.getElementById('config-avatar-container');
    const boxLogueado = document.getElementById('acciones-cuenta-logueada');
    const boxInvitado = document.getElementById('acciones-cuenta-invitado');
    const panelMaestro = document.getElementById('panel-usuario-maestro');

    const nexoID = obtenerNexoIDActivo();
    const nexoNombre = localStorage.getItem('nexoNombre');
    const nexoEmail = localStorage.getItem('nexoEmail');
    let nexoFoto = localStorage.getItem('nexoFoto');

    try {
        if (!nexoFoto && typeof firebase !== 'undefined' && firebase.auth?.().currentUser?.photoURL) {
            nexoFoto = firebase.auth().currentUser.photoURL;
        }
    } catch (e) { }

    if (panelMaestro) {
        panelMaestro.style.display = esUsuarioMaestro() ? 'block' : 'none';
        const btnSand = document.getElementById('btn-toggle-sandbox');
        if (btnSand) {
            const enSandbox = localStorage.getItem('nexoSandboxActivo') === 'true';
            btnSand.innerText = enSandbox ? "VOLVER A MODO PRODUCCIÓN" : "ACTIVAR ENTORNO SANDBOX DE PRUEBAS";
        }
    }

    if (nexoID) {
        if (nameEl) nameEl.innerText = nexoNombre || nexoID;
        if (emailEl) emailEl.innerText = nexoEmail || nexoID;
        if (hogarEl) hogarEl.innerText = `Hogar activo: ${obtenerNexoIDActivo()}`;
        if (boxLogueado) boxLogueado.style.display = 'flex';
        if (boxInvitado) boxInvitado.style.display = 'none';
        if (avatarEl) {
            if (nexoFoto) {
                avatarEl.innerHTML = `<img src="${escaparHTML(nexoFoto)}" referrerpolicy="no-referrer" style="width:100%; height:100%; object-fit:cover; border-radius:50%;">`;
            } else {
                avatarEl.innerHTML = '👤';
            }
        }
    } else {
        if (nameEl) nameEl.innerText = 'Invitado / No Registrado';
        if (emailEl) emailEl.innerText = 'Inicia sesión para sincronizar';
        if (hogarEl) hogarEl.innerText = 'Vivienda: Local';
        if (boxLogueado) boxLogueado.style.display = 'none';
        if (boxInvitado) boxInvitado.style.display = 'block';
        if (avatarEl) avatarEl.innerHTML = '👤';
    }
};

window.cambiarPeriodoEnergia = function (periodo) {
    const btnDia = document.getElementById('btn-periodo-dia');
    const btnSemana = document.getElementById('btn-periodo-semana');
    const btnMes = document.getElementById('btn-periodo-mes');
    const valConsumo = document.getElementById('consumo-periodo-valor');
    const labelTitulo = document.getElementById('label-grafico-titulo');
    const picoTxt = document.getElementById('pico-consumo-txt');
    const tendenciaTxt = document.getElementById('costo-periodo-valor');

    [btnDia, btnSemana, btnMes].forEach(b => {
        if (b) { b.style.background = 'transparent'; b.style.color = '#fff'; b.style.opacity = '0.7'; }
    });

    const btnActivo = document.getElementById('btn-periodo-' + periodo);
    if (btnActivo) {
        btnActivo.style.background = '#ffcc00';
        btnActivo.style.color = '#000';
        btnActivo.style.opacity = '1';
    }

    if (periodo === 'dia') {
        if (valConsumo) valConsumo.innerText = '14.2';
        if (labelTitulo) labelTitulo.innerText = 'Consumo por Franjas (Hoy)';
        if (picoTxt) picoTxt.innerText = 'Pico: 2.1 kW (20:00)';
        if (tendenciaTxt) { tendenciaTxt.innerText = '▼ 4.5% vs ayer'; tendenciaTxt.style.color = '#4ade80'; }
    } else if (periodo === 'semana') {
        if (valConsumo) valConsumo.innerText = '98.5';
        if (labelTitulo) labelTitulo.innerText = 'Consumo Diario (Últimos 7 días)';
        if (picoTxt) picoTxt.innerText = 'Promedio: 14.0 kWh/día';
        if (tendenciaTxt) { tendenciaTxt.innerText = '▲ 2.1% vs sem. ant.'; tendenciaTxt.style.color = '#f87171'; }
    } else if (periodo === 'mes') {
        if (valConsumo) valConsumo.innerText = '412.0';
        if (labelTitulo) labelTitulo.innerText = 'Consumo Semanal (Este Mes)';
        if (picoTxt) picoTxt.innerText = 'Mes anterior: 390 kWh';
        if (tendenciaTxt) { tendenciaTxt.innerText = '▲ 5.6% este mes'; tendenciaTxt.style.color = '#f87171'; }
    }
};

window.enviarComando = enviarComando;
window.ejecutarRegistro = ejecutarRegistro;
window.ejecutarLogin = ejecutarLogin;