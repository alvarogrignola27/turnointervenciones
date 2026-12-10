// ============================================================
// Turnos de Intervenciones — App principal
// ============================================================

const APP_VERSION = '93';

// Llamada por el código en index.html cuando el SW detecta una versión nueva
// (a través de updatefound + statechange === 'installed'). Muestra:
// - El banner rojo arriba de toda la app (siempre visible)
// - El badge en rojo del menú (para confirmar el estado)
function onSwUpdateAvailable() {
  const banner = document.getElementById('update-banner');
  if (banner) banner.classList.remove('hidden');
  const badge = document.getElementById('version-badge');
  if (badge) {
    badge.classList.add('has-update');
    const label = badge.querySelector('.version-label');
    if (label) label.textContent = `Versión ${APP_VERSION} · hay una nueva`;
  }
  const btn = document.getElementById('version-update-btn');
  if (btn) btn.classList.remove('hidden');
}
// v86: botón para volver al Centro de Control (panel logístico). El panel abre
// esta app con ?panel=<su dirección>; la guardamos y la sacamos de la barra.
// En el link de solo lectura (#v= / #ver=) no se muestra: es para el equipo.
const PANEL_URL_KEY = 'centro_control_url'; // fuera de 'turnos:' para que la sincronización no la toque
const PANEL_URL_DEFAULT = 'https://panellogistico.vercel.app/';
function initPanelBtn() {
  try {
    const q = new URLSearchParams(location.search);
    const desde = q.get('panel');
    if (desde && /^https:\/\/[^\s]+$/.test(desde)) {
      localStorage.setItem(PANEL_URL_KEY, desde);
      q.delete('panel');
      const qs = q.toString();
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    }
  } catch {}
  const btn = document.getElementById('panel-btn');
  if (!btn) return;
  if (/[#&](v|ver)=/.test(location.hash)) return; // modo visor
  let url = PANEL_URL_DEFAULT;
  try { url = localStorage.getItem(PANEL_URL_KEY) || PANEL_URL_DEFAULT; } catch {}
  btn.href = url;
  btn.classList.remove('hidden');
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initPanelBtn);
  else initPanelBtn();
}

// La exponemos en window para que el script de SW del index.html la encuentre
if (typeof window !== 'undefined') window.onSwUpdateAvailable = onSwUpdateAvailable;

const MES_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DAY_NAMES_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

const STORAGE_PREFIX = 'turnos:';
const STORAGE_VERSION_KEY = 'turnos:_seed_version';
const HISTORY_PREFIX = 'turnos:hist:';
const FERIADO_PREFIX = 'turnos:feriado:';
const FERIA_JUD_PREFIX = 'turnos:feria_jud:';
const GEN_CONFIG_KEY = 'turnos:gen_config';
const WEEKEND_ROT_KEY = 'turnos:gen_weekend_idx';
// Historial de los últimos N findes (lista de team indices) para que un equipo no
// vuelva a hacer finde hasta que pasen al menos 6 findes desde el último.
const WEEKEND_RECENT_KEY = 'turnos:gen_weekend_recent';
const WEEKEND_RECENT_MIN_GAP = 6;
// Último ALVARO/MARTIN asignado a Gestión de Materiales (alternancia finde a finde).
const GMAT_LAST_KEY = 'turnos:gen_last_gmat';
// Ausencias planificadas: lista de objetos { name, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
// El generador excluye los equipos cuyos miembros estén ausentes en el día asignado.
const ABSENCES_KEY = 'turnos:absences';
// Rol del usuario en este dispositivo. Sólo afecta a la UI (no es seguro contra
// usuarios mañosos que puedan abrir DevTools). 'admin' puede editar todo;
// 'viewer' es solo lectura. Default 'admin' para no romper instalaciones previas.
const USER_ROLE_KEY = 'turnos:user_role';
function loadUserRole() {
  // Si ya hay un rol guardado, usarlo. Si no, usar el DEFAULT_ROLE de data.js.
  const stored = localStorage.getItem(USER_ROLE_KEY);
  if (stored === 'viewer' || stored === 'admin') return stored;
  // Primera vez en este dispositivo: dejar el default y persistirlo
  const def = (typeof DEFAULT_ROLE !== 'undefined' && DEFAULT_ROLE === 'viewer') ? 'viewer' : 'admin';
  localStorage.setItem(USER_ROLE_KEY, def);
  return def;
}
function saveUserRole(role) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  if (role === 'viewer') localStorage.setItem(USER_ROLE_KEY, 'viewer');
  else localStorage.setItem(USER_ROLE_KEY, 'admin');
  scheduleCloudPush();
}
// El link de solo lectura fuerza viewer siempre, sin posibilidad de desbloqueo.
function isViewer() { return isViewerLink() || loadUserRole() === 'viewer'; }
function toggleUserRole() {
  const cur = loadUserRole();
  const next = cur === 'admin' ? 'viewer' : 'admin';

  // PROTECCIÓN: pasar de viewer → admin requiere la contraseña ADMIN_UNLOCK_PASSWORD
  // si está configurada. Bajar de admin → viewer NUNCA pide nada.
  if (next === 'admin' && typeof ADMIN_UNLOCK_PASSWORD !== 'undefined' && ADMIN_UNLOCK_PASSWORD) {
    const tries = (function ask() {
      const input = prompt('🔑 Ingresá la contraseña para desbloquear el modo editor:');
      if (input === null) return null; // canceló
      if (input === ADMIN_UNLOCK_PASSWORD) return true;
      return false;
    })();
    if (tries === null) return; // canceló
    if (tries === false) {
      alert('❌ Contraseña incorrecta. El dispositivo sigue en modo solo lectura.');
      return;
    }
  }

  const label = next === 'viewer' ? 'solo lectura (viewer)' : 'editor (admin)';
  if (!confirm(`¿Cambiar este dispositivo a modo "${label}"?\n\n` +
    (next === 'viewer'
      ? '👀 En este dispositivo NO se podrá editar nada: ni generar turnos, ni borrar, ni agregar/quitar gente. Solo ver el calendario y las estadísticas. La sincronización con la nube sigue activa.'
      : '✏️ Este dispositivo va a poder editar todo: generar turnos, borrar mes, modificar equipos, agregar reemplazos y ausencias.'))) return;
  saveUserRole(next);
  // Forzamos salir del modo edición si estábamos en él
  state.editingDay = false;
  updateRoleBadge();
  rerenderActiveView();
  renderDetail();
  showToast(`✓ Modo cambiado a ${label}`);
}
// Actualiza el indicador visual del rol activo (botón del menú + clase del body)
function updateRoleBadge() {
  document.body.classList.toggle('role-viewer', isViewer());
  const lbl = document.getElementById('user-role-label');
  if (lbl) lbl.textContent = isViewer() ? '👀 Modo solo lectura' : '✏️ Modo editor';
  const btn = document.querySelector('[data-action="toggle-role"]');
  if (btn) {
    const hasPwd = (typeof ADMIN_UNLOCK_PASSWORD !== 'undefined' && ADMIN_UNLOCK_PASSWORD);
    if (isViewer()) {
      btn.innerHTML = hasPwd
        ? '🔓 Desbloquear modo editor (pide contraseña)'
        : '🔓 Cambiar a modo editor';
    } else {
      btn.innerHTML = '🔒 Cambiar a modo solo lectura';
    }
  }
}
const PERSON_COLORS_KEY = 'turnos:person_colors';
const PERSON_COLORS_MONTH_PREFIX = 'turnos:person_colors_month:';
const FIREBASE_CONFIG_KEY = 'turnos:firebase_config';
const FIREBASE_LAST_SYNC_KEY = 'turnos:firebase_last_sync';
const GEN_PASSWORD_KEY = 'turnos:gen_password';
const GEN_AUTO_ROTATE_KEY = 'turnos:gen_auto_rotate';
const BIRTHDAYS_KEY = 'turnos:birthdays';
const REPLACEMENTS_PREFIX = 'turnos:replacements:';
const MAX_HISTORY_PER_DAY = 10;

// ---------- Estado ----------
const today = new Date();
const state = {
  view: 'month',
  year: today.getFullYear(),
  month: today.getMonth() + 1,
  day: today.getDate(),
  selectedDay: null,
  data: {},
  filterPerson: null,
  filterTeam: null,
  editingDay: false,      // si el editor avanzado está expandido
};

let deferredInstallPrompt = null;

// ---------- Modo visor (link de solo lectura) ----------
// Cuando la app se abre con un link `#ver=...`, los datos NO salen del
// localStorage del dispositivo sino de este snapshot en memoria bajado de
// Firebase. Así el visor nunca pisa los datos de quien abra el link (por
// ejemplo si el propio admin abre su link de compartir en su celular).
let VIEWER_SNAPSHOT = null;
function isViewerLink() { return VIEWER_SNAPSHOT !== null; }

// Lectura de storage que respeta el modo visor.
function lsGet(key) {
  if (VIEWER_SNAPSHOT) {
    return Object.prototype.hasOwnProperty.call(VIEWER_SNAPSHOT, key)
      ? VIEWER_SNAPSHOT[key] : null;
  }
  return localStorage.getItem(key);
}

// ---------- Persistencia ----------
function monthKeyOf(y, m) { return `${y}-${String(m).padStart(2, '0')}`; }
function storageKeyOf(y, m) { return STORAGE_PREFIX + monthKeyOf(y, m); }

function loadMonthData(y, m) {
  const key = storageKeyOf(y, m);
  let data;
  try {
    const stored = lsGet(key);
    if (stored !== null) data = JSON.parse(stored);
  } catch (e) { console.warn('Read storage error', e); }
  if (!data && isViewerLink() && !isMonthPublished(monthKeyOf(y, m))) data = {};  // v92: borrador
  if (!data) {
    const seedKey = monthKeyOf(y, m);
    data = (typeof SEED_DATA !== 'undefined' && SEED_DATA[seedKey])
      ? deepCopy(SEED_DATA[seedKey]) : {};
  }
  // Migrar entradas legacy de FERIADO al flag aparte
  data = migrateLegacyFeriados(y, m, data);
  return data;
}

function saveMonthData(y, m, data) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const key = storageKeyOf(y, m);
  try {
    if (Object.keys(data).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(data));
    scheduleCloudPush();
  } catch (e) {
    showToast('Error al guardar');
    console.error('Save failed', e);
  }
}

function deepCopy(obj) { return JSON.parse(JSON.stringify(obj)); }

// ---------- Historial (deshacer) ----------
function historyKey(y, m, d) {
  return `${HISTORY_PREFIX}${y}-${String(m).padStart(2,'0')}-${d}`;
}
function pushHistory(y, m, d, prevState) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const key = historyKey(y, m, d);
  let stack = [];
  try { stack = JSON.parse(localStorage.getItem(key) || '[]'); } catch {}
  stack.push(deepCopy(prevState || []));
  while (stack.length > MAX_HISTORY_PER_DAY) stack.shift();
  try { localStorage.setItem(key, JSON.stringify(stack)); }
  catch (e) { console.warn('History save error', e); }
}
function popHistory(y, m, d) {
  const key = historyKey(y, m, d);
  try {
    const stack = JSON.parse(localStorage.getItem(key) || '[]');
    if (stack.length === 0) return null;
    const prev = stack.pop();
    if (stack.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(stack));
    return prev;
  } catch { return null; }
}
function hasHistory(y, m, d) {
  const key = historyKey(y, m, d);
  try {
    const stack = JSON.parse(localStorage.getItem(key) || '[]');
    return stack.length > 0;
  } catch { return false; }
}
function clearAllHistory() {
  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(HISTORY_PREFIX)) keysToRemove.push(k);
  }
  keysToRemove.forEach(k => localStorage.removeItem(k));
}

// Saves a snapshot before edits
function snapshotDayBeforeEdit(day) {
  pushHistory(state.year, state.month, day, state.data[String(day)] || []);
}

// ---------- Feriados ----------
function feriadoKey(y, m) {
  return `${FERIADO_PREFIX}${y}-${String(m).padStart(2,'0')}`;
}
function loadFeriados(y, m) {
  try {
    const raw = lsGet(feriadoKey(y, m));
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function saveFeriados(y, m, feriados) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const key = feriadoKey(y, m);
  try {
    if (Object.keys(feriados).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(feriados));
    scheduleCloudPush();
  } catch (e) { console.warn('Save feriado error', e); }
}
function isFeriado(y, m, d) {
  if (y === state.year && m === state.month) {
    return !!(state._feriados && state._feriados[String(d)]);
  }
  const f = loadFeriados(y, m);
  return !!f[String(d)];
}
function toggleFeriado(day) {
  if (!state._feriados) state._feriados = {};
  const k = String(day);
  if (state._feriados[k]) {
    delete state._feriados[k];
    showToast('Feriado quitado');
  } else {
    state._feriados[k] = true;
    showToast('Marcado como feriado');
  }
  saveFeriados(state.year, state.month, state._feriados);
}

// ---------- FERIA JUDICIAL (similar a feriado, color rojo) ----------
function feriaJudKey(y, m) {
  return `${FERIA_JUD_PREFIX}${y}-${String(m).padStart(2,'0')}`;
}
function loadFeriaJud(y, m) {
  try {
    const raw = lsGet(feriaJudKey(y, m));
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function saveFeriaJud(y, m, fj) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const key = feriaJudKey(y, m);
  try {
    if (Object.keys(fj).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(fj));
    scheduleCloudPush();
  } catch (e) { console.warn('Save feria jud error', e); }
}
function isFeriaJud(y, m, d) {
  if (y === state.year && m === state.month) {
    return !!(state._feriaJud && state._feriaJud[String(d)]);
  }
  const f = loadFeriaJud(y, m);
  return !!f[String(d)];
}
function toggleFeriaJud(day) {
  if (!state._feriaJud) state._feriaJud = {};
  const k = String(day);
  if (state._feriaJud[k]) {
    delete state._feriaJud[k];
    showToast('Feria judicial quitada');
  } else {
    state._feriaJud[k] = true;
    showToast('Marcado como feria judicial');
  }
  saveFeriaJud(state.year, state.month, state._feriaJud);
}
// Marca TODOS los días del mes actual como feria judicial (caso enero)
function markWholeMonthAsFeriaJud() {
  const days = new Date(state.year, state.month, 0).getDate();
  if (!confirm(`Marcar TODOS los ${days} días de ${MES_NAMES[state.month-1]} ${state.year} como feria judicial?`)) return;
  if (!state._feriaJud) state._feriaJud = {};
  for (let d = 1; d <= days; d++) {
    state._feriaJud[String(d)] = true;
  }
  saveFeriaJud(state.year, state.month, state._feriaJud);
  rerenderActiveView();
  if (state.selectedDay !== null) renderDetail();
  showToast(`Mes completo marcado como feria judicial`);
}
// Marca un rango de días del mes actual (caso julio 13-26)
function markRangeAsFeriaJud() {
  const startStr = prompt(`Marcar feria judicial: día de inicio (1-${new Date(state.year, state.month, 0).getDate()})`);
  if (!startStr) return;
  const endStr = prompt('Día de fin (inclusive):');
  if (!endStr) return;
  const start = parseInt(startStr);
  const end = parseInt(endStr);
  const maxD = new Date(state.year, state.month, 0).getDate();
  if (isNaN(start) || isNaN(end) || start < 1 || end > maxD || start > end) {
    showToast('Rango inválido');
    return;
  }
  if (!state._feriaJud) state._feriaJud = {};
  for (let d = start; d <= end; d++) {
    state._feriaJud[String(d)] = true;
  }
  saveFeriaJud(state.year, state.month, state._feriaJud);
  rerenderActiveView();
  if (state.selectedDay !== null) renderDetail();
  showToast(`Días ${start} a ${end} marcados como feria judicial`);
}

// Devuelve true si el día NO debe asignarse un equipo.
// v83: sólo la feria judicial. Los feriados SÍ se trabajan (hay equipo de turno),
// y el generador los reparte de forma pareja entre equipos (ver isHoliday).
function isSkipDay(y, m, d) {
  return isFeriaJud(y, m, d);
}

// ¿Es feriado? Marcado a mano o feriado nacional del calendario. Se usa para
// repartir los feriados entre equipos y para el informe de equidad, así cuentan
// también los meses viejos donde nadie marcó el feriado.
const _nationalHolidayCache = {};
function nationalHolidayName(y, m, d) {
  if (!_nationalHolidayCache[y]) {
    const map = {};
    getArgentinaHolidays(y).forEach(h => { map[`${h.month}-${h.day}`] = h.name; });
    _nationalHolidayCache[y] = map;
  }
  return _nationalHolidayCache[y][`${m}-${d}`] || null;
}
function isHoliday(y, m, d) {
  return isFeriado(y, m, d) || nationalHolidayName(y, m, d) !== null;
}

// ---------- CUMPLEAÑOS (por persona) ----------
// Storage: { "NombrePersona": "MM-DD", ... }
let _birthdaysCache = null;
function loadBirthdays() {
  if (_birthdaysCache !== null) return _birthdaysCache;
  try {
    const raw = lsGet(BIRTHDAYS_KEY);
    if (raw === null) {
      // Primera vez: cargamos los defaults y los persistimos (así se sincronizan
      // con Firebase). Si después el user quiere borrarlos, los reseteamos en {}.
      _birthdaysCache = { ...DEFAULT_BIRTHDAYS };
      try {
        // En modo visor no se persiste nada en el dispositivo de quien mira.
        if (!isViewerLink()) localStorage.setItem(BIRTHDAYS_KEY, JSON.stringify(_birthdaysCache));
      } catch {}
    } else {
      _birthdaysCache = JSON.parse(raw || '{}');
    }
  } catch { _birthdaysCache = { ...DEFAULT_BIRTHDAYS }; }
  return _birthdaysCache;
}
function saveBirthdays(b) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  _birthdaysCache = b;
  try {
    localStorage.setItem(BIRTHDAYS_KEY, JSON.stringify(b));
    scheduleCloudPush();
  } catch (e) { console.warn('Save birthdays error', e); }
}
function setBirthday(person, mmdd) {
  const b = loadBirthdays();
  if (mmdd) b[person] = mmdd;
  else delete b[person];
  saveBirthdays(b);
}
// Devuelve las personas que cumplen el día y, m, d
function birthdaysOn(y, m, d) {
  const b = loadBirthdays();
  const target = `${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  const list = [];
  for (const person in b) {
    if (b[person] === target) list.push(person);
  }
  return list;
}

// ---------- AUSENCIAS PLANIFICADAS ----------
// Cargar/guardar/manipular lista de ausencias.
// Cada ausencia: { name: 'Frias', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
function loadAbsences() {
  try {
    const v = JSON.parse(localStorage.getItem(ABSENCES_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
function saveAbsences(arr) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  try {
    localStorage.setItem(ABSENCES_KEY, JSON.stringify(arr || []));
    scheduleCloudPush();
  } catch {}
}
// Formato YYYY-MM-DD desde y/m/d numéricos
function ymdString(y, m, d) {
  return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}
// Set de nombres ausentes en el día y, m, d (lookup contra una lista ya cargada)
function absentPeopleOn(y, m, d, absences) {
  const target = ymdString(y, m, d);
  const out = new Set();
  (absences || loadAbsences()).forEach(a => {
    if (!a || !a.name || !a.from || !a.to) return;
    if (a.from <= target && target <= a.to) out.add(a.name);
  });
  return out;
}
// ¿Está ausente la persona `name` en el día y, m, d?
function isAbsent(name, y, m, d) {
  return absentPeopleOn(y, m, d).has(name);
}
// Devuelve los índices de equipos que TIENEN alguien cumpleaños el día y, m, d
function teamsWithBirthdayOn(teams, y, m, d) {
  const bd = birthdaysOn(y, m, d);
  if (bd.length === 0) return [];
  const idxs = [];
  teams.forEach((t, i) => {
    const members = [t.a, t.b, t.c].filter(Boolean);
    if (members.some(name => bd.includes(name))) idxs.push(i);
  });
  return idxs;
}

// ---------- REEMPLAZOS (por día) ----------
// Storage: turnos:replacements:YYYY-MM => { "5": [{ replacement: "MARTIN", original: "Cabeza" }, ...] }
function replacementsKey(y, m) {
  return `${REPLACEMENTS_PREFIX}${y}-${String(m).padStart(2,'0')}`;
}
function loadReplacements(y, m) {
  try {
    const raw = lsGet(replacementsKey(y, m));
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function saveReplacements(y, m, data) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const key = replacementsKey(y, m);
  try {
    if (Object.keys(data).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(data));
    scheduleCloudPush();
  } catch (e) { console.warn('Save replacements error', e); }
}
function getReplacementsForDay(y, m, d) {
  if (y === state.year && m === state.month) {
    return (state._replacements && state._replacements[String(d)]) || [];
  }
  const r = loadReplacements(y, m);
  return r[String(d)] || [];
}
function addReplacement(day, replacement, original) {
  if (!state._replacements) state._replacements = {};
  if (!state._replacements[String(day)]) state._replacements[String(day)] = [];
  state._replacements[String(day)].push({ replacement, original });
  saveReplacements(state.year, state.month, state._replacements);
}
function removeReplacement(day, idx) {
  if (!state._replacements || !state._replacements[String(day)]) return;
  state._replacements[String(day)].splice(idx, 1);
  if (state._replacements[String(day)].length === 0) delete state._replacements[String(day)];
  saveReplacements(state.year, state.month, state._replacements);
}

// Bloque visible debajo de la tarjeta del día: SÓLO el botón "+ Agregar reemplazo".
// La lista de reemplazos existentes se muestra DENTRO de buildDayInfoBlock,
// entre Intervención y Apoyo (o debajo del Apoyo, según a quién apunte el reemplazo).
// Construye el botón "⚙️ Gestionar día" + panel desplegable.
// Se usa tanto en el panel del Mes (renderDetail) como en la vista Día (renderDayView)
// para que la experiencia sea idéntica desde ambas vistas.
// Requiere que state.year/state.month/state.data ya estén alineados con el día.
function buildManagePanel(day) {
  const wrap = document.createElement('div');
  wrap.className = 'manage-wrap';

  const isFer = isFeriado(state.year, state.month, day);
  const isFj = isFeriaJud(state.year, state.month, day);
  const reps = getReplacementsForDay(state.year, state.month, day);

  const btn = document.createElement('button');
  btn.className = 'manage-btn' + (state._manageOpen ? ' open' : '');
  let badges = '';
  if (isFer) badges += ' <span class="manage-badge feriado">★</span>';
  if (isFj)  badges += ' <span class="manage-badge feria-jud">🔴</span>';
  if (state.editingDay) badges += ' <span class="manage-badge editing">✎</span>';
  if (reps.length > 0) badges += ` <span class="manage-badge rep">↪${reps.length}</span>`;
  btn.innerHTML = `⚙️ Gestionar día${badges} <span class="manage-arrow">${state._manageOpen ? '▴' : '▾'}</span>`;
  btn.addEventListener('click', () => {
    state._manageOpen = !state._manageOpen;
    // Re-renderizar la vista activa para reflejar el cambio
    if (state.view === 'month') renderDetail();
    else if (state.view === 'day') renderDayView();
    else rerenderActiveView();
  });
  wrap.appendChild(btn);

  if (state._manageOpen) {
    const panel = document.createElement('div');
    panel.className = 'manage-panel';

    // (Reemplazos se mueve a la sección de "Gestionar equipos" del card del día —
    // queda más cerca de los equipos y se ve junto al G.MAT.)

    // Sección "Extras" — personas adicionales (OTROS) que no son intervención ni apoyo.
    // Para feria judicial se usan extras como Juan Diaz Loza / Juan Pablo Godoy / Alvaro / Martín.
    // Fuera de feria, ALVARO y MARTIN sólo se muestran como "gestión de materiales" en sáb/dom.
    const extras = collectExtras(state.year, state.month, day);
    const lblExtras = document.createElement('div');
    lblExtras.className = 'manage-section-label';
    lblExtras.textContent = `✨ Extras${extras.length > 0 ? ` (${extras.length})` : ''}`;
    panel.appendChild(lblExtras);

    if (extras.length > 0) {
      const extrasList = document.createElement('div');
      extrasList.className = 'extras-list';
      extras.forEach(({ name, slotIdx, sideIdx }) => {
        const row = document.createElement('div');
        row.className = 'extra-row';
        const pill = document.createElement('span');
        pill.className = 'extra-pill';
        pill.style.background = colorFor(name);
        pill.style.color = textColorFor(name);
        pill.textContent = name;
        row.appendChild(pill);
        const del = document.createElement('button');
        del.className = 'extra-del';
        del.textContent = '×';
        del.title = `Quitar a ${name}`;
        del.addEventListener('click', () => {
          if (!confirm(`¿Quitar a ${name} de los extras del día ${day}?`)) return;
          snapshotDayBeforeEdit(day);
          if (state.data[String(day)] && state.data[String(day)][slotIdx]) {
            state.data[String(day)][slotIdx][sideIdx] = null;
            // Si quedó vacío, lo saco
            const s = state.data[String(day)][slotIdx];
            if (!s[0] && !s[1]) {
              state.data[String(day)].splice(slotIdx, 1);
              if (state.data[String(day)].length === 0) delete state.data[String(day)];
            }
          }
          saveMonthData(state.year, state.month, state.data);
          rerenderActiveView();
          renderDetail();
          showToast(`✓ ${name} quitado`);
        });
        row.appendChild(del);
        extrasList.appendChild(row);
      });
      panel.appendChild(extrasList);
    }

    const addExtraBtn = document.createElement('button');
    addExtraBtn.className = 'manage-item';
    addExtraBtn.innerHTML = '+ Agregar extra';
    addExtraBtn.addEventListener('click', () => openAddExtraForm(day));
    panel.appendChild(addExtraBtn);

    // Sección "Marcadores"
    const lblMark = document.createElement('div');
    lblMark.className = 'manage-section-label';
    lblMark.textContent = '⚖️ Marcadores';
    panel.appendChild(lblMark);

    const feriBtn = document.createElement('button');
    feriBtn.className = 'manage-item' + (isFer ? ' active feriado-active' : '');
    feriBtn.innerHTML = isFer ? '★ Quitar feriado' : '☆ Marcar como feriado';
    feriBtn.addEventListener('click', () => {
      toggleFeriado(day);
      rerenderActiveView();
      if (state.view === 'month') renderDetail();
      else if (state.view === 'day') renderDayView();
    });
    panel.appendChild(feriBtn);

    const fjBtn = document.createElement('button');
    fjBtn.className = 'manage-item' + (isFj ? ' active feria-jud-active' : '');
    fjBtn.innerHTML = isFj ? '🔴 Quitar feria judicial' : '⭕ Marcar como feria judicial';
    fjBtn.addEventListener('click', () => {
      toggleFeriaJud(day);
      rerenderActiveView();
      if (state.view === 'month') renderDetail();
      else if (state.view === 'day') renderDayView();
    });
    panel.appendChild(fjBtn);

    // Si el día está marcado como feria judicial, mostrar opción para replicar
    // este día (sus slots) en un rango de días. Útil para llenar feria de enero/julio
    // donde típicamente la misma persona/equipo hace varios días seguidos.
    if (isFj) {
      const dimNow = new Date(state.year, state.month, 0).getDate();
      const replicateBtn = document.createElement('button');
      replicateBtn.className = 'manage-item';
      replicateBtn.innerHTML = '📋 Replicar este día en un rango';
      replicateBtn.title = 'Copiar las personas asignadas hoy a varios días consecutivos';
      replicateBtn.addEventListener('click', () => openReplicateDayForm(day));
      panel.appendChild(replicateBtn);
    }

    wrap.appendChild(panel);
  }

  return wrap;
}

// Modal "Replicar este día desde X hasta Y" — copia los slots del día actual
// a todos los días del rango, marcándolos también como feria judicial.
function openReplicateDayForm(srcDay) {
  const dim = new Date(state.year, state.month, 0).getDate();
  const srcSlots = state.data[String(srcDay)];
  if (!srcSlots || srcSlots.length === 0) {
    showToast('Este día no tiene personas asignadas todavía');
    return;
  }
  // Resumen de quién está asignado hoy (para que el usuario vea qué va a replicar)
  const people = [];
  srcSlots.forEach(s => {
    if (s[0]) people.push(s[0]);
    if (s[1]) people.push(s[1]);
  });
  const peopleStr = people.length > 0 ? people.join(', ') : '(día vacío)';

  // Por defecto: desde día siguiente hasta fin de la primera quincena o fin de mes
  const defFrom = Math.min(srcDay + 1, dim);
  const defTo = srcDay <= 15 ? Math.min(15, dim) : dim;

  const overlay = document.createElement('div');
  overlay.className = 'modal';
  overlay.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal-card modal-card-small">
      <div class="modal-head">
        <h2>📋 Replicar día ${srcDay}</h2>
        <button class="modal-close" data-act="cancel">×</button>
      </div>
      <div class="modal-body" style="padding:14px 16px;">
        <div style="font-size:13px;color:#3a3a3c;margin-bottom:10px;">
          Se van a copiar las personas asignadas el día <b>${srcDay}</b> a todos los días del rango.
          ${isFeriaJud(state.year, state.month, srcDay) ? 'También se marcará feria judicial en cada uno.' : ''}
        </div>
        <div style="background:#fff8e0;border-radius:8px;padding:8px 10px;font-size:12px;color:#8a5a00;margin-bottom:12px;">
          <b>Asignados hoy:</b> ${peopleStr}
        </div>
        <div style="display:flex;gap:10px;align-items:center;">
          <label style="font-size:13px;flex:1;">
            Desde el día
            <input type="number" id="rep-from" min="1" max="${dim}" value="${defFrom}" class="rep-day-input">
          </label>
          <label style="font-size:13px;flex:1;">
            hasta el día
            <input type="number" id="rep-to" min="1" max="${dim}" value="${defTo}" class="rep-day-input">
          </label>
        </div>
        <div style="font-size:11px;color:#8e8e93;margin-top:10px;">
          Los días que ya tengan personas asignadas se sobrescriben. ${MES_NAMES[state.month-1]} tiene ${dim} días.
        </div>
      </div>
      <div class="modal-footer">
        <button class="modal-btn secondary" data-act="cancel">Cancelar</button>
        <button class="modal-btn primary" data-act="apply">Replicar</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('.modal-backdrop').addEventListener('click', close);
  overlay.querySelectorAll('[data-act="cancel"]').forEach(b => b.addEventListener('click', close));
  overlay.querySelector('[data-act="apply"]').addEventListener('click', () => {
    let from = parseInt(overlay.querySelector('#rep-from').value, 10);
    let to = parseInt(overlay.querySelector('#rep-to').value, 10);
    if (!from || !to || from < 1 || to < 1 || from > dim || to > dim) {
      alert('Días inválidos. Tienen que estar entre 1 y ' + dim);
      return;
    }
    if (from > to) { const t = from; from = to; to = t; }
    // Clonar los slots del día origen (deep copy para que cada día tenga su propio array)
    const cloneSlots = () => srcSlots.map(s => [s[0] || null, s[1] || null]);
    if (!state._feriaJud) state._feriaJud = {};
    // v84: replicar está disponible en cualquier día; la marca de feria sólo se
    // copia si el día de origen es de feria.
    const srcIsFeria = isFeriaJud(state.year, state.month, srcDay);
    let count = 0;
    for (let d = from; d <= to; d++) {
      if (d === srcDay) continue;  // no nos pisamos a nosotros mismos
      snapshotDayBeforeEdit(d);
      state.data[String(d)] = cloneSlots();
      if (srcIsFeria) state._feriaJud[String(d)] = true;
      count++;
    }
    saveMonthData(state.year, state.month, state.data);
    saveFeriaJud(state.year, state.month, state._feriaJud);
    rerenderActiveView();
    if (state.view === 'month') renderDetail();
    else if (state.view === 'day') renderDayView();
    showToast(`📋 Replicado en ${count} día${count !== 1 ? 's' : ''} (${from}–${to})`);
    close();
  });
}

// ---------- Copiar un equipo a este día (v84) ----------
// Slots que son sólo de gestión de materiales (ALVARO / MARTIN solos).
function isGmatOnlySlot(s) {
  return !!s && [s[0], s[1]].filter(Boolean).length > 0 &&
    [s[0], s[1]].filter(Boolean).every(n => GESTION_MATERIALES.includes(n));
}
// Reemplaza el equipo del día por `teamSlots`, conservando el G. MAT. del día.
function applyTeamToDay(day, teamSlots) {
  snapshotDayBeforeEdit(day);
  const keep = (state.data[String(day)] || []).filter(isGmatOnlySlot);
  state.data[String(day)] = [...teamSlots.map(s => [s[0] || null, s[1] || null]), ...keep];
  // Los reemplazos del día apuntaban al equipo anterior: ya no aplican.
  if (state._replacements && state._replacements[String(day)]) {
    delete state._replacements[String(day)];
    saveReplacements(state.year, state.month, state._replacements);
  }
  saveMonthData(state.year, state.month, state.data);
  rerenderActiveView();
  if (state.view === 'month') renderDetail();
  else if (state.view === 'day') renderDayView();
}

// Modal: elegir un equipo de la configuración o copiar el equipo completo de otra fecha.
function openCopyTeamForm(day) {
  const y = state.year, m = state.month;
  const teams = (loadGenConfig().teams || []).filter(t => t.a && t.b);
  const fmtDate = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  // Por defecto, el día anterior que tenga equipo
  let def = new Date(y, m - 1, day - 1);
  for (let i = 0; i < 31; i++) {
    const slots = getDayDataAny(def.getFullYear(), def.getMonth() + 1, def.getDate()) || [];
    if (slots.some(s => s && !isGmatOnlySlot(s) && (s[0] || s[1]))) break;
    def.setDate(def.getDate() - 1);
  }

  const overlay = document.createElement('div');
  overlay.className = 'modal';
  overlay.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal-card modal-card-small">
      <div class="modal-head">
        <h2>📥 Copiar equipo al día ${day}</h2>
        <button class="modal-close" data-act="cancel">×</button>
      </div>
      <div class="modal-body" style="padding:14px 16px;">
        <div class="copy-team-label">Copiar el equipo completo de otro día</div>
        <div class="copy-team-row">
          <input type="date" id="copy-from-date" class="rep-select" value="${fmtDate(def.getFullYear(), def.getMonth() + 1, def.getDate())}">
          <button class="modal-btn primary" data-act="from-date">Copiar</button>
        </div>
        <div id="copy-from-preview" class="copy-team-preview"></div>
        <div class="copy-team-label" style="margin-top:14px;">O elegir un equipo</div>
        <div class="copy-team-list"></div>
        <div class="copy-team-hint">Reemplaza el equipo de intervención del día (con su 3er integrante). La gestión de materiales se mantiene.</div>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('.modal-backdrop').addEventListener('click', close);
  overlay.querySelectorAll('[data-act="cancel"]').forEach(b => b.addEventListener('click', close));

  const dateInp = overlay.querySelector('#copy-from-date');
  const preview = overlay.querySelector('#copy-from-preview');
  const sourceSlots = () => {
    const [yy, mm, dd] = (dateInp.value || '').split('-').map(Number);
    if (!yy) return null;
    const slots = (getDayDataAny(yy, mm, dd) || []).filter(s => s && !isGmatOnlySlot(s) && (s[0] || s[1]));
    return slots.length > 0 ? slots : null;
  };
  const updatePreview = () => {
    const slots = sourceSlots();
    preview.textContent = slots
      ? 'Se copia: ' + slots.flatMap(s => [s[0], s[1]]).filter(Boolean).join(', ')
      : 'Ese día no tiene equipo.';
  };
  dateInp.addEventListener('change', updatePreview);
  updatePreview();
  overlay.querySelector('[data-act="from-date"]').addEventListener('click', () => {
    const slots = sourceSlots();
    if (!slots) { showToast('Ese día no tiene equipo para copiar'); return; }
    applyTeamToDay(day, slots);
    close();
    showToast(`📥 Equipo copiado al día ${day}`);
  });

  const list = overlay.querySelector('.copy-team-list');
  teams.forEach(t => {
    const b = document.createElement('button');
    b.className = 'copy-team-btn';
    b.textContent = [t.a, t.b, t.c].filter(Boolean).join(' + ');
    b.style.background = colorFor(t.a);
    b.style.color = textColorFor(t.a);
    b.addEventListener('click', () => {
      const slots = [[t.a, t.b]];
      if (t.c) slots.push([t.c, null]);
      applyTeamToDay(day, slots);
      close();
      showToast(`📥 ${b.textContent} asignado al día ${day}`);
    });
    list.appendChild(b);
  });
}

// Construye el botón "⚙️ Gestionar día" + panel desplegable — versión LEGACY (mantenida).
function buildReplacementsBlock(day) {
  const wrap = document.createElement('div');
  wrap.className = 'replacements-block';

  const reps = getReplacementsForDay(state.year, state.month, day);

  // Botón "+ Reemplazo" siempre visible
  const addRepBtn = document.createElement('button');
  addRepBtn.className = 'add-btn replacement-add-btn full-width-btn';
  addRepBtn.textContent = reps.length > 0 ? '+ Agregar otro reemplazo' : '+ Agregar reemplazo';
  addRepBtn.addEventListener('click', () => openReplacementForm(day));
  wrap.appendChild(addRepBtn);

  return wrap;
}

// Recolecta las personas OTROS asignadas a un día como "extras" (slots fuera
// del equipo principal y del apoyo). Útil para la sección Extras del Gestionar día.
function collectExtras(y, m, d) {
  const isCur = (y === state.year && m === state.month);
  const slots = isCur ? (state.data[String(d)] || []) : (loadMonthData(y, m)[String(d)] || []);
  if (!slots || slots.length === 0) return [];
  const teamMembers = findTeamMembers(slots);
  const teamSlotIdx = teamMembers ? teamMembers.mainSlotIdx : -1;
  const thirdSlotIdx = teamMembers && teamMembers.thirdSlotIdx !== null ? teamMembers.thirdSlotIdx : -1;
  const isFeria = isFeriaJud(y, m, d);
  const extras = [];
  slots.forEach((slot, slotIdx) => {
    if (slotIdx === teamSlotIdx || slotIdx === thirdSlotIdx) return;
    // En feria, el slot[1] es el apoyo: tampoco lo tomamos como extra.
    if (isFeria && slotIdx === 1) return;
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const name = slot[sideIdx];
      if (name && OTROS.includes(name)) {
        extras.push({ name, slotIdx, sideIdx });
      }
    }
  });
  return extras;
}

// Modal "+ Agregar extra al día" — agrega una persona de OTROS como slot extra del día.
function openAddExtraForm(day) {
  const overlay = document.createElement('div');
  overlay.className = 'modal';
  // Opciones: ROSTER y OTROS separados en grupos visuales para que sea claro.
  const teamOpts = ROSTER.map(n => `<option value="${n}">${n}</option>`).join('');
  const otrosOpts = OTROS.map(n => `<option value="${n}">${n}</option>`).join('');
  const opts = `<optgroup label="Equipos">${teamOpts}</optgroup><optgroup label="Otros">${otrosOpts}</optgroup>`;
  overlay.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal-card modal-card-small">
      <div class="modal-head">
        <h2>✨ Agregar extra — día ${day}</h2>
        <button class="modal-close" data-act="cancel">×</button>
      </div>
      <div class="modal-body" style="padding:14px 16px;">
        <label style="font-size:13px;color:#6c6c70;">Persona</label>
        <select id="extra-person-select" class="rep-select" style="margin-top:6px;">${opts}</select>
        <div style="font-size:11px;color:#8e8e93;margin-top:10px;">
          Los extras se agregan como fila adicional. Aparecen abajo del equipo en el detalle del día.
        </div>
      </div>
      <div class="modal-footer">
        <button class="modal-btn secondary" data-act="cancel">Cancelar</button>
        <button class="modal-btn primary" data-act="save">Agregar</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('.modal-backdrop').addEventListener('click', close);
  overlay.querySelectorAll('[data-act="cancel"]').forEach(b => b.addEventListener('click', close));
  overlay.querySelector('[data-act="save"]').addEventListener('click', () => {
    const name = overlay.querySelector('#extra-person-select').value;
    if (!name) { close(); return; }
    snapshotDayBeforeEdit(day);
    if (!state.data[String(day)]) state.data[String(day)] = [];
    const ds = state.data[String(day)];
    // En FERIA, slot 0 = intervención y slot 1 = apoyo: no los tocamos.
    // Buscar hueco en slots 2+ (extras propiamente dichos).
    const isFeria = isFeriaJud(state.year, state.month, day);
    let filled = false;
    const startSlot = isFeria ? 2 : 0;
    for (let i = startSlot; i < ds.length; i++) {
      const s = ds[i];
      if (!s) continue;
      if (!s[0]) { s[0] = name; filled = true; break; }
      if (!s[1]) { s[1] = name; filled = true; break; }
    }
    if (!filled) {
      // En feria, si no hay slots de extras todavía, aseguramos que exista al menos
      // slot 0 y slot 1 (vacíos si hace falta) para que el nuevo vaya en slot 2+
      if (isFeria) {
        while (ds.length < 2) ds.push([null, null]);
      }
      ds.push([name, null]);
    }
    saveMonthData(state.year, state.month, state.data);
    rerenderActiveView();
    if (state.view === 'month') renderDetail();
    else if (state.view === 'day') renderDayView();
    showToast(`✨ ${name} agregado como extra`);
    close();
  });
}

// Form rápido para agregar una persona al equipo de intervención o apoyo
function openAddPersonForm(day, kind, apoyoInfo) {
  const overlay = document.createElement('div');
  overlay.className = 'modal';
  const title = kind === 'apoyo' ? 'Agregar al equipo de apoyo' : 'Agregar al equipo de intervención';
  const targetDay = kind === 'apoyo' && apoyoInfo ? apoyoInfo.d : day;
  const targetY = kind === 'apoyo' && apoyoInfo ? apoyoInfo.y : state.year;
  const targetM = kind === 'apoyo' && apoyoInfo ? apoyoInfo.m : state.month;
  // Personas elegibles: roster completo + otros
  const opts = ROSTER.concat(OTROS).map(n =>
    `<option value="${n}">${n}</option>`
  ).join('');
  overlay.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal-card modal-card-small">
      <div class="modal-head">
        <h2>➕ ${title}</h2>
        <button class="modal-close" data-act="cancel">×</button>
      </div>
      <div class="modal-body" style="padding:14px 16px;">
        <label style="font-size:13px;color:#6c6c70;">Persona a agregar</label>
        <select id="add-person-select" class="rep-select" style="margin-top:8px;">${opts}</select>
        <div style="font-size:11px;color:#8e8e93;margin-top:10px;">
          Se agregará como una nueva fila en el día ${targetDay}.
        </div>
      </div>
      <div class="modal-footer">
        <button class="modal-btn secondary" data-act="cancel">Cancelar</button>
        <button class="modal-btn primary" data-act="save">Agregar</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.querySelector('.modal-backdrop').addEventListener('click', close);
  overlay.querySelectorAll('[data-act="cancel"]').forEach(b => b.addEventListener('click', close));
  overlay.querySelector('[data-act="save"]').addEventListener('click', () => {
    const name = overlay.querySelector('#add-person-select').value;
    if (!name) { close(); return; }

    // Decidir qué mes/datos modificar (puede ser otro mes si es apoyo de fin de mes)
    let data;
    const isCurMonth = (targetY === state.year && targetM === state.month);
    if (isCurMonth) {
      snapshotDayBeforeEdit(targetDay);
      data = state.data;
    } else {
      data = loadMonthData(targetY, targetM);
    }
    if (!data[String(targetDay)]) data[String(targetDay)] = [];
    const daySlots = data[String(targetDay)];

    // Estrategia de inserción según el tipo (intervención = slot 0, apoyo = slot 1):
    //  - Si "intervención": rellenar huecos del slot[0]; si no hay, push.
    //  - Si "apoyo": rellenar huecos del slot[1]; si no existe, crearlo en posición 1.
    //  - En días de feria, esto asegura que las primeras 2 personas vayan a intervención
    //    y las otras 2 al apoyo (formando un 2x2 limpio en el tile).
    let filled = false;
    if (kind === 'apoyo') {
      // Asegurar que existan al menos 2 slots
      while (daySlots.length < 2) daySlots.push([null, null]);
      const s1 = daySlots[1];
      if (!s1[0]) { s1[0] = name; filled = true; }
      else if (!s1[1]) { s1[1] = name; filled = true; }
      // Si slot 1 ya tiene los dos llenos, crear un slot 2 (raro)
      if (!filled) { daySlots.push([name, null]); filled = true; }
    } else {
      // Intervención: rellenar huecos del slot 0 primero
      if (daySlots.length === 0) daySlots.push([null, null]);
      const s0 = daySlots[0];
      if (!s0[0]) { s0[0] = name; filled = true; }
      else if (!s0[1]) { s0[1] = name; filled = true; }
      else {
        // Slot 0 lleno: rellenar el primer hueco encontrado en otros slots
        for (let i = 1; i < daySlots.length; i++) {
          const s = daySlots[i];
          if (!s[0]) { s[0] = name; filled = true; break; }
          if (!s[1]) { s[1] = name; filled = true; break; }
        }
        if (!filled) { daySlots.push([name, null]); filled = true; }
      }
    }
    if (isCurMonth) {
      state.data = data;
      saveMonthData(state.year, state.month, state.data);
    } else {
      saveMonthData(targetY, targetM, data);
    }
    rerenderActiveView();
    if (state.view === 'month') renderDetail();
    else if (state.view === 'day') renderDayView();
    showToast(`✓ ${name} agregado al día ${targetDay}`);
    close();
  });
}

// Form rápido para agregar un reemplazo (usado en el editor del día)
function openReplacementForm(day) {
  // Listar personas del día (para "a quién reemplaza")
  const slots = state.data[String(day)] || [];
  const peopleInDay = [];

  // Personas del equipo de intervención (slots del día)
  slots.forEach(s => {
    if (s[0] && !peopleInDay.includes(s[0])) peopleInDay.push(s[0]);
    if (s[1] && !peopleInDay.includes(s[1])) peopleInDay.push(s[1]);
  });

  // Personas del equipo de APOYO (el que entra después)
  const teamRes = findTeamSlot(slots);
  const teamSlot = teamRes ? teamRes.slot : null;
  const apoyo = findApoyo(state.year, state.month, day, teamSlot);
  if (apoyo) {
    [apoyo.team[0], apoyo.team[1]].forEach(n => {
      if (n && !peopleInDay.includes(n)) peopleInDay.push(n);
    });
    // 3er miembro del apoyo si es equipo de 3
    if (apoyo.members && apoyo.members.c && !peopleInDay.includes(apoyo.members.c)) {
      peopleInDay.push(apoyo.members.c);
    }
  }
  // 3er miembro del equipo de Intervención del día (si lo hay)
  const todayMembers = findTeamMembers(slots);
  if (todayMembers && todayMembers.c && !peopleInDay.includes(todayMembers.c)) {
    peopleInDay.push(todayMembers.c);
  }

  if (peopleInDay.length === 0) {
    alert('No hay nadie asignado este día para reemplazar.');
    return;
  }

  // Construir un mini-modal inline (no se usa prompt para que se vea piola en mobile)
  const overlay = document.createElement('div');
  overlay.className = 'modal';
  overlay.innerHTML = `
    <div class="modal-backdrop"></div>
    <div class="modal-card modal-card-small">
      <div class="modal-head">
        <h2>➕ Nuevo reemplazo</h2>
        <button class="modal-close" type="button">×</button>
      </div>
      <div class="rep-form">
        <label>A quién reemplaza:</label>
        <select id="rep-original" class="rep-select"></select>
        <label>Quién lo reemplaza:</label>
        <select id="rep-replacement" class="rep-select"></select>
        <div class="modal-footer">
          <button class="modal-btn secondary" type="button" id="rep-cancel">Cancelar</button>
          <button class="modal-btn primary" type="button" id="rep-save">Guardar</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const origSel = overlay.querySelector('#rep-original');
  const repSel = overlay.querySelector('#rep-replacement');

  peopleInDay.forEach(p => {
    const o = document.createElement('option');
    o.value = p; o.textContent = p;
    origSel.appendChild(o);
  });

  const allPeople = [...new Set([...ROSTER, ...OTROS])].sort((a,b) => a.localeCompare(b));
  allPeople.forEach(p => {
    const o = document.createElement('option');
    o.value = p; o.textContent = p;
    repSel.appendChild(o);
  });

  function close() { document.body.removeChild(overlay); }
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.querySelector('.modal-backdrop').addEventListener('click', close);
  overlay.querySelector('#rep-cancel').addEventListener('click', close);
  overlay.querySelector('#rep-save').addEventListener('click', () => {
    const original = origSel.value;
    const replacement = repSel.value;
    if (!original || !replacement) {
      alert('Tenés que elegir ambos.');
      return;
    }
    if (original === replacement) {
      alert('No se puede reemplazar a sí mismo.');
      return;
    }
    addReplacement(day, replacement, original);
    close();
    rerenderActiveView();
    renderDetail();
    showToast(`${replacement} reemplaza a ${original}`);
  });
}

// Migra entradas legacy de 'FERIADO' en slots al sistema de flag aparte
function migrateLegacyFeriados(y, m, data) {
  let changed = false;
  const feriados = loadFeriados(y, m);
  const out = {};
  for (const day in data) {
    const slots = data[day];
    const cleanSlots = [];
    for (const slot of slots) {
      if (slot[0] === 'FERIADO' || slot[1] === 'FERIADO') {
        feriados[day] = true;
        changed = true;
        // Si el otro lado tiene un nombre real, conservarlo
        const other = slot[0] === 'FERIADO' ? slot[1] : slot[0];
        if (other) cleanSlots.push([other, null]);
      } else {
        cleanSlots.push(slot);
      }
    }
    if (cleanSlots.length > 0) out[day] = cleanSlots;
  }
  if (changed) {
    saveFeriados(y, m, feriados);
    saveMonthData(y, m, out);
    return out;
  }
  return data;
}

// Read any day's data (from current state or storage / seed)
function getDayDataAny(y, m, d) {
  if (y === state.year && m === state.month) {
    return state.data[String(d)] || null;
  }
  return loadMonthData(y, m)[String(d)] || null;
}

// Recarga estado completo del mes (data + feriados) - llamado al cambiar de mes
function reloadCurrentMonth() {
  state.data = loadMonthData(state.year, state.month);
  state._feriados = loadFeriados(state.year, state.month);
  state._feriaJud = loadFeriaJud(state.year, state.month);
  state._replacements = loadReplacements(state.year, state.month);
}

// ---------- Inicialización del seed ----------
function initSeed() {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const v = localStorage.getItem(STORAGE_VERSION_KEY);
  if (v === SEED_VERSION) return;
  if (typeof SEED_DATA === 'undefined') return;
  for (const key in SEED_DATA) {
    const k = STORAGE_PREFIX + key;
    if (localStorage.getItem(k) === null) {
      try { localStorage.setItem(k, JSON.stringify(SEED_DATA[key])); }
      catch (e) { console.warn('Could not seed', key, e); break; }
    }
  }
  localStorage.setItem(STORAGE_VERSION_KEY, SEED_VERSION);
}

// ---------- Helpers visuales ----------
function abbrev(name) {
  if (!name) return '';
  // En pantallas anchas (desktop) mostramos el nombre completo
  if (typeof window !== 'undefined' && window.innerWidth >= 768) return name;
  if (name.length <= 4) return name;
  if (name.includes(' ')) {
    return name.split(' ').map(s => s[0]).join('').slice(0, 4);
  }
  return name.slice(0, 4);
}
function colorFor(name) {
  if (!name) return '#E5E5EA';
  // Prioridad: override del mes actual → custom global → default → fallback
  const monthOverrides = loadPersonColorsMonth(state.year, state.month);
  if (monthOverrides[name]) return monthOverrides[name];
  const custom = loadPersonColors();
  return custom[name] || COLORS[name] || '#E5E5EA';
}
function textColorFor(name) {
  // v63: removimos el shortcut "WHITE_TEXT" hardcodeado que devolvía blanco
  // para Capdevila/Gomez/Milisenda/Diaz sin mirar el color real. Eso causaba
  // que al cambiarles el color a uno claro (ej: Gomez tomando el color de
  // Sallas), el nombre siguiera saliendo blanco e ilegible.
  // Ahora siempre calculamos el color del texto desde la luminosidad del
  // fondo real, así respetamos los overrides mensuales y globales.
  const c = colorFor(name);
  if (c.startsWith('#')) {
    const r = parseInt(c.slice(1, 3), 16);
    const g = parseInt(c.slice(3, 5), 16);
    const b = parseInt(c.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b);
    return lum < 130 ? '#FFFFFF' : '#1c1c1e';
  }
  return '#1c1c1e';
}

// ---------- Colores custom por persona (globales) ----------
let _personColorsCache = null;
function loadPersonColors() {
  if (_personColorsCache !== null) return _personColorsCache;
  try {
    _personColorsCache = JSON.parse(lsGet(PERSON_COLORS_KEY) || '{}');
  } catch { _personColorsCache = {}; }
  return _personColorsCache;
}
function savePersonColors(colors) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  _personColorsCache = colors;
  try {
    localStorage.setItem(PERSON_COLORS_KEY, JSON.stringify(colors));
    scheduleCloudPush();
  } catch (e) { console.warn('Save colors error', e); }
}

// ---------- Colores específicos por mes (override) ----------
let _personColorsMonthCache = {};  // { "YYYY-MM": {name: color, ...} }
function monthColorsKey(y, m) {
  return `${PERSON_COLORS_MONTH_PREFIX}${y}-${String(m).padStart(2,'0')}`;
}
function loadPersonColorsMonth(y, m) {
  const k = `${y}-${String(m).padStart(2,'0')}`;
  if (_personColorsMonthCache[k] !== undefined) return _personColorsMonthCache[k];
  try {
    _personColorsMonthCache[k] = JSON.parse(lsGet(monthColorsKey(y, m)) || '{}');
  } catch { _personColorsMonthCache[k] = {}; }
  return _personColorsMonthCache[k];
}
function savePersonColorsMonth(y, m, colors) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  const k = `${y}-${String(m).padStart(2,'0')}`;
  _personColorsMonthCache[k] = colors;
  try {
    if (Object.keys(colors).length === 0) localStorage.removeItem(monthColorsKey(y, m));
    else localStorage.setItem(monthColorsKey(y, m), JSON.stringify(colors));
    scheduleCloudPush();
  } catch (e) { console.warn('Save month colors error', e); }
}
function clearPersonColorsMonth(y, m) {
  savePersonColorsMonth(y, m, {});
}

// ---------- Sincronización en la nube (Firebase) ----------
let _fbApp = null;
let _fbAuth = null;
let _fbDb = null;
let _fbUser = null;
let _syncTimer = null;
let _suppressNextPush = false; // Para no rebotar al aplicar datos remotos
// CRÍTICO: bloquea TODO push hasta que el primer pull desde la nube haya terminado.
// Sin esta protección, un dispositivo nuevo que se conecta primero programa pushes
// con su estado local (vacío o defaults) durante la inicialización, y al disparar
// pisa la nube con esos datos antes de que llegue el snapshot remoto.
// Se setea en true después de que initFirebaseSync hace el pull inicial bloqueante.
let _initialSyncDone = false;

// v62: flag más estricto. Se pone en true SOLO si el pull inicial REALMENTE
// trajo datos o confirmó que la nube está vacía sin errores. Si hubo cualquier
// error de red durante el pull, queda en false → los pushes quedan bloqueados
// para evitar pisar la nube con datos locales potencialmente desactualizados.
let _initialPullSucceeded = false;

// v62: timestamp del último "Guardar calendario como maestro". Cuando un
// dispositivo nuevo se conecta y ve que la nube tiene un master_timestamp más
// nuevo que el local, NUNCA pushea hasta haberlo aplicado. Esto protege contra
// el caso "dispositivo viejo se reconecta y pisa la nube".
const MASTER_PUSH_KEY = 'turnos:masterPushTs';

function resetPersonColors() {
  _personColorsCache = {};
  localStorage.removeItem(PERSON_COLORS_KEY);
}

// Config Firebase precargada (para no tener que copiar 4 campos cada vez en PC nueva)
const DEFAULT_FIREBASE_CONFIG = {
  firebase: {
    apiKey: "AIzaSyAwxoFkT0ZrBbtPTJhcOnEHs8X_T5W9UwY",
    authDomain: "turnos-intervenciones.firebaseapp.com",
    databaseURL: "https://turnos-intervenciones-default-rtdb.firebaseio.com",
    projectId: "turnos-intervenciones"
  },
  email: '',
  password: ''
};

function loadFirebaseConfig() {
  // Empezamos con la base (apiKey + databaseURL + projectId)
  const base = JSON.parse(JSON.stringify(DEFAULT_FIREBASE_CONFIG));
  // Si hay config guardada con email/password completos, usarla (gana lo local)
  try {
    const stored = JSON.parse(localStorage.getItem(FIREBASE_CONFIG_KEY) || 'null');
    if (stored && stored.email && stored.password) return stored;
  } catch {}
  // Si NO hay email/password local pero SÍ hay creds embebidas en data.js,
  // usar las embebidas (auto-conexión para dispositivos nuevos)
  if (typeof AUTO_CONNECT_FIREBASE !== 'undefined' &&
      AUTO_CONNECT_FIREBASE.email && AUTO_CONNECT_FIREBASE.password) {
    base.email = AUTO_CONNECT_FIREBASE.email;
    base.password = AUTO_CONNECT_FIREBASE.password;
    return base;
  }
  // Sin creds: devolver la base sin email/password (modo manual)
  return base;
}
function saveFirebaseConfig(cfg) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  if (cfg === null) {
    localStorage.removeItem(FIREBASE_CONFIG_KEY);
  } else {
    localStorage.setItem(FIREBASE_CONFIG_KEY, JSON.stringify(cfg));
  }
}

function setSyncStatus(status, msg) {
  const el = document.getElementById('sync-status-indicator');
  if (el) {
    el.className = `sync-status-indicator ${status}`;
    const labels = {
      'idle': '⚪ Sin conectar',
      'connecting': '🟡 Conectando...',
      'connected': '🟢 Sincronizado',
      'syncing': '🔵 Sincronizando...',
      'error': '🔴 Error'
    };
    el.textContent = msg || labels[status] || status;
  }
}

// Status visible dentro del modal de sincronización
function setSyncInlineStatus(status, msg) {
  const el = document.getElementById('sync-inline-status');
  if (!el) return;
  el.className = `sync-inline-status ${status}`;
  el.textContent = msg;
  console.log('[sync]', status, msg);
}

async function initFirebaseSync() {
  setSyncInlineStatus('connecting', '🟡 Verificando configuración...');
  const cfg = loadFirebaseConfig();
  if (!cfg || !cfg.firebase || !cfg.email || !cfg.password) {
    setSyncStatus('idle');
    setSyncInlineStatus('idle', '⚪ Faltan datos para conectar');
    return false;
  }
  if (typeof firebase === 'undefined') {
    setSyncStatus('error', '🔴 SDK no cargó');
    setSyncInlineStatus('error',
      '🔴 Firebase SDK no se cargó.\n' +
      'Posibles causas:\n' +
      '• Sin internet al abrir la app\n' +
      '• Bloqueador de scripts activo\n' +
      'Intentá: cerrar la app y volver a abrirla con internet.');
    return false;
  }
  try {
    setSyncInlineStatus('connecting', '🟡 Inicializando Firebase...');
    if (!_fbApp) {
      _fbApp = firebase.initializeApp(cfg.firebase);
      _fbAuth = firebase.auth();
      _fbDb = firebase.database();
    }
    setSyncInlineStatus('connecting', '🟡 Iniciando sesión con ' + cfg.email + '...');
    let cred;
    try {
      cred = await _fbAuth.signInWithEmailAndPassword(cfg.email, cfg.password);
    } catch (e) {
      // Primera vez: crear cuenta
      if (e.code === 'auth/user-not-found' ||
          e.code === 'auth/invalid-login-credentials' ||
          e.code === 'auth/invalid-credential') {
        setSyncInlineStatus('connecting', '🟡 Primera vez. Creando cuenta...');
        cred = await _fbAuth.createUserWithEmailAndPassword(cfg.email, cfg.password);
      } else {
        throw e;
      }
    }
    _fbUser = cred.user;

    // === PULL INICIAL BLOQUEANTE ===
    // Antes de habilitar pushes, descargamos lo que hay en la nube. Esto previene
    // que un dispositivo nuevo (con localStorage vacío o con defaults) pise los
    // datos buenos que ya están en la nube. Si la nube tiene datos: aplicarlos
    // primero. Si está vacía: nada que pullear, igual marcamos initialSyncDone.
    setSyncInlineStatus('connecting', '🟡 Descargando datos iniciales de la nube...');
    let pullOk = false;
    try {
      const initSnap = await _fbDb.ref(`users/${_fbUser.uid}/data`).once('value');
      const initData = initSnap.val();
      if (initData && initData._timestamp) {
        // Hay datos remotos válidos → aplicarlos antes de habilitar pushes
        applyRemoteData(initData);
        localStorage.setItem(FIREBASE_LAST_SYNC_KEY, String(initData._timestamp));
        // v62: si la nube tiene master timestamp, guardarlo localmente
        if (initData._masterTimestamp) {
          localStorage.setItem(MASTER_PUSH_KEY, String(initData._masterTimestamp));
        }
      }
      // Si no hay datos remotos, queda el local intacto (probablemente sea el
      // primer dispositivo del usuario y va a poblar la nube cuando edite algo)
      pullOk = true;
    } catch (pullErr) {
      console.warn('Initial pull failed:', pullErr);
      pullOk = false;
    }

    // v62: solo habilitamos pushes si el pull REALMENTE terminó OK. Si falló,
    // dejamos _initialPullSucceeded en false → scheduleCloudPush ignora todo.
    // Esto evita el escenario donde el pull falla por red y el push posterior
    // pisa la nube con datos locales obsoletos.
    _initialPullSucceeded = pullOk;
    _initialSyncDone = true;
    setupRemoteListener();
    if (pullOk) {
      setSyncStatus('connected');
      setSyncInlineStatus('connected', '🟢 Conectado como ' + _fbUser.email);
    } else {
      setSyncStatus('error', '🔴 Pull inicial falló');
      setSyncInlineStatus('error',
        '🔴 Conectado pero el pull inicial de la nube falló.\n' +
        'Los cambios locales NO se van a subir hasta resolver esto.\n' +
        'Tocá "Reintentar conexión" cuando tengas internet estable.');
    }
    return pullOk;
  } catch (e) {
    console.error('Firebase init error:', e);
    const errCode = e.code || 'error';
    let hint = '';
    if (errCode === 'auth/operation-not-allowed') {
      hint = '\n\n👉 Habilitá "Email/Password" en\nFirebase → Authentication → Sign-in method';
    } else if (errCode === 'auth/invalid-api-key' || errCode === 'auth/api-key-not-valid' || errCode.includes('api-key')) {
      hint = '\n\n👉 La API Key está mal. Copiala de nuevo del Firebase Console.';
    } else if (errCode === 'auth/weak-password') {
      hint = '\n\n👉 La contraseña tiene que tener al menos 6 caracteres.';
    } else if (errCode === 'auth/wrong-password') {
      hint = '\n\n👉 Contraseña incorrecta para ese mail.';
    } else if (errCode === 'PERMISSION_DENIED' || (e.message && e.message.includes('Permission'))) {
      hint = '\n\n👉 Configurá las Database Rules. Mirá el README.';
    } else if (errCode === 'auth/network-request-failed') {
      hint = '\n\n👉 Sin conexión. Probá de nuevo con internet.';
    }
    setSyncStatus('error', `🔴 ${errCode}`);
    setSyncInlineStatus('error', `🔴 ${errCode}\n${e.message || ''}${hint}`);
    return false;
  }
}

function setupRemoteListener() {
  if (!_fbUser || !_fbDb) return;
  const ref = _fbDb.ref(`users/${_fbUser.uid}/data`);
  ref.on('value', (snap) => {
    const data = snap.val();
    if (!data || !data._timestamp) return;
    const lastSync = parseInt(localStorage.getItem(FIREBASE_LAST_SYNC_KEY) || '0');
    if (data._timestamp <= lastSync) return; // Datos viejos, ignorar
    applyRemoteData(data);
    localStorage.setItem(FIREBASE_LAST_SYNC_KEY, String(data._timestamp));
    // v62: si la nube envió un master timestamp, guardarlo localmente
    if (data._masterTimestamp) {
      localStorage.setItem(MASTER_PUSH_KEY, String(data._masterTimestamp));
    }
    // v62: si el listener recibió datos, el canal de lectura funciona →
    // habilitamos pushes (si estaban bloqueados por pull fallido)
    if (!_initialPullSucceeded) {
      console.log('[sync] Pull fallido recuperado vía listener — pushes re-habilitados');
      _initialPullSucceeded = true;
      setSyncStatus('connected');
      setSyncInlineStatus('connected', '🟢 Reconectado y sincronizando');
    }
  }, (err) => {
    console.error('Firebase listener error:', err);
    setSyncStatus('error', `🔴 ${err.message}`);
  });
}

function applyRemoteData(data) {
  _suppressNextPush = true;

  // Construir set de claves que SÍ están en el remoto (para detectar borrados)
  const remoteKeys = new Set();
  Object.keys(data).forEach(key => {
    if (key.startsWith('turnos:') &&
        !key.startsWith('turnos:hist:') &&
        key !== FIREBASE_CONFIG_KEY &&
        key !== FIREBASE_LAST_SYNC_KEY) {
      remoteKeys.add(key);
    }
  });

  // PASO 1: borrar las claves locales `turnos:*` que NO están en el remoto.
  // Esto permite que borrar un mes en un dispositivo se refleje en los demás.
  const localKeysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('turnos:') &&
        !key.startsWith('turnos:hist:') &&
        key !== FIREBASE_CONFIG_KEY &&
        key !== FIREBASE_LAST_SYNC_KEY &&
        !remoteKeys.has(key)) {
      localKeysToRemove.push(key);
    }
  }
  localKeysToRemove.forEach(k => localStorage.removeItem(k));

  // PASO 2: aplicar las claves del remoto al localStorage
  Object.keys(data).forEach(key => {
    if (key.startsWith('turnos:') &&
        !key.startsWith('turnos:hist:') &&
        key !== FIREBASE_CONFIG_KEY &&
        key !== FIREBASE_LAST_SYNC_KEY) {
      if (data[key] === null || data[key] === undefined) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, data[key]);
      }
    }
  });

  // Invalidar caches y recargar
  _personColorsCache = null;
  _personColorsMonthCache = {};
  _birthdaysCache = null;
  state.data = loadMonthData(state.year, state.month);
  state._feriados = loadFeriados(state.year, state.month);
  state._feriaJud = loadFeriaJud(state.year, state.month);
  state._replacements = loadReplacements(state.year, state.month);
  rerenderActiveView();
  renderFilters();
  if (state.selectedDay !== null) renderDetail();
  setSyncStatus('connected');
  if (localKeysToRemove.length > 0) {
    showToast(`🔄 ${localKeysToRemove.length} cambio${localKeysToRemove.length > 1 ? 's' : ''} sincronizado${localKeysToRemove.length > 1 ? 's' : ''} (incluye borrados)`);
  } else {
    showToast('🔄 Datos sincronizados');
  }
  setTimeout(() => { _suppressNextPush = false; }, 100);
}

function scheduleCloudPush() {
  if (_suppressNextPush) return;
  if (!_fbUser || !_fbDb) return;
  // CRÍTICO: no pushear nada hasta que el primer pull haya terminado.
  // Esto previene que un dispositivo nuevo pise la nube con su estado local vacío.
  if (!_initialSyncDone) return;
  // v62: además, si el pull inicial FALLÓ (no solo si no terminó), no
  // pusheamos automáticamente. El usuario puede forzar el push con el
  // botón "📤 Guardar como maestro" si está seguro.
  if (!_initialPullSucceeded) return;
  if (_syncTimer) clearTimeout(_syncTimer);
  setSyncStatus('syncing');
  _syncTimer = setTimeout(() => pushToCloud(), 1500);
}

async function pushToCloud(opts = {}) {
  if (!_fbUser || !_fbDb) return;
  // Doble salvaguarda: tampoco pusheamos si initial sync no terminó
  if (!_initialSyncDone) return;
  // v62: bloquear pushes automáticos si el pull falló. opts.force=true permite
  // saltear esta guarda (lo usa el botón explícito "Guardar como maestro").
  if (!_initialPullSucceeded && !opts.force) return;
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith('turnos:') &&
        !key.startsWith('turnos:hist:') &&
        key !== FIREBASE_CONFIG_KEY &&
        key !== FIREBASE_LAST_SYNC_KEY) {
      data[key] = localStorage.getItem(key);
    }
  }
  data._timestamp = Date.now();
  // v62: si se pidió como master push, guardar también _masterTimestamp
  if (opts.asMaster) {
    data._masterTimestamp = data._timestamp;
    localStorage.setItem(MASTER_PUSH_KEY, String(data._timestamp));
  } else {
    // Mantener el master timestamp anterior si existe (no se pierde con pushes normales)
    const existingMaster = localStorage.getItem(MASTER_PUSH_KEY);
    if (existingMaster) data._masterTimestamp = parseInt(existingMaster, 10);
  }
  try {
    await _fbDb.ref(`users/${_fbUser.uid}/data`).set(data);
    localStorage.setItem(FIREBASE_LAST_SYNC_KEY, String(data._timestamp));
    setSyncStatus('connected');
    // v80: si ya se generó un link de solo lectura, se republica el snapshot
    // público para que el link siempre muestre lo último (como el de Drive).
    publishPublicSnapshot();
    // v62: después de un push exitoso explícito (force), marcamos pull como OK
    // así los próximos pushes automáticos vuelven a funcionar.
    if (opts.force) _initialPullSucceeded = true;
  } catch (e) {
    console.error('Push to cloud failed:', e);
    setSyncStatus('error', `🔴 ${e.message}`);
  }
}

// ============================================================
// LINK PÚBLICO DE SOLO LECTURA (visor)
// ============================================================
// El nodo `users/{uid}/data` NO se puede exponer: pushToCloud sube TODAS las
// claves `turnos:*`, incluida `turnos:gen_password` y la config del generador.
// Por eso el visor lee de un nodo aparte, `public/{shareId}`, al que sólo se
// copia una LISTA BLANCA de claves: lo justo para dibujar el calendario.
//
// Reglas de Firebase necesarias (ver README):
//   "users":  { "$uid": { ".read": "$uid === auth.uid", ".write": "$uid === auth.uid" } }
//   "public": { "$sid": { ".read": true, ".write": "auth != null" } }

const SHARE_ID_KEY = 'turnos:share_id';

// Claves que SÍ viajan al nodo público. Todo lo demás queda afuera por defecto:
// si mañana se agrega una clave nueva, no se publica sola.
function isPublicShareKey(key) {
  if (/^turnos:\d{4}-\d{2}$/.test(key)) return true;              // meses
  if (key.startsWith('turnos:feriado:')) return true;             // feriados
  if (key.startsWith('turnos:feria_jud:')) return true;           // feria judicial
  if (key.startsWith('turnos:replacements:')) return true;        // reemplazos
  if (key === 'turnos:person_colors') return true;                // colores globales
  if (key.startsWith('turnos:person_colors_month:')) return true; // colores por mes
  return false;
}
// v89: los cumpleaños ya NO se publican (dato personal que no hace falta para ver turnos).
// Explícitamente NUNCA: gen_password, gen_config, user_role, absences, birthdays, share_revoked,
// firebase_config, hist:, gen_* (rotación, historial de equipos), masterPushTs.

function getOrCreateShareId() {
  let id = localStorage.getItem(SHARE_ID_KEY);
  if (id) return id;  // los ids ya generados se respetan: los links viejos siguen andando
  // Token al azar: el nodo es de lectura pública, así que la URL no debe ser
  // adivinable. v81: 14 caracteres base62 (~83 bits) en vez de 32 hex (128 bits).
  // Sigue siendo imposible de adivinar por fuerza bruta y acorta el link.
  id = newShareId();
  localStorage.setItem(SHARE_ID_KEY, id);
  return id;
}
// v89: 22 caracteres base62 (~131 bits), sin sesgo (se descartan los bytes >= 248).
function newShareId() {
  const ALFA = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let id = '';
  while (id.length < 22) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    for (const b of bytes) if (b < 248 && id.length < 22) id += ALFA[b % 62];
  }
  return id;
}
// Links anulados (se guardan en la sincronización privada): nunca se vuelven a publicar.
const SHARE_REVOKED_KEY = 'turnos:share_revoked';
function revokedShareIds() {
  try { const v = JSON.parse(localStorage.getItem(SHARE_REVOKED_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

// v92: meses publicados en el link. turnos:share_months = JSON ["2026-12", ...] (privado:
// se sincroniza con la cuenta pero no va al link). Si no existe, se publican todos (como antes).
// Un mes que no está en la lista es BORRADOR: se puede probar tranquilo, nadie lo ve en el link.
const SHARE_MONTHS_KEY = 'turnos:share_months';
function publishedMonths() {
  const raw = localStorage.getItem(SHARE_MONTHS_KEY);
  if (raw === null) return null;   // nunca se configuró: todos publicados
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}
function isMonthPublished(mk) {
  if (isViewerLink()) {
    const p = VIEWER_SNAPSHOT && VIEWER_SNAPSHOT._pub;
    if (!p) return true;
    try { return JSON.parse(p).includes(mk); } catch { return true; }
  }
  const l = publishedMonths();
  return l === null || l.includes(mk);
}
// Mes al que pertenece una clave del link (null = no es de un mes)
function monthOfShareKey(key) {
  const m = key.match(/(\d{4}-\d{2})$/);
  return m && key !== 'turnos:person_colors' ? m[1] : null;
}
// Meses con datos guardados en este dispositivo (para la lista de publicación)
function storedMonths() {
  const out = new Set();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const m = k && k.match(/^turnos:(\d{4}-\d{2})$/);
    if (m) out.add(m[1]);
  }
  return [...out].sort();
}
function setMonthPublished(mk, on) {
  let l = publishedMonths();
  if (l === null) l = storedMonths();   // primera vez: lo que ya estaba publicado sigue publicado
  l = l.filter(x => x !== mk);
  if (on) l.push(mk);
  localStorage.setItem(SHARE_MONTHS_KEY, JSON.stringify(l.sort()));
  scheduleCloudPush();
  publishPublicSnapshot();
}

// ¿Está la config pública embebida en data.js? Si sí, el link puede ser corto.
function hasEmbeddedPublicConfig() {
  const c = typeof PUBLIC_FIREBASE_CONFIG !== 'undefined' ? PUBLIC_FIREBASE_CONFIG : null;
  return !!(c && c.apiKey && c.databaseURL);
}

function buildPublicSnapshot() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isPublicShareKey(key)) continue;
    const mk = monthOfShareKey(key);
    if (mk && !isMonthPublished(mk)) continue;   // v92: mes en borrador
    out[key] = localStorage.getItem(key);
  }
  // v92: lista de meses publicados, para que el visor diga "todavía no se publicó"
  const pubs = publishedMonths();
  if (pubs !== null) out._pub = JSON.stringify(pubs);
  out._updatedAt = Date.now();
  // v81: dueño del nodo. Las reglas sólo dejan escribir a quien lo creó, así
  // nadie más puede pisar el calendario publicado (antes alcanzaba con estar
  // logueado en el proyecto, y crear una cuenta es gratis).
  if (_fbUser) out._owner = _fbUser.uid;
  return out;
}

// Publica (o re-publica) el snapshot público. Se llama al generar el link y
// después de cada push a la nube, para que el link se mantenga al día solo.
async function publishPublicSnapshot(opts = {}) {
  if (!_fbUser || !_fbDb) return false;
  if (!localStorage.getItem(SHARE_ID_KEY) && !opts.create) return false; // nunca se compartió
  const nuevo = !localStorage.getItem(SHARE_ID_KEY);
  const shareId = getOrCreateShareId();
  if (revokedShareIds().includes(shareId)) return false;   // link anulado: no se resucita
  try {
    // Las reglas sólo dejan publicar en el link vigente (el de users/<uid>/data):
    // si el link es nuevo, primero se anota ahí.
    if (nuevo) await _fbDb.ref(`users/${_fbUser.uid}/data/${SHARE_ID_KEY}`).set(shareId);
    await _fbDb.ref(`public/${shareId}`).set(buildPublicSnapshot());
    return true;
  } catch (e) {
    console.warn('No se pudo publicar el snapshot público:', e);
    return false;
  }
}

// Arma la URL del visor. Lleva la config pública de Firebase + el shareId en el
// hash (el hash no se manda al servidor). La apiKey de Firebase NO es un secreto:
// está pensada para ir en el cliente; quien protege los datos son las reglas.
function buildViewerLink() {
  const cfg = loadFirebaseConfig();
  const fb = cfg && cfg.firebase;
  if (!fb || !fb.databaseURL) return null;
  const shareId = getOrCreateShareId();
  // Quitamos index.html del final: la URL corta queda más limpia y GitHub Pages
  // sirve igual el directorio.
  const base = (location.origin + location.pathname).replace(/index\.html$/, '');

  // Formato CORTO: sólo el id. Requiere la config embebida en data.js, y que sea
  // la MISMA base a la que está conectado este dispositivo (si no, el visor
  // apuntaría a otro proyecto y no encontraría nada).
  if (hasEmbeddedPublicConfig() && PUBLIC_FIREBASE_CONFIG.databaseURL === fb.databaseURL) {
    return `${base}#v=${shareId}`;
  }

  // Formato LARGO: la config viaja en el link.
  const payload = {
    s: shareId,
    c: {
      apiKey: fb.apiKey,
      authDomain: fb.authDomain,
      databaseURL: fb.databaseURL,
      projectId: fb.projectId,
    },
  };
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${base}#ver=${b64}`;
}

function parseViewerHash() {
  const hash = location.hash || '';

  // Formato CORTO (#v=id): la config sale de data.js.
  const short = hash.match(/[#&]v=([A-Za-z0-9]+)/);
  if (short) {
    if (!hasEmbeddedPublicConfig()) return null;
    return { s: short[1], c: { ...PUBLIC_FIREBASE_CONFIG } };
  }

  // Formato LARGO (#ver=payload): compatibilidad con los links ya repartidos.
  const long = hash.match(/[#&]ver=([A-Za-z0-9\-_]+)/);
  if (!long) return null;
  try {
    let b64 = long[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const payload = JSON.parse(decodeURIComponent(escape(atob(b64))));
    if (!payload || !payload.s || !payload.c || !payload.c.databaseURL) return null;
    return payload;
  } catch { return null; }
}

// Forzar descarga desde la nube (ignora timestamp local)
async function forcePullFromCloud() {
  if (!_fbUser || !_fbDb) {
    showToast('Primero conectate a Firebase');
    return;
  }
  if (!confirm('⚠️ Esto va a REEMPLAZAR todos los datos locales con los que están en la nube. ¿Continuar?')) return;
  setSyncInlineStatus('working', '⬇️ Descargando datos de la nube...');
  try {
    const snap = await _fbDb.ref(`users/${_fbUser.uid}/data`).once('value');
    const data = snap.val();
    if (!data) {
      setSyncInlineStatus('warn', '⚠️ No hay datos en la nube para descargar.');
      return;
    }
    applyRemoteData(data);
    if (data._timestamp) localStorage.setItem(FIREBASE_LAST_SYNC_KEY, String(data._timestamp));
    setSyncInlineStatus('ok', '✅ Datos descargados de la nube y aplicados localmente.');
    showToast('⬇️ Descarga completada');
  } catch (e) {
    console.error('Force pull error:', e);
    setSyncInlineStatus('error', `🔴 Error descargando: ${e.message}`);
  }
}

// Forzar subida a la nube
async function forcePushToCloud() {
  if (!_fbUser || !_fbDb) {
    showToast('Primero conectate a Firebase');
    return;
  }
  if (!confirm('⬆️ Esto va a REEMPLAZAR todos los datos en la nube con los que tenés localmente. ¿Continuar?')) return;
  setSyncInlineStatus('working', '⬆️ Subiendo datos locales a la nube...');
  try {
    // force=true salta la guarda de pull-fallido
    await pushToCloud({ force: true });
    setSyncInlineStatus('ok', '✅ Datos subidos a la nube correctamente.');
    showToast('⬆️ Subida completada');
  } catch (e) {
    console.error('Force push error:', e);
    setSyncInlineStatus('error', `🔴 Error subiendo: ${e.message}`);
  }
}

// v62: Guardar el calendario actual como MAESTRO en la nube.
// Marca la subida con un timestamp especial _masterTimestamp que protege contra
// futuros dispositivos que se conecten con datos viejos: el sistema sabe que
// este es "EL calendario bueno" y los nuevos siempre lo descargan primero.
async function saveCalendarAsMaster() {
  if (!_fbUser || !_fbDb) {
    alert('Primero tenés que conectar Firebase desde ⚙️ Ajustes → Sincronización en la nube.');
    return;
  }
  const msg =
    '🚀 GUARDAR CALENDARIO COMO MAESTRO\n\n' +
    'Esto va a hacer 3 cosas:\n\n' +
    '1️⃣ Subir TODO el calendario actual a la nube como versión oficial.\n' +
    '2️⃣ Marcar este momento como "punto seguro" para que ningún\n' +
    '    dispositivo nuevo pueda pisarlo con datos viejos.\n' +
    '3️⃣ Todos los celulares y PCs que abran el link después,\n' +
    '    van a recibir este calendario al sincronizar.\n\n' +
    '⚠️ Solo usalo cuando estés SEGURO de que el calendario\n' +
    '   actual está como vos querés.\n\n' +
    '¿Continuar?';
  if (!confirm(msg)) return;
  setSyncInlineStatus('working', '🚀 Guardando calendario maestro en la nube...');
  try {
    // force=true salta la guarda de pull-fallido; asMaster=true marca el timestamp especial
    await pushToCloud({ force: true, asMaster: true });
    const ts = new Date().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
    setSyncInlineStatus('ok', `✅ Calendario maestro guardado el ${ts}.\nDispositivos nuevos van a descargar esta versión.`);
    showToast('🚀 Calendario maestro guardado');
  } catch (e) {
    console.error('Save as master error:', e);
    setSyncInlineStatus('error', `🔴 Error guardando como maestro: ${e.message}`);
    alert('No se pudo guardar como maestro: ' + e.message);
  }
}

async function disconnectSync() {
  if (_fbAuth) {
    try { await _fbAuth.signOut(); } catch (e) {}
  }
  _fbApp = null; _fbAuth = null; _fbDb = null; _fbUser = null;
  _initialSyncDone = false; // Forzar pull inicial otra vez la próxima conexión
  _initialPullSucceeded = false; // v62: idem
  saveFirebaseConfig(null);
  localStorage.removeItem(FIREBASE_LAST_SYNC_KEY);
  setSyncStatus('idle');
  showToast('Sincronización desconectada');
}

// ---------- Contraseña del generador ----------
// Hash simple (no es criptografía seria, solo evita que el usuario casual genere)
function hashGenPassword(pwd) {
  let h = 5381;
  for (let i = 0; i < pwd.length; i++) {
    h = ((h << 5) + h) + pwd.charCodeAt(i);
    h = h & 0xFFFFFFFF;
  }
  return String(h);
}
function loadGenPasswordHash() {
  return localStorage.getItem(GEN_PASSWORD_KEY) || null;
}
function saveGenPasswordHash(hash) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  if (hash) localStorage.setItem(GEN_PASSWORD_KEY, hash);
  else localStorage.removeItem(GEN_PASSWORD_KEY);
  scheduleCloudPush();
}
// Verifica que la contraseña ingresada coincida con la guardada.
// Si no hay contraseña guardada, pide al usuario que defina una.
// Retorna true si el usuario está autorizado a generar.
function checkGenPassword() {
  const storedHash = loadGenPasswordHash();
  if (!storedHash) {
    // Primera vez: definir contraseña
    const pwd1 = prompt('Definí una contraseña para generar turnos.\nSe te va a pedir cada vez que generes:');
    if (!pwd1 || pwd1.length < 4) {
      if (pwd1 !== null) alert('La contraseña tiene que tener al menos 4 caracteres.');
      return false;
    }
    const pwd2 = prompt('Repetí la contraseña para confirmarla:');
    if (pwd1 !== pwd2) {
      alert('Las contraseñas no coinciden.');
      return false;
    }
    saveGenPasswordHash(hashGenPassword(pwd1));
    showToast('Contraseña guardada');
    return true;
  }
  // Ya hay contraseña: pedirla
  const pwd = prompt('Ingresá la contraseña para generar:');
  if (!pwd) return false;
  if (hashGenPassword(pwd) !== storedHash) {
    alert('Contraseña incorrecta.');
    return false;
  }
  return true;
}
function resetGenPassword() {
  if (!confirm('¿Borrar la contraseña del generador? Después podrás definir una nueva.')) return;
  saveGenPasswordHash(null);
  showToast('Contraseña borrada. Definí una nueva al generar.');
}

// ---------- Buscar y aplicar actualización de la app ----------
// Sin esto, hay que cerrar y reabrir la PWA cada vez que se sube una nueva versión.
async function checkForUpdate() {
  const msg = 'Buscar nueva versión de la app?\n\n' +
    '✅ TUS DATOS LOCALES NO SE PIERDEN (turnos, colores, cumpleaños, reemplazos, sincronización con la nube).\n\n' +
    'Solo se recargan los archivos de la app.';
  if (!confirm(msg)) return;

  showToast('🔄 Limpiando cache y recargando...');

  try {
    // 1. Desregistrar TODOS los service workers (el SW viejo no sirve más caché viejo)
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        try { await reg.unregister(); } catch (e) { /* ignorar */ }
      }
    }

    // 2. Borrar TODAS las caches del Cache Storage
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.map(n => caches.delete(n).catch(() => {})));
    }

    // 3. Recargar bypaseando el HTTP cache (con query param efímero)
    setTimeout(() => {
      const u = new URL(window.location.href);
      u.searchParams.set('_v', Date.now());
      window.location.replace(u.toString());
    }, 400);
  } catch (e) {
    console.error('Update error:', e);
    showToast('🔴 Error buscando actualización');
  }
}

// ---------- Modal de Ausencias ----------
function openAbsencesModal() {
  document.getElementById('absences-modal').classList.remove('hidden');
  populateAbsencePersonPicker();
  renderAbsencesList();
}
function closeAbsencesModal() {
  document.getElementById('absences-modal').classList.add('hidden');
}
function populateAbsencePersonPicker() {
  const sel = document.getElementById('absence-person');
  if (!sel) return;
  sel.innerHTML = '';
  [...ROSTER, ...OTROS].forEach(name => {
    const o = document.createElement('option');
    o.value = name; o.textContent = name;
    sel.appendChild(o);
  });
}
function renderAbsencesList() {
  const list = document.getElementById('absences-list');
  if (!list) return;
  const absences = loadAbsences();
  list.innerHTML = '';
  if (absences.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'padding:14px;color:#8e8e93;font-size:13px;text-align:center;';
    empty.textContent = 'No hay ausencias cargadas.';
    list.appendChild(empty);
    return;
  }
  // Ordenar por fecha "from" descendente (la más reciente primero)
  const sorted = [...absences].sort((a, b) => b.from.localeCompare(a.from));
  sorted.forEach(a => {
    const row = document.createElement('div');
    row.className = 'absence-row';
    const left = document.createElement('div');
    left.style.flex = '1';
    const name = document.createElement('div');
    name.style.cssText = 'font-weight:600;font-size:14px;color:#1c1c1e;';
    name.textContent = a.name;
    const range = document.createElement('div');
    range.style.cssText = 'font-size:12px;color:#6c6c70;margin-top:2px;';
    range.textContent = `${a.from} → ${a.to}`;
    left.appendChild(name);
    left.appendChild(range);
    row.appendChild(left);
    const del = document.createElement('button');
    del.className = 'absence-del';
    del.textContent = '×';
    del.title = 'Quitar ausencia';
    del.addEventListener('click', () => {
      if (!confirm(`¿Quitar ausencia de ${a.name} (${a.from} → ${a.to})?`)) return;
      const all = loadAbsences();
      const realIdx = all.findIndex(x => x.name === a.name && x.from === a.from && x.to === a.to);
      if (realIdx >= 0) all.splice(realIdx, 1);
      saveAbsences(all);
      renderAbsencesList();
      showToast('Ausencia quitada');
    });
    row.appendChild(del);
    list.appendChild(row);
  });
}
function addAbsenceFromForm() {
  const name = document.getElementById('absence-person').value;
  const from = document.getElementById('absence-from').value;
  const to = document.getElementById('absence-to').value;
  if (!name || !from || !to) {
    alert('Completá persona, desde y hasta.');
    return;
  }
  if (from > to) {
    alert('La fecha "Desde" no puede ser posterior a "Hasta".');
    return;
  }
  const absences = loadAbsences();
  absences.push({ name, from, to });
  saveAbsences(absences);
  document.getElementById('absence-from').value = '';
  document.getElementById('absence-to').value = '';
  renderAbsencesList();
  showToast(`✓ ${name} ausente del ${from} al ${to}`);
}

// ---------- Modal de Estadísticas ----------
let _statsScope = 'table'; // 'table' | 'equity' | 'month' | 'range' | 'total'
let _statsMetric = 'days';  // métrica de la tabla por mes
let _statsTableView = 'teams'; // v85: 'teams' | 'people'

function openStatsSettings() {
  document.getElementById('stats-modal').classList.remove('hidden');
  populateStatsRangePickers();
  renderStats();
}

// Popular los selects de Desde/Hasta con meses y años disponibles
function populateStatsRangePickers() {
  const fromM = document.getElementById('stats-range-from-m');
  const fromY = document.getElementById('stats-range-from-y');
  const toM = document.getElementById('stats-range-to-m');
  const toY = document.getElementById('stats-range-to-y');
  if (!fromM || !fromY || !toM || !toY) return;
  // Defaults: si no hay rango seleccionado, "este año" (enero-diciembre del año actual)
  // v83: por defecto, los últimos 12 meses (hasta el mes en pantalla).
  if (_statsRangeFromY === null) {
    _statsRangeFromY = state.month === 12 ? state.year : state.year - 1;
    _statsRangeFromM = state.month === 12 ? 1 : state.month + 1;
    _statsRangeToY = state.year; _statsRangeToM = state.month;
  }
  // Meses
  [fromM, toM].forEach(sel => {
    sel.innerHTML = '';
    MES_NAMES.forEach((name, i) => {
      const o = document.createElement('option');
      o.value = String(i + 1); o.textContent = name;
      sel.appendChild(o);
    });
  });
  // Años: rango del año actual ±5
  const baseY = state.year;
  [fromY, toY].forEach(sel => {
    sel.innerHTML = '';
    for (let y = baseY - 5; y <= baseY + 5; y++) {
      const o = document.createElement('option');
      o.value = String(y); o.textContent = String(y);
      sel.appendChild(o);
    }
  });
  fromM.value = String(_statsRangeFromM);
  fromY.value = String(_statsRangeFromY);
  toM.value = String(_statsRangeToM);
  toY.value = String(_statsRangeToY);
  // Listeners (idempotentes — usamos onchange)
  fromM.onchange = () => { _statsRangeFromM = parseInt(fromM.value, 10); renderStats(); };
  fromY.onchange = () => { _statsRangeFromY = parseInt(fromY.value, 10); renderStats(); };
  toM.onchange = () => { _statsRangeToM = parseInt(toM.value, 10); renderStats(); };
  toY.onchange = () => { _statsRangeToY = parseInt(toY.value, 10); renderStats(); };
}
function closeStatsSettings() {
  document.getElementById('stats-modal').classList.add('hidden');
}
// Cuenta días por persona en el mes actual (de state.data)
function countDaysByPersonInCurrentMonth() {
  const counts = {};
  const daysInMonth = new Date(state.year, state.month, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    const slot = state.data[String(d)];
    if (!slot || slot.length === 0) continue;
    slot.forEach(s => {
      [s[0], s[1]].forEach(name => {
        if (!name) return;
        counts[name] = (counts[name] || 0) + 1;
      });
    });
  }
  return counts;
}
// Cuenta días por equipo en el mes actual
function countDaysByTeamInCurrentMonth() {
  const cfg = loadGenConfig();
  const teams = cfg.teams || [];
  const counts = teams.map(() => 0);
  const daysInMonth = new Date(state.year, state.month, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    const slot = state.data[String(d)];
    if (!slot || slot.length === 0) continue;
    teamCredits(slot[0], teams).forEach(({ idx, credit }) => { counts[idx] += credit; });
  }
  return { teams, counts };
}

// v67: helper flexible para identificar a qué equipo "pertenece" un slot.
// Solución al bug donde meses pasados con reemplazos o config de equipos
// distinta daban 0 en estadísticas por equipo.
// Estrategia: cuenta cuántos miembros del equipo aparecen en el slot
// (a, b o c). El equipo con MÁS coincidencias gana. Empates → primer equipo
// en orden de definición. Si ningún equipo tiene match → -1.
function teamIdxForSlotFlexible(slot, teams) {
  if (!slot || (!slot[0] && !slot[1])) return -1;
  let bestIdx = -1, bestScore = 0;
  teams.forEach((t, i) => {
    const members = [t.a, t.b, t.c].filter(Boolean);
    let score = 0;
    if (slot[0] && members.includes(slot[0])) score++;
    if (slot[1] && members.includes(slot[1])) score++;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  });
  return bestIdx;
}

// v85: crédito de un turno para cada equipo. Cada persona de la pareja principal
// aporta medio día al equipo al que pertenece hoy. Así una pareja "mezclada"
// (ej: Montilla + Milisenda, de antes de que cambiaran los equipos) suma ½ a
// cada equipo en vez de dárselo entero al primero de la lista y dejar al otro en 0.
// Devuelve [{ idx, credit }] (credit 1 = el día completo para ese equipo).
function teamCredits(slot, teams) {
  if (!slot) return [];
  const byTeam = new Map();
  [slot[0], slot[1]].forEach(name => {
    if (!name) return;
    const idx = teams.findIndex(t => [t.a, t.b, t.c].includes(name));
    if (idx >= 0) byTeam.set(idx, Math.min(1, (byTeam.get(idx) || 0) + 0.5));
  });
  return [...byTeam].map(([idx, credit]) => ({ idx, credit }));
}
// Número con a lo sumo un decimal ("4", "4.5")
function fmtNum(v) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

// Cuenta días por equipo en un rango de meses (inclusive)
function countDaysByTeamInRange(fromY, fromM, toY, toM) {
  const cfg = loadGenConfig();
  const teams = cfg.teams || [];
  const counts = teams.map(() => 0);
  let y = fromY, m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    const data = (y === state.year && m === state.month) ? state.data : loadMonthData(y, m);
    const dim = new Date(y, m, 0).getDate();
    for (let d = 1; d <= dim; d++) {
      const slot = data[String(d)];
      if (!slot || slot.length === 0) continue;
      teamCredits(slot[0], teams).forEach(({ idx, credit }) => { counts[idx] += credit; });
    }
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return { teams, counts };
}

// Cuenta días por persona en un rango de meses (inclusive)
function countDaysByPersonInRange(fromY, fromM, toY, toM) {
  const counts = {};
  let y = fromY, m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    const data = (y === state.year && m === state.month) ? state.data : loadMonthData(y, m);
    const dim = new Date(y, m, 0).getDate();
    for (let d = 1; d <= dim; d++) {
      const slot = data[String(d)];
      if (!slot || slot.length === 0) continue;
      slot.forEach(s => {
        [s[0], s[1]].forEach(name => {
          if (!name) return;
          counts[name] = (counts[name] || 0) + 1;
        });
      });
    }
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return counts;
}

// Estado del rango seleccionado (persistido por sesión)
let _statsRangeFromY = null, _statsRangeFromM = null;
let _statsRangeToY = null, _statsRangeToM = null;

// ---------- Informe de equidad (v83) ----------
// Métricas por equipo en un rango de meses, para ver si la carga está pareja:
// días, findes, viernes, feriados y meses con cupo alto. Enero y julio (feria)
// no cuentan, igual que en el resto de las estadísticas.
function computeEquity(fromY, fromM, toY, toM) {
  const teams = loadGenConfig().teams || [];
  const rows = teams.map(t => ({ team: t, days: 0, weekend: 0, fri: 0, feriados: 0, highMonths: 0 }));
  const feriadoList = [];
  let months = 0;
  let y = fromY, m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    if (m !== 1 && m !== 7) {
      months++;
      const data = (y === state.year && m === state.month) ? state.data : loadMonthData(y, m);
      const dim = new Date(y, m, 0).getDate();
      const monthCount = teams.map(() => 0);
      for (let d = 1; d <= dim; d++) {
        if (isFeriaJud(y, m, d)) continue;
        const main = (data[String(d)] || [])[0];
        const credits = teamCredits(main, teams);
        const holiday = isHoliday(y, m, d);
        if (holiday) {
          feriadoList.push({ y, m, d, name: nationalHolidayName(y, m, d) || 'Feriado',
            idx: credits.length ? credits[0].idx : -1,
            who: main ? main.filter(Boolean).join(' + ') : '' });
        }
        const dow = new Date(y, m - 1, d).getDay();
        credits.forEach(({ idx, credit }) => {
          const r = rows[idx];
          r.days += credit; monthCount[idx] += credit;
          if (dow === 0 || dow === 6) r.weekend += credit;
          if (dow === 5) r.fri += credit;
          if (holiday) r.feriados += credit;
        });
      }
      const evenShare = Math.floor(dim / Math.max(1, teams.length));
      monthCount.forEach((c, i) => { if (c > evenShare) rows[i].highMonths++; });
    }
    m++; if (m > 12) { m = 1; y++; }
  }
  return { teams, rows, feriadoList, months };
}

// ---------- Tabla por mes (v84) ----------
// Una fila por equipo y una columna por mes, con la métrica elegida (días, findes,
// viernes o feriados). Los meses de feria se muestran pero no suman al total.
const STATS_METRICS = [
  { key: 'days', label: 'Días' },
  { key: 'weekend', label: 'Findes (días)' },
  { key: 'fri', label: 'Viernes' },
  { key: 'feriados', label: 'Feriados' },
];
function teamMetricsForMonth(y, m, teams) {
  const data = (y === state.year && m === state.month) ? state.data : loadMonthData(y, m);
  const dim = new Date(y, m, 0).getDate();
  const rows = teams.map(() => ({ days: 0, weekend: 0, fri: 0, feriados: 0, mixed: 0 }));
  // v85: lo mismo por persona, y con quién estuvo cada una
  const people = {};
  const partners = {};
  let empty = 0, covered = 0;
  for (let d = 1; d <= dim; d++) {
    if (isFeriaJud(y, m, d)) continue;
    covered++;
    const slots = data[String(d)] || [];
    const dow = new Date(y, m - 1, d).getDay();
    const hol = isHoliday(y, m, d);
    const bump = (r, c) => {
      r.days += c;
      if (dow === 0 || dow === 6) r.weekend += c;
      if (dow === 5) r.fri += c;
      if (hol) r.feriados += c;
    };
    const names = [...new Set(slots.filter(sl => sl && !isGmatOnlySlot(sl))
      .flatMap(sl => [sl[0], sl[1]]).filter(Boolean))];
    names.forEach(n => {
      if (!people[n]) people[n] = { days: 0, weekend: 0, fri: 0, feriados: 0 };
      bump(people[n], 1);
      if (!partners[n]) partners[n] = {};
      names.forEach(o => { if (o !== n) partners[n][o] = (partners[n][o] || 0) + 1; });
    });
    const credits = teamCredits(slots[0], teams);
    if (credits.length === 0) { empty++; continue; }
    credits.forEach(({ idx, credit }) => {
      bump(rows[idx], credit);
      if (credit < 1) rows[idx].mixed++;
    });
  }
  return { rows, people, partners, empty, covered, dim, feria: (m === 1 || m === 7),
    loaded: Object.keys(data).length > 0 };
}

function renderMonthTable(content, fromY, fromM, toY, toM) {
  const teams = loadGenConfig().teams || [];
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const months = [];
  let y = fromY, m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    months.push({ y, m, ...teamMetricsForMonth(y, m, teams) });
    m++; if (m > 12) { m = 1; y++; }
  }

  // v85: ver por equipos o por personas
  const viewChips = el('div', 'stats-metric-chips');
  [['teams', '🤝 Por equipo'], ['people', '👤 Por persona']].forEach(([k, label]) => {
    const b = el('button', 'stats-metric-chip view-chip' + (k === _statsTableView ? ' active' : ''), label);
    b.addEventListener('click', () => { _statsTableView = k; renderStats(); });
    viewChips.appendChild(b);
  });
  content.appendChild(viewChips);

  // Selector de métrica
  const chips = el('div', 'stats-metric-chips');
  STATS_METRICS.forEach(mt => {
    const b = el('button', 'stats-metric-chip' + (mt.key === _statsMetric ? ' active' : ''), mt.label);
    b.addEventListener('click', () => { _statsMetric = mt.key; renderStats(); });
    chips.appendChild(b);
  });
  content.appendChild(chips);
  if (_statsTableView === 'people') {
    renderPeopleTable(content, months, el);
    return;
  }
  content.appendChild(el('div', 'stats-intro',
    'Cada persona suma medio día a su equipo actual: si la pareja era mixta (de antes de un cambio de equipos), el día se reparte ½ y ½ y la celda queda marcada con un punto. ' +
    'Los meses de feria (enero y julio) se muestran en gris y no suman al total. ' +
    (_statsMetric === 'days' ? 'En naranja, los meses en que el equipo tuvo cupo alto (más días que el reparto parejo). ' : '') +
    'En la columna Total: rojo el que más tiene y verde el que menos.'));

  const wrap = el('div', 'stats-table-wrap');
  const table = el('table', 'stats-month-table');
  const head = el('tr');
  head.appendChild(el('th', 'sticky-col', 'Equipo'));
  months.forEach(mo => {
    const th = el('th', mo.feria ? 'feria-col' : null,
      `${MES_NAMES[mo.m - 1].slice(0, 3)} ${String(mo.y).slice(2)}`);
    if (mo.y === state.year && mo.m === state.month) th.classList.add('current-col');
    head.appendChild(th);
  });
  head.appendChild(el('th', 'total-col', 'Total'));
  head.appendChild(el('th', 'total-col', 'Prom.'));
  table.appendChild(head);

  const regular = months.filter(mo => !mo.feria && mo.loaded);
  const totals = teams.map((_, i) => regular.reduce((a, mo) => a + mo.rows[i][_statsMetric], 0));
  const hi = Math.max(...totals), lo = Math.min(...totals);

  teams.forEach((t, i) => {
    const tr = el('tr');
    const name = el('td', 'sticky-col team-cell', [t.a, t.b, t.c].filter(Boolean).join(' + '));
    name.style.background = colorFor(t.a);
    name.style.color = textColorFor(t.a);
    tr.appendChild(name);
    months.forEach(mo => {
      const v = mo.rows[i][_statsMetric];
      const td = el('td', mo.feria ? 'feria-col' : null, mo.loaded ? fmtNum(v) : '·');
      if (!mo.loaded) td.classList.add('empty-cell');
      if (mo.loaded && mo.rows[i].mixed > 0 && v > 0) {
        td.classList.add('mixed-cell');
        td.title = `${mo.rows[i].mixed} día(s) con pareja mixta, contados a medias`;
      }
      if (_statsMetric === 'days' && !mo.feria && v > Math.floor(mo.covered / Math.max(1, teams.length))) {
        td.classList.add('high-cell');
      }
      if (mo.y === state.year && mo.m === state.month) td.classList.add('current-col');
      tr.appendChild(td);
    });
    const tot = el('td', 'total-col', fmtNum(totals[i]));
    if (hi - lo >= 2 && totals[i] === hi) tot.classList.add('equity-hi');
    if (hi - lo >= 2 && totals[i] === lo) tot.classList.add('equity-lo');
    tr.appendChild(tot);
    tr.appendChild(el('td', 'total-col', regular.length ? (totals[i] / regular.length).toFixed(1) : '–'));
    table.appendChild(tr);
  });

  // Fila de días sin equipo (sólo tiene sentido para "Días")
  if (_statsMetric === 'days') {
    const tr = el('tr', 'empty-row');
    tr.appendChild(el('td', 'sticky-col', 'Sin equipo'));
    months.forEach(mo => {
      const td = el('td', mo.feria ? 'feria-col' : null, mo.loaded ? String(mo.empty) : '·');
      if (mo.loaded && mo.empty > 0 && !mo.feria) td.classList.add('equity-hi');
      tr.appendChild(td);
    });
    tr.appendChild(el('td', 'total-col', String(regular.reduce((a, mo) => a + mo.empty, 0))));
    tr.appendChild(el('td', 'total-col', ''));
    table.appendChild(tr);
  }
  wrap.appendChild(table);
  content.appendChild(wrap);
}

// v85: tabla por persona (días que trabajó cada uno, con cualquier pareja) y
// el detalle de con quién estuvo.
function renderPeopleTable(content, months, el) {
  const regular = months.filter(mo => !mo.feria && mo.loaded);
  const allNames = new Set();
  months.forEach(mo => Object.keys(mo.people).forEach(n => allNames.add(n)));
  const total = (n) => regular.reduce((a, mo) => a + (mo.people[n] ? mo.people[n][_statsMetric] : 0), 0);
  // Los que no son de los equipos (feria, abogados) sólo si trabajaron fuera de la feria
  const order = [...ROSTER.filter(n => allNames.has(n)),
    ...[...allNames].filter(n => !ROSTER.includes(n) && total(n) > 0).sort()];
  const rosterTotals = order.filter(n => ROSTER.includes(n)).map(total);
  const hi = Math.max(...rosterTotals), lo = Math.min(...rosterTotals);

  content.appendChild(el('div', 'stats-intro',
    'Días que trabajó cada persona, con cualquier pareja (no cuenta la gestión de materiales). ' +
    'Los meses de feria se muestran en gris y no suman. En Total, rojo el que más y verde el que menos (sólo personas de los equipos).'));
  const wrap = el('div', 'stats-table-wrap');
  const table = el('table', 'stats-month-table');
  const head = el('tr');
  head.appendChild(el('th', 'sticky-col', 'Persona'));
  months.forEach(mo => {
    const th = el('th', mo.feria ? 'feria-col' : null, `${MES_NAMES[mo.m - 1].slice(0, 3)} ${String(mo.y).slice(2)}`);
    if (mo.y === state.year && mo.m === state.month) th.classList.add('current-col');
    head.appendChild(th);
  });
  head.appendChild(el('th', 'total-col', 'Total'));
  head.appendChild(el('th', 'total-col', 'Prom.'));
  table.appendChild(head);
  order.forEach(n => {
    const tr = el('tr');
    const name = el('td', 'sticky-col team-cell', n);
    name.style.background = colorFor(n);
    name.style.color = textColorFor(n);
    tr.appendChild(name);
    months.forEach(mo => {
      const v = mo.people[n] ? mo.people[n][_statsMetric] : 0;
      const td = el('td', mo.feria ? 'feria-col' : null, mo.loaded ? String(v) : '·');
      if (!mo.loaded) td.classList.add('empty-cell');
      if (mo.y === state.year && mo.m === state.month) td.classList.add('current-col');
      tr.appendChild(td);
    });
    const t = total(n);
    const tot = el('td', 'total-col', String(t));
    if (ROSTER.includes(n) && hi - lo >= 2 && t === hi) tot.classList.add('equity-hi');
    if (ROSTER.includes(n) && hi - lo >= 2 && t === lo) tot.classList.add('equity-lo');
    tr.appendChild(tot);
    tr.appendChild(el('td', 'total-col', regular.length ? (t / regular.length).toFixed(1) : '–'));
    table.appendChild(tr);
  });
  wrap.appendChild(table);
  content.appendChild(wrap);

  // Con quién estuvo cada persona (días compartidos en el período, sin feria)
  const sec = el('div', 'stats-section');
  sec.style.marginTop = '16px';
  sec.appendChild(el('h3', null, '🤝 Con quién estuvo cada persona'));
  const teams = loadGenConfig().teams || [];
  const grid = el('div', 'partners-grid');
  order.filter(n => ROSTER.includes(n)).forEach(n => {
    const acc = {};
    regular.forEach(mo => Object.entries(mo.partners[n] || {}).forEach(([o, c]) => { acc[o] = (acc[o] || 0) + c; }));
    const card = el('div', 'partner-card');
    const title = el('div', 'partner-name', n);
    title.style.background = colorFor(n);
    title.style.color = textColorFor(n);
    card.appendChild(title);
    const team = teams.find(t => [t.a, t.b, t.c].includes(n));
    if (team) card.appendChild(el('div', 'partner-team', 'Equipo actual: ' + [team.a, team.b, team.c].filter(Boolean).join(' + ')));
    const list = Object.entries(acc).sort((a, b) => b[1] - a[1]);
    if (list.length === 0) card.appendChild(el('div', 'partner-row', 'Sin turnos en el período'));
    list.forEach(([o, c]) => {
      const inTeam = team && [team.a, team.b, team.c].includes(o);
      card.appendChild(el('div', 'partner-row' + (inTeam ? ' in-team' : ''), `${o} · ${c} día${c !== 1 ? 's' : ''}`));
    });
    grid.appendChild(card);
  });
  sec.appendChild(grid);
  content.appendChild(sec);
}

function renderEquityReport(content, fromY, fromM, toY, toM) {
  const { teams, rows, feriadoList, months } = computeEquity(fromY, fromM, toY, toM);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  content.appendChild(el('div', 'stats-intro',
    `${MES_NAMES[fromM-1]} ${fromY} – ${MES_NAMES[toM-1]} ${toY} · ${months} mes(es) sin contar la feria. ` +
    `En rojo el que más tiene y en verde el que menos, cuando la diferencia es de 2 o más.`));
  if (teams.length === 0) return;

  // --- Tabla por equipo ---
  const cols = [
    { key: 'days', label: 'Días' },
    { key: 'weekend', label: 'Finde' },
    { key: 'fri', label: 'Vie' },
    { key: 'feriados', label: 'Feriad.' },
    { key: 'highMonths', label: 'Meses c/5' },
  ];
  const sec = el('div', 'stats-section');
  sec.appendChild(el('h3', null, '⚖️ Carga por equipo'));
  const table = el('table', 'equity-table');
  const head = el('tr');
  head.appendChild(el('th', null, 'Equipo'));
  cols.forEach(c => head.appendChild(el('th', null, c.label)));
  table.appendChild(head);
  const extremes = {};
  cols.forEach(c => {
    const vals = rows.map(r => r[c.key]);
    extremes[c.key] = { hi: Math.max(...vals), lo: Math.min(...vals) };
  });
  rows.forEach(r => {
    const tr = el('tr');
    const name = el('td', 'equity-team', shortTeamName(r.team));
    name.style.background = colorFor(r.team.a);
    name.style.color = textColorFor(r.team.a);
    name.title = [r.team.a, r.team.b, r.team.c].filter(Boolean).join(' + ');
    tr.appendChild(name);
    cols.forEach(c => {
      const td = el('td', null, fmtNum(r[c.key]));
      const ex = extremes[c.key];
      if (ex.hi - ex.lo >= 2) {
        if (r[c.key] === ex.hi) td.classList.add('equity-hi');
        else if (r[c.key] === ex.lo) td.classList.add('equity-lo');
      }
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  sec.appendChild(table);
  content.appendChild(sec);

  // --- Prioridad para feriados ---
  const order = rows.map((r, i) => ({ r, i }))
    .sort((a, b) => a.r.feriados - b.r.feriados || a.r.days - b.r.days || a.i - b.i);
  const prio = el('div', 'stats-section');
  prio.appendChild(el('h3', null, '🎯 Próximos feriados: a quién le corresponde'));
  prio.appendChild(el('div', 'stats-intro',
    'Orden de prioridad: menos feriados hechos en el período, primero. El generador usa el mismo criterio (con todo el historial cargado) cuando el feriado cae entre semana; los findes siguen la rotación de findes.'));
  const chips = el('div', 'equity-chips');
  order.forEach(({ r }, pos) => {
    const chip = el('span', 'equity-chip', `${pos + 1}. ${shortTeamName(r.team)} (${fmtNum(r.feriados)})`);
    chip.style.background = colorFor(r.team.a);
    chip.style.color = textColorFor(r.team.a);
    chips.appendChild(chip);
  });
  prio.appendChild(chips);

  // Próximos feriados nacionales (desde hoy)
  const upcoming = [];
  const todayTs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  [today.getFullYear(), today.getFullYear() + 1].forEach(yy => {
    getArgentinaHolidays(yy).forEach(h => {
      const dt = new Date(yy, h.month - 1, h.day);
      if (dt.getTime() >= todayTs && h.month !== 1 && h.month !== 7) upcoming.push({ dt, name: h.name });
    });
  });
  upcoming.sort((a, b) => a.dt - b.dt);
  if (upcoming.length > 0) {
    const ul = el('div', 'equity-list');
    upcoming.slice(0, 6).forEach(u => {
      const yy = u.dt.getFullYear(), mm = u.dt.getMonth() + 1, dd = u.dt.getDate();
      const main = (getDayDataAny(yy, mm, dd) || [])[0];
      const who = main ? main.filter(Boolean).join(' + ') : 'sin generar';
      ul.appendChild(el('div', null,
        `${DAY_NAMES_SHORT[u.dt.getDay()]} ${dd}/${mm}/${yy} · ${u.name} — ${who}`));
    });
    prio.appendChild(ul);
  }
  content.appendChild(prio);

  // --- Detalle de feriados del período ---
  const det = el('div', 'stats-section');
  det.appendChild(el('h3', null, `🇦🇷 Feriados del período (${feriadoList.length})`));
  if (feriadoList.length === 0) {
    det.appendChild(el('div', 'stats-intro', 'No hay feriados en el período.'));
  } else {
    const ul = el('div', 'equity-list');
    feriadoList.forEach(f => {
      const dow = DAY_NAMES_SHORT[new Date(f.y, f.m - 1, f.d).getDay()];
      ul.appendChild(el('div', f.idx < 0 ? 'equity-missing' : null,
        `${dow} ${f.d}/${f.m}/${f.y} · ${f.name} — ${f.who || 'sin equipo'}`));
    });
    det.appendChild(ul);
  }
  content.appendChild(det);
}

function renderStats() {
  const content = document.getElementById('stats-content');
  content.innerHTML = '';

  // Estado del toggle
  document.querySelectorAll('#stats-modal .scope-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.statsScope === _statsScope);
  });
  // Mostrar pickers de rango sólo en scope 'range'
  const pickers = document.getElementById('stats-range-pickers');
  if (pickers) pickers.classList.toggle('hidden', !['range', 'equity', 'table'].includes(_statsScope));

  if (_statsScope === 'table') {
    let fromY = _statsRangeFromY, fromM = _statsRangeFromM;
    let toY = _statsRangeToY, toM = _statsRangeToM;
    if (fromY > toY || (fromY === toY && fromM > toM)) {
      [fromY, toY] = [toY, fromY]; [fromM, toM] = [toM, fromM];
    }
    renderMonthTable(content, fromY, fromM, toY, toM);
    return;
  }

  if (_statsScope === 'equity') {
    let fromY = _statsRangeFromY, fromM = _statsRangeFromM;
    let toY = _statsRangeToY, toM = _statsRangeToM;
    if (fromY > toY || (fromY === toY && fromM > toM)) {
      [fromY, toY] = [toY, fromY]; [fromM, toM] = [toM, fromM];
    }
    renderEquityReport(content, fromY, fromM, toY, toM);
    return;
  }

  if (_statsScope === 'range') {
    // Normalizar rango (asegurar que from <= to)
    let fromY = _statsRangeFromY, fromM = _statsRangeFromM;
    let toY = _statsRangeToY, toM = _statsRangeToM;
    if (fromY > toY || (fromY === toY && fromM > toM)) {
      [fromY, toY] = [toY, fromY]; [fromM, toM] = [toM, fromM];
    }
    const intro = document.createElement('div');
    intro.className = 'stats-intro';
    intro.textContent = `Días asignados desde ${MES_NAMES[fromM-1]} ${fromY} hasta ${MES_NAMES[toM-1]} ${toY}`;
    content.appendChild(intro);

    // Por equipo en rango
    const { teams, counts } = countDaysByTeamInRange(fromY, fromM, toY, toM);
    const teamSection = document.createElement('div');
    teamSection.className = 'stats-section';
    const teamTitle = document.createElement('h3');
    teamTitle.textContent = '🤝 Por equipo (intervención)';
    teamSection.appendChild(teamTitle);
    const maxCount = Math.max(1, ...counts);
    teams.forEach((t, idx) => {
      const teamName = [t.a, t.b, t.c].filter(Boolean).join(' + ');
      const row = document.createElement('div');
      row.className = 'stats-row';
      const label = document.createElement('div');
      label.className = 'stats-label';
      label.textContent = teamName;
      label.style.background = colorFor(t.a);
      label.style.color = textColorFor(t.a);
      const barWrap = document.createElement('div');
      barWrap.className = 'stats-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'stats-bar';
      bar.style.width = `${(counts[idx] / maxCount) * 100}%`;
      bar.style.background = colorFor(t.a);
      barWrap.appendChild(bar);
      const num = document.createElement('div');
      num.className = 'stats-num';
      num.textContent = `${fmtNum(counts[idx])} días`;
      row.appendChild(label);
      row.appendChild(barWrap);
      row.appendChild(num);
      teamSection.appendChild(row);
    });
    content.appendChild(teamSection);

    // Por persona en rango
    const personCounts = countDaysByPersonInRange(fromY, fromM, toY, toM);
    const personSection = document.createElement('div');
    personSection.className = 'stats-section';
    const personTitle = document.createElement('h3');
    personTitle.textContent = '👤 Por persona';
    personSection.appendChild(personTitle);
    const sortedPeople = Object.keys(personCounts).sort((a, b) => personCounts[b] - personCounts[a]);
    const maxP = Math.max(1, ...Object.values(personCounts));
    sortedPeople.forEach(name => {
      const row = document.createElement('div');
      row.className = 'stats-row';
      const label = document.createElement('div');
      label.className = 'stats-label';
      label.textContent = name;
      label.style.background = colorFor(name);
      label.style.color = textColorFor(name);
      const barWrap = document.createElement('div');
      barWrap.className = 'stats-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'stats-bar';
      bar.style.width = `${(personCounts[name] / maxP) * 100}%`;
      bar.style.background = colorFor(name);
      barWrap.appendChild(bar);
      const num = document.createElement('div');
      num.className = 'stats-num';
      num.textContent = `${personCounts[name]} d`;
      row.appendChild(label);
      row.appendChild(barWrap);
      row.appendChild(num);
      personSection.appendChild(row);
    });
    content.appendChild(personSection);
    return;
  }

  if (_statsScope === 'month') {
    const monthName = `${MES_NAMES[state.month-1]} ${state.year}`;
    const intro = document.createElement('div');
    intro.className = 'stats-intro';
    intro.textContent = `Días asignados durante ${monthName}`;
    content.appendChild(intro);

    // Por equipo
    const { teams, counts } = countDaysByTeamInCurrentMonth();
    const teamSection = document.createElement('div');
    teamSection.className = 'stats-section';
    const teamTitle = document.createElement('h3');
    teamTitle.textContent = '🤝 Por equipo (intervención)';
    teamSection.appendChild(teamTitle);
    const maxCount = Math.max(1, ...counts);
    teams.forEach((t, idx) => {
      const teamName = [t.a, t.b, t.c].filter(Boolean).join(' + ');
      const row = document.createElement('div');
      row.className = 'stats-row';
      const label = document.createElement('div');
      label.className = 'stats-label';
      label.textContent = teamName;
      label.style.background = colorFor(t.a);
      label.style.color = textColorFor(t.a);
      const barWrap = document.createElement('div');
      barWrap.className = 'stats-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'stats-bar';
      bar.style.width = `${(counts[idx] / maxCount) * 100}%`;
      bar.style.background = colorFor(t.a);
      barWrap.appendChild(bar);
      const num = document.createElement('div');
      num.className = 'stats-num';
      num.textContent = `${fmtNum(counts[idx])} días`;
      row.appendChild(label);
      row.appendChild(barWrap);
      row.appendChild(num);
      teamSection.appendChild(row);
    });
    content.appendChild(teamSection);

    // Por persona
    const personCounts = countDaysByPersonInCurrentMonth();
    const personSection = document.createElement('div');
    personSection.className = 'stats-section';
    const personTitle = document.createElement('h3');
    personTitle.textContent = '👤 Por persona';
    personSection.appendChild(personTitle);

    const sortedPeople = Object.keys(personCounts).sort((a, b) => personCounts[b] - personCounts[a]);
    const maxP = Math.max(1, ...Object.values(personCounts));
    sortedPeople.forEach(name => {
      const row = document.createElement('div');
      row.className = 'stats-row';
      const label = document.createElement('div');
      label.className = 'stats-label';
      label.textContent = name;
      label.style.background = colorFor(name);
      label.style.color = textColorFor(name);
      const barWrap = document.createElement('div');
      barWrap.className = 'stats-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'stats-bar';
      bar.style.width = `${(personCounts[name] / maxP) * 100}%`;
      bar.style.background = colorFor(name);
      barWrap.appendChild(bar);
      const num = document.createElement('div');
      num.className = 'stats-num';
      num.textContent = `${personCounts[name]} d`;
      row.appendChild(label);
      row.appendChild(barWrap);
      row.appendChild(num);
      personSection.appendChild(row);
    });
    content.appendChild(personSection);

  } else {
    // Histórico total — usa teamHistory acumulado
    const intro = document.createElement('div');
    intro.className = 'stats-intro';
    intro.textContent = `Días acumulados en todos los meses cargados (sin contar enero y julio, que son feria)`;
    content.appendChild(intro);

    // v82: se calcula en el momento desde los meses guardados, en vez de leer un
    // acumulado que sólo se actualizaba al generar y quedaba desfasado.
    const hist = rebuildHistoryFromMonths(9999, 1).teamHistory;
    const cfg = loadGenConfig();
    const teams = cfg.teams || [];
    const histSection = document.createElement('div');
    histSection.className = 'stats-section';
    const histTitle = document.createElement('h3');
    histTitle.textContent = '🤝 Por equipo (acumulado)';
    histSection.appendChild(histTitle);

    const entries = teams.map(t => ({
      team: t,
      days: hist[teamKey(t)]?.totalDays || 0
    })).sort((a, b) => b.days - a.days);

    const maxC = Math.max(1, ...entries.map(e => e.days));
    entries.forEach(e => {
      const teamName = [e.team.a, e.team.b, e.team.c].filter(Boolean).join(' + ');
      const row = document.createElement('div');
      row.className = 'stats-row';
      const label = document.createElement('div');
      label.className = 'stats-label';
      label.textContent = teamName;
      label.style.background = colorFor(e.team.a);
      label.style.color = textColorFor(e.team.a);
      const barWrap = document.createElement('div');
      barWrap.className = 'stats-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'stats-bar';
      bar.style.width = `${(e.days / maxC) * 100}%`;
      bar.style.background = colorFor(e.team.a);
      barWrap.appendChild(bar);
      const num = document.createElement('div');
      num.className = 'stats-num';
      num.textContent = `${e.days} d`;
      row.appendChild(label);
      row.appendChild(barWrap);
      row.appendChild(num);
      histSection.appendChild(row);
    });
    content.appendChild(histSection);

    // Diferencia máx-mín como métrica de balance
    if (entries.length > 1) {
      const diff = entries[0].days - entries[entries.length-1].days;
      const balanceNote = document.createElement('div');
      balanceNote.className = 'stats-balance-note';
      balanceNote.innerHTML = `<b>Balance:</b> diferencia máx-mín = ${diff} días. ${diff <= 1 ? '✅ Excelente equilibrio.' : diff <= 3 ? '👍 Buen equilibrio.' : '⚠️ Hay diferencia acumulada (incluye meses viejos con otras parejas); los cupos automáticos la van emparejando.'}`;
      content.appendChild(balanceNote);
    }
  }
}

// ---------- Modal de cumpleaños ----------
function openBirthdaysSettings() {
  document.getElementById('birthdays-modal').classList.remove('hidden');
  renderBirthdaysSettings();
}
function closeBirthdaysSettings() {
  document.getElementById('birthdays-modal').classList.add('hidden');
}
function renderBirthdaysSettings() {
  const list = document.getElementById('birthdays-list');
  list.innerHTML = '';
  const allPeople = [...new Set([...ROSTER, ...OTROS])].sort((a,b) => a.localeCompare(b));
  const b = loadBirthdays();
  allPeople.forEach(person => {
    const row = document.createElement('div');
    row.className = 'birthdays-row';

    const name = document.createElement('div');
    name.className = 'birthdays-name';
    name.textContent = person;
    name.style.background = colorFor(person);
    name.style.color = textColorFor(person);

    const inputs = document.createElement('div');
    inputs.className = 'birthdays-inputs';

    const monthSel = document.createElement('select');
    monthSel.className = 'bd-select';
    const emptyM = document.createElement('option');
    emptyM.value = ''; emptyM.textContent = 'Mes';
    monthSel.appendChild(emptyM);
    MES_NAMES.forEach((mn, i) => {
      const o = document.createElement('option');
      o.value = String(i+1).padStart(2,'0');
      o.textContent = mn;
      monthSel.appendChild(o);
    });

    const daySel = document.createElement('select');
    daySel.className = 'bd-select';
    const emptyD = document.createElement('option');
    emptyD.value = ''; emptyD.textContent = 'Día';
    daySel.appendChild(emptyD);
    for (let d = 1; d <= 31; d++) {
      const o = document.createElement('option');
      o.value = String(d).padStart(2,'0');
      o.textContent = d;
      daySel.appendChild(o);
    }

    const stored = b[person];
    if (stored) {
      const [mm, dd] = stored.split('-');
      monthSel.value = mm;
      daySel.value = dd;
    }

    function save() {
      const mm = monthSel.value;
      const dd = daySel.value;
      if (mm && dd) {
        setBirthday(person, `${mm}-${dd}`);
      } else if (!mm && !dd) {
        setBirthday(person, null);
      }
      rerenderActiveView();
    }
    monthSel.addEventListener('change', save);
    daySel.addEventListener('change', save);

    const clearBtn = document.createElement('button');
    clearBtn.className = 'bd-clear';
    clearBtn.textContent = '×';
    clearBtn.title = 'Quitar cumpleaños';
    clearBtn.addEventListener('click', () => {
      setBirthday(person, null);
      monthSel.value = '';
      daySel.value = '';
      rerenderActiveView();
    });

    inputs.appendChild(monthSel);
    inputs.appendChild(daySel);
    inputs.appendChild(clearBtn);

    row.appendChild(name);
    row.appendChild(inputs);
    list.appendChild(row);
  });
}

// ---------- Modal de configuración de sincronización ----------
function openSyncSettings() {
  document.getElementById('sync-modal').classList.remove('hidden');
  renderSyncSettings();
}
function closeSyncSettings() {
  document.getElementById('sync-modal').classList.add('hidden');
}
function renderSyncSettings() {
  const cfg = loadFirebaseConfig() || { firebase: {}, email: '', password: '' };
  document.getElementById('fb-apikey').value = cfg.firebase?.apiKey || '';
  document.getElementById('fb-authdomain').value = cfg.firebase?.authDomain || '';
  document.getElementById('fb-dburl').value = cfg.firebase?.databaseURL || '';
  document.getElementById('fb-projectid').value = cfg.firebase?.projectId || '';
  document.getElementById('fb-email').value = cfg.email || '';
  document.getElementById('fb-password').value = cfg.password || '';
}
function isToday(y, m, d) {
  return y === today.getFullYear() && m === today.getMonth() + 1 && d === today.getDate();
}
function isWeekend(y, m, d) {
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 0 || dow === 6;
}

// ---------- Helpers de renderización de pills (editables) ----------
// Construye una pill (div o select) para mostrar un nombre.
// opts: { editable, onChange, className, ariaLabel }
function makePill(name, opts = {}) {
  const cls = opts.className || 'pill';
  if (opts.editable) {
    const sel = document.createElement('select');
    sel.className = cls + ' pill-edit';
    if (opts.ariaLabel) sel.setAttribute('aria-label', opts.ariaLabel);
    if (name) {
      sel.style.background = colorFor(name);
      sel.style.color = textColorFor(name);
    } else {
      sel.classList.add('empty');
    }
    // Opciones: Equipo + Otros
    const empty = document.createElement('option');
    empty.value = ''; empty.textContent = '—';
    sel.appendChild(empty);
    const ogR = document.createElement('optgroup');
    ogR.label = 'Equipo';
    ROSTER.forEach(n => {
      const o = document.createElement('option');
      o.value = n; o.textContent = n;
      if (n === name) o.selected = true;
      ogR.appendChild(o);
    });
    sel.appendChild(ogR);
    const ogO = document.createElement('optgroup');
    ogO.label = 'Otros';
    OTROS.forEach(n => {
      const o = document.createElement('option');
      o.value = n; o.textContent = n;
      if (n === name) o.selected = true;
      ogO.appendChild(o);
    });
    sel.appendChild(ogO);
    // Eventos: no propagar para no abrir el panel del día
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', (e) => {
      e.stopPropagation();
      const newName = e.target.value || null;
      if (opts.onChange) opts.onChange(newName);
    });
    return sel;
  }
  // Read-only
  const pill = document.createElement('span');
  pill.className = cls;
  if (name) {
    pill.dataset.name = name;
    pill.textContent = opts.abbrev ? abbrev(name) : name;
    pill.style.background = colorFor(name);
    pill.style.color = textColorFor(name);
  } else {
    pill.classList.add('empty');
    pill.textContent = '';
  }
  return pill;
}

// Renderiza los pills de un slot. Si el slot tiene UN solo nombre (otro lado null),
// devuelve UN pill ancho. Si no, devuelve 2 pills side-by-side.
// opts: { editable, day, slotIdx, className, abbrev }
function renderSlotPills(slot, opts = {}) {
  const [a, b] = slot;
  const hasA = !!a, hasB = !!b;
  const oneOnly = (hasA && !hasB) || (!hasA && hasB);

  // Full-width: cuando solo hay 1 nombre, sin importar si es team o otros
  if (oneOnly) {
    const n = hasA ? a : b;
    const sideIdx = hasA ? 0 : 1;
    const pill = makePill(n, {
      editable: opts.editable,
      className: (opts.className || 'pill') + ' pill-wide',
      abbrev: opts.abbrev,
      onChange: opts.editable ? (newName) => {
        opts.editable && opts.onChange && opts.onChange(opts.slotIdx, sideIdx, newName);
      } : null,
    });
    return [pill];
  }

  // Standard: 2 pills side by side
  return [a, b].map((n, sideIdx) => makePill(n, {
    editable: opts.editable,
    className: opts.className,
    abbrev: opts.abbrev,
    onChange: opts.editable ? (newName) => {
      opts.editable && opts.onChange && opts.onChange(opts.slotIdx, sideIdx, newName);
    } : null,
  }));
}

// Handler unificado: actualiza un nombre en data del día actual
function updateSlotName(day, slotIdx, sideIdx, newName) {
  snapshotDayBeforeEdit(day);
  if (!state.data[String(day)]) state.data[String(day)] = [];
  while (state.data[String(day)].length <= slotIdx) {
    state.data[String(day)].push([null, null]);
  }
  state.data[String(day)][slotIdx][sideIdx] = newName;
  cleanupDay(day);
  saveMonthData(state.year, state.month, state.data);
  rerenderActiveView();
  if (state.view === 'month' && state.selectedDay !== null) renderDetail();
}

// ---------- Lógica de Equipo de intervención / Equipo de apoyo ----------
function teamsEqual(t1, t2) {
  if (!t1 || !t2) return false;
  const a1 = t1[0] || '', b1 = t1[1] || '';
  const a2 = t2[0] || '', b2 = t2[1] || '';
  return (a1 === a2 && b1 === b2) || (a1 === b2 && b1 === a2);
}

// Determina si una pareja parece ser un "equipo" (gente del roster)
function isRosterTeam(pair) {
  if (!pair) return false;
  const a = pair[0], b = pair[1];
  const isRoster = (n) => n && ROSTER.indexOf(n) >= 0;
  return isRoster(a) || isRoster(b);
}

// Encuentra el primer slot que sea un equipo del roster.
// Devuelve {slot, idx} o null
function findTeamSlot(slots) {
  if (!slots) return null;
  for (let i = 0; i < slots.length; i++) {
    if (isRosterTeam(slots[i])) return { slot: slots[i], idx: i };
  }
  return null;
}

// Helper: popula un <select> con la opción vacía + ROSTER (+ OTROS si includeOtros).
// Si selectedName coincide con alguna opción, la marca como seleccionada.
// En modo feria (includeOtros), usa optgroups para separar Equipos / Otros visualmente.
function populateNamesDropdown(sel, selectedName, includeOtros) {
  const empty = document.createElement('option');
  empty.value = ''; empty.textContent = '—';
  sel.appendChild(empty);
  if (includeOtros) {
    const ogTeams = document.createElement('optgroup');
    ogTeams.label = 'Equipos';
    ROSTER.forEach(name => {
      const o = document.createElement('option');
      o.value = name; o.textContent = name;
      if (name === selectedName) o.selected = true;
      ogTeams.appendChild(o);
    });
    sel.appendChild(ogTeams);
    const ogOtros = document.createElement('optgroup');
    ogOtros.label = 'Otros';
    OTROS.forEach(name => {
      const o = document.createElement('option');
      o.value = name; o.textContent = name;
      if (name === selectedName) o.selected = true;
      ogOtros.appendChild(o);
    });
    sel.appendChild(ogOtros);
  } else {
    ROSTER.forEach(name => {
      const o = document.createElement('option');
      o.value = name; o.textContent = name;
      if (name === selectedName) o.selected = true;
      sel.appendChild(o);
    });
  }
}

// Encuentra el slot del día que contiene un G.MAT (ALVARO o MARTIN solos).
function findGmatSlot(slots) {
  if (!slots) return null;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (!s) continue;
    const lone = (s[0] && !s[1]) ? { side: 0, name: s[0] }
              : (!s[0] && s[1]) ? { side: 1, name: s[1] } : null;
    if (lone && GESTION_MATERIALES.includes(lone.name)) {
      return { slotIdx: i, sideIdx: lone.side, name: lone.name };
    }
  }
  return null;
}

// Devuelve los miembros del equipo presente en `slots`, incluyendo el 3ro si existe.
// Retorna: { a, b, c | null, mainSlotIdx, thirdSlotIdx | null }
function findTeamMembers(slots) {
  if (!slots) return null;
  const tRes = findTeamSlot(slots);
  if (!tRes) return null;
  const a = tRes.slot[0], b = tRes.slot[1];
  let c = null, thirdSlotIdx = null;

  // Estrategia 1: leer de la config (si el equipo del día coincide con uno definido)
  try {
    const cfg = loadGenConfig();
    const team = cfg.teams.find(t =>
      (t.a === a && t.b === b) || (t.a === b && t.b === a)
    );
    if (team && team.c) {
      for (let i = 0; i < slots.length; i++) {
        if (i === tRes.idx) continue;
        const s = slots[i];
        if (!s) continue;
        if (s[0] === team.c || s[1] === team.c) {
          c = team.c;
          thirdSlotIdx = i;
          break;
        }
      }
      // La config dice que hay 3ro pero no está en los slots: igual lo incluimos
      if (!c) c = team.c;
    }
  } catch {}

  // Estrategia 2 (FALLBACK robusto): si la config no aclara, busco un slot
  // que tenga una persona DEL ROSTER sola (no ALVARO ni MARTIN, porque son
  // los de gestión de materiales). Ese es probablemente el 3ro del equipo.
  if (!c) {
    for (let i = 0; i < slots.length; i++) {
      if (i === tRes.idx) continue;
      const s = slots[i];
      if (!s) continue;
      const single = (s[0] && !s[1]) ? s[0] : (s[1] && !s[0]) ? s[1] : null;
      if (single &&
          ROSTER.indexOf(single) >= 0 &&
          GESTION_MATERIALES.indexOf(single) === -1) {
        c = single;
        thirdSlotIdx = i;
        break;
      }
    }
  }

  return { a, b, c, mainSlotIdx: tRes.idx, thirdSlotIdx };
}

// Busca el "equipo de apoyo" = el primer equipo distinto en los próximos días.
// Devuelve { team: [a, b], members: { a, b, c }, date }
function findApoyo(y, m, d, currentTeam, maxDays = 14) {
  let dt = new Date(y, m - 1, d);
  for (let i = 0; i < maxDays; i++) {
    dt.setDate(dt.getDate() + 1);
    const yy = dt.getFullYear(), mm = dt.getMonth() + 1, dd = dt.getDate();
    const slots = getDayDataAny(yy, mm, dd);
    const tRes = findTeamSlot(slots);
    if (tRes && !teamsEqual(tRes.slot, currentTeam)) {
      const members = findTeamMembers(slots);
      return { team: tRes.slot, members, date: new Date(yy, mm - 1, dd) };
    }
  }
  return null;
}

// ---------- Filtros ----------
// Lista de equipos únicos en el mes en curso
function getMonthTeams() {
  const seen = new Map();  // key "A|B" sorted -> {a, b}
  for (const day in state.data) {
    const slots = state.data[day] || [];
    for (const slot of slots) {
      const a = slot[0], b = slot[1];
      if (a && b && ROSTER.indexOf(a) >= 0 && ROSTER.indexOf(b) >= 0) {
        const pair = [a, b].sort();
        const key = pair.join('|');
        if (!seen.has(key)) seen.set(key, { a: pair[0], b: pair[1] });
      }
    }
  }
  return Array.from(seen.values()).sort((x, y) => x.a.localeCompare(y.a));
}

function dayMatchesFilters(day) {
  const slots = state.data[String(day)] || [];
  if (!state.filterPerson && !state.filterTeam) return true;
  if (slots.length === 0) return false;

  if (state.filterPerson) {
    const has = slots.some(s => s[0] === state.filterPerson || s[1] === state.filterPerson);
    if (!has) return false;
  }
  if (state.filterTeam) {
    const t = state.filterTeam;
    const has = slots.some(s =>
      (s[0] === t.a && s[1] === t.b) || (s[0] === t.b && s[1] === t.a)
    );
    if (!has) return false;
  }
  return true;
}

function filtersActive() {
  return !!(state.filterPerson || state.filterTeam);
}

// ---------- Render: VIEW MONTH ----------
// v88: marca los reemplazos dentro de un día (mes y semana).
// swap: en el mes (sólo lectura) el pill del original pasa a mostrar a quien lo
// reemplaza. En la semana los pills son selects editables: ahí sólo se marca.
function marcarReemplazos(cont, reps, slots, opts = {}) {
  const enDia = new Set((slots || []).flatMap(s => [s && s[0], s && s[1]]).filter(Boolean));
  reps.forEach(r => {
    if (!r || !r.original || !r.replacement) return;
    if (opts.swap) {
      cont.querySelectorAll('[data-name]').forEach(p => {
        if (p.dataset.name !== r.original || p.dataset.rep) return;
        p.dataset.rep = '1';
        p.textContent = '⇄ ' + abbrev(r.replacement);
        p.style.background = colorFor(r.replacement);
        p.style.color = textColorFor(r.replacement);
        p.classList.add('pill-rep');
        p.title = `${r.replacement} reemplaza a ${r.original}`;
      });
    } else {
      cont.querySelectorAll('select.pill-edit, [data-name]').forEach(p => {
        const n = p.tagName === 'SELECT' ? p.value : p.dataset.name;
        if (n === r.original) { p.classList.add('pill-rep'); p.title = `${r.replacement} reemplaza a ${r.original}`; }
      });
    }
    const strip = document.createElement('div');
    strip.className = 'rep-strip';
    const ap = !enDia.has(r.original);
    strip.innerHTML = `<b>⇄ ${escapeHtml(r.replacement)}</b><span> x ${escapeHtml(r.original)}${ap ? ' (apoyo)' : ''}</span>`;
    strip.title = `${r.replacement} reemplaza a ${r.original}${ap ? ' en el apoyo' : ''}`;
    cont.appendChild(strip);
  });
}

// v92: lista de meses (con datos, más el actual y el que viene) para tildar los publicados
function shareMonthsHtml() {
  const hoy = new Date();
  const set = new Set(storedMonths());
  for (let i = 0; i < 2; i++) { const d = new Date(hoy.getFullYear(), hoy.getMonth() + i, 1); set.add(monthKeyOf(d.getFullYear(), d.getMonth() + 1)); }
  const desde = monthKeyOf(hoy.getFullYear() - 1, hoy.getMonth() + 1);
  const lista = [...set].filter(mk => mk >= desde).sort().reverse();
  return lista.map(mk => {
    const [y, m] = mk.split('-').map(Number);
    return `<label class="share-month${isMonthPublished(mk) ? ' on' : ''}"><input type="checkbox" data-mk="${mk}"${isMonthPublished(mk) ? ' checked' : ''}> ${MES_NAMES[m - 1]} ${y}</label>`;
  }).join('');
}

// v92: barra "publicado / borrador" del mes que se está viendo
function renderPubBar() {
  const bar = document.getElementById('pub-bar');
  if (!bar) return;
  const mk = monthKeyOf(state.year, state.month);
  const nombre = `${MES_NAMES[state.month - 1]} ${state.year}`;
  const pub = isMonthPublished(mk);
  if (isViewerLink()) {
    bar.className = 'pub-bar' + (pub ? ' hidden' : ' draft');
    bar.innerHTML = pub ? '' : `🔒 <b>${escapeHtml(nombre)}</b> todavía no está publicado. Cuando esté listo aparece acá.`;
    return;
  }
  if (isViewer() || !localStorage.getItem(SHARE_ID_KEY)) { bar.className = 'pub-bar hidden'; bar.innerHTML = ''; return; }
  bar.className = 'pub-bar ' + (pub ? 'on' : 'draft');
  bar.innerHTML = pub
    ? `🌐 <span><b>${escapeHtml(nombre)}</b> se ve en el link compartido</span> <button type="button" data-pub="0">Pasar a borrador</button>`
    : `🔒 <span><b>${escapeHtml(nombre)}</b> es borrador: no se ve en el link compartido</span> <button type="button" data-pub="1">🌐 Publicar este mes</button>`;
  const b = bar.querySelector('button');
  b.onclick = () => {
    const on = b.dataset.pub === '1';
    if (on && !confirm(`¿Publicar ${nombre}?\n\nLo va a ver todo el que tenga el link compartido.`)) return;
    if (!on && !confirm(`¿Pasar ${nombre} a borrador?\n\nDeja de verse en el link compartido hasta que lo vuelvas a publicar.`)) return;
    setMonthPublished(mk, on);
    renderPubBar();
    showToast(on ? `🌐 ${nombre} publicado` : `🔒 ${nombre} pasó a borrador`);
  };
}

function renderMonthView() {
  renderPubBar();
  document.getElementById('title').textContent = `${MES_NAMES[state.month - 1]} ${state.year}`;
  const cal = document.getElementById('cal');
  cal.innerHTML = '';

  const firstDay = new Date(state.year, state.month - 1, 1);
  let weekday = firstDay.getDay();
  weekday = weekday === 0 ? 6 : weekday - 1;
  const daysInMonth = new Date(state.year, state.month, 0).getDate();

  for (let i = 0; i < weekday; i++) {
    const e = document.createElement('div');
    e.className = 'day empty';
    cal.appendChild(e);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const el = document.createElement('div');
    el.className = 'day';
    if (isWeekend(state.year, state.month, day)) el.classList.add('weekend');
    if (isToday(state.year, state.month, day)) el.classList.add('today');
    if (state.selectedDay === day) el.classList.add('selected');
    if (isFeriado(state.year, state.month, day)) el.classList.add('feriado');
    if (isFeriaJud(state.year, state.month, day)) el.classList.add('feria-jud');
    if (filtersActive()) {
      if (dayMatchesFilters(day)) el.classList.add('filter-match');
      else el.classList.add('filtered-out');
    }

    const numEl = document.createElement('div');
    numEl.className = 'day-num';
    numEl.textContent = day;
    el.appendChild(numEl);

    // Marca de feriado / feria judicial
    if (isFeriado(state.year, state.month, day)) {
      const fer = document.createElement('span');
      fer.className = 'feriado-mark';
      fer.textContent = 'F';
      fer.title = 'Feriado';
      el.appendChild(fer);
    } else if (isFeriaJud(state.year, state.month, day)) {
      const fer = document.createElement('span');
      fer.className = 'feriado-mark feria-jud';
      fer.textContent = 'FJ';
      fer.title = 'Feria judicial';
      el.appendChild(fer);
    }

    // Marca de cumpleaños
    const bdList = birthdaysOn(state.year, state.month, day);
    if (bdList.length > 0) {
      const bd = document.createElement('span');
      bd.className = 'bd-mark';
      bd.textContent = '🎂';
      bd.title = 'Cumpleaños: ' + bdList.join(', ');
      el.appendChild(bd);
    }

    // Marca de reemplazo
    const reps = getReplacementsForDay(state.year, state.month, day);
    if (reps.length > 0) {
      el.classList.add('has-rep');
      const r = document.createElement('span');
      r.className = 'rep-tag';
      r.textContent = '⇄ REEMPLAZO';
      r.title = reps.map(x => `${x.replacement} reemplaza a ${x.original}`).join('; ');
      el.appendChild(r);
    }

    const slots = state.data[String(day)] || [];
    const visibleSlots = slots.slice(0, 4);
    // En FERIA, los "extras" (personas en slots 2+) se renderizan APILADAS si
    // son hasta 3 personas: cada una ocupa una fila full-width con su nombre.
    // Eso queda más prolijo cuando hay 1, 2 o 3 personas en feria.
    // Si hay más de 3, caen al renderizado normal compacto.
    const isFeriaDayTile = isFeriaJud(state.year, state.month, day);
    let extraSlotIdxs = [];
    let extraNamesFlat = [];
    if (isFeriaDayTile && visibleSlots.length > 2) {
      for (let si = 2; si < visibleSlots.length; si++) {
        const sl = visibleSlots[si];
        if (!sl) continue;
        if (sl[0]) extraNamesFlat.push(sl[0]);
        if (sl[1]) extraNamesFlat.push(sl[1]);
        extraSlotIdxs.push(si);
      }
    }
    const stackExtras = isFeriaDayTile && extraNamesFlat.length > 0 && extraNamesFlat.length <= 3;

    visibleSlots.forEach((slot, slotIdx) => {
      // Si vamos a stackear los extras, saltamos los slots 2+ acá y los
      // dibujamos después como filas apiladas
      if (stackExtras && slotIdx >= 2) return;
      const row = document.createElement('div');
      row.className = 'slot';
      // Detectar si este slot es Gestión de materiales (solo ALVARO o MARTIN).
      // EXCEPCIÓN: en feria judicial NO se muestra como gestión de materiales —
      // ahí son "extras", aparecen como pill normal con su nombre.
      const names = [slot[0], slot[1]].filter(Boolean);
      const isFeriaDay = isFeriaDayTile;
      const isGestion = !isFeriaDay && names.length > 0 && names.every(n => GESTION_MATERIALES.includes(n));
      if (isGestion) {
        // Pill especial "GESTIÓN DE MATERIALES" con el color de la persona
        const personName = names[0];
        const pill = document.createElement('span');
        pill.className = 'pill pill-wide pill-gestion';
        pill.style.background = colorFor(personName);
        pill.style.color = textColorFor(personName);
        // En desktop muestra "GESTIÓN DE MATERIALES — ALVARO", en mobile abreviado
        pill.innerHTML = `<span class="pill-gestion-tag">📦 G. MAT.</span> <span class="pill-gestion-name">${personName}</span>`;
        pill.title = `Gestión de materiales — ${personName}`;
        row.appendChild(pill);
      } else {
        // Tiles del mes NO son editables: en mobile son muy chicos y
        // se termina seleccionando un agente sin querer al elegir el día.
        // Editar el día se hace tocando el tile → panel desplegable.
        const pills = renderSlotPills(slot, {
          editable: false,
          slotIdx,
          className: 'pill',
          abbrev: true,
        });
        pills.forEach(p => row.appendChild(p));
      }
      el.appendChild(row);
    });

    // Render apilado de extras (cada persona en su propia fila full-width)
    if (stackExtras) {
      extraNamesFlat.forEach(name => {
        const row = document.createElement('div');
        row.className = 'slot slot-extra-stacked';
        const pill = document.createElement('span');
        pill.className = 'pill pill-wide pill-extra-full';
        pill.style.background = colorFor(name);
        pill.style.color = textColorFor(name);
        pill.textContent = name;
        pill.title = name;
        row.appendChild(pill);
        el.appendChild(row);
      });
    }

    // v88: el reemplazo bien a la vista — el que entra en lugar del original
    // (borde rojo punteado y ⇄) y una franja "⇄ Martinez x Ibañez" abajo.
    if (reps.length > 0) marcarReemplazos(el, reps, slots, { swap: true });

    el.addEventListener('click', () => {
      // Si cambiamos a otro día, cerrar el panel "Gestionar día"
      if (state.selectedDay !== day) state._manageOpen = false;
      state.selectedDay = state.selectedDay === day ? null : day;
      renderMonthView();
      renderDetail();
      if (state.selectedDay !== null) {
        setTimeout(() => {
          document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 50);
      }
    });
    cal.appendChild(el);
  }
}

// ---------- Render: VIEW WEEK ----------
function getWeekDates(y, m, d) {
  // Returns array of 7 Date objects (Mon -> Sun) containing the date (y,m,d)
  const base = new Date(y, m - 1, d);
  let dow = base.getDay();
  dow = dow === 0 ? 6 : dow - 1; // Mon=0..Sun=6
  const monday = new Date(base);
  monday.setDate(base.getDate() - dow);
  const out = [];
  for (let i = 0; i < 7; i++) {
    const dd = new Date(monday);
    dd.setDate(monday.getDate() + i);
    out.push(dd);
  }
  return out;
}

function renderWeekView() {
  renderPubBar();
  const dates = getWeekDates(state.year, state.month, state.day);
  const first = dates[0], last = dates[6];
  const sameMonth = first.getMonth() === last.getMonth();
  let title;
  if (sameMonth) {
    title = `${MES_NAMES[first.getMonth()]} ${first.getFullYear()}`;
  } else if (first.getFullYear() === last.getFullYear()) {
    title = `${MES_NAMES[first.getMonth()].slice(0,3)} – ${MES_NAMES[last.getMonth()].slice(0,3)} ${first.getFullYear()}`;
  } else {
    title = `${MES_NAMES[first.getMonth()].slice(0,3)} ${first.getFullYear()} – ${MES_NAMES[last.getMonth()].slice(0,3)} ${last.getFullYear()}`;
  }
  document.getElementById('title').textContent = title;

  const grid = document.getElementById('week-grid');
  grid.innerHTML = '';

  dates.forEach(date => {
    const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
    const card = document.createElement('div');
    card.className = 'wk-day';
    const dow = date.getDay();
    if (dow === 0 || dow === 6) card.classList.add('weekend');
    if (isToday(y, m, d)) card.classList.add('today');
    if (state.day === d && state.month === m && state.year === y) card.classList.add('selected');
    if (isFeriado(y, m, d)) card.classList.add('feriado');
    if (isFeriaJud(y, m, d)) card.classList.add('feria-jud');
    // Aplicar filtros (solo en el mes actual)
    if (filtersActive() && y === state.year && m === state.month) {
      if (!dayMatchesFilters(d)) card.classList.add('filtered-out');
    }

    const head = document.createElement('div');
    head.className = 'wk-day-head';
    const name = document.createElement('span');
    name.className = 'wk-day-name';
    name.textContent = DAY_NAMES[dow];
    const num = document.createElement('span');
    num.className = 'wk-day-num';
    num.textContent = d;
    head.appendChild(name);
    head.appendChild(num);
    if (isFeriado(y, m, d)) {
      const fer = document.createElement('span');
      fer.className = 'wk-feriado-tag';
      fer.textContent = 'Feriado';
      head.appendChild(fer);
    } else if (isFeriaJud(y, m, d)) {
      const fer = document.createElement('span');
      fer.className = 'wk-feriado-tag feria-jud';
      fer.textContent = 'Feria Jud.';
      head.appendChild(fer);
    }
    card.appendChild(head);

    const slotsEl = document.createElement('div');
    slotsEl.className = 'wk-slots';
    const slots = getDayDataAny(y, m, d) || [];
    if (slots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'wk-day-empty';
      empty.textContent = 'Sin asignar';
      slotsEl.appendChild(empty);
    } else {
      const isCurrentMonth = (y === state.year && m === state.month);
      slots.forEach((slot, slotIdx) => {
        const row = document.createElement('div');
        row.className = 'wk-slot';
        // Detectar Gestión de materiales (ALVARO o MARTIN solos)
        // EXCEPCIÓN: en feria judicial NO aplica — son extras normales.
        const names = [slot[0], slot[1]].filter(Boolean);
        const isFeriaDay = isFeriaJud(y, m, d);
        const isGestion = !isFeriaDay && names.length > 0 && names.every(n => GESTION_MATERIALES.includes(n));
        if (isGestion) {
          const personName = names[0];
          const pill = document.createElement('span');
          pill.className = 'wk-pill pill-wide pill-gestion';
          pill.style.background = colorFor(personName);
          pill.style.color = textColorFor(personName);
          pill.innerHTML = `<span class="pill-gestion-tag">📦 G. MAT.</span> <span class="pill-gestion-name">${personName}</span>`;
          pill.title = `Gestión de materiales — ${personName}`;
          row.appendChild(pill);
        } else {
          const pills = renderSlotPills(slot, {
            editable: isCurrentMonth,
            slotIdx,
            className: 'wk-pill',
            abbrev: false,
            onChange: (sIdx, sideIdx, newName) => updateSlotName(d, sIdx, sideIdx, newName),
          });
          pills.forEach(p => row.appendChild(p));
        }
        slotsEl.appendChild(row);
      });
    }
    card.appendChild(slotsEl);
    const wkReps = getReplacementsForDay(y, m, d);
    if (wkReps.length > 0) {
      card.classList.add('has-rep');
      const t = document.createElement('span');
      t.className = 'rep-tag wk';
      t.textContent = '⇄ REEMPLAZO';
      head.appendChild(t);
      marcarReemplazos(slotsEl, wkReps, slots, { swap: false });
    }

    // Click en la tarjeta abre vista día (pero los selects no propagan)
    card.addEventListener('click', () => {
      // v77 fix: una semana puede cruzar dos meses (ej: lun 29/09 – dom 05/10).
      // Al abrir un día del OTRO mes hay que recargar data + feriados + feria +
      // reemplazos; antes sólo se cambiaba year/month y la vista día quedaba
      // mostrando los turnos y marcadores del mes anterior.
      const monthChanged = (y !== state.year || m !== state.month);
      state.year = y;
      state.month = m;
      state.day = d;
      if (monthChanged) reloadCurrentMonth();
      state.view = 'day';
      switchView('day');
    });
    grid.appendChild(card);
  });
}

// ---------- Render: VIEW DAY ----------
function renderDayView() {
  renderPubBar();
  const y = state.year, m = state.month, d = state.day;
  const date = new Date(y, m - 1, d);
  const dayName = DAY_NAMES[date.getDay()];
  document.getElementById('title').textContent = `${MES_NAMES[m-1]} ${y}`;

  const root = document.getElementById('day-view');
  root.innerHTML = '';

  const slots = getDayDataAny(y, m, d);

  // Main day card
  const card = document.createElement('div');
  card.className = 'dv-card';
  if (isToday(y, m, d)) card.classList.add('today');

  const header = document.createElement('div');
  header.className = 'dv-header';
  const dateBox = document.createElement('div');
  dateBox.innerHTML = `<p class="dv-date">${dayName} ${d}</p><p class="dv-subdate">${MES_NAMES[m-1]} ${y}</p>`;
  header.appendChild(dateBox);
  if (isToday(y, m, d)) {
    const badge = document.createElement('span');
    badge.className = 'dv-today-badge';
    badge.textContent = 'HOY';
    header.appendChild(badge);
  }
  if (isFeriado(y, m, d)) {
    const ferBadge = document.createElement('span');
    ferBadge.className = 'dv-feriado-badge';
    ferBadge.textContent = 'FERIADO';
    header.appendChild(ferBadge);
  } else if (isFeriaJud(y, m, d)) {
    const ferBadge = document.createElement('span');
    ferBadge.className = 'dv-feriado-badge feria-jud';
    ferBadge.textContent = 'FERIA JUDICIAL';
    header.appendChild(ferBadge);
  }
  card.appendChild(header);

  // Bloque "Equipo de intervención + Apoyo" (mismo helper que en panel del Mes)
  card.appendChild(buildDayInfoBlock(y, m, d));

  // Nota v62: las secciones "Gestión de materiales" y "Otros" se removieron
  // del Day view porque duplicaban lo que ya renderiza buildDayInfoBlock más
  // arriba (sección 📦 Gestión). Toda la edición se hace ahora desde ahí.

  // El panel "Gestionar día" se removió en v47 — sus secciones (Extras, Replicar, Marcadores)
  // están ahora integradas en el botón "Gestionar equipos" arriba del card y los botones
  // rápidos ☆/⚖.
  if (y !== state.year || m !== state.month) {
    // Si estamos viendo un día de otro mes, ofrecemos cambiar al mes para editar
    const note = document.createElement('button');
    note.className = 'dv-edit-btn';
    note.textContent = '✎ Editar este día (cambiar de mes)';
    note.addEventListener('click', () => {
      state.year = y; state.month = m;
      // v77 fix: antes sólo recargaba state.data, así que feriados / feria
      // judicial / reemplazos quedaban los del mes viejo y se pintaban marcas
      // en días equivocados.
      reloadCurrentMonth();
      state.selectedDay = d;
      state.view = 'month';
      switchView('month');
      setTimeout(() => {
        document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 50);
    });
    card.appendChild(note);
  }
  root.appendChild(card);
}

// ---------- Helper: bloque "Equipo de intervención + Apoyo" ----------
function buildDayInfoBlock(y, m, d, opts = {}) {
  // IMPORTANTE: slots siempre es un array (nunca null). Si el día no tiene datos
  // todavía, es [] vacío. Antes el fallback era null y crasheaba al hacer slots[1]
  // en la lógica de feria judicial. Ahora es coherente con el resto del código.
  const slots = opts.useStateData
    ? (state.data[String(d)] || [])
    : (getDayDataAny(y, m, d) || []);
  const teamRes = findTeamSlot(slots);
  const teamSlot = teamRes ? teamRes.slot : null;
  // Editable solo si los datos son del mes en curso
  const editable = !!opts.useStateData;
  // En modo viewer (rol "solo lectura"), forzamos editableUI = false para que NO
  // aparezcan los dropdowns, botones "+", botones × ni la barra de Gestionar equipos.
  const editableUI = editable && !isViewer();

  // Buscar 3er miembro si el equipo es de 3 personas (config tiene .c)
  // Los equipos de 3 se guardan como [[a, b], [c, null]] en slots[]
  const members = findTeamMembers(slots);
  let thirdMember = null;
  let thirdMemberConfigName = null;
  if (members && members.c) {
    thirdMemberConfigName = members.c;
    if (members.thirdSlotIdx !== null && slots && slots[members.thirdSlotIdx]) {
      const s = slots[members.thirdSlotIdx];
      const sideIdx = s[0] === members.c ? 0 : 1;
      thirdMember = { name: members.c, slotIdx: members.thirdSlotIdx, sideIdx };
    }
  }

  const block = document.createElement('div');
  block.className = 'di-block';

  // Barra superior con botones rápidos: Feriado / Feria judicial / Editar
  // Los toggles permiten marcar/quitar feriado o feria sin abrir Gestionar día
  if (editableUI) {
    const editBar = document.createElement('div');
    editBar.className = 'di-edit-bar';

    // Botón rápido FERIADO (☆ → ★)
    const isFer = isFeriado(y, m, d);
    const ferBtn = document.createElement('button');
    ferBtn.className = 'di-quick-btn' + (isFer ? ' active-feriado' : '');
    ferBtn.innerHTML = isFer ? '★' : '☆';
    ferBtn.title = isFer ? 'Quitar feriado' : 'Marcar como feriado';
    ferBtn.setAttribute('aria-label', ferBtn.title);
    ferBtn.addEventListener('click', () => {
      toggleFeriado(d);
      rerenderActiveView();
      if (state.view === 'month') renderDetail();
      else if (state.view === 'day') renderDayView();
    });
    editBar.appendChild(ferBtn);

    // Botón rápido FERIA JUDICIAL (⚖)
    const isFj = isFeriaJud(y, m, d);
    const fjBtn = document.createElement('button');
    fjBtn.className = 'di-quick-btn' + (isFj ? ' active-feriajud' : '');
    fjBtn.innerHTML = '⚖';
    fjBtn.title = isFj ? 'Quitar feria judicial' : 'Marcar como feria judicial';
    fjBtn.setAttribute('aria-label', fjBtn.title);
    fjBtn.addEventListener('click', () => {
      toggleFeriaJud(d);
      rerenderActiveView();
      if (state.view === 'month') renderDetail();
      else if (state.view === 'day') renderDayView();
    });
    editBar.appendChild(fjBtn);

    // Spacer para empujar Editar a la derecha
    const spacer = document.createElement('div');
    spacer.style.flex = '1';
    editBar.appendChild(spacer);

    // Botón Gestionar equipos (antes Editar) — al activarlo muestra dropdowns
    // editables + secciones Reemplazos y G.MAT debajo
    const editBtn = document.createElement('button');
    editBtn.className = 'di-edit-btn' + (state.editingDay ? ' active' : '');
    editBtn.innerHTML = state.editingDay ? '✓ Listo' : '✎ Gestionar equipos';
    editBtn.title = 'Habilitar/cerrar gestión de equipos, reemplazos y G.MAT';
    editBtn.addEventListener('click', () => {
      state.editingDay = !state.editingDay;
      if (state.view === 'month') renderDetail();
      else if (state.view === 'day') renderDayView();
      else rerenderActiveView();
    });
    editBar.appendChild(editBtn);
    block.appendChild(editBar);
  }

  // EQUIPO DE INTERVENCIÓN
  const sec1 = document.createElement('div');
  sec1.className = 'di-section';
  const lbl1 = document.createElement('div');
  lbl1.className = 'di-label';
  lbl1.textContent = 'Equipo de intervención';
  sec1.appendChild(lbl1);
  const team1 = document.createElement('div');
  team1.className = 'di-team';

  if (teamSlot) {
    [0, 1].forEach(sideIdx => {
      const n = teamSlot[sideIdx];

      if (editableUI) {
        // Pill editableUI = un <select> estilizado
        const sel = document.createElement('select');
        sel.className = 'di-team-pill di-team-pill-select';
        if (n) {
          sel.style.background = colorFor(n);
          sel.style.color = textColorFor(n);
        } else {
          sel.classList.add('empty');
        }
        // En feria también permitimos OTROS (Juan Diaz Loza, Juan Pablo Godoy, MARTIN, ALVARO)
        populateNamesDropdown(sel, n, isFeriaJud(y, m, d));
        sel.addEventListener('change', (e) => {
          const newName = e.target.value || null;
          snapshotDayBeforeEdit(d);
          if (!state.data[String(d)]) state.data[String(d)] = [[null, null]];
          const slotIdxLocal = teamRes ? teamRes.idx : 0;
          if (!state.data[String(d)][slotIdxLocal]) state.data[String(d)][slotIdxLocal] = [null, null];
          state.data[String(d)][slotIdxLocal][sideIdx] = newName;
          cleanupDay(d);
          saveMonthData(state.year, state.month, state.data);
          rerenderActiveView();
          if (state.view === 'month' && state.selectedDay !== null) renderDetail();
        });
        team1.appendChild(sel);
      } else {
        const pill = document.createElement('div');
        pill.className = 'di-team-pill';
        if (n) {
          pill.textContent = n;
          pill.style.background = colorFor(n);
          pill.style.color = textColorFor(n);
        } else {
          pill.classList.add('empty');
          pill.textContent = '—';
        }
        team1.appendChild(pill);
      }
    });

    // TERCER MIEMBRO (equipos de 3 personas) — SOLO si está realmente en los slots.
    // Antes mostrábamos también `thirdMemberConfigName` cuando el equipo es de 3 en
    // la config pero no estaba asignado al día — eso hacía que después de borrarlo
    // con la × siguiera apareciendo como pill vacía. Ahora si no está en slots,
    // no se muestra (el usuario puede re-agregarlo con el "+").
    if (thirdMember) {
      const thirdName = thirdMember.name;
      // En modo edición wrappeo la pill con un container para incluir el × de borrar
      const thirdWrap = document.createElement('div');
      thirdWrap.className = 'di-team-pill-third-wrap';

      const thirdPill = document.createElement(editableUI ? 'select' : 'div');
      thirdPill.className = 'di-team-pill di-team-pill-third';
      thirdPill.style.background = colorFor(thirdName);
      thirdPill.style.color = textColorFor(thirdName);
      if (editableUI) {
        thirdPill.classList.add('di-team-pill-select');
        populateNamesDropdown(thirdPill, thirdName, isFeriaJud(y, m, d));
        thirdPill.addEventListener('change', (e) => {
          const newName = e.target.value || null;
          snapshotDayBeforeEdit(d);
          if (!state.data[String(d)]) state.data[String(d)] = [];
          if (thirdMember && thirdMember.slotIdx !== null) {
            // Actualizar el slot existente
            if (newName === null) {
              // Borrar el slot del tercero
              state.data[String(d)].splice(thirdMember.slotIdx, 1);
            } else {
              state.data[String(d)][thirdMember.slotIdx][thirdMember.sideIdx] = newName;
            }
          } else if (newName) {
            // Agregar un slot nuevo con el tercero
            state.data[String(d)].push([newName, null]);
          }
          cleanupDay(d);
          saveMonthData(state.year, state.month, state.data);
          rerenderActiveView();
          if (state.view === 'month' && state.selectedDay !== null) renderDetail();
        });
      } else {
        thirdPill.textContent = thirdName;
      }
      thirdWrap.appendChild(thirdPill);

      // Botón × para borrar al 3er miembro (solo en modo edición y si está en slots)
      if (editableUI && state.editingDay && thirdMember && thirdMember.slotIdx !== null) {
        const delBtn = document.createElement('button');
        delBtn.className = 'di-pill-delete';
        delBtn.textContent = '×';
        delBtn.title = `Quitar a ${thirdName} del equipo de intervención`;
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!confirm(`¿Quitar a ${thirdName} del equipo de intervención?`)) return;
          snapshotDayBeforeEdit(d);
          state.data[String(d)].splice(thirdMember.slotIdx, 1);
          cleanupDay(d);
          saveMonthData(state.year, state.month, state.data);
          rerenderActiveView();
          if (state.view === 'month') renderDetail();
          else if (state.view === 'day') renderDayView();
          showToast(`✓ ${thirdName} quitado del equipo`);
        });
        thirdWrap.appendChild(delBtn);
      }

      team1.appendChild(thirdWrap);
    }
  } else {
    // No hay equipo asignado. Si estoy en modo edit, muestro 2 dropdowns vacíos
    // así el user puede elegir directamente desde ahí. Caso clave: enero/julio (feria)
    // sin datos generados — el user quiere poder cargar a mano sin pasar por "+".
    if (editableUI && state.editingDay) {
      [0, 1].forEach(sideIdx => {
        const sel = document.createElement('select');
        sel.className = 'di-team-pill di-select-pill empty';
        populateNamesDropdown(sel, null, isFeriaJud(y, m, d));
        sel.addEventListener('change', (e) => {
          const newName = e.target.value || null;
          if (!newName) return;
          snapshotDayBeforeEdit(d);
          if (!state.data[String(d)]) state.data[String(d)] = [];
          if (!state.data[String(d)][0]) state.data[String(d)][0] = [null, null];
          state.data[String(d)][0][sideIdx] = newName;
          saveMonthData(state.year, state.month, state.data);
          rerenderActiveView();
          if (state.view === 'month') renderDetail();
          else if (state.view === 'day') renderDayView();
        });
        team1.appendChild(sel);
      });
    } else {
      const ph = document.createElement('div');
      ph.className = 'di-team-pill empty';
      ph.style.flex = '1';
      ph.textContent = 'Sin equipo asignado';
      team1.appendChild(ph);
    }
  }
  // Botón "+" para agregar otra persona al equipo de intervención (modo edición)
  if (editableUI && state.editingDay) {
    const addBtn = document.createElement('button');
    addBtn.className = 'di-add-person';
    addBtn.title = 'Agregar otra persona al equipo de intervención';
    addBtn.textContent = '+';
    addBtn.addEventListener('click', () => {
      // Abrir un select inline para elegir la persona a agregar
      openAddPersonForm(d, 'intervention');
    });
    team1.appendChild(addBtn);
  }
  sec1.appendChild(team1);
  block.appendChild(sec1);

  // BLOQUE DE REEMPLAZOS — sólo si estamos en el mes actualmente cargado.
  // Los reemplazos que apuntan a alguien del equipo de INTERVENCIÓN se muestran
  // entre Intervención y Apoyo. Los que apuntan al APOYO se muestran después del
  // bloque de Apoyo (más abajo). Calculamos acá la categorización.
  let interventionPeople = new Set();
  let apoyoPeople = new Set();
  let interventionReps = [];
  let apoyoReps = [];
  if (y === state.year && m === state.month) {
    // Personas del slot de intervención
    if (teamSlot) {
      if (teamSlot[0]) interventionPeople.add(teamSlot[0]);
      if (teamSlot[1]) interventionPeople.add(teamSlot[1]);
    }
    // Si el equipo tiene un tercer miembro, también lo agregamos
    if (thirdMemberConfigName) interventionPeople.add(thirdMemberConfigName);
    // Personas del apoyo (calculadas antes de tiempo para clasificar)
    const apoyoPreview = findApoyo(y, m, d, teamSlot);
    if (apoyoPreview && apoyoPreview.team) {
      if (apoyoPreview.team[0]) apoyoPeople.add(apoyoPreview.team[0]);
      if (apoyoPreview.team[1]) apoyoPeople.add(apoyoPreview.team[1]);
      // 3er miembro del apoyo si lo tiene
      if (apoyoPreview.members && apoyoPreview.members.c) {
        apoyoPeople.add(apoyoPreview.members.c);
      }
    }

    const allReps = getReplacementsForDay(y, m, d);
    allReps.forEach((rep, idx) => {
      // idx es el índice global en el array original
      const item = { rep, idx };
      if (apoyoPeople.has(rep.original) && !interventionPeople.has(rep.original)) {
        apoyoReps.push(item);
      } else {
        interventionReps.push(item);
      }
    });
  }

  // Helper: crear sección de reemplazos con título y delete por item
  function makeRepsSection(repsItems, titleText) {
    const sec = document.createElement('div');
    sec.className = 'di-section di-section-replacements';
    const lblR = document.createElement('div');
    lblR.className = 'di-label';
    lblR.textContent = `${titleText} (${repsItems.length})`;
    sec.appendChild(lblR);
    repsItems.forEach(({ rep, idx }) => {
      const item = document.createElement('div');
      item.className = 'di-rep-item';
      item.innerHTML = `<b>${escapeHtml(rep.replacement)}</b> <span class="rep-arrow">↪</span> <small>reemplaza a ${escapeHtml(rep.original)}</small>`;
      if (!editableUI) { sec.appendChild(item); return; }   // v93: en sólo lectura (link) sin ✕
      const del = document.createElement('button');
      del.className = 'di-rep-delete';
      del.textContent = '×';
      del.title = 'Quitar reemplazo';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!confirm(`¿Quitar el reemplazo de ${rep.replacement} a ${rep.original}?`)) return;
        removeReplacement(d, idx);
        rerenderActiveView();
        renderDetail();
      });
      item.appendChild(del);
      sec.appendChild(item);
    });
    return sec;
  }

  // Reemplazos de intervención: entre el equipo de intervención y el de apoyo
  if (interventionReps.length > 0) {
    block.appendChild(makeRepsSection(interventionReps, 'Reemplazos del día'));
  }

  // EQUIPO DE APOYO (editableUI cuando edit mode está activo, igual que intervención)
  const sec2 = document.createElement('div');
  sec2.className = 'di-section';
  const lbl2 = document.createElement('div');
  lbl2.className = 'di-label';
  lbl2.textContent = 'Equipo de apoyo';
  sec2.appendChild(lbl2);

  const apoyo = (() => {
    // SI el día es feria judicial: el apoyo es el slot[1] del MISMO día
    // (no del día siguiente). Esa es la lógica especial de feria — 4 personas
    // en el mismo día divididas en 2 equipos.
    if (isFeriaJud(y, m, d)) {
      const sameDaySlot1 = slots[1];
      if (sameDaySlot1 && (sameDaySlot1[0] || sameDaySlot1[1])) {
        const fakeSlots = [sameDaySlot1];
        return {
          team: sameDaySlot1,
          members: { a: sameDaySlot1[0], b: sameDaySlot1[1], c: null, mainSlotIdx: 1, thirdSlotIdx: null },
          date: new Date(y, m - 1, d),
          isFeria: true
        };
      }
      // Feria pero sin slot[1] aún → mostrar vacío para que el "+" lo agregue
      return {
        team: [null, null],
        members: { a: null, b: null, c: null, mainSlotIdx: 1, thirdSlotIdx: null },
        date: new Date(y, m - 1, d),
        isFeria: true
      };
    }
    return findApoyo(y, m, d, teamSlot);
  })();
  const team2 = document.createElement('div');
  team2.className = 'di-team';
  if (apoyo) {
    // Buscar info del slot para poder editarlo
    const apY = apoyo.date.getFullYear();
    const apM = apoyo.date.getMonth() + 1;
    const apD = apoyo.date.getDate();
    const apSlots = getDayDataAny(apY, apM, apD);
    const apTeamRes = findTeamSlot(apSlots);
    // En feria, el apoyo es el slot[1] del MISMO día — forzar índice 1.
    // Si no fuera feria, busco el primer slot con equipo (puede ser distinto al 0
    // cuando hay reemplazos o slots vacíos antes).
    const apSlotIdx = apoyo.isFeria ? 1 : (apTeamRes ? apTeamRes.idx : 0);

    [apoyo.team[0], apoyo.team[1]].forEach((n, sideIdx) => {
      if (editableUI) {
        const sel = document.createElement('select');
        sel.className = 'di-team-pill di-select-pill';
        if (n) {
          sel.style.background = colorFor(n);
          sel.style.color = textColorFor(n);
        } else {
          sel.classList.add('empty');
        }
        // En FERIA, permitimos también OTROS en el apoyo (3 de los 4 OTROS pueden trabajar juntos)
        populateNamesDropdown(sel, n, !!apoyo.isFeria);
        sel.addEventListener('change', (e) => {
          const newName = e.target.value || null;
          // Editar el slot del día del equipo de apoyo (puede ser otro mes)
          const isCurMonth = (apY === state.year && apM === state.month);
          let data;
          if (isCurMonth) {
            snapshotDayBeforeEdit(apD);
            data = state.data;
          } else {
            data = loadMonthData(apY, apM);
          }
          if (!data[String(apD)]) data[String(apD)] = [[null, null]];
          if (!data[String(apD)][apSlotIdx]) data[String(apD)][apSlotIdx] = [null, null];
          data[String(apD)][apSlotIdx][sideIdx] = newName;
          // Limpieza inline básica (si los dos son null, sacar el slot)
          if (!data[String(apD)][apSlotIdx][0] && !data[String(apD)][apSlotIdx][1]) {
            data[String(apD)].splice(apSlotIdx, 1);
            if (data[String(apD)].length === 0) delete data[String(apD)];
          }
          if (isCurMonth) {
            state.data = data;
            saveMonthData(state.year, state.month, state.data);
          } else {
            saveMonthData(apY, apM, data);
          }
          rerenderActiveView();
          renderDetail();
        });
        team2.appendChild(sel);
      } else {
        const pill = document.createElement('div');
        pill.className = 'di-team-pill';
        if (n) {
          pill.textContent = n;
          pill.style.background = colorFor(n);
          pill.style.color = textColorFor(n);
        } else {
          pill.classList.add('empty');
          pill.textContent = '—';
        }
        team2.appendChild(pill);
      }
    });

    // 3er miembro del equipo de APOYO (si es de 3 personas y está en los slots del día).
    // Si fue borrado y no está más en slots, no se muestra (mismo fix que en intervención).
    if (apoyo.members && apoyo.members.c && apoyo.members.thirdSlotIdx !== null) {
      const thirdName = apoyo.members.c;
      const thirdSlotIdx = apoyo.members.thirdSlotIdx;
      const thirdWrap = document.createElement('div');
      thirdWrap.className = 'di-team-pill-third-wrap';
      if (editableUI) {
        const sel = document.createElement('select');
        sel.className = 'di-team-pill di-select-pill di-team-pill-third';
        sel.style.background = colorFor(thirdName);
        sel.style.color = textColorFor(thirdName);
        populateNamesDropdown(sel, thirdName, !!apoyo.isFeria);
        sel.addEventListener('change', (e) => {
          const newName = e.target.value || null;
          const isCurMonth = (apY === state.year && apM === state.month);
          let data;
          if (isCurMonth) {
            snapshotDayBeforeEdit(apD);
            data = state.data;
          } else {
            data = loadMonthData(apY, apM);
          }
          if (!data[String(apD)]) data[String(apD)] = [];
          if (thirdSlotIdx !== null && data[String(apD)][thirdSlotIdx]) {
            if (newName === null) {
              data[String(apD)].splice(thirdSlotIdx, 1);
            } else {
              // Reemplazar manteniendo la posición existente
              const s = data[String(apD)][thirdSlotIdx];
              const sIdx = (s[0] === thirdName) ? 0 : 1;
              data[String(apD)][thirdSlotIdx][sIdx] = newName;
            }
          } else if (newName) {
            data[String(apD)].push([newName, null]);
          }
          if (isCurMonth) {
            state.data = data;
            saveMonthData(state.year, state.month, state.data);
          } else {
            saveMonthData(apY, apM, data);
          }
          rerenderActiveView();
          renderDetail();
        });
        thirdWrap.appendChild(sel);

        // × para borrar al 3er miembro del apoyo (modo edición)
        if (state.editingDay && thirdSlotIdx !== null) {
          const delBtn = document.createElement('button');
          delBtn.className = 'di-pill-delete';
          delBtn.textContent = '×';
          delBtn.title = `Quitar a ${thirdName} del equipo de apoyo`;
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!confirm(`¿Quitar a ${thirdName} del equipo de apoyo?`)) return;
            const isCurMonth = (apY === state.year && apM === state.month);
            let data;
            if (isCurMonth) {
              snapshotDayBeforeEdit(apD);
              data = state.data;
            } else {
              data = loadMonthData(apY, apM);
            }
            if (data[String(apD)] && data[String(apD)][thirdSlotIdx]) {
              data[String(apD)].splice(thirdSlotIdx, 1);
            }
            if (isCurMonth) {
              state.data = data;
              saveMonthData(state.year, state.month, state.data);
            } else {
              saveMonthData(apY, apM, data);
            }
            rerenderActiveView();
            if (state.view === 'month') renderDetail();
            else if (state.view === 'day') renderDayView();
            showToast(`✓ ${thirdName} quitado del apoyo`);
          });
          thirdWrap.appendChild(delBtn);
        }
      } else {
        const pill = document.createElement('div');
        pill.className = 'di-team-pill di-team-pill-third';
        pill.textContent = thirdName;
        pill.style.background = colorFor(thirdName);
        pill.style.color = textColorFor(thirdName);
        thirdWrap.appendChild(pill);
      }
      team2.appendChild(thirdWrap);
    }

    sec2.appendChild(team2);
    // Nota "Entra el ..." solo si NO es feria (en feria el apoyo es el mismo día)
    if (!apoyo.isFeria) {
      const note = document.createElement('div');
      note.className = 'di-note';
      const ap = apoyo.date;
      const apDayName = DAY_NAMES[ap.getDay()];
      note.textContent = `Entra el ${apDayName} ${ap.getDate()} de ${MES_NAMES[ap.getMonth()].toLowerCase()}`;
      sec2.appendChild(note);
    }
  } else {
    const ph = document.createElement('div');
    ph.className = 'di-team-pill empty';
    ph.style.flex = '1';
    ph.textContent = 'No definido aún';
    team2.appendChild(ph);
    sec2.appendChild(team2);
  }
  // Botón "+" para agregar persona al equipo de Apoyo (modo edición, solo en mes actual)
  if (editableUI && state.editingDay && apoyo) {
    const addBtn = document.createElement('button');
    addBtn.className = 'di-add-person';
    addBtn.title = 'Agregar otra persona al equipo de apoyo';
    addBtn.textContent = '+';
    addBtn.addEventListener('click', () => {
      // Para el apoyo, el slot que editamos es el del día apoyo.date
      const apY = apoyo.date.getFullYear();
      const apM = apoyo.date.getMonth() + 1;
      const apD = apoyo.date.getDate();
      openAddPersonForm(d, 'apoyo', { y: apY, m: apM, d: apD });
    });
    team2.appendChild(addBtn);
  }
  block.appendChild(sec2);

  // Reemplazos del APOYO: van debajo del bloque de Apoyo
  if (apoyoReps.length > 0) {
    block.appendChild(makeRepsSection(apoyoReps, 'Reemplazos del apoyo'));
  }

  // ===== Sección "📦 GESTIÓN" — unificada (v62)
  // Lista las personas que están en el día más allá del equipo de
  // intervención y apoyo (incluye G.MAT en sáb/dom no-feria y extras en feria).
  // En MODO LECTURA: pills coloreadas, no editables.
  // En MODO EDICIÓN (Gestionar equipos activo): dropdowns editables con × para
  // quitar + botón "+ Agregar" para sumar más. Reemplaza a la sección "Extras"
  // separada que existía antes en feria. =====
  {
    const gestionItems = [];
    const usedSlots = new Set();
    if (members) {
      usedSlots.add(members.mainSlotIdx);
      if (members.thirdSlotIdx !== null) usedSlots.add(members.thirdSlotIdx);
    }
    if (apoyo && apoyo.isFeria) usedSlots.add(1);
    // Recolectar slots no usados con sus índices exactos (para edición)
    slots.forEach((s, i) => {
      if (usedSlots.has(i) || !s) return;
      [0, 1].forEach(sideIdx => {
        const name = s[sideIdx];
        if (name) gestionItems.push({ name, slotIdx: i, sideIdx });
      });
    });

    const isEditMode = editableUI && state.editingDay;
    // Mostramos la sección si hay personas asignadas, o si estamos en edit mode
    // (para que se vea el botón "+ Agregar" aunque esté vacío).
    if (gestionItems.length > 0 || isEditMode) {
      const gestSec = document.createElement('div');
      gestSec.className = 'di-section di-section-gestion';
      const gestLbl = document.createElement('div');
      gestLbl.className = 'di-label';
      gestLbl.textContent = '📦 Gestión';
      gestSec.appendChild(gestLbl);

      if (isEditMode) {
        // Modo edición: lista de dropdowns + ×, más botón "+ Agregar"
        const gestList = document.createElement('div');
        gestList.className = 'di-extras-edit-list';
        gestionItems.forEach(item => {
          const row = document.createElement('div');
          row.className = 'di-extra-edit-row';

          const sel = document.createElement('select');
          sel.className = 'di-team-pill di-select-pill';
          sel.style.background = colorFor(item.name);
          sel.style.color = textColorFor(item.name);
          sel.style.fontWeight = '600';
          // Dropdown completo (Equipos + Otros) para poder elegir cualquiera
          populateNamesDropdown(sel, item.name, true);
          sel.addEventListener('change', (e) => {
            const newName = e.target.value || null;
            snapshotDayBeforeEdit(d);
            if (!state.data[String(d)] || !state.data[String(d)][item.slotIdx]) return;
            if (newName === null) {
              state.data[String(d)][item.slotIdx][item.sideIdx] = null;
              const s = state.data[String(d)][item.slotIdx];
              if (!s[0] && !s[1]) state.data[String(d)].splice(item.slotIdx, 1);
            } else {
              state.data[String(d)][item.slotIdx][item.sideIdx] = newName;
            }
            cleanupDay(d);
            saveMonthData(state.year, state.month, state.data);
            rerenderActiveView();
            if (state.view === 'month') renderDetail();
            else if (state.view === 'day') renderDayView();
          });
          row.appendChild(sel);

          const del = document.createElement('button');
          del.className = 'di-pill-delete';
          del.textContent = '×';
          del.title = `Quitar a ${item.name} de Gestión`;
          del.addEventListener('click', () => {
            if (!confirm(`¿Quitar a ${item.name} de Gestión?`)) return;
            snapshotDayBeforeEdit(d);
            if (state.data[String(d)] && state.data[String(d)][item.slotIdx]) {
              state.data[String(d)][item.slotIdx][item.sideIdx] = null;
              const s = state.data[String(d)][item.slotIdx];
              if (!s[0] && !s[1]) state.data[String(d)].splice(item.slotIdx, 1);
            }
            cleanupDay(d);
            saveMonthData(state.year, state.month, state.data);
            rerenderActiveView();
            if (state.view === 'month') renderDetail();
            else if (state.view === 'day') renderDayView();
            showToast(`✓ ${item.name} quitado`);
          });
          row.appendChild(del);
          gestList.appendChild(row);
        });
        gestSec.appendChild(gestList);

        // Botón "+ Agregar" — usa la misma modal que ya existía para extras
        const addBtn = document.createElement('button');
        addBtn.className = 'manage-item';
        addBtn.innerHTML = '+ Agregar a Gestión';
        addBtn.addEventListener('click', () => openAddExtraForm(d));
        gestSec.appendChild(addBtn);
      } else {
        // Modo lectura: pills coloreadas como hasta v61
        const gestList = document.createElement('div');
        gestList.className = 'di-gestion-list';
        gestionItems.forEach(item => {
          const pill = document.createElement('div');
          pill.className = 'di-team-pill di-gestion-pill';
          pill.style.background = colorFor(item.name);
          pill.style.color = textColorFor(item.name);
          pill.textContent = item.name;
          gestList.appendChild(pill);
        });
        gestSec.appendChild(gestList);
      }
      block.appendChild(gestSec);
    }
  }

  // ===== Cuando el botón "Gestionar equipos" está activo (state.editingDay):
  //       mostramos abajo Reemplazos + Gestión de Materiales (este último solo
  //       en sábado/domingo no-feria, ya que ahí no aplica). =====
  if (editableUI && state.editingDay) {
    // Nota v62: la sección "Extras" separada (solo feria) se removió porque
    // ahora la sección 📦 Gestión de arriba ya muestra y permite editar todos
    // los slots adicionales (extras de feria + G.MAT en sáb/dom no-feria),
    // con su propio botón "+ Agregar a Gestión".

    // --- Sección REEMPLAZOS ---
    const repsSection = document.createElement('div');
    repsSection.className = 'di-edit-extra-section';
    const repsLabel = document.createElement('div');
    repsLabel.className = 'manage-section-label';
    const dayReps = getReplacementsForDay(y, m, d);
    repsLabel.textContent = `↪ Reemplazos${dayReps.length > 0 ? ` (${dayReps.length})` : ''}`;
    repsSection.appendChild(repsLabel);
    repsSection.appendChild(buildReplacementsBlock(d));
    block.appendChild(repsSection);

    // --- v84: COPIAR equipo a este día / REPLICAR este día (cualquier día) ---
    const repSection = document.createElement('div');
    repSection.className = 'di-edit-extra-section';
    const copyLabel = document.createElement('div');
    copyLabel.className = 'manage-section-label';
    copyLabel.textContent = '📋 Copiar';
    repSection.appendChild(copyLabel);
    const copyBtn = document.createElement('button');
    copyBtn.className = 'manage-item';
    copyBtn.innerHTML = '📥 Traer el equipo de otro día';
    copyBtn.title = 'Poner en este día el equipo completo de otra fecha, o un equipo de la lista';
    copyBtn.addEventListener('click', () => openCopyTeamForm(d));
    repSection.appendChild(copyBtn);
    const repBtn = document.createElement('button');
    repBtn.className = 'manage-item';
    repBtn.innerHTML = '📤 Replicar este día en un rango';
    repBtn.title = 'Copiar las personas asignadas hoy a varios días consecutivos';
    repBtn.addEventListener('click', () => openReplicateDayForm(d));
    repSection.appendChild(repBtn);
    block.appendChild(repSection);

    // --- Botón BORRAR DÍA (limpia equipos, reemplazos y marcadores del día) ---
    const delSection = document.createElement('div');
    delSection.className = 'di-edit-extra-section';
    const delBtn = document.createElement('button');
    delBtn.className = 'manage-item del-day-btn';
    delBtn.innerHTML = '🗑️ Borrar este día';
    delBtn.title = 'Borra equipos, reemplazos y marcadores de este día';
    delBtn.addEventListener('click', () => {
      const dayName = DAY_NAMES[new Date(y, m - 1, d).getDay()];
      if (!confirm(`¿Borrar TODO el contenido del ${dayName} ${d}?\n\nEsto incluye:\n• Equipos (intervención y apoyo)\n• Reemplazos del día\n• Marcadores (feriado / feria judicial)\n• G.MAT y extras`)) return;
      snapshotDayBeforeEdit(d);
      // Limpiar slots
      delete state.data[String(d)];
      // Limpiar reemplazos del día
      if (state._replacements && state._replacements[String(d)]) {
        delete state._replacements[String(d)];
        saveReplacements(state.year, state.month, state._replacements);
      }
      // Limpiar marcadores del día
      if (state._feriados && state._feriados[String(d)]) {
        delete state._feriados[String(d)];
        saveFeriados(state.year, state.month, state._feriados);
      }
      if (state._feriaJud && state._feriaJud[String(d)]) {
        delete state._feriaJud[String(d)];
        saveFeriaJud(state.year, state.month, state._feriaJud);
      }
      saveMonthData(state.year, state.month, state.data);
      state.editingDay = false;
      rerenderActiveView();
      renderDetail();
      showToast(`✓ Día ${d} borrado`);
    });
    delSection.appendChild(delBtn);
    block.appendChild(delSection);

    // --- Sección GESTIÓN DE MATERIALES (sábado/domingo no-feria) ---
    const dow = new Date(y, m - 1, d).getDay();
    const isWeekendDay = (dow === 0 || dow === 6);
    const isFeriaDay = isFeriaJud(y, m, d);
    if (isWeekendDay && !isFeriaDay) {
      const gmatSection = document.createElement('div');
      gmatSection.className = 'di-edit-extra-section';
      const gmatLabel = document.createElement('div');
      gmatLabel.className = 'manage-section-label';
      gmatLabel.textContent = '📦 Gestión de Materiales';
      gmatSection.appendChild(gmatLabel);

      const gmat = findGmatSlot(slots);
      const gmatPickerWrap = document.createElement('div');
      gmatPickerWrap.className = 'di-gmat-picker';

      const sel = document.createElement('select');
      sel.className = 'di-team-pill di-select-pill';
      // Opción vacía + ALVARO + MARTIN
      ['', ...GESTION_MATERIALES].forEach(name => {
        const o = document.createElement('option');
        o.value = name;
        o.textContent = name || '— sin asignar —';
        if (gmat && gmat.name === name) o.selected = true;
        sel.appendChild(o);
      });
      if (gmat) {
        sel.style.background = colorFor(gmat.name);
        sel.style.color = textColorFor(gmat.name);
        sel.style.fontWeight = '600';
      }
      sel.addEventListener('change', (e) => {
        const newName = e.target.value || null;
        snapshotDayBeforeEdit(d);
        if (!state.data[String(d)]) state.data[String(d)] = [];
        // Si ya había un G.MAT asignado, lo reemplazo o lo quito
        if (gmat) {
          if (!newName) {
            // Quitar el slot del G.MAT
            state.data[String(d)].splice(gmat.slotIdx, 1);
            if (state.data[String(d)].length === 0) delete state.data[String(d)];
          } else {
            // Reemplazar el nombre en el mismo slot/side
            state.data[String(d)][gmat.slotIdx][gmat.sideIdx] = newName;
          }
        } else if (newName) {
          // Agregar nuevo slot G.MAT
          state.data[String(d)].push([newName, null]);
        }
        saveMonthData(state.year, state.month, state.data);
        rerenderActiveView();
        if (state.view === 'month') renderDetail();
        else if (state.view === 'day') renderDayView();
        showToast(newName ? `📦 G.MAT: ${newName}` : 'G.MAT quitado');
      });
      gmatPickerWrap.appendChild(sel);
      gmatSection.appendChild(gmatPickerWrap);

      const hint = document.createElement('div');
      hint.className = 'di-gmat-hint';
      hint.textContent = 'Alterna Alvaro/Martín cada finde (asignado automáticamente al generar).';
      gmatSection.appendChild(hint);

      block.appendChild(gmatSection);
    }
  }

  return block;
}

// Estilo del select-pill: hereda el estilo de .di-team-pill pero como <select>

// ---------- Render: detalle (info + edición opcional) ----------
function renderDetail() {
  const det = document.getElementById('detail');
  const mainArea = document.querySelector('.main-area');
  if (state.selectedDay === null) {
    det.innerHTML = '';
    mainArea.classList.remove('has-detail');
    state.editingDay = false;
    return;
  }
  mainArea.classList.add('has-detail');
  const day = state.selectedDay;
  const date = new Date(state.year, state.month - 1, day);
  const dayName = DAY_NAMES[date.getDay()];
  const slots = state.data[String(day)] || [];

  const card = document.createElement('div');
  card.className = 'detail-card';

  // Cabecera con título + flechita para cerrar el panel
  const headerRow = document.createElement('div');
  headerRow.className = 'detail-header-row';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'detail-title-wrap';
  const title = document.createElement('h3');
  title.textContent = `${dayName} ${day}`;
  titleWrap.appendChild(title);
  const sub = document.createElement('p');
  sub.className = 'date-sub';
  sub.textContent = `${MES_NAMES[state.month - 1]} ${state.year}`;
  titleWrap.appendChild(sub);
  headerRow.appendChild(titleWrap);

  // Flechita ⌃ para cerrar el panel del día
  const closeBtn = document.createElement('button');
  closeBtn.className = 'detail-close-btn';
  closeBtn.innerHTML = '⌃';
  closeBtn.title = 'Cerrar panel del día';
  closeBtn.setAttribute('aria-label', 'Cerrar panel del día');
  closeBtn.addEventListener('click', () => {
    state.selectedDay = null;
    state.editingDay = false;
    state._manageOpen = false;
    renderMonthView();
    renderDetail();
  });
  headerRow.appendChild(closeBtn);

  card.appendChild(headerRow);

  // Bloque "Equipo de intervención + Apoyo" (sólo lectura)
  card.appendChild(buildDayInfoBlock(state.year, state.month, day, { useStateData: true }));

  // Panel "Gestionar día" removido en v47 — sus secciones (Extras + Replicar + Marcadores)
  // están integradas en buildDayInfoBlock (botones rápidos ☆/⚖ y modo "Gestionar equipos").

  // Botón Deshacer (solo visible en modo edición y si hay historia)
  if (state.editingDay && hasHistory(state.year, state.month, day)) {
    const undoBtn = document.createElement('button');
    undoBtn.className = 'undo-btn';
    undoBtn.innerHTML = '↶ Deshacer último cambio';
    undoBtn.addEventListener('click', () => undoDay(day));
    card.appendChild(undoBtn);
  }

  det.innerHTML = '';
  det.appendChild(card);
}

// ---------- Deshacer ----------
function undoDay(day) {
  const prev = popHistory(state.year, state.month, day);
  if (prev === null) {
    showToast('No hay cambios para deshacer');
    return;
  }
  if (!prev || prev.length === 0) {
    delete state.data[String(day)];
  } else {
    state.data[String(day)] = prev;
  }
  saveMonthData(state.year, state.month, state.data);
  rerenderActiveView();
  if (state.selectedDay !== null) renderDetail();
  showToast('Cambio deshecho');
}

function createNameSelect(currentValue, onChange) {
  const sel = document.createElement('select');
  const empty = document.createElement('option');
  empty.value = ''; empty.textContent = '—';
  sel.appendChild(empty);

  const groups = [
    { label: 'Equipo', items: ROSTER },
    { label: 'Otros', items: OTROS },
  ];
  groups.forEach(g => {
    const og = document.createElement('optgroup');
    og.label = g.label;
    g.items.forEach(n => {
      const o = document.createElement('option');
      o.value = n; o.textContent = n;
      if (n === currentValue) o.selected = true;
      og.appendChild(o);
    });
    sel.appendChild(og);
  });
  sel.addEventListener('change', (e) => onChange(e.target.value));
  return sel;
}

function cleanupDay(day) {
  const k = String(day);
  if (!state.data[k]) return;
  const hasContent = state.data[k].some(s => s[0] || s[1]);
  if (!hasContent) delete state.data[k];
}

// ---------- View switching ----------
function switchView(view) {
  state.view = view;
  document.querySelectorAll('.vt').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  ['month', 'week', 'day'].forEach(v => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== view);
  });
  // Hide edit panel when not in month view
  if (view !== 'month') {
    state.selectedDay = null;
    renderDetail();
  }
  rerenderActiveView();
}

function rerenderActiveView() {
  if (state.view === 'month') renderMonthView();
  else if (state.view === 'week') renderWeekView();
  else renderDayView();
}

// ---------- Navegación ----------
function navPrev() {
  if (state.view === 'month') {
    state.month--;
    if (state.month < 1) { state.month = 12; state.year--; }
    state.selectedDay = null;
    reloadCurrentMonth();
    renderMonthView(); renderDetail(); renderFilters();
  } else if (state.view === 'week') {
    const dt = new Date(state.year, state.month - 1, state.day);
    dt.setDate(dt.getDate() - 7);
    state.year = dt.getFullYear(); state.month = dt.getMonth() + 1; state.day = dt.getDate();
    reloadCurrentMonth();
    renderWeekView(); renderFilters();
  } else {
    const dt = new Date(state.year, state.month - 1, state.day);
    dt.setDate(dt.getDate() - 1);
    state.year = dt.getFullYear(); state.month = dt.getMonth() + 1; state.day = dt.getDate();
    reloadCurrentMonth();
    renderDayView(); renderFilters();
  }
}
function navNext() {
  if (state.view === 'month') {
    state.month++;
    if (state.month > 12) { state.month = 1; state.year++; }
    state.selectedDay = null;
    reloadCurrentMonth();
    renderMonthView(); renderDetail(); renderFilters();
  } else if (state.view === 'week') {
    const dt = new Date(state.year, state.month - 1, state.day);
    dt.setDate(dt.getDate() + 7);
    state.year = dt.getFullYear(); state.month = dt.getMonth() + 1; state.day = dt.getDate();
    reloadCurrentMonth();
    renderWeekView(); renderFilters();
  } else {
    const dt = new Date(state.year, state.month - 1, state.day);
    dt.setDate(dt.getDate() + 1);
    state.year = dt.getFullYear(); state.month = dt.getMonth() + 1; state.day = dt.getDate();
    reloadCurrentMonth();
    renderDayView(); renderFilters();
  }
}
function goToday() {
  const now = new Date();  // siempre actual, no cacheado al inicio
  const wasToday = (state.year === now.getFullYear() &&
                    state.month === now.getMonth() + 1 &&
                    state.day === now.getDate());

  state.year = now.getFullYear();
  state.month = now.getMonth() + 1;
  state.day = now.getDate();
  state.selectedDay = state.view === 'month' ? state.day : null;
  state._manageOpen = false;  // cerrar panel "Gestionar día" si estaba abierto
  reloadCurrentMonth();
  rerenderActiveView();
  if (state.view === 'month') renderDetail();
  renderFilters();
  document.getElementById('picker').classList.add('hidden');

  // Scroll al detalle si estamos en vista Mes (para ver de un toque quién está hoy)
  if (state.view === 'month') {
    setTimeout(() => {
      const det = document.getElementById('detail');
      if (det) det.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  }
  showToast(wasToday ? '📅 Ya estás en hoy' : '📅 Hoy: ' + DAY_NAMES[now.getDay()] + ' ' + now.getDate());
}
function jumpTo(y, m) {
  state.year = y; state.month = m;
  state.day = Math.min(state.day, new Date(y, m, 0).getDate());
  state.selectedDay = null;
  reloadCurrentMonth();
  rerenderActiveView();
  if (state.view === 'month') renderDetail();
  renderFilters();
}

// ---------- Picker ----------
function renderPicker() {
  const monthSel = document.getElementById('month-select');
  monthSel.innerHTML = '';
  MES_NAMES.forEach((name, i) => {
    const o = document.createElement('option');
    o.value = String(i + 1); o.textContent = name;
    if ((i + 1) === state.month) o.selected = true;
    monthSel.appendChild(o);
  });
  monthSel.onchange = (e) => jumpTo(state.year, parseInt(e.target.value));

  const yearSel = document.getElementById('year-select');
  yearSel.innerHTML = '';
  const ty = today.getFullYear();
  for (let y = ty - 5; y <= ty + 5; y++) {
    const o = document.createElement('option');
    o.value = String(y); o.textContent = y;
    if (y === state.year) o.selected = true;
    yearSel.appendChild(o);
  }
  yearSel.onchange = (e) => jumpTo(parseInt(e.target.value), state.month);
}

// ---------- Filtros (UI) ----------
function renderFilters() {
  const pSel = document.getElementById('filter-person');
  const tSel = document.getElementById('filter-team');
  const clearBtn = document.getElementById('clear-filters');

  // Persona
  pSel.innerHTML = '';
  const optAllP = document.createElement('option');
  optAllP.value = ''; optAllP.textContent = 'Todas las personas';
  pSel.appendChild(optAllP);

  const ogE = document.createElement('optgroup'); ogE.label = 'Equipo';
  ROSTER.forEach(n => {
    const o = document.createElement('option');
    o.value = n; o.textContent = n;
    if (n === state.filterPerson) o.selected = true;
    ogE.appendChild(o);
  });
  pSel.appendChild(ogE);

  const ogO = document.createElement('optgroup'); ogO.label = 'Otros';
  OTROS.forEach(n => {
    const o = document.createElement('option');
    o.value = n; o.textContent = n;
    if (n === state.filterPerson) o.selected = true;
    ogO.appendChild(o);
  });
  pSel.appendChild(ogO);

  pSel.classList.toggle('active', !!state.filterPerson);

  // Equipo (basado en el mes en curso)
  tSel.innerHTML = '';
  const optAllT = document.createElement('option');
  optAllT.value = ''; optAllT.textContent = 'Todos los equipos del mes';
  tSel.appendChild(optAllT);

  const teams = getMonthTeams();
  teams.forEach(t => {
    const o = document.createElement('option');
    o.value = `${t.a}|${t.b}`;
    o.textContent = `${t.a} + ${t.b}`;
    if (state.filterTeam && state.filterTeam.a === t.a && state.filterTeam.b === t.b) {
      o.selected = true;
    }
    tSel.appendChild(o);
  });

  tSel.classList.toggle('active', !!state.filterTeam);
  clearBtn.classList.toggle('hidden', !filtersActive());
}

function applyPersonFilter(name) {
  state.filterPerson = name || null;
  renderFilters();
  rerenderActiveView();
  if (state.view === 'month') renderDetail();
}
function applyTeamFilter(key) {
  if (!key) {
    state.filterTeam = null;
  } else {
    const [a, b] = key.split('|');
    state.filterTeam = { a, b };
  }
  renderFilters();
  rerenderActiveView();
  if (state.view === 'month') renderDetail();
}
function clearAllFilters() {
  state.filterPerson = null;
  state.filterTeam = null;
  renderFilters();
  rerenderActiveView();
  if (state.view === 'month') renderDetail();
}

// ---------- Menú & toast ----------
function showToast(msg) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2000);
}

function exportData() {
  const all = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(STORAGE_PREFIX) && key !== STORAGE_VERSION_KEY) {
      const mk = key.slice(STORAGE_PREFIX.length);
      try { all[mk] = JSON.parse(localStorage.getItem(key)); } catch {}
    }
  }
  const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `turnos-backup-${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Datos exportados');
}

// v68: Exportar mes a imagen (PNG) o PDF para compartir por WhatsApp.
// Renderiza el mes en un canvas grande con los equipos de intervención bien
// visibles. Usa Canvas API pura (sin libs externas) para mantenerlo liviano.
function openExportImage() {
  const modal = document.getElementById('export-image-modal');
  modal.classList.remove('hidden');
  // v77: el toggle ahora es "modo compacto" y arranca SIEMPRE apagado. Antes era
  // "mostrar todos los turnos" y arrancaba apagado en meses regulares, lo que
  // hacía que el export perdiera la gestión de materiales y los terceros
  // integrantes que sí aparecían en el calendario de Excel.
  const toggle = document.getElementById('export-image-compact');
  toggle.checked = false;
  toggle.onchange = renderExportImage;
  renderExportImage();
  document.getElementById('export-image-modal-close').onclick = () => modal.classList.add('hidden');
  document.querySelector('#export-image-modal .modal-backdrop').onclick = () => modal.classList.add('hidden');
  document.getElementById('export-image-png').onclick = downloadExportImage;
  document.getElementById('export-image-pdf').onclick = printExportImage;
}

function renderExportImage() {
  const preview = document.getElementById('export-image-preview');
  preview.innerHTML = '';
  const compact = document.getElementById('export-image-compact').checked;
  const canvas = buildExportCanvas(state.year, state.month, state.data, { compact });
  canvas.style.maxWidth = '100%';
  canvas.style.height = 'auto';
  canvas.style.borderRadius = '12px';
  canvas.style.boxShadow = '0 4px 16px rgba(0,0,0,0.12)';
  canvas.id = 'export-image-canvas';
  preview.appendChild(canvas);
}

// ---------- Export: construcción del póster del mes ----------
// v77: rediseño del export para que se parezca a la vista de la app (y al
// calendario de Excel que se venía compartiendo por WhatsApp):
//   · los dos integrantes del equipo van UNO AL LADO DEL OTRO dentro de una
//     misma cápsula partida al medio. Si comparten color se lee como un solo
//     bloque (igual que el Excel); si no, cada mitad lleva su color (igual que
//     la app).
//   · la gestión de materiales (ALVARO / MARTIN) SIEMPRE se dibuja, como la
//     franja gris "diligenciado de oficios" del Excel. Antes quedaba oculta en
//     los meses regulares y el export perdía información.
//   · header con banda de color, feriados / feria / cumpleaños marcados, y
//     alto de celda que se estira para que la imagen no salga apachurrada.

const EXP = {
  brand: '#1f3a68',
  ink: '#1c1c1e',
  muted: '#6c6c70',
  line: '#c9cfda',        // líneas de la grilla
  lineSoft: '#e4e8ef',
  headBg: '#eef1f6',      // banda de días hábiles
  headBgWeekend: '#fdeaea',
  weekendInk: '#b91c1c',
  weekendCell: '#fdf7f7',
  feriadoCell: '#fff8e6',
  feriadoInk: '#a16207',
  gmatBg: '#dfe3ea',
  gmatInk: '#3f4654',
  outMonth: '#f6f7f9',    // celdas de relleno antes/después del mes
};

// Ajusta el tamaño de fuente hasta que el texto entre en maxW.
function expFitFont(ctx, text, maxW, size, weight = 'bold') {
  let s = size;
  while (s > 9) {
    ctx.font = `${weight} ${s}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    if (ctx.measureText(text).width <= maxW) break;
    s -= 1;
  }
  return s;
}

// Modelo de filas de un día. Cada fila es lo que se dibuja como una cápsula:
//   { type: 'pair',   a, b }  → equipo de 2 (cápsula partida)
//   { type: 'single', name }  → una sola persona (3er integrante, extra)
//   { type: 'gmat',   name }  → gestión de materiales (franja baja y gris)
// En feria judicial ALVARO/MARTIN NO son gestión: son extras y van como pill
// normal, igual que en la vista de la app.
function expRowsForDay(y, m, d, data, opts = {}) {
  const slots = data[String(d)] || [];
  const isFeriaDay = isFeriaJud(y, m, d);
  const rows = [];
  slots.forEach(slot => {
    if (!slot) return;
    const names = [slot[0], slot[1]].filter(n => n && n !== 'FERIADO');
    if (names.length === 0) return;
    const isGmat = !isFeriaDay && names.every(n => GESTION_MATERIALES.includes(n));
    if (isGmat) { rows.push({ type: 'gmat', name: names[0] }); return; }
    rows.push(names.length >= 2
      ? { type: 'pair', a: names[0], b: names[1] }
      : { type: 'single', name: names[0] });
  });
  // Modo compacto: sólo el equipo principal (primera fila que no sea gestión).
  // La gestión se mantiene siempre porque es la franja que en el Excel nunca
  // faltaba.
  if (opts.compact) {
    const main = rows.find(r => r.type !== 'gmat');
    return [main, ...rows.filter(r => r.type === 'gmat')].filter(Boolean);
  }
  return rows;
}

function buildExportCanvas(y, m, data, opts = {}) {
  const compact = !!opts.compact;
  const monthName = MES_NAMES[m - 1];
  const dim = new Date(y, m, 0).getDate();
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const cellsTotal = firstDow + dim;
  const numRows = Math.ceil(cellsTotal / 7);

  // --- Métricas ---
  const cellW = 244;
  const padX = 22;
  const rowH = 46;          // cápsula de equipo
  const gmatH = 32;         // franja de gestión de materiales
  const rowGap = 6;
  const dayLabelH = 34;
  const cellPadV = 8;
  const cellPadX = 8;
  const headerH = 104;
  const dayHeaderH = 44;
  const footerH = 36;

  const W = padX * 2 + cellW * 7;

  // Alto de contenido de cada día → el máximo del mes define el alto de celda,
  // así la grilla queda pareja.
  const rowsByDay = {};
  let maxContentH = rowH;
  for (let d = 1; d <= dim; d++) {
    const rows = expRowsForDay(y, m, d, data, { compact });
    rowsByDay[d] = rows;
    if (!rows.length) continue;
    const h = rows.reduce((acc, r, i) => acc + (r.type === 'gmat' ? gmatH : rowH) + (i ? rowGap : 0), 0);
    if (h > maxContentH) maxContentH = h;
  }

  let cellH = dayLabelH + cellPadV * 2 + maxContentH;
  // Si el póster queda demasiado panorámico (típico en meses de 1 sola fila por
  // día) estiramos las celdas hasta un ratio cómodo para leer en el celular.
  const fixedH = headerH + dayHeaderH + footerH;
  const minH = W / 1.9;
  if (fixedH + cellH * numRows < minH) {
    cellH = Math.ceil((minH - fixedH) / numRows);
  }
  const H = fixedH + cellH * numRows;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // === Header: banda de color con título ===
  ctx.fillStyle = EXP.brand;
  ctx.fillRect(0, 0, W, headerH);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '600 17px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText('TURNOS DE INTERVENCIONES', W / 2, 34);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 44px system-ui, -apple-system, "Segoe UI", sans-serif';
  const isFeriaMonth = (m === 1 || m === 7);
  ctx.fillText(`${monthName.toUpperCase()} ${y}${isFeriaMonth ? '  ·  FERIA JUDICIAL' : ''}`, W / 2, 71);

  // === Banda de días de la semana ===
  const dayNames = ['LUNES', 'MARTES', 'MIÉRCOLES', 'JUEVES', 'VIERNES', 'SÁBADO', 'DOMINGO'];
  const dayHeaderY = headerH;
  for (let c = 0; c < 7; c++) {
    const isWknd = c >= 5;
    const x = padX + c * cellW;
    ctx.fillStyle = isWknd ? EXP.headBgWeekend : EXP.headBg;
    ctx.fillRect(x, dayHeaderY, cellW, dayHeaderH);
    ctx.fillStyle = isWknd ? EXP.weekendInk : EXP.brand;
    ctx.font = 'bold 18px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(dayNames[c], x + cellW / 2, dayHeaderY + dayHeaderH / 2 + 1);
  }

  // === Celdas ===
  const gridY = dayHeaderY + dayHeaderH;
  for (let i = 0; i < numRows * 7; i++) {
    const row = Math.floor(i / 7);
    const col = i % 7;
    const x = padX + col * cellW;
    const yPos = gridY + row * cellH;

    // Celdas de relleno (antes del 1 y después del último día) en gris tenue,
    // así se lee claro dónde empieza y termina el mes.
    if (i < firstDow || i >= cellsTotal) {
      ctx.fillStyle = EXP.outMonth;
      ctx.fillRect(x, yPos, cellW, cellH);
      continue;
    }
    const d = i - firstDow + 1;
    const dow = new Date(y, m - 1, d).getDay();
    const isWknd = dow === 0 || dow === 6;
    const isFer = isFeriado(y, m, d);
    const isFj = isFeriaJud(y, m, d);

    ctx.fillStyle = isFer ? EXP.feriadoCell : (isWknd ? EXP.weekendCell : '#ffffff');
    ctx.fillRect(x, yPos, cellW, cellH);

    // Número del día
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isFer ? EXP.feriadoInk : (isWknd ? EXP.weekendInk : EXP.ink);
    ctx.font = 'bold 25px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(String(d), x + cellPadX + 3, yPos + dayLabelH / 2 + 2);

    // Marcas a la derecha del número: feriado / feria / cumpleaños
    const marks = [];
    if (isFer) marks.push({ t: 'FERIADO', bg: '#fde68a', fg: '#92400e' });
    else if (isFj) marks.push({ t: 'FERIA', bg: '#dbeafe', fg: '#1e40af' });
    if (birthdaysOn(y, m, d).length) marks.push({ t: 'CUMPLE', bg: '#fce7f3', fg: '#9d174d' });
    let mx = x + cellW - cellPadX;
    marks.forEach(mk => {
      ctx.font = 'bold 12px system-ui, -apple-system, "Segoe UI", sans-serif';
      const tw = ctx.measureText(mk.t).width;
      const bw = tw + 14;
      ctx.fillStyle = mk.bg;
      roundedRect(ctx, mx - bw, yPos + 8, bw, 19, 9, true);
      ctx.fillStyle = mk.fg;
      ctx.textAlign = 'center';
      ctx.fillText(mk.t, mx - bw / 2, yPos + 18);
      mx -= bw + 5;
    });

    // Filas del día, centradas verticalmente en el espacio disponible
    const rows = rowsByDay[d] || [];
    if (rows.length) {
      const contentH = rows.reduce((acc, r, idx) => acc + (r.type === 'gmat' ? gmatH : rowH) + (idx ? rowGap : 0), 0);
      const areaTop = yPos + dayLabelH;
      const areaH = cellH - dayLabelH;
      let ty = areaTop + Math.max(cellPadV, (areaH - contentH) / 2);
      const innerX = x + cellPadX;
      const innerW = cellW - cellPadX * 2;
      rows.forEach(r => {
        if (r.type === 'gmat') {
          drawGmatBar(ctx, innerX, ty, innerW, gmatH, r.name);
          ty += gmatH + rowGap;
        } else if (r.type === 'pair') {
          drawPairCapsule(ctx, innerX, ty, innerW, rowH, r.a, r.b);
          ty += rowH + rowGap;
        } else {
          drawPairCapsule(ctx, innerX, ty, innerW, rowH, r.name, null);
          ty += rowH + rowGap;
        }
      });
    }
  }

  // === Grilla por encima de los rellenos ===
  ctx.strokeStyle = EXP.line;
  ctx.lineWidth = 1.5;
  for (let r = 0; r <= numRows; r++) {
    const yy = Math.round(gridY + r * cellH) + 0.5;
    ctx.beginPath(); ctx.moveTo(padX, yy); ctx.lineTo(W - padX, yy); ctx.stroke();
  }
  for (let c = 0; c <= 7; c++) {
    const xx = Math.round(padX + c * cellW) + 0.5;
    ctx.beginPath(); ctx.moveTo(xx, dayHeaderY); ctx.lineTo(xx, gridY + numRows * cellH); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(padX, dayHeaderY + 0.5); ctx.lineTo(W - padX, dayHeaderY + 0.5); ctx.stroke();

  // === Footer ===
  ctx.textBaseline = 'middle';
  ctx.font = '14px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillStyle = EXP.muted;
  ctx.textAlign = 'left';
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  ctx.fillText(`Actualizado ${dd}/${mm}/${now.getFullYear()}`, padX, H - footerH / 2);
  ctx.textAlign = 'right';
  ctx.fillText(`Turnos de Intervenciones · v${APP_VERSION}`, W - padX, H - footerH / 2);

  return canvas;
}

// Cápsula con los dos integrantes UNO AL LADO DEL OTRO. Cada mitad va con el
// color de su persona; si comparten color se ve como un bloque único (igual que
// el calendario de Excel). Con b=null ocupa todo el ancho con un solo nombre.
function drawPairCapsule(ctx, x, y, w, h, a, b) {
  if (!a && !b) return;
  const r = 11;
  if (!b) {
    ctx.fillStyle = colorFor(a);
    roundedRect(ctx, x, y, w, h, r, true);
    const size = expFitFont(ctx, a, w - 20, 19);
    ctx.fillStyle = textColorFor(a);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillText(a, x + w / 2, y + h / 2 + 1);
    return;
  }

  const half = w / 2;
  ctx.save();
  roundedRect(ctx, x, y, w, h, r, false);
  ctx.clip();
  ctx.fillStyle = colorFor(a);
  ctx.fillRect(x, y, half, h);
  ctx.fillStyle = colorFor(b);
  ctx.fillRect(x + half, y, w - half, h);
  ctx.restore();

  // Separador central: sutil, para que se lean como dos nombres incluso cuando
  // el equipo comparte color.
  ctx.strokeStyle = textColorFor(a) === '#FFFFFF' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.14)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + half, y + 7);
  ctx.lineTo(x + half, y + h - 7);
  ctx.stroke();

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const maxW = half - 14;
  const size = Math.min(expFitFont(ctx, a, maxW, 19), expFitFont(ctx, b, maxW, 19));
  ctx.font = `bold ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillStyle = textColorFor(a);
  ctx.fillText(a, x + half / 2, y + h / 2 + 1);
  ctx.fillStyle = textColorFor(b);
  ctx.fillText(b, x + half + half / 2, y + h / 2 + 1);
}

// Franja de gestión de materiales: gris y más baja que una cápsula de equipo,
// equivalente a la banda "DILIGENCIADO DE OFICIOS" del calendario de Excel.
// El rótulo va en gris tenue y el nombre en negrita para que se lea de un saque.
// (ALVARO y MARTIN comparten color, así que un indicador de color no aportaría.)
function drawGmatBar(ctx, x, y, w, h, name) {
  ctx.fillStyle = EXP.gmatBg;
  roundedRect(ctx, x, y, w, h, 8, true);
  ctx.textBaseline = 'middle';
  const cy = y + h / 2 + 1;

  const tagFont = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
  const tag = 'G. MAT.';
  ctx.font = tagFont;
  const tagW = ctx.measureText(tag).width;

  const nameSize = expFitFont(ctx, name, w - tagW - 26, 15);
  const nameFont = `bold ${nameSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.font = nameFont;
  const nameW = ctx.measureText(name).width;

  const gap = 8;
  let tx = x + (w - (tagW + gap + nameW)) / 2;
  ctx.textAlign = 'left';
  ctx.font = tagFont;
  ctx.fillStyle = '#7b8496';
  ctx.fillText(tag, tx, cy);
  ctx.font = nameFont;
  ctx.fillStyle = EXP.gmatInk;
  ctx.fillText(name, tx + tagW + gap, cy);
}

function roundedRect(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  if (fill) ctx.fill();
}

function downloadExportImage() {
  const canvas = document.getElementById('export-image-canvas');
  if (!canvas) return;
  canvas.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const monthName = MES_NAMES[state.month - 1].toLowerCase();
    link.href = url;
    link.download = `turnos-${monthName}-${state.year}.png`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('📥 Imagen descargada');
  }, 'image/png');
}

function printExportImage() {
  const canvas = document.getElementById('export-image-canvas');
  if (!canvas) return;
  const dataUrl = canvas.toDataURL('image/png');
  // Abrir nueva ventana SOLO con la imagen para imprimir
  const w = window.open('', '_blank');
  if (!w) {
    alert('Tu navegador bloqueó la ventana de impresión. Permitir pop-ups e intentá de nuevo.');
    return;
  }
  const monthName = MES_NAMES[state.month - 1];
  w.document.write(`<!DOCTYPE html><html><head><title>Turnos ${monthName} ${state.year}</title>
<style>
  body { margin: 0; padding: 16px; background: #fff; }
  img { width: 100%; max-width: 100%; height: auto; display: block; }
  @media print {
    body { padding: 0; }
    @page { size: legal landscape; margin: 6mm; }
  }
</style></head><body><img src="${dataUrl}"><script>window.onload = () => setTimeout(() => window.print(), 300);</script></body></html>`);
  w.document.close();
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      let count = 0;
      for (const key in data) {
        if (/^\d{4}-\d{2}$/.test(key)) {
          localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(data[key]));
          count++;
        }
      }
      showToast(`${count} meses importados`);
      reloadCurrentMonth();
      rerenderActiveView(); renderDetail();
    } catch (err) {
      showToast('Archivo inválido'); console.error(err);
    }
  };
  reader.readAsText(file);
}

function clearCurrentMonth() {
  if (!confirm(`¿Borrar todos los datos de ${MES_NAMES[state.month - 1]} ${state.year}?`)) return;
  const y = state.year, m = state.month;
  const mKey = `${y}-${String(m).padStart(2, '0')}`;
  // Limpiar localStorage completamente para todas las claves del mes
  // (así el push posterior no incluye estas claves y el otro dispositivo las borra)
  localStorage.removeItem(`turnos:${mKey}`);
  localStorage.removeItem(`turnos:feriado:${mKey}`);
  localStorage.removeItem(`turnos:feria_jud:${mKey}`);
  localStorage.removeItem(`turnos:replacements:${mKey}`);
  localStorage.removeItem(`turnos:person_colors_month:${mKey}`);
  // Estado en memoria
  state.data = {};
  state._feriados = {};
  state._feriaJud = {};
  state._replacements = {};
  state.selectedDay = null;
  state._manageOpen = false;
  state.editingDay = false;
  rerenderActiveView();
  renderDetail();
  showToast('Mes borrado');
  // Forzar push inmediato (sin esperar el debounce) si hay sync activo
  scheduleCloudPush();
}

// ---------- Modal: Configuración del generador ----------
function openGenSettings() {
  const modal = document.getElementById('gen-modal');
  modal.classList.remove('hidden');
  renderGenSettings();
}

function closeGenSettings() {
  document.getElementById('gen-modal').classList.add('hidden');
}

function updateGenDayCounter() {
  const cfg = loadGenConfig();
  const counter = document.getElementById('gen-day-counter');
  if (!counter) return;
  const daysInMonth = new Date(state.year, state.month, 0).getDate();
  const monthName = MES_NAMES[state.month - 1];
  const btn = document.getElementById('gen-auto-balance');

  // v83: con cupos automáticos se muestra cuánto le toca a cada uno este mes y
  // quiénes tienen el día de más. Mismo cálculo que usa el generador.
  if (loadAutoRotate() && cfg.teams.length > 0) {
    if (btn) btn.classList.add('hidden');
    const caps = capsForMonth(cfg.teams, state.year, state.month);
    const total = caps.reduce((a, b) => a + b, 0);
    const hi = Math.max(...caps), lo = Math.min(...caps);
    counter.className = 'gen-day-counter green';
    let msg = `✓ Cupos automáticos para ${monthName}: <b>${total}</b> días a cubrir`;
    if (total !== daysInMonth) msg += ` (${daysInMonth - total} de feria)`;
    if (hi !== lo) {
      const highTeams = cfg.teams.filter((_, i) => caps[i] === hi).map(shortTeamName);
      msg += `<br><small>🔄 Con ${hi} días este mes: <b>${highTeams.join(', ')}</b>. El resto, ${lo}. El mes que viene rota.</small>`;
    } else {
      msg += `<br><small>Todos los equipos con ${hi} días.</small>`;
    }
    counter.innerHTML = msg;
    return;
  }
  if (btn) btn.classList.remove('hidden');

  const totalMax = cfg.teams.reduce((sum, t) => sum + (t.maxDays || 0), 0);
  let baseMsg;
  if (totalMax === daysInMonth) {
    counter.className = 'gen-day-counter green';
    baseMsg = `✓ Total cupos: <b>${totalMax}</b> = ${daysInMonth} días de ${monthName}`;
  } else if (totalMax < daysInMonth) {
    counter.className = 'gen-day-counter red';
    baseMsg = `⚠ Total cupos: <b>${totalMax}</b> &lt; ${daysInMonth} días de ${monthName} — faltan ${daysInMonth - totalMax} día(s)`;
  } else {
    counter.className = 'gen-day-counter yellow';
    baseMsg = `Total cupos: <b>${totalMax}</b> &gt; ${daysInMonth} días de ${monthName} — sobran ${totalMax - daysInMonth} día(s)`;
  }

  counter.innerHTML = baseMsg;
}

function shortTeamName(t) {
  const parts = [t.a, t.b];
  if (t.c) parts.push(t.c);
  return parts.filter(Boolean).map(n => n.substring(0, 4)).join('+');
}

function renderGenSettings() {
  const cfg = loadGenConfig();
  const list = document.getElementById('gen-teams-list');
  list.innerHTML = '';

  // Estado del toggle de rotación automática
  const toggle = document.getElementById('gen-auto-rotate-toggle');
  if (toggle) toggle.checked = loadAutoRotate();

  // Contador inicial
  updateGenDayCounter();
  // v83: con cupos automáticos, el cupo de cada equipo es el calculado (sólo lectura)
  const autoCaps = loadAutoRotate() ? capsForMonth(cfg.teams, state.year, state.month) : null;

  cfg.teams.forEach((team, idx) => {
    const row = document.createElement('div');
    row.className = 'gen-team-row';

    const makeSelect = (val, onChange, allowEmpty = false) => {
      const sel = document.createElement('select');
      if (allowEmpty) {
        const empty = document.createElement('option');
        empty.value = ''; empty.textContent = '—';
        sel.appendChild(empty);
      } else {
        const empty = document.createElement('option');
        empty.value = ''; empty.textContent = '—';
        sel.appendChild(empty);
      }
      ROSTER.forEach(n => {
        const o = document.createElement('option');
        o.value = n; o.textContent = n;
        if (n === val) o.selected = true;
        sel.appendChild(o);
      });
      if (val) {
        sel.style.background = colorFor(val);
        sel.style.color = textColorFor(val);
      }
      sel.addEventListener('change', (e) => onChange(e.target.value));
      return sel;
    };

    const selA = makeSelect(team.a, (v) => {
      cfg.teams[idx].a = v || null;
      saveGenConfig(cfg);
      renderGenSettings();
    });
    const selB = makeSelect(team.b, (v) => {
      cfg.teams[idx].b = v || null;
      saveGenConfig(cfg);
      renderGenSettings();
    });

    // Tercera persona opcional
    let thirdEl;
    if (team.c) {
      const wrap = document.createElement('div');
      wrap.className = 'gen-third-wrap';
      const selC = makeSelect(team.c, (v) => {
        cfg.teams[idx].c = v || null;
        if (!v) delete cfg.teams[idx].c;
        saveGenConfig(cfg);
        renderGenSettings();
      });
      const remC = document.createElement('button');
      remC.className = 'gen-third-rem';
      remC.textContent = '×';
      remC.title = 'Sacar 3ra persona';
      remC.addEventListener('click', () => {
        delete cfg.teams[idx].c;
        saveGenConfig(cfg);
        renderGenSettings();
      });
      wrap.appendChild(selC);
      wrap.appendChild(remC);
      thirdEl = wrap;
    } else {
      const addBtn = document.createElement('button');
      addBtn.className = 'gen-third-add';
      addBtn.textContent = '+';
      addBtn.title = 'Agregar 3ra persona';
      addBtn.addEventListener('click', () => {
        cfg.teams[idx].c = ROSTER[0];
        saveGenConfig(cfg);
        renderGenSettings();
      });
      thirdEl = addBtn;
    }

    const maxWrap = document.createElement('div');
    maxWrap.style.display = 'flex';
    maxWrap.style.flexDirection = 'column';
    maxWrap.style.alignItems = 'center';
    const maxInp = document.createElement('input');
    maxInp.type = 'number';
    maxInp.className = 'max-days';
    maxInp.min = '1'; maxInp.max = '31';
    maxInp.value = autoCaps ? autoCaps[idx] : (team.maxDays || 4);
    if (autoCaps) {
      maxInp.disabled = true;
      maxInp.title = 'Calculado automáticamente para este mes';
    }
    // v64: rango recomendado 3-5 (max 5, mín 3 en casos excepcionales)
    maxInp.title = 'Cupo mensual del equipo (recomendado: 3 a 5)';
    // Aplicar clase visual si está fuera del rango recomendado
    const checkMaxRange = () => {
      const v = parseInt(maxInp.value, 10) || 0;
      maxInp.classList.toggle('out-of-range', v > 5 || v < 3);
    };
    checkMaxRange();
    maxInp.addEventListener('change', (e) => {
      cfg.teams[idx].maxDays = parseInt(e.target.value) || 4;
      saveGenConfig(cfg);
      updateGenDayCounter();
      checkMaxRange();
    });
    // Live update mientras tipea
    maxInp.addEventListener('input', (e) => {
      cfg.teams[idx].maxDays = parseInt(e.target.value) || 0;
      updateGenDayCounter();
      checkMaxRange();
    });
    const lbl = document.createElement('span');
    lbl.className = 'max-days-label';
    lbl.textContent = autoCaps ? 'auto' : 'máx/mes';
    maxWrap.appendChild(maxInp);
    maxWrap.appendChild(lbl);

    const delBtn = document.createElement('button');
    delBtn.className = 'gen-del';
    delBtn.textContent = '×';
    delBtn.title = 'Eliminar equipo';
    delBtn.addEventListener('click', () => {
      if (cfg.teams.length <= 1) { showToast('Tiene que haber al menos 1 equipo'); return; }
      cfg.teams.splice(idx, 1);
      saveGenConfig(cfg);
      renderGenSettings();
    });

    row.appendChild(selA);
    row.appendChild(selB);
    row.appendChild(thirdEl);
    row.appendChild(maxWrap);
    row.appendChild(delBtn);
    list.appendChild(row);
  });
}

// ---------- Modal: Colores de personas ----------
function openColorsSettings() {
  document.getElementById('colors-modal').classList.remove('hidden');
  renderColorsSettings();
}
function closeColorsSettings() {
  document.getElementById('colors-modal').classList.add('hidden');
}
// Estado del modal: si está editando colores "solo este mes" o "globales"
let _colorsScope = 'global';  // 'global' | 'month'

function renderColorsSettings() {
  const list = document.getElementById('colors-list');
  list.innerHTML = '';

  const globalColors = loadPersonColors();
  const monthColors = loadPersonColorsMonth(state.year, state.month);
  const isMonthMode = _colorsScope === 'month';
  const activeColors = isMonthMode ? monthColors : globalColors;

  // Header con toggle global/mensual
  const scopeHeader = document.createElement('div');
  scopeHeader.className = 'colors-scope-header';
  const monthLabel = `${MES_NAMES[state.month-1]} ${state.year}`;
  scopeHeader.innerHTML = `
    <div class="colors-scope-toggle">
      <button class="scope-btn ${!isMonthMode ? 'active' : ''}" data-scope="global">🌐 Todos los meses</button>
      <button class="scope-btn ${isMonthMode ? 'active' : ''}" data-scope="month">📅 Solo ${monthLabel}</button>
    </div>
    <div class="colors-scope-note">
      ${isMonthMode
        ? `Los cambios afectan SOLO a <b>${monthLabel}</b>. Para volver al color general, usá la ↺ al lado del nombre.`
        : `Los cambios afectan a TODOS los meses (excepto los que tengan override mensual).`}
    </div>
  `;
  list.appendChild(scopeHeader);
  scopeHeader.querySelectorAll('.scope-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      _colorsScope = btn.dataset.scope;
      renderColorsSettings();
    });
  });

  // Cuando es modo mes y hay overrides, mostrar botón "borrar todos los overrides del mes"
  if (isMonthMode && Object.keys(monthColors).length > 0) {
    const clearMonthBtn = document.createElement('button');
    clearMonthBtn.className = 'colors-clear-month-btn';
    clearMonthBtn.textContent = `🗑️ Borrar todos los colores especiales de ${monthLabel}`;
    clearMonthBtn.addEventListener('click', () => {
      if (!confirm(`¿Borrar TODOS los colores especiales de ${monthLabel}? Volverán a usar los colores generales.`)) return;
      clearPersonColorsMonth(state.year, state.month);
      rerenderActiveView();
      renderColorsSettings();
      showToast('Colores del mes borrados');
    });
    list.appendChild(clearMonthBtn);
  }

  const groups = [
    { label: 'Equipo (15 personas)', items: ROSTER },
    { label: 'Otros', items: OTROS }
  ];

  groups.forEach(g => {
    const groupLbl = document.createElement('div');
    groupLbl.className = 'colors-group-label';
    groupLbl.textContent = g.label;
    list.appendChild(groupLbl);

    g.items.forEach(name => {
      const row = document.createElement('div');
      row.className = 'colors-row';

      // En modo mes, marcar visualmente si esta persona tiene override mensual
      const hasMonthOverride = !!monthColors[name];
      if (isMonthMode && hasMonthOverride) row.classList.add('has-month-override');

      // Color actual: si modo mes, mostramos el override mensual (si hay), sino el efectivo
      // Si modo global, mostramos el global (sin tener en cuenta override mensual)
      let currentColor;
      if (isMonthMode) {
        currentColor = monthColors[name] || globalColors[name] || COLORS[name] || '#E5E5EA';
      } else {
        currentColor = globalColors[name] || COLORS[name] || '#E5E5EA';
      }

      const preview = document.createElement('div');
      preview.className = 'colors-preview';
      preview.style.background = currentColor;
      preview.style.color = (function(){
        // v63: mismo fix que textColorFor — siempre calculamos por luminosidad
        // para respetar el color realmente aplicado (default o override).
        const c = currentColor;
        if (c.startsWith('#')) {
          const r = parseInt(c.slice(1, 3), 16);
          const g2 = parseInt(c.slice(3, 5), 16);
          const b = parseInt(c.slice(5, 7), 16);
          const lum = (0.299 * r + 0.587 * g2 + 0.114 * b);
          return lum < 130 ? '#FFFFFF' : '#1c1c1e';
        }
        return '#1c1c1e';
      })();
      preview.textContent = name;
      if (isMonthMode && hasMonthOverride) {
        const tag = document.createElement('span');
        tag.className = 'month-override-tag';
        tag.textContent = '📅';
        tag.title = 'Color especial de este mes';
        preview.appendChild(tag);
      }

      const input = document.createElement('input');
      input.type = 'color';
      input.value = currentColor;
      input.className = 'colors-input';
      input.addEventListener('change', (e) => {
        if (isMonthMode) {
          const mc = loadPersonColorsMonth(state.year, state.month);
          mc[name] = e.target.value;
          savePersonColorsMonth(state.year, state.month, mc);
        } else {
          const c = loadPersonColors();
          c[name] = e.target.value;
          savePersonColors(c);
        }
        rerenderActiveView();
        renderColorsSettings();
      });

      // Selector "Copiar color de..." — permite que esta persona tome el color
      // de cualquier otra. Útil cuando alguien reemplaza a otra por X meses.
      const copyFromSel = document.createElement('select');
      copyFromSel.className = 'colors-copy-from';
      copyFromSel.title = `Tomar el color de otra persona`;
      const optBlank = document.createElement('option');
      optBlank.value = ''; optBlank.textContent = '↩ copiar color de…';
      copyFromSel.appendChild(optBlank);
      [...ROSTER, ...OTROS].filter(n => n !== name).forEach(other => {
        const o = document.createElement('option');
        o.value = other; o.textContent = other;
        copyFromSel.appendChild(o);
      });
      copyFromSel.addEventListener('change', (e) => {
        const src = e.target.value;
        if (!src) return;
        const srcColor = colorFor(src);
        if (isMonthMode) {
          const mc = loadPersonColorsMonth(state.year, state.month);
          mc[name] = srcColor;
          savePersonColorsMonth(state.year, state.month, mc);
        } else {
          const c = loadPersonColors();
          c[name] = srcColor;
          savePersonColors(c);
        }
        rerenderActiveView();
        renderColorsSettings();
        showToast(`✓ ${name} ahora usa el color de ${src}`);
      });

      const resetBtn = document.createElement('button');
      resetBtn.className = 'colors-reset-one';
      resetBtn.textContent = '↺';
      resetBtn.title = isMonthMode ? 'Quitar el color especial de este mes' : 'Volver al color default';
      resetBtn.addEventListener('click', () => {
        if (isMonthMode) {
          const mc = loadPersonColorsMonth(state.year, state.month);
          delete mc[name];
          savePersonColorsMonth(state.year, state.month, mc);
        } else {
          const c = loadPersonColors();
          delete c[name];
          savePersonColors(c);
        }
        rerenderActiveView();
        renderColorsSettings();
      });

      const label = document.createElement('label');
      label.className = 'colors-label-wrap';
      label.appendChild(input);

      row.appendChild(preview);
      row.appendChild(label);
      row.appendChild(copyFromSel);
      row.appendChild(resetBtn);
      list.appendChild(row);
    });
  });

  // Acción "Replicar a los próximos meses" — sólo en modo mes y si hay overrides.
  // Copia los overrides mensuales del mes actual a los próximos N meses (1, 2 o 3).
  if (isMonthMode && Object.keys(monthColors).length > 0) {
    const repWrap = document.createElement('div');
    repWrap.className = 'colors-replicate-wrap';
    repWrap.innerHTML = `
      <div class="colors-replicate-title">📋 Replicar los colores especiales de ${monthLabel} a los próximos meses</div>
      <div class="colors-replicate-row">
        <button class="colors-replicate-btn" data-months="1">→ 1 mes (${MES_NAMES[(state.month % 12)]} ${state.month === 12 ? state.year+1 : state.year})</button>
        <button class="colors-replicate-btn" data-months="2">→ 2 meses</button>
        <button class="colors-replicate-btn" data-months="3">→ 3 meses</button>
      </div>
    `;
    list.appendChild(repWrap);
    repWrap.querySelectorAll('.colors-replicate-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const n = parseInt(btn.dataset.months, 10);
        const targetLabels = [];
        let yy = state.year, mm = state.month;
        for (let i = 0; i < n; i++) {
          mm++; if (mm > 12) { mm = 1; yy++; }
          targetLabels.push(`${MES_NAMES[mm-1]} ${yy}`);
        }
        if (!confirm(`¿Replicar los colores especiales de ${monthLabel} a:\n\n  • ${targetLabels.join('\n  • ')}\n\nLos colores especiales que esos meses ya tengan se SOBREESCRIBEN.`)) return;
        // Hacer la copia
        yy = state.year; mm = state.month;
        for (let i = 0; i < n; i++) {
          mm++; if (mm > 12) { mm = 1; yy++; }
          savePersonColorsMonth(yy, mm, { ...monthColors });
        }
        rerenderActiveView();
        showToast(`✓ Colores replicados a ${n} mes${n > 1 ? 'es' : ''}`);
      });
    });

    // v63: misma acción pero hacia los meses PASADOS.
    // Útil cuando armás colores nuevos en el mes corriente y querés que los
    // meses anteriores (ya cargados) también tomen esos overrides.
    const repBackWrap = document.createElement('div');
    repBackWrap.className = 'colors-replicate-wrap';
    // calcular labels del mes anterior para el botón "1 mes"
    const prevMonth = state.month === 1 ? 12 : state.month - 1;
    const prevYear = state.month === 1 ? state.year - 1 : state.year;
    repBackWrap.innerHTML = `
      <div class="colors-replicate-title">📋 Replicar los colores especiales de ${monthLabel} a los meses pasados</div>
      <div class="colors-replicate-row">
        <button class="colors-replicate-back-btn" data-months="1">← 1 mes (${MES_NAMES[prevMonth-1]} ${prevYear})</button>
        <button class="colors-replicate-back-btn" data-months="2">← 2 meses</button>
        <button class="colors-replicate-back-btn" data-months="3">← 3 meses</button>
      </div>
    `;
    list.appendChild(repBackWrap);
    repBackWrap.querySelectorAll('.colors-replicate-back-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const n = parseInt(btn.dataset.months, 10);
        const targetLabels = [];
        let yy = state.year, mm = state.month;
        for (let i = 0; i < n; i++) {
          mm--; if (mm < 1) { mm = 12; yy--; }
          targetLabels.push(`${MES_NAMES[mm-1]} ${yy}`);
        }
        if (!confirm(`¿Replicar los colores especiales de ${monthLabel} a:\n\n  • ${targetLabels.join('\n  • ')}\n\nLos colores especiales que esos meses ya tengan se SOBREESCRIBEN.`)) return;
        // Hacer la copia hacia atrás
        yy = state.year; mm = state.month;
        for (let i = 0; i < n; i++) {
          mm--; if (mm < 1) { mm = 12; yy--; }
          savePersonColorsMonth(yy, mm, { ...monthColors });
        }
        rerenderActiveView();
        showToast(`✓ Colores replicados a ${n} mes${n > 1 ? 'es' : ''} pasado${n > 1 ? 's' : ''}`);
      });
    });
  }
}

// ---------- Configuración del generador (storage) ----------
function loadGenConfig() {
  try {
    const raw = localStorage.getItem(GEN_CONFIG_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  // Default desde data.js
  return { teams: deepCopy(DEFAULT_TEAMS) };
}
function saveGenConfig(cfg) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  try {
    localStorage.setItem(GEN_CONFIG_KEY, JSON.stringify(cfg));
    scheduleCloudPush();
  } catch (e) { console.warn('Save gen config error', e); }
}
function loadWeekendRotation() {
  return parseInt(localStorage.getItem(WEEKEND_ROT_KEY) || '0', 10);
}
function saveWeekendRotation(idx) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  localStorage.setItem(WEEKEND_ROT_KEY, String(idx));
  scheduleCloudPush();
}
// Historial de los team indices de los últimos N findes (el último al final).
// Cross-month: se persiste y se lee al generar cada mes, así no se resetea.
function loadRecentWeekends() {
  try {
    const v = JSON.parse(localStorage.getItem(WEEKEND_RECENT_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
function saveRecentWeekends(arr) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  // Mantengo solo los últimos N (un poco más que MIN_GAP por seguridad)
  const trimmed = arr.slice(-(WEEKEND_RECENT_MIN_GAP + 2));
  localStorage.setItem(WEEKEND_RECENT_KEY, JSON.stringify(trimmed));
  scheduleCloudPush();
}

// ---------- Historial cross-month de equipos (para balanceo) ----------
// Cada equipo identificado por su "key" (nombres ordenados alfabéticamente).
// Si la composición del equipo cambia, queda como una entrada nueva.
function teamKey(team) {
  const parts = [team.a, team.b];
  if (team.c) parts.push(team.c);
  return parts.filter(Boolean).sort().join('|');
}

// Reconstruye el historial (recentWeekends, weekendIdx, teamHistory) escaneando los
// meses persistidos en localStorage ANTERIORES al mes que se está generando.
// Esto asegura que las regeneraciones del mismo mes no se contaminen con la versión
// anterior — cada vez se parte de un estado coherente con los demás meses guardados.
// v82: antes se excluía sólo el mes en curso, así que al regenerar un mes con meses
// POSTERIORES ya cargados, esos findes futuros contaban como "los más recientes" y
// cambiaban la rotación de findes, la alternancia de G.MAT y los cupos altos.
// Para el histórico completo (estadísticas) se llama con un mes muy lejano.
function rebuildHistoryFromMonths(beforeY, beforeM) {
  const cfg = loadGenConfig();
  const teams = cfg.teams || [];
  const teamKeys = teams.map(t => teamKey(t));
  // Encontrar índice del equipo por sus dos miembros (a, b)
  const findTeamIdxByNames = (a, b) => {
    if (!a || !b) return -1;
    return teams.findIndex(t =>
      (t.a === a && t.b === b) || (t.a === b && t.b === a)
    );
  };

  // Colectar todos los meses guardados (formato turnos:YYYY-MM)
  const monthKeys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const match = key && key.match(/^turnos:(\d{4})-(\d{2})$/);
    if (match) {
      const yy = parseInt(match[1], 10);
      const mm = parseInt(match[2], 10);
      // Sólo meses anteriores al que se está generando (v82).
      // v68: enero/julio (feria) AHORA SÍ se procesan pero solo para extraer
      // los equipos que hicieron findes — su totalDays y lastHighMonth se omiten.
      // Antes los excluíamos por completo, lo que dejaba al algoritmo "ciego"
      // a los findes de feria y los mismos equipos volvían a salir primeros en
      // el mes post-feria (ej: agosto pone a Milisenda y Campi en los primeros
      // findes aunque acaban de hacer findes en julio de feria).
      if (yy * 12 + mm >= beforeY * 12 + beforeM) continue;
      monthKeys.push({ y: yy, m: mm, key });
    }
  }
  // Ordenar cronológicamente (los más antiguos primero)
  monthKeys.sort((a, b) => (a.y * 12 + a.m) - (b.y * 12 + b.m));

  const recentWeekends = [];
  let weekendIdx = 0;
  const teamHistory = {};
  // lastGmat: el último (más reciente) Alvaro/Martín que hizo G.MAT en un finde no-feria.
  // Sirve para alternarlo: el próximo finde, el OTRO hará G.MAT.
  let lastGmat = null;

  monthKeys.forEach(({ y, m, key }) => {
    let data;
    try { data = JSON.parse(localStorage.getItem(key) || '{}'); }
    catch { return; }
    const dim = new Date(y, m, 0).getDate();
    const isFeriaMonth = (m === 1 || m === 7);
    // v66: contar días POR EQUIPO en este mes específico, para detectar
    // si alguno hizo >= 5 días (cupo alto) y registrar el lastHighMonth.
    // v68: en feria NO contamos totalDays (los slots tienen personas sueltas
    // y no representa el trabajo del equipo de la misma forma).
    const monthCountByTeam = {};
    for (let d = 1; d <= dim; d++) {
      const dt = new Date(y, m - 1, d);
      const isSat = dt.getDay() === 6;

      // === Para FINDES (sábados): siempre detectamos el equipo, incluso en feria ===
      // v68: usamos el helper flexible para detectar el equipo aunque no haya par
      // exacto (caso típico de feria con personas sueltas o reemplazos).
      // v87: los findes de feria (enero/julio) NO entran en la rotación. La regla es
      // "1 equipo por finde hasta completar todos" y la feria queda fuera: febrero
      // sigue la rotación donde la dejó diciembre (y agosto, donde la dejó junio).
      // Un domingo 1 después de la feria también es un finde propio (no continúa
      // ningún sábado), así que cuenta en la rotación igual que un sábado.
      const isSunAfterFeria = d === 1 && dt.getDay() === 0 && (m === 2 || m === 8);
      if ((isSat || isSunAfterFeria) && !isFeriaMonth) {
        const slot = data[String(d)] && data[String(d)][0];
        const teamIdx = slot ? teamIdxForSlotFlexible(slot, teams) : -1;
        if (teamIdx >= 0) {
          recentWeekends.push(teamIdx);
          weekendIdx++;
        }
      }

      // === Para counts de días y lastHighMonth: solo meses NO-feria ===
      if (isFeriaMonth) continue;
      const slot = data[String(d)] && data[String(d)][0];
      // v83: feriados trabajados por equipo (para repartirlos parejo).
      if (slot && isHoliday(y, m, d)) {
        const fIdx = teamIdxForSlotFlexible(slot, teams);
        if (fIdx >= 0) {
          const fk = teamKeys[fIdx];
          if (!teamHistory[fk]) teamHistory[fk] = { totalDays: 0, lastHighMonth: 0 };
          teamHistory[fk].feriados = (teamHistory[fk].feriados || 0) + 1;
        }
      }
      if (!slot || !slot[0] || !slot[1]) continue;
      const teamIdx = findTeamIdxByNames(slot[0], slot[1]);
      if (teamIdx < 0) continue;
      const k = teamKeys[teamIdx];
      if (!teamHistory[k]) teamHistory[k] = { totalDays: 0, lastHighMonth: 0 };
      teamHistory[k].totalDays++;
      monthCountByTeam[k] = (monthCountByTeam[k] || 0) + 1;
    }
    // v66: tras contar todo el mes (si es regular), ver qué equipos hicieron 5+ días.
    if (!isFeriaMonth) {
      const monthIdx = y * 12 + m;
      // v83: "cupo alto" = más días que el reparto parejo del mes (con 7 equipos
      // y 30-31 días, 5 o más). Antes era >= 5 fijo.
      const evenShare = Math.floor(dim / Math.max(1, teams.length));
      Object.keys(monthCountByTeam).forEach(k => {
        if (monthCountByTeam[k] > evenShare) {
          if (!teamHistory[k]) teamHistory[k] = { totalDays: 0, lastHighMonth: 0 };
          teamHistory[k].lastHighMonth = monthIdx;
        }
      });
    }
    // Escaneo paralelo: encontrar el último ALVARO/MARTIN que hizo G.MAT en sábado.
    // (Como monthKeys está ordenado, el último que se encuentre es el más reciente.)
    // v68: solo en meses NO-feria (en feria los G.MAT trabajan distinto y no aplica).
    if (!isFeriaMonth) {
      for (let d = 1; d <= dim; d++) {
        const dt = new Date(y, m - 1, d);
        // v87: también el domingo 1 después de la feria (es un finde propio)
        const sunAfterFeria = d === 1 && dt.getDay() === 0 && (m === 2 || m === 8);
        if (dt.getDay() !== 6 && !sunAfterFeria) continue;
        const daySlots = data[String(d)] || [];
        for (const s of daySlots) {
          if (!s) continue;
          const name = s[0] || s[1];
          if (name === 'ALVARO' || name === 'MARTIN') {
            lastGmat = name;
          }
        }
      }
    }
  });

  return { recentWeekends, weekendIdx, teamHistory, lastGmat };
}

// ---------- Rotación automática de cupos altos entre meses ----------
// v83: activado por defecto. Sólo queda apagado si alguien lo apagó a mano ('0').
function loadAutoRotate() {
  return lsGet(GEN_AUTO_ROTATE_KEY) !== '0';
}
function saveAutoRotate(on) {
  if (isViewerLink()) return;  // modo visor: no se escribe nada en el dispositivo

  localStorage.setItem(GEN_AUTO_ROTATE_KEY, on ? '1' : '0');
  scheduleCloudPush();
}

// Calcula los maxDays "rotados" para este mes:
// - Toma los maxDays que definió el usuario (template de cupos, ej: [5,5,5,4,4,4,4])
// - Reordena los equipos con una cola FIFO de "último mes que hizo cupo alto (5+ días)"
//   y reparte el template (orden descendente) sobre esa cola.
// - Regla v66: un equipo que hizo 5 días este último mes recibe el cupo más bajo
//   posible este mes, y solo vuelve a recibir 5 cuando los OTROS 6 equipos hayan
//   tenido su turno de hacer 5. Garantiza máxima rotación entre meses.
// - Tiebreakers: en empate de lastHighMonth, los menos usados totales primero;
//   en empate de eso, índice ascendente (estable, determinista).
// v83: `template` opcional. Si no se pasa, se usan los cupos de la configuración.
function computeRotatedMaxes(teams, teamHistory, teamKeys, template) {
  // Template ordenado descendente (e.g., [5, 5, 5, 4, 4, 4, 4])
  template = [...(template || teams.map(t => t.maxDays || 0))].sort((a, b) => b - a);

  // Para cada equipo: (lastHighMonth, totalDays, idx)
  const sortKey = teams.map((_, i) => {
    const h = teamHistory[teamKeys[i]];
    return {
      i,
      lastHigh: h?.lastHighMonth || 0,
      total: h?.totalDays || 0,
    };
  });

  // Orden: lastHigh ASC (los que hace más tiempo no hacen 5, primero) →
  // total ASC (en empate, el menos usado primero) → idx ASC (estable)
  sortKey.sort((a, b) =>
    a.lastHigh - b.lastHigh ||
    a.total - b.total ||
    a.i - b.i
  );

  const result = new Array(teams.length);
  sortKey.forEach((entry, position) => {
    result[entry.i] = template[position];
  });
  return result;
}

// v83: cupos automáticos. Reparte los días a cubrir del mes (todos menos la feria
// judicial) en partes iguales; los que sobran son el "cupo alto" (+1 día) y rotan
// con computeRotatedMaxes: quien tuvo cupo alto vuelve a tenerlo recién cuando
// les tocó a los demás. Así nunca le tocan 5 días siempre a los mismos equipos.
function autoCapsTemplate(n, y, m) {
  const dim = new Date(y, m, 0).getDate();
  let work = 0;
  for (let d = 1; d <= dim; d++) if (!isSkipDay(y, m, d)) work++;
  const base = Math.floor(work / n), extra = work % n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}
// Cupo de cada equipo para el mes y/m: automático (default) o el de la configuración.
function capsForMonth(teams, y, m, teamHistory) {
  if (!loadAutoRotate()) return teams.map(t => t.maxDays || 0);
  const hist = teamHistory || rebuildHistoryFromMonths(y, m).teamHistory;
  return computeRotatedMaxes(teams, hist, teams.map(teamKey), autoCapsTemplate(teams.length, y, m));
}

// ---------- Feriados nacionales de Argentina ----------
// Algoritmo de Pascua (Gregoriano anónimo)
function easterDate(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const mm = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * mm + 114) / 31);
  const day = ((h + l - 7 * mm + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function getArgentinaHolidays(year) {
  const easter = easterDate(year);
  const goodFri = new Date(easter); goodFri.setDate(easter.getDate() - 2);
  const carnLun = new Date(easter); carnLun.setDate(easter.getDate() - 48);
  const carnMar = new Date(easter); carnMar.setDate(easter.getDate() - 47);

  return [
    { month: 1,  day: 1,  name: 'Año Nuevo' },
    { month: carnLun.getMonth() + 1, day: carnLun.getDate(), name: 'Carnaval' },
    { month: carnMar.getMonth() + 1, day: carnMar.getDate(), name: 'Carnaval' },
    { month: 3,  day: 24, name: 'Día de la Memoria' },
    { month: 4,  day: 2,  name: 'Veteranos de Malvinas' },
    { month: goodFri.getMonth() + 1, day: goodFri.getDate(), name: 'Viernes Santo' },
    { month: 5,  day: 1,  name: 'Día del Trabajador' },
    { month: 5,  day: 25, name: 'Revolución de Mayo' },
    { month: 6,  day: 17, name: 'Güemes' },
    { month: 6,  day: 20, name: 'Belgrano' },
    { month: 7,  day: 9,  name: 'Día de la Independencia' },
    { month: 8,  day: 17, name: 'San Martín' },
    { month: 10, day: 12, name: 'Diversidad Cultural' },
    { month: 11, day: 20, name: 'Soberanía Nacional' },
    { month: 12, day: 8,  name: 'Inmaculada Concepción' },
    { month: 12, day: 25, name: 'Navidad' }
  ];
}

// Precarga los feriados nacionales para el año actual (todos los meses).
// Solo agrega los que no estuvieran marcados ya, no pisa los manuales.
function preloadArgentinaHolidays() {
  const y = state.year;
  if (!confirm(`Precargar todos los feriados nacionales de Argentina para ${y}?`)) return;
  const holidays = getArgentinaHolidays(y);
  let totalAdded = 0;
  const byMonth = {};
  holidays.forEach(h => {
    if (!byMonth[h.month]) byMonth[h.month] = [];
    byMonth[h.month].push(h.day);
  });
  for (const mStr in byMonth) {
    const m = parseInt(mStr);
    const existing = loadFeriados(y, m);
    let added = 0;
    byMonth[mStr].forEach(d => {
      if (!existing[String(d)]) {
        existing[String(d)] = true;
        added++;
      }
    });
    if (added > 0) {
      saveFeriados(y, m, existing);
      totalAdded += added;
    }
  }
  // Recargar el mes actual
  state._feriados = loadFeriados(state.year, state.month);
  rerenderActiveView();
  if (state.selectedDay !== null) renderDetail();
  if (totalAdded === 0) {
    showToast('Los feriados ya estaban marcados');
  } else {
    showToast(`${totalAdded} feriado(s) cargado(s) para ${y}`);
  }
}

// ---------- Generador de mes ----------
// Lógica:
// - Por semana hay 4 "slots" de turnos:
//   · Lunes + Martes (2 días, 1 equipo)
//   · Miércoles + Jueves (2 días, 1 equipo)
//   · Viernes (1 día, 1 equipo)
//   · Sábado + Domingo (2 días, 1 equipo)  ← rotación global
// - El slot de FIN DE SEMANA rota globalmente: cada nuevo fin de semana
//   le toca al siguiente equipo en la lista, ciclando todos los equipos.
// - Los slots de SEMANA se asignan al equipo menos usado del mes (balanceado)
//   sin repetir un equipo dentro de la misma semana.
// - Se respetan los topes (maxDays por equipo) y los feriados ya marcados.
function generateMonth(opts = {}) {
  const cfg = loadGenConfig();
  const teams = cfg.teams || [];
  if (teams.length < 4) {
    showToast('Definí al menos 4 equipos en la configuración');
    openGenSettings();
    return;
  }

  // shuffleOffset: si > 0, corre el equipo de partida para el primer finde y
  // así produce una distribución distinta cuando el usuario regenera. Default 0
  // (determinístico). Se usa al apretar "🔀 Probar otra distribución".
  const shuffleOffset = opts.shuffleOffset || 0;

  const y = state.year, m = state.month;

  // === CHECK 0: feria judicial (enero y julio) — no se genera con la lógica habitual ===
  // En estos meses los equipos rotan de forma distinta, así que la generación automática
  // queda inhabilitada. El usuario los carga manualmente o marca los días con feria judicial.
  if (m === 1 || m === 7) {
    alert(`${MES_NAMES[m-1]} es mes de feria judicial. La generación automática no se aplica porque los equipos rotan de forma diferente.\n\nPodés cargar los turnos manualmente o marcar los días con feria judicial desde el panel del día.`);
    return;
  }

  // v65: pregunta de salvaguarda — confirmar que se balancearon los cupos antes
  // de generar. Se saltea en regeneraciones (shuffleOffset > 0) y cuando el caller
  // explícitamente pasa skipBalanceConfirm: true (por ejemplo flujos internos).
  // v83: con cupos automáticos no hace falta preguntar: se balancean solos.
  if (!shuffleOffset && !opts.skipBalanceConfirm && !loadAutoRotate()) {
    const monthName = MES_NAMES[m - 1];
    const daysInMonth = new Date(y, m, 0).getDate();
    const totalMax = teams.reduce((s, t) => s + (t.maxDays || 0), 0);
    let msg = `❓ YA BALANCEASTE LOS EQUIPOS??\n\n` +
      `Antes de generar ${monthName} ${y}, asegurate de que los cupos máximos\n` +
      `por equipo estén balanceados para este mes (máx 5, mín 3 por equipo).\n\n` +
      `📊 ${monthName} tiene ${daysInMonth} días — total de cupos actuales: ${totalMax}.`;
    if (totalMax !== daysInMonth) {
      msg += totalMax < daysInMonth
        ? `\n⚠️ Faltan ${daysInMonth - totalMax} cupo(s).`
        : `\n⚠️ Sobran ${totalMax - daysInMonth} cupo(s).`;
      msg += `\n\nTip: tocá el botón "⚖️ Auto-balancear para este mes"\nen el modal del generador y los ajusta automáticamente.`;
    }
    msg += `\n\n¿Continuar con la generación?`;
    if (!confirm(msg)) {
      // Si dijo que no, abrir directo el modal del generador para que pueda balancear
      openGenSettings();
      return;
    }
  }

  // === CHECK 1: el mes anterior tiene que tener datos (continuidad) ===
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  // Para febrero y agosto (que vienen DESPUÉS de feria judicial), saltamos el check
  // de continuidad porque enero/julio no se generan automáticamente.
  const prevIsFeriaJud = (prevM === 1 || prevM === 7);
  const prevData = loadMonthData(prevY, prevM);
  if (!prevIsFeriaJud) {
    if (Object.keys(prevData).length === 0) {
      alert(`No se puede generar ${MES_NAMES[m-1]} ${y}.\n\nPrimero generá ${MES_NAMES[prevM-1]} ${prevY} (no tiene datos) para que el generador pueda continuar la rotación.`);
      return;
    }
  }

  const msg = `Esto va a reemplazar TODOS los turnos de ${MES_NAMES[state.month - 1]} ${state.year} con una asignación generada. ¿Continuar?`;
  if (!confirm(msg)) return;

  const daysInMonth = new Date(y, m, 0).getDate();
  const newData = {};
  const usage = teams.map(() => 0);

  // RECONSTRUIR el historial desde TODOS los meses persistidos (excluyendo el actual
  // y enero/julio de feria). Esto evita que las regeneraciones del mismo mes se
  // contaminen con los datos de la generación anterior. Cada vez que regenerás, el
  // algoritmo arranca con un historial limpio y coherente.
  const rebuilt = rebuildHistoryFromMonths(y, m);
  let weekendIdx = rebuilt.weekendIdx;
  // Aplicar shuffle si el usuario pidió otra distribución
  if (shuffleOffset > 0) {
    weekendIdx = (weekendIdx + shuffleOffset) % teams.length;
  }
  const recentWeekends = rebuilt.recentWeekends;
  const teamHistory = rebuilt.teamHistory;
  // Para alternar Alvaro/Martín en G.MAT cada finde
  let lastGmat = rebuilt.lastGmat;
  const teamKeys = teams.map(t => teamKey(t));
  const histDays = teams.map((_, i) => (teamHistory[teamKeys[i]]?.totalDays || 0));
  const unassignedDays = [];
  // v78: registro de los slots donde hubo que aflojar alguna regla para no dejar
  // el día vacío. Se le muestra al usuario al terminar de generar.
  const relaxLog = [];

  // Si el mes anterior es feria (enero o julio), recolectar cuánto trabajó
  // cada equipo en la última semana. Esto se usa en la selección del PRIMER
  // finde post-feria como un SCORE (no un hard exclude binario):
  // - Equipos que NO trabajaron en feria → score más bajo → más probable de ser elegido
  // - Equipos que trabajaron mucho → score alto → quedan al fondo de la cola
  // v74: Regla estricta post-feria. Reemplaza los enfoques score-based de
  // v72/v73 que no funcionaban con datos reales:
  // - postFeriaRestTeams: equipos que trabajaron la ÚLTIMA SEMANA de feria
  //   (bloqueados de Lun-Mar / Mié-Jue / Vie de la 1ra semana del mes post-feria)
  // - feriaWeekendTeams: equipos que hicieron AL MENOS UN sábado o domingo
  //   durante TODA la feria (bloqueados de findes en TODO el mes post-feria)
  // La regla del cliente: "si un equipo hizo finde en feria, no puede hacer
  // finde en el mes post-feria. Serán los primeros del mes siguiente."
  // v87: los findes de feria ya no bloquean findes del mes siguiente (la feria
  // queda fuera de la rotación). Sólo queda el descanso de Lun-Vie de la primera
  // semana para quien trabajó la última semana de feria (regla blanda).
  const postFeriaRestTeams = new Set();
  if (prevM === 1 || prevM === 7) {
    const prevDim = new Date(prevY, prevM, 0).getDate();
    const nameToTeam = {};
    teams.forEach((t, tIdx) => {
      [t.a, t.b, t.c].filter(Boolean).forEach(name => { nameToTeam[name] = tIdx; });
    });

    // --- postFeriaRestTeams: últimos 7 días de feria (para descanso Lun-Vie) ---
    const startD = Math.max(1, prevDim - 6);
    for (let dd = startD; dd <= prevDim; dd++) {
      const daySlots = prevData[String(dd)] || [];
      daySlots.forEach(slot => {
        if (!slot) return;
        [slot[0], slot[1]].forEach(name => {
          if (!name) return;
          const tIdx = nameToTeam[name];
          if (tIdx !== undefined) postFeriaRestTeams.add(tIdx);
        });
      });
    }
  }

  // Si la rotación automática está activa, recalcular los maxDays para este mes
  // (los equipos con menos historial reciben los cupos más altos)
  const effectiveMaxes = capsForMonth(teams, y, m, teamHistory);
  // v83: feriados ya trabajados por cada equipo (historial + lo asignado este mes).
  const feriadosHist = teams.map((_, i) => teamHistory[teamKeys[i]]?.feriados || 0);
  const feriadosNow = teams.map(() => 0);

  // Helper: buscar índice del equipo que coincide con una dupla [a, b].
  // v77: antes exigía coincidencia EXACTA del par, así que cualquier día editado
  // a mano o con un reemplazo (ej: ["Frias","Martinez"], que no es un equipo de
  // la config) devolvía -1 y quedaba INVISIBLE para las reglas de descanso y de
  // continuidad. Ahora, si no hay par exacto, caemos al matcher flexible que
  // identifica el equipo por cualquiera de sus integrantes.
  function findTeamIdxBySlot(slotPair) {
    if (!slotPair) return -1;
    const exact = teams.findIndex(t =>
      (t.a === slotPair[0] && t.b === slotPair[1]) ||
      (t.a === slotPair[1] && t.b === slotPair[0])
    );
    if (exact >= 0) return exact;
    return teamIdxForSlotFlexible(slotPair, teams);
  }

  // --- Descanso post-viernes, a nivel PERSONA ---
  // La regla del cliente es sobre personas, no sobre equipos: "si una persona
  // está un viernes, no puede estar de lunes a viernes la semana siguiente".
  // Trabajar con nombres (y no con índices de equipo) hace que la regla siga
  // valiendo aunque el día se haya editado a mano, tenga un reemplazo o combine
  // gente de dos equipos.
  function peopleOnDay(dayData) {
    const out = new Set();
    (dayData || []).forEach(slot => {
      if (!slot) return;
      [slot[0], slot[1]].forEach(n => {
        if (n && !GESTION_MATERIALES.includes(n)) out.add(n);
      });
    });
    return out;
  }

  // Lunes (Date) de la semana representada por `wk`. Las claves de wk son
  // 0=Lun … 6=Dom, así que restando el índice al día que haya en esa posición
  // llegamos al lunes, incluso si la semana es parcial y no tiene lunes propio.
  function weekMondayDate(wk) {
    for (let i = 0; i <= 6; i++) {
      if (wk[i] === null) continue;
      const dt = new Date(y, m - 1, wk[i]);
      dt.setDate(dt.getDate() - i);
      return dt;
    }
    return null;
  }

  // Personas que trabajaron el VIERNES de la semana calendario anterior a la que
  // arranca en `mondayDate`. Lee del mes que corresponda por fecha real.
  // v77: reemplaza al viejo `lastWeekFridayTeam`, que se arrastraba como estado
  // entre iteraciones y se equivocaba de semana cuando el mes anterior terminaba
  // a mitad de semana (ej: octubre 2026 termina sábado 31 → se leía el viernes 23
  // en lugar del 30, y noviembre arrancaba sin ninguna restricción).
  function peopleOnPrevWeekFriday(mondayDate) {
    if (!mondayDate) return new Set();
    const fri = new Date(mondayDate);
    fri.setDate(mondayDate.getDate() - 3);
    const fy = fri.getFullYear(), fm = fri.getMonth() + 1, fd = fri.getDate();
    if (fy === y && fm === m) return peopleOnDay(newData[String(fd)]);
    // v87: la feria queda fuera de las reglas (tampoco genera descanso).
    if (fy === prevY && fm === prevM && !prevIsFeriaJud) return peopleOnDay(prevData[String(fd)]);
    return new Set();
  }

  // Equipos que tienen AL MENOS un integrante dentro del set de nombres.
  function teamsWithAnyMember(nameSet) {
    const out = new Set();
    if (!nameSet || nameSet.size === 0) return out;
    teams.forEach((t, i) => {
      const members = [t.a, t.b, t.c].filter(Boolean);
      if (members.some(n => nameSet.has(n))) out.add(i);
    });
    return out;
  }

  // Helper: equipos bloqueados por cumpleaños en alguno de los días dados
  function teamsBlockedByBirthday(days) {
    const blocked = new Set();
    for (const d of days) {
      if (d === null) continue;
      const bd = birthdaysOn(y, m, d);
      if (bd.length === 0) continue;
      teams.forEach((t, i) => {
        const members = [t.a, t.b, t.c].filter(Boolean);
        if (members.some(name => bd.includes(name))) blocked.add(i);
      });
    }
    return blocked;
  }

  // Análogo a teamsBlockedByBirthday pero para AUSENCIAS planificadas.
  // Si algún miembro del equipo está ausente en alguno de los días, el equipo se bloquea.
  function teamsBlockedByAbsence(days) {
    const blocked = new Set();
    const absences = loadAbsences();
    if (absences.length === 0) return blocked;
    for (const dd of days) {
      if (dd === null) continue;
      const absentNames = absentPeopleOn(y, m, dd, absences);
      if (absentNames.size === 0) continue;
      teams.forEach((t, i) => {
        const members = [t.a, t.b, t.c].filter(Boolean);
        if (members.some(name => absentNames.has(name))) blocked.add(i);
      });
    }
    return blocked;
  }

  function canUse(idx, addDays) {
    const max = effectiveMaxes[idx] != null ? effectiveMaxes[idx] : Infinity;
    return (usage[idx] + addDays) <= max;
  }

  // Score: equipos con menos días este mes Y menos días históricos son preferidos.
  // Peso fuerte al mes actual, suave al historial.
  // v83: si el slot cae en feriado, se suma cuántos feriados hizo el equipo, para
  // que los feriados roten entre todos en vez de caerle siempre al mismo.
  // v87: en los intentos 2..N se suma un pequeño desempate pseudoaleatorio (fijo
  // para cada intento, semana y equipo) para explorar otras combinaciones de días
  // de semana. Menos de un día de peso: nunca da vuelta el balance del mes.
  let _attempt = 0, _curWeek = 0;
  function attemptNoise(idx) {
    // "Probar otra distribución" (shuffleOffset) cambia la semilla: los findes
    // siguen la rotación fija y lo que varía son los días de semana.
    if (_attempt === 0 && !shuffleOffset) return 0;
    let h = ((_attempt + shuffleOffset * 1000) * 73856093) ^ (_curWeek * 19349663) ^ ((idx + 1) * 83492791);
    h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
    return h % 9;
  }
  function effectiveScore(idx, feriado) {
    const fer = feriado ? (feriadosHist[idx] + feriadosNow[idx]) * 10 : 0;
    return usage[idx] * 10 + histDays[idx] + fer + attemptNoise(idx);
  }

  // Elige el mejor equipo disponible.
  // - excludeHard: no se pueden usar (cap hit, ya usados esta semana, restricciones)
  // - preferAvoid: preferir no usar (soft constraint, se ignora si no hay otra opción)
  // opts.ignoreCap: permite pasarse del cupo máximo del equipo. Es el último
  // recurso antes de dejar un día sin asignar (ver assignWeekdaySlot).
  function pickBest(excludeHard, addDays, preferAvoid, opts = {}) {
    const capOk = (i) => opts.ignoreCap || canUse(i, addDays);
    let bestIdx = -1, bestScore = Infinity;
    for (let i = 0; i < teams.length; i++) {
      if (excludeHard.has(i)) continue;
      if (preferAvoid && preferAvoid.has(i)) continue;
      if (!capOk(i)) continue;
      const s = effectiveScore(i, opts.feriado);
      if (s < bestScore) { bestIdx = i; bestScore = s; }
    }
    if (bestIdx >= 0) return bestIdx;
    // Fallback: ignorar preferAvoid
    for (let i = 0; i < teams.length; i++) {
      if (excludeHard.has(i)) continue;
      if (!capOk(i)) continue;
      const s = effectiveScore(i, opts.feriado);
      if (s < bestScore) { bestIdx = i; bestScore = s; }
    }
    return bestIdx;
  }

  // Asignar slot completo (1+ días al mismo equipo). Salta feriados.
  // Devuelve el índice del equipo asignado o -1 si no se pudo.
  // opts.slotsOverride: composición exacta a escribir en lugar del plantel
  // completo del equipo. Se usa para continuar un turno que arrancó el mes
  // anterior, replicándolo tal cual estaba (ver la pre-asignación del día 1).
  function assignSlot(teamIdx, days, opts = {}) {
    if (teamIdx < 0) return -1;
    const t = teams[teamIdx];
    const override = opts.slotsOverride;
    const members = override
      ? [...new Set(override.flatMap(s => [s[0], s[1]]).filter(Boolean))]
      : [t.a, t.b, t.c].filter(Boolean);
    days.forEach(d => {
      if (d === null) return;
      if (isSkipDay(y, m, d)) return;
      // Si algún miembro del equipo cumple años ese día, NO asignar
      const bd = birthdaysOn(y, m, d);
      if (members.some(name => bd.includes(name))) {
        unassignedDays.push(d);
        return;
      }
      let slots;
      if (override) {
        slots = deepCopy(override);
      } else {
        slots = [[t.a, t.b]];
        if (t.c) slots.push([t.c, null]);
      }
      newData[String(d)] = slots;
      usage[teamIdx]++;
      if (isHoliday(y, m, d)) feriadosNow[teamIdx]++;
    });
    return teamIdx;
  }

  // Elige un equipo distinto para cada día de `realDays` (1 día cada uno) SIN
  // asignar nada todavía. Devuelve null si algún día se queda sin candidato, así
  // el que llama decide qué hacer en vez de quedar con el slot cubierto a medias.
  function planSplit(realDays, excludeHard, preferAvoid, opts = {}) {
    const localUsed = new Set(excludeHard);
    const picks = [];
    for (const d of realDays) {
      const i = pickBest(localUsed, 1, preferAvoid, opts);
      if (i < 0) return null;
      localUsed.add(i);
      picks.push(i);
    }
    return picks;
  }

  // Asignar un slot de 2 días: primero intenta un solo equipo. Si no hay,
  // PARTE el slot en 2 equipos distintos (1 día cada uno).
  function assignTwoDaySlot(days, excludeHard, preferAvoid) {
    const realDays = days.filter(d => d !== null && !isSkipDay(y, m, d));
    const addDays = realDays.length;
    if (addDays === 0) return -1;

    // Intento 1: un solo equipo para los 2 días
    const idx = pickBest(excludeHard, addDays, preferAvoid);
    if (idx >= 0) {
      assignSlot(idx, days);
      return idx;
    }

    // Intento 2: partir en 2 equipos distintos (1 día cada uno)
    // Solo si hay realmente 2 días reales y la asignación de 2 falló por cap
    if (addDays === 2) {
      const localUsed = new Set(excludeHard);
      let lastUsed = -1;
      for (const d of days) {
        if (d === null || isSkipDay(y, m, d)) continue;
        const i = pickBest(localUsed, 1, preferAvoid);
        if (i >= 0) {
          assignSlot(i, [d]);
          localUsed.add(i);
          lastUsed = i;
        } else {
          unassignedDays.push(d);
        }
      }
      return lastUsed;
    }

    // No se pudo
    days.forEach(d => {
      if (d !== null && !isSkipDay(y, m, d)) unassignedDays.push(d);
    });
    return -1;
  }

  // Agrupar días por semana (Lun=arranque)
  const weeks = [];
  let current = null;
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(y, m - 1, d);
    let dow = dt.getDay();
    dow = dow === 0 ? 6 : dow - 1; // 0=Lun ... 6=Dom
    if (current === null || dow === 0) {
      current = { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null };
      weeks.push(current);
    }
    current[dow] = d;
  }

  // === CONTINUIDAD CROSS-MONTH ===
  // Si el mes anterior terminó en medio de un slot (Lun, Mié o Sáb),
  // el día 1 del mes nuevo continúa ese slot con el mismo equipo.
  const prevDaysInMonth = new Date(prevY, prevM, 0).getDate();
  const lastDayOfPrev = new Date(prevY, prevM - 1, prevDaysInMonth);
  const lastDow = lastDayOfPrev.getDay(); // 0=Dom, 1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb
  const lastTeamSlot = prevData[String(prevDaysInMonth)]?.[0];
  const lastTeamIdx = findTeamIdxBySlot(lastTeamSlot);

  let preAssignedDay1 = false;
  let preAssignedSlotType = null;  // 'monTue' | 'wedThu' | 'satSun'
  let preAssignedTeamIdx = -1;

  // v87: si el mes anterior es de feria, no se continúa su último turno: la feria
  // tiene su propia organización y el mes regular arranca limpio.
  if (lastTeamIdx >= 0 && !prevIsFeriaJud) {
    if (lastDow === 1)      preAssignedSlotType = 'monTue';  // Lun → Mar arranca nuevo mes
    else if (lastDow === 3) preAssignedSlotType = 'wedThu';  // Mié → Jue
    else if (lastDow === 6) preAssignedSlotType = 'satSun';  // Sáb → Dom

    if (preAssignedSlotType) {
      // Pre-asignar día 1 al mismo equipo (completa el slot que arrancó el mes pasado).
      // v77: se replica la composición EXACTA del último día del mes anterior en
      // vez del plantel completo del equipo. Antes, continuar un turno de
      // "Sallas + Ibañez" reincorporaba al 3er integrante (Martinez) que no
      // estaba en ese turno — y si esa persona venía de trabajar el viernes,
      // rompía la regla de descanso sin que nada lo detectara.
      const prevLastSlots = (prevData[String(prevDaysInMonth)] || [])
        .filter(s => s && (s[0] || s[1]) && ![s[0], s[1]].every(n => !n || GESTION_MATERIALES.includes(n)));
      assignSlot(lastTeamIdx, [1], {
        slotsOverride: prevLastSlots.length > 0 ? prevLastSlots : null,
      });
      preAssignedDay1 = true;
      preAssignedTeamIdx = lastTeamIdx;
    }
  }

  // === INICIALIZAR lastSlotTeam DESDE LA ÚLTIMA SEMANA COMPLETA DEL MES ANTERIOR ===
  // La "última semana completa" es la que termina antes del slot que cruza meses
  // (o la última semana del mes si no hay cruce).
  let spanStart;
  if (lastDow === 0) spanStart = null;  // Domingo: la semana cerró exactamente, sin cruce
  else spanStart = prevDaysInMonth - (lastDow - 1);  // Lun=1 → spanStart=lastDay; Sáb=6 → spanStart=lastDay-5

  const lastFullWeekEnd = spanStart !== null ? spanStart - 1 : prevDaysInMonth;
  const lastFullWeekStart = Math.max(1, lastFullWeekEnd - 6);

  // Track del último equipo en cada slot la semana anterior
  // Reglas HARD:
  //   1. Mismo equipo NO puede hacer el mismo slot 2 semanas seguidas
  //   2. Si un equipo hizo VIERNES la semana pasada, solo puede hacer
  //      el fin de semana (no Lun-Mar, Mié-Jue, Vie de esta semana)
  // El descanso post-viernes ya no se arrastra como estado: cada semana consulta
  // el viernes de la semana calendario anterior con peopleOnPrevWeekFriday().
  const lastSlotTeam = { weekend: -1, monTue: -1, wedThu: -1, fri: -1 };

  // Descanso post-finde (v87, a nivel PERSONA y cruzando meses): quien hizo el
  // sábado o domingo anterior a este lunes no hace Lun-Mar. Antes se arrastraba el
  // equipo del finde como estado y arrancaba vacío cada mes, así que el finde del
  // 27/2 no impedía volver el lunes 1/3. La feria (mes anterior ene/jul) no cuenta.
  function peopleOnPrevWeekend(mondayDate) {
    const out = new Set();
    if (!mondayDate) return out;
    [2, 1].forEach(back => {
      const dt = new Date(mondayDate);
      dt.setDate(mondayDate.getDate() - back);
      const fy = dt.getFullYear(), fm = dt.getMonth() + 1, fd = dt.getDate();
      let set = null;
      if (fy === y && fm === m) set = peopleOnDay(newData[String(fd)]);
      else if (fy === prevY && fm === prevM && !prevIsFeriaJud) set = peopleOnDay(prevData[String(fd)]);
      if (set) set.forEach(n => out.add(n));
    });
    return out;
  }

  // Para CADA equipo, registro qué tipo de slot SEMANAL hizo la última vez.
  // Así, cuando el equipo vuelve a tocar la semana siguiente, le preferimos
  // un slot distinto al que hizo. Ej: si hizo Mié-Jue, prefiero darle Lun-Mar.
  // Valores posibles: 'monTue' | 'wedThu' | 'fri' | undefined.
  const teamLastWeekdaySlot = {};

  // Recorrer la última semana completa del mes anterior buscando los equipos por slot
  for (let d = lastFullWeekEnd; d >= lastFullWeekStart; d--) {
    if (d < 1 || prevIsFeriaJud) break;
    const dt = new Date(prevY, prevM - 1, d);
    const dow = dt.getDay();  // 0=Dom, 1=Lun, ..., 6=Sáb

    const slot = prevData[String(d)]?.[0];
    if (!slot) continue;
    const teamIdx = findTeamIdxBySlot(slot);
    if (teamIdx < 0) continue;

    if (dow === 1 || dow === 2) {
      if (lastSlotTeam.monTue < 0) lastSlotTeam.monTue = teamIdx;
    } else if (dow === 3 || dow === 4) {
      if (lastSlotTeam.wedThu < 0) lastSlotTeam.wedThu = teamIdx;
    } else if (dow === 5) {
      if (lastSlotTeam.fri < 0) lastSlotTeam.fri = teamIdx;
    } else {
      if (lastSlotTeam.weekend < 0) lastSlotTeam.weekend = teamIdx;
    }
  }

  // Si hay pre-asignación (slot que cruza meses), actualizar lastSlotTeam para que
  // la semana siguiente no repita ese mismo equipo en el mismo slot
  if (preAssignedDay1) {
    if (preAssignedSlotType === 'monTue')      lastSlotTeam.monTue = preAssignedTeamIdx;
    else if (preAssignedSlotType === 'wedThu') lastSlotTeam.wedThu = preAssignedTeamIdx;
    else if (preAssignedSlotType === 'satSun') lastSlotTeam.weekend = preAssignedTeamIdx;
  }

  // v87: primero se asignan TODOS los findes del mes y después los días de
  // semana. Antes iba semana por semana, y los días de semana podían gastar el
  // cupo del equipo al que le tocaba el finde siguiente: la rotación se salteaba
  // a ese equipo y repetía otro (ej: febrero 2027 con dos findes del mismo equipo).
  const weekendTeams = [];
  weeks.forEach((wk, weekIdx) => {
    const used = new Set();

    // Si en la primera semana ya pre-asignamos el día 1, marcamos el equipo como
    // "usado en esta semana" para que no se repita en otros slots de la misma semana
    if (weekIdx === 0 && preAssignedDay1) {
      used.add(preAssignedTeamIdx);
    }

    // === Slot Sat-Sun: rotación global + evitar últimos 6 findes ===
    const hasSat = wk[5] !== null;
    const hasSun = wk[6] !== null;
    let thisWeekendTeam = -1;
    if ((hasSat || hasSun) && !(weekIdx === 0 && preAssignedSlotType === 'satSun')) {
      const realCount = (hasSat && !isSkipDay(y, m, wk[5]) ? 1 : 0) +
                        (hasSun && !isSkipDay(y, m, wk[6]) ? 1 : 0);
      // v87: el finde le toca al equipo que hace MÁS TIEMPO que no hace uno
      // (o que nunca hizo). Con 7 equipos esto da el ciclo "1 equipo por finde
      // hasta completar todos" y se repite en el mismo orden. Si el que sigue no
      // puede (ya trabaja otro bloque esa semana, cumpleaños, ausencia o cupo),
      // pasa el siguiente más antiguo y el salteado queda primero para el finde
      // que viene: se corre un lugar, no se rompe la rueda.
      // La feria (enero/julio) no cuenta: rebuildHistoryFromMonths no la incluye.
      const blocked = new Set(used);
      teamsBlockedByBirthday([wk[5], wk[6]]).forEach(i => blocked.add(i));
      teamsBlockedByAbsence([wk[5], wk[6]]).forEach(i => blocked.add(i));
      const rotStart = weekendIdx % teams.length;
      let bestKey = null;
      for (let i = 0; i < teams.length; i++) {
        if (blocked.has(i) || !canUse(i, realCount)) continue;
        // Más antiguo primero (-1 = nunca); en empate, el orden de rotación
        const key = [recentWeekends.lastIndexOf(i), (i - rotStart + teams.length) % teams.length];
        if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
          bestKey = key;
          thisWeekendTeam = i;
        }
      }
      // Último recurso compartido: el menos usado (para ambos paths)
      if (thisWeekendTeam < 0) thisWeekendTeam = pickBest(used, realCount, null);

      // Asignar (con posible split si no hay 1 equipo para 2 días)
      if (realCount === 2 && thisWeekendTeam < 0) {
        thisWeekendTeam = assignTwoDaySlot([wk[5], wk[6]], used, null);
      } else if (thisWeekendTeam >= 0) {
        assignSlot(thisWeekendTeam, [wk[5], wk[6]]);
      }
      if (thisWeekendTeam >= 0) {
        used.add(thisWeekendTeam);
        lastSlotTeam.weekend = thisWeekendTeam;
        recentWeekends.push(thisWeekendTeam);
        weekendIdx++;

        // GESTIÓN DE MATERIALES: alternar Alvaro/Martín cada finde no-feria.
        // Si el último fue ALVARO, este finde es MARTIN, y viceversa.
        // (en feria no se asigna G.MAT — la lógica los considera "extras" ahí)
        const currentGmat = lastGmat === 'ALVARO' ? 'MARTIN' : 'ALVARO';
        if (hasSat && wk[5] !== null) {
          if (!newData[String(wk[5])]) newData[String(wk[5])] = [];
          newData[String(wk[5])].push([currentGmat, null]);
        }
        if (hasSun && wk[6] !== null) {
          if (!newData[String(wk[6])]) newData[String(wk[6])] = [];
          newData[String(wk[6])].push([currentGmat, null]);
        }
        lastGmat = currentGmat;
      }
    } else if (weekIdx === 0 && preAssignedSlotType === 'satSun') {
      // Slot Sáb-Dom ya pre-asignado (día 1 = Domingo, continúa el slot del mes anterior)
      thisWeekendTeam = preAssignedTeamIdx;
      lastSlotTeam.weekend = preAssignedTeamIdx;
      // v82: el G.MAT también continúa. La pre-asignación descarta los slots de
      // G.MAT del sábado, así que el domingo 1 quedaba sin gestión de materiales
      // (ej: noviembre 2026). Se repite quien la hizo el sábado; la alternancia
      // sigue normal el finde siguiente.
      const satGmat = findGmatSlot(prevData[String(prevDaysInMonth)]);
      const gmat = satGmat ? satGmat.name : lastGmat;
      if (gmat && wk[6] !== null) {
        if (!newData[String(wk[6])]) newData[String(wk[6])] = [];
        newData[String(wk[6])].push([gmat, null]);
      }
    }

    weekendTeams[weekIdx] = thisWeekendTeam;
  });

  // Segunda pasada: días de semana, sabiendo ya quién hace cada finde.
  // v87: se corre varias veces (con distintos desempates) y se queda la que menos
  // reglas tuvo que aflojar. El primer intento es el de siempre, sin desempate.
  function runWeekdayPass() {
  weeks.forEach((wk, weekIdx) => {
    _curWeek = weekIdx;
    const used = new Set();
    if (weekIdx === 0 && preAssignedDay1) used.add(preAssignedTeamIdx);
    const thisWeekendTeam = weekendTeams[weekIdx];
    if (thisWeekendTeam >= 0) used.add(thisWeekendTeam);

    // Personas que trabajaron el viernes de la semana calendario anterior.
    const prevFridayPeople = peopleOnPrevWeekFriday(weekMondayDate(wk));
    const prevWeekendTeams = teamsWithAnyMember(peopleOnPrevWeekend(weekMondayDate(wk)));

    // === Asignación de un slot de días de semana, con relajación POR CAPAS ===
    // v78: antes, si todas las restricciones chocaban, el día quedaba VACÍO y
    // sólo se avisaba con un toast que desaparecía. Pasaba seguido: en 12 meses
    // de prueba quedaban 14 días sin turno, y no por falta de cupo (los equipos
    // llegaban a 4 días teniendo 5 disponibles) sino porque las reglas se
    // bloqueaban entre sí sobre el final del mes.
    //
    // Ahora se intenta con todas las reglas puestas y, si no hay candidato, se
    // van aflojando de la MÁS DÉBIL a la MÁS FUERTE, registrando cuál se aflojó
    // para poder mostrárselo al usuario. Nunca se relajan: equipo ya usado esta
    // semana, cumpleaños y ausencias.
    function assignWeekdaySlot(slotName, days, sameSlotTeam) {
      const realDays = days.filter(d => d !== null && !isSkipDay(y, m, d));
      if (realDays.length === 0) return -1;
      const addDays = realDays.length;
      const feriado = realDays.some(d => isHoliday(y, m, d));

      // NUNCA se relajan: equipo ya usado esta semana, cumpleaños, ausencias y
      // el descanso post-viernes. Este último es la regla más importante del
      // turnero, así que preferimos pasarnos del cupo de un equipo antes que
      // romperla (y, en el peor caso, dejar el día vacío para que lo resuelva
      // una persona).
      const base = new Set(used);
      teamsBlockedByBirthday(days).forEach(i => base.add(i));
      teamsBlockedByAbsence(days).forEach(i => base.add(i));
      teamsWithAnyMember(prevFridayPeople).forEach(i => base.add(i));

      // Capas ordenadas de la más débil (se afloja primero) a la más fuerte.
      const layers = [];
      if (sameSlotTeam >= 0) {
        layers.push({ label: 'rotación de slot', set: new Set([sameSlotTeam]) });
      }
      // v82: el descanso post-finde es sólo Lun-Mar (sáb-dom-lun-mar serían 4 días
      // seguidos). Antes se aplicaba también a Mié-Jue y Viernes: más estricto que
      // la regla y que el informe, lo que trababa el final de mes y obligaba a
      // partir slots o pasarse de cupo.
      if (slotName === 'monTue' && prevWeekendTeams.size > 0) {
        layers.push({ label: 'descanso post-finde', set: new Set(prevWeekendTeams) });
      }
      if (weekIdx === 0 && postFeriaRestTeams.size > 0) {
        layers.push({ label: 'descanso post-feria', set: new Set(postFeriaRestTeams) });
      }

      const preferAvoid = new Set();
      teams.forEach((_, i) => {
        if (teamLastWeekdaySlot[i] === slotName) preferAvoid.add(i);
      });

      const commit = (idx, relaxed) => {
        if (relaxed.length > 0) relaxLog.push({ days: realDays.slice(), rules: relaxed });
        used.add(idx);
        lastSlotTeam[slotName] = idx;
        teamLastWeekdaySlot[idx] = slotName;
        return idx;
      };
      // Slot partido: cada día a un equipo distinto. Los DOS quedan marcados como
      // usados en la semana (antes sólo el último, y el primero podía repetir).
      const commitSplit = (picks, relaxed) => {
        picks.forEach((i, k) => {
          assignSlot(i, [realDays[k]]);
          used.add(i);
          teamLastWeekdaySlot[i] = slotName;
        });
        return commit(picks[picks.length - 1], relaxed);
      };

      for (let drop = 0; drop <= layers.length; drop++) {
        const ex = new Set(base);
        for (let i = drop; i < layers.length; i++) layers[i].set.forEach(v => ex.add(v));
        const relaxed = layers.slice(0, drop).map(l => l.label);

        const idx = pickBest(ex, addDays, preferAvoid, { feriado });
        if (idx >= 0) {
          assignSlot(idx, days);
          return commit(idx, relaxed);
        }

        // Con todo relajado, probar partir el slot entre dos equipos distintos.
        // v82: sólo si se cubren LOS DOS días. Antes, si el segundo no tenía
        // candidato, el primero quedaba asignado, el otro vacío, y no se probaba
        // el recurso de pasarse del cupo (ej: jueves 27/5/2027 sin turno).
        if (drop === layers.length && addDays === 2) {
          const picks = planSplit(realDays, ex, preferAvoid, { feriado });
          if (picks) return commitSplit(picks, [...relaxed, 'slot partido en dos equipos']);
        }
      }

      // Último recurso antes de dejar el día vacío: pasarse del cupo del equipo.
      const allLayers = layers.map(l => l.label);
      const idxCap = pickBest(base, addDays, preferAvoid, { ignoreCap: true, feriado });
      if (idxCap >= 0) {
        assignSlot(idxCap, days);
        return commit(idxCap, [...allLayers, 'cupo máximo del equipo']);
      }
      if (addDays === 2) {
        const picks = planSplit(realDays, base, preferAvoid, { ignoreCap: true, feriado });
        if (picks) return commitSplit(picks, [...allLayers, 'slot partido en dos equipos', 'cupo máximo del equipo']);
      }

      realDays.forEach(d => unassignedDays.push(d));
      return -1;
    }

    // === Slot Lun-Mar ===
    const hasMon = wk[0] !== null, hasTue = wk[1] !== null;
    if ((hasMon || hasTue) && !(weekIdx === 0 && preAssignedSlotType === 'monTue')) {
      assignWeekdaySlot('monTue', [wk[0], wk[1]], lastSlotTeam.monTue);
    } else if (weekIdx === 0 && preAssignedSlotType === 'monTue') {
      // Slot Lun-Mar ya pre-asignado (día 1 = Martes, continúa)
      lastSlotTeam.monTue = preAssignedTeamIdx;
      teamLastWeekdaySlot[preAssignedTeamIdx] = 'monTue';
    }

    // === Slot Mié-Jue ===
    const hasWed = wk[2] !== null, hasThu = wk[3] !== null;
    if ((hasWed || hasThu) && !(weekIdx === 0 && preAssignedSlotType === 'wedThu')) {
      assignWeekdaySlot('wedThu', [wk[2], wk[3]], lastSlotTeam.wedThu);
    } else if (weekIdx === 0 && preAssignedSlotType === 'wedThu') {
      lastSlotTeam.wedThu = preAssignedTeamIdx;
      teamLastWeekdaySlot[preAssignedTeamIdx] = 'wedThu';
    }

    // === Slot Viernes ===
    const hasFri = wk[4] !== null;
    if (hasFri) {
      assignWeekdaySlot('fri', [wk[4]], lastSlotTeam.fri);
    }

    // Los descansos post-viernes y post-finde no se arrastran como estado: la
    // semana que viene los lee directamente de newData / prevData.
  });
  }

  // Cuánto "costó" un intento: reglas aflojadas (las más importantes pesan más)
  // y días sin cubrir.
  const RELAX_COST = { 'cupo máximo del equipo': 5, 'descanso post-finde': 4,
    'slot partido en dos equipos': 3, 'descanso post-feria': 2, 'rotación de slot': 1 };
  const snap = {
    data: deepCopy(newData), usage: usage.slice(), fer: feriadosNow.slice(),
    lastSlot: { ...lastSlotTeam }, lastWeekday: { ...teamLastWeekdaySlot },
    relax: relaxLog.length, unassigned: unassignedDays.length,
  };
  const restore = () => {
    Object.keys(newData).forEach(k => delete newData[k]);
    Object.assign(newData, deepCopy(snap.data));
    snap.usage.forEach((v, i) => { usage[i] = v; });
    snap.fer.forEach((v, i) => { feriadosNow[i] = v; });
    Object.keys(lastSlotTeam).forEach(k => { lastSlotTeam[k] = snap.lastSlot[k]; });
    Object.keys(teamLastWeekdaySlot).forEach(k => delete teamLastWeekdaySlot[k]);
    Object.assign(teamLastWeekdaySlot, snap.lastWeekday);
    relaxLog.length = snap.relax;
    unassignedDays.length = snap.unassigned;
  };
  const attemptCost = () =>
    relaxLog.slice(snap.relax).reduce((a, e) => a + e.rules.reduce((b, r) => b + (RELAX_COST[r] || 1), 0), 0) +
    (unassignedDays.length - snap.unassigned) * 50;
  const ATTEMPTS = 40;
  let best = null;
  for (let at = 0; at < ATTEMPTS; at++) {
    if (at > 0) restore();
    _attempt = at;
    runWeekdayPass();
    const c = attemptCost();
    if (!best || c < best.cost) best = { at, cost: c };
    if (c === 0) break;
  }
  if (best.at !== _attempt) {
    restore();
    _attempt = best.at;
    runWeekdayPass();
  }

  // Guardar mes
  state.data = newData;
  saveMonthData(y, m, newData);
  saveWeekendRotation(weekendIdx);
  saveRecentWeekends(recentWeekends);

  state.selectedDay = null;
  rerenderActiveView(); renderDetail();

  // v78: en vez de un toast que se va en 3 segundos, se abre el informe de
  // reglas con lo que quedó pendiente. Si salió todo limpio, sólo el toast.
  // Se guarda con la clave del mes: el informe de OTRO mes no debe mostrar las
  // reglas que se aflojaron acá.
  state._lastRelaxLog = { key: `${y}-${m}`, log: relaxLog };
  const report = validateMonth(y, m, { relaxLog });
  if (report.issues.length > 0) {
    showToast('Turnos generados — revisá el informe');
    openValidateModal(report);
  } else {
    showToast('✅ Turnos generados, sin conflictos');
  }
}

// ---------- Validador de reglas ----------
// Audita un mes ya generado (o cargado a mano) contra las reglas del turnero.
// Trabaja sobre los DATOS GUARDADOS, no sobre el estado interno del generador,
// así que también detecta problemas introducidos editando días a mano.
// Mira el mes anterior y el siguiente para las reglas que cruzan semanas.
const VALIDATE_SEVERITY = { error: 0, warn: 1, info: 2 };

// v84: todas las reglas que revisa el informe, en el orden en que se muestran.
// `key` coincide con el nombre que usa validateMonth al registrar un problema.
// `regular`: sólo aplica a meses que no son de feria. `postFeria`: sólo feb/ago.
const VALIDATE_RULES = [
  { key: 'Día sin turno', name: 'Todos los días tienen equipo', desc: 'Salvo la feria judicial. Los feriados también se cubren.' },
  { key: 'Descanso post-viernes', name: 'Descanso post-viernes', desc: 'Quien trabaja un viernes no vuelve de lunes a viernes de la semana siguiente.' },
  { key: 'Descanso post-finde', name: 'Descanso post-finde', desc: 'Quien hace sábado/domingo no trabaja el lunes y martes siguientes.' },
  { key: 'Un bloque por semana', name: 'Un bloque por semana', desc: 'Cada equipo hace un solo bloque (Lun-Mar, Mié-Jue, Vie o finde) por semana.', regular: true },
  { key: 'Bloques completos', name: 'Bloques completos', desc: 'Lun-Mar y Mié-Jue los hace el mismo equipo los dos días.', regular: true },
  { key: 'Rotación de bloque', name: 'Rotación de bloque', desc: 'Un equipo no repite el mismo bloque dos semanas seguidas.', regular: true },
  { key: 'Rotación de findes', name: 'Rotación de findes', desc: `Un equipo por finde hasta completar todos: nadie repite hasta que pasen ${WEEKEND_RECENT_MIN_GAP} findes. Enero y julio (feria) no cuentan.`, regular: true },
  { key: 'Gestión de materiales', name: 'Gestión de materiales', desc: 'Todos los findes tienen G. MAT. y se alternan ALVARO / MARTIN.', regular: true },
  { key: 'Cupo excedido', name: 'Cupo por equipo', desc: 'Ningún equipo supera su cupo de días del mes.' },
  { key: 'Cumpleaños', name: 'Cumpleaños', desc: 'Nadie trabaja el día de su cumpleaños.' },
  { key: 'Ausencia', name: 'Ausencias', desc: 'Nadie está de turno en un día que figura ausente.' },
];

function validateMonth(y, m, opts = {}) {
  const cfg = loadGenConfig();
  const teams = cfg.teams || [];
  const issues = [];
  const dim = new Date(y, m, 0).getDate();

  const add = (severity, rule, day, text) => issues.push({ severity, rule, day, text });

  // --- Línea de tiempo continua: mes anterior + este + siguiente ---
  // Necesaria para las reglas "semana siguiente", que cruzan el borde del mes.
  const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1;
  const nextY = m === 12 ? y + 1 : y, nextM = m === 12 ? 1 : m + 1;
  const dataOf = (yy, mm) =>
    (yy === state.year && mm === state.month) ? state.data : loadMonthData(yy, mm);

  const timeline = [];
  [[prevY, prevM], [y, m], [nextY, nextM]].forEach(([yy, mm]) => {
    const data = dataOf(yy, mm);
    const n = new Date(yy, mm, 0).getDate();
    for (let d = 1; d <= n; d++) {
      const people = [];
      (data[String(d)] || []).forEach(slot => {
        if (!slot) return;
        [slot[0], slot[1]].forEach(nm => {
          if (nm && !GESTION_MATERIALES.includes(nm)) people.push(nm);
        });
      });
      timeline.push({ y: yy, m: mm, d, dt: new Date(yy, mm - 1, d), people, isCurrent: mm === m && yy === y });
    }
  });

  const mondayOf = (dt) => {
    const x = new Date(dt);
    x.setDate(dt.getDate() - ((dt.getDay() + 6) % 7));
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  };
  const WEEK = 7 * 24 * 3600 * 1000;
  const fmt = (x) => `${['dom','lun','mar','mié','jue','vie','sáb'][x.dt.getDay()]} ${x.d}/${x.m}`;

  // === R1: descanso post-viernes (PERSONA) ===
  // Quien trabaja un viernes no vuelve de lunes a viernes de la semana siguiente.
  // El fin de semana sí está permitido.
  timeline.filter(x => x.dt.getDay() === 5 && x.m !== 1 && x.m !== 7).forEach(vie => {
    const nextWeek = mondayOf(vie.dt) + WEEK;
    vie.people.forEach(p => {
      timeline.forEach(x => {
        const dow = x.dt.getDay();
        if (dow === 0 || dow === 6) return;
        if (mondayOf(x.dt) !== nextWeek) return;
        if (!x.people.includes(p)) return;
        if (!vie.isCurrent && !x.isCurrent) return;   // ambos fuera del mes: no es asunto nuestro
        add('error', 'Descanso post-viernes', x.isCurrent ? x.d : vie.d,
          `${p} trabaja el viernes ${fmt(vie)} y vuelve el ${fmt(x)}`);
      });
    });
  });

  // === R2: descanso post-finde (PERSONA) ===
  // Quien hace sábado/domingo no arranca el lunes o martes siguiente
  // (evita 4 días seguidos: sáb-dom-lun-mar).
  timeline.filter(x => x.dt.getDay() === 6 && x.m !== 1 && x.m !== 7).forEach(sab => {
    const nextWeek = mondayOf(sab.dt) + WEEK;
    const finde = new Set(sab.people);
    const dom = timeline.find(x => x.dt.getTime() === sab.dt.getTime() + 24 * 3600 * 1000);
    if (dom) dom.people.forEach(p => finde.add(p));
    finde.forEach(p => {
      timeline.forEach(x => {
        const dow = x.dt.getDay();
        if (dow !== 1 && dow !== 2) return;
        if (mondayOf(x.dt) !== nextWeek) return;
        if (!x.people.includes(p)) return;
        if (!sab.isCurrent && !x.isCurrent) return;
        add('warn', 'Descanso post-finde', x.isCurrent ? x.d : sab.d,
          `${p} hace el finde del ${fmt(sab)} y vuelve el ${fmt(x)}`);
      });
    });
  });

  // === R3: días sin turno asignado (ignora la feria judicial; los feriados se trabajan) ===
  const data = dataOf(y, m);
  for (let d = 1; d <= dim; d++) {
    if (isSkipDay(y, m, d)) continue;
    const slots = data[String(d)] || [];
    const hasReal = slots.some(s => s && (s[0] || s[1]) &&
      ![s[0], s[1]].every(n => !n || GESTION_MATERIALES.includes(n)));
    if (!hasReal) {
      add('error', 'Día sin turno', d, `El día ${d} no tiene ningún equipo asignado`);
    }
  }

  // === R4: cupo máximo por equipo ===
  // v82: con la rotación automática activa, el cupo de cada equipo es el rotado
  // (el mismo que usó el generador), no el de la configuración. Antes el informe
  // marcaba "cupo excedido" a equipos que estaban dentro de su cupo rotado.
  const maxes = capsForMonth(teams, y, m);
  const usage = teams.map(() => 0);
  for (let d = 1; d <= dim; d++) {
    const main = (data[String(d)] || [])[0];
    if (!main) continue;
    const idx = teamIdxForSlotFlexible(main, teams);
    if (idx >= 0) usage[idx]++;
  }
  teams.forEach((t, i) => {
    const max = maxes[i] || 0;
    if (max > 0 && usage[i] > max) {
      add('warn', 'Cupo excedido', null,
        `${t.a} + ${t.b} tiene ${usage[i]} días y su cupo es ${max}`);
    }
  });

  // === R5: cumpleaños trabajando ===
  for (let d = 1; d <= dim; d++) {
    const bd = birthdaysOn(y, m, d);
    if (bd.length === 0) continue;
    const dayPeople = timeline.find(x => x.isCurrent && x.d === d)?.people || [];
    bd.filter(p => dayPeople.includes(p)).forEach(p => {
      add('warn', 'Cumpleaños', d, `${p} está de turno el día ${d} y es su cumpleaños`);
    });
  }

  // === R6: ausencia planificada trabajando ===
  const absences = loadAbsences();
  if (absences.length > 0) {
    for (let d = 1; d <= dim; d++) {
      const absent = absentPeopleOn(y, m, d, absences);
      if (absent.size === 0) continue;
      const dayPeople = timeline.find(x => x.isCurrent && x.d === d)?.people || [];
      dayPeople.filter(p => absent.has(p)).forEach(p => {
        add('error', 'Ausencia', d, `${p} está de turno el día ${d} pero figura ausente`);
      });
    }
  }

  // === v84: reglas de estructura del turnero ===
  const shortName = (i) => [teams[i].a, teams[i].b].filter(Boolean).join(' + ');
  const mainTeam = (dd) => {
    const main = (data[String(dd)] || [])[0];
    return main ? teamIdxForSlotFlexible(main, teams) : -1;
  };
  const blockOf = (dow) => (dow === 1 || dow === 2) ? 'monTue'
    : (dow === 3 || dow === 4) ? 'wedThu' : dow === 5 ? 'fri' : 'weekend';
  const BLOCK_NAME = { monTue: 'Lun-Mar', wedThu: 'Mié-Jue', fri: 'Viernes', weekend: 'Sáb-Dom' };
  const isFeriaMonth = (m === 1 || m === 7);

  if (!isFeriaMonth) {
    // R8: un equipo, un solo bloque por semana (Lun-Dom)
    const weeks = {};
    for (let d = 1; d <= dim; d++) {
      const idx = mainTeam(d);
      if (idx < 0) continue;
      const dt = new Date(y, m - 1, d);
      const wk = mondayOf(dt);
      const blk = blockOf(dt.getDay());
      if (!weeks[wk]) weeks[wk] = {};
      if (!weeks[wk][idx]) weeks[wk][idx] = { blocks: new Set(), day: d };
      weeks[wk][idx].blocks.add(blk);
    }
    Object.values(weeks).forEach(w => Object.keys(w).forEach(idx => {
      const e = w[idx];
      if (e.blocks.size > 1) {
        add('error', 'Un bloque por semana', e.day,
          `${shortName(idx)} hace ${[...e.blocks].map(b => BLOCK_NAME[b]).join(' y ')} en la misma semana`);
      }
    }));

    // R9: bloques de 2 días con el mismo equipo (Lun-Mar y Mié-Jue)
    for (let d = 1; d < dim; d++) {
      const dow = new Date(y, m - 1, d).getDay();
      if (dow !== 1 && dow !== 3) continue;
      if (isSkipDay(y, m, d) || isSkipDay(y, m, d + 1)) continue;
      const a = mainTeam(d), b = mainTeam(d + 1);
      if (a >= 0 && b >= 0 && a !== b) {
        add('warn', 'Bloques completos', d,
          `${BLOCK_NAME[blockOf(dow)]} ${d}-${d + 1} partido entre ${shortName(a)} y ${shortName(b)}`);
      }
    }

    // R10: rotación de bloque — mismo equipo, mismo bloque, dos semanas seguidas
    const byBlock = {};
    for (let d = 1; d <= dim; d++) {
      const dt = new Date(y, m - 1, d);
      const blk = blockOf(dt.getDay());
      if (blk === 'weekend') continue;
      const idx = mainTeam(d);
      if (idx < 0) continue;
      const wk = mondayOf(dt);
      const prev = byBlock[blk + (wk - WEEK)];
      if (prev === idx && !byBlock['_r' + blk + wk]) {
        byBlock['_r' + blk + wk] = true;
        add('warn', 'Rotación de bloque', d,
          `${shortName(idx)} repite ${BLOCK_NAME[blk]} dos semanas seguidas`);
      }
      byBlock[blk + wk] = idx;
    }

    // R11: un equipo no repite finde hasta pasados 6 findes
    const hist = rebuildHistoryFromMonths(y, m);
    const seq = hist.recentWeekends.slice();
    let lastGmat = hist.lastGmat;
    for (let d = 1; d <= dim; d++) {
      const dt = new Date(y, m - 1, d);
      const sunAfterFeria = d === 1 && dt.getDay() === 0 && (m === 2 || m === 8);
      if (sunAfterFeria) {
        const idx = mainTeam(1);
        if (idx >= 0) seq.push(idx);
        const g = findGmatSlot(data['1']);
        if (g) lastGmat = g.name;
        continue;
      }
      if (dt.getDay() !== 6) continue;
      const idx = mainTeam(d);
      if (idx >= 0) {
        const last = seq.lastIndexOf(idx);
        if (last >= 0 && seq.length - last <= WEEKEND_RECENT_MIN_GAP) {
          add('warn', 'Rotación de findes', d,
            `${shortName(idx)} repite finde el sáb ${d}: lo hizo hace ${seq.length - last} finde(s) y tienen que pasar ${WEEKEND_RECENT_MIN_GAP}`);
        }
        seq.push(idx);
      }
      // R12: gestión de materiales en el finde, alternando ALVARO / MARTIN
      const sat = findGmatSlot(data[String(d)]);
      if (!isSkipDay(y, m, d)) {
        if (!sat) add('warn', 'Gestión de materiales', d, `El sáb ${d} no tiene G. MAT.`);
        else if (lastGmat && sat.name === lastGmat) {
          add('warn', 'Gestión de materiales', d, `${sat.name} repite G. MAT. dos findes seguidos (sáb ${d})`);
        }
      }
      if (d + 1 <= dim && !isSkipDay(y, m, d + 1)) {
        const sun = findGmatSlot(data[String(d + 1)]);
        if (!sun) add('warn', 'Gestión de materiales', d + 1, `El dom ${d + 1} no tiene G. MAT.`);
        else if (sat && sun.name !== sat.name) {
          add('info', 'Gestión de materiales', d + 1, `El finde ${d}-${d + 1} tiene G. MAT. distinto cada día`);
        }
      }
      if (sat) lastGmat = sat.name;
    }
    if (new Date(y, m - 1, 1).getDay() === 0 && !isSkipDay(y, m, 1) && !findGmatSlot(data['1'])) {
      add('warn', 'Gestión de materiales', 1, 'El dom 1 no tiene G. MAT.');
    }

  }

  // === R7: reglas que el generador tuvo que aflojar ===
  (opts.relaxLog || []).forEach(entry => {
    add('info', 'Regla relajada', entry.days[0],
      `Día(s) ${entry.days.join(', ')}: hubo que aflojar ${entry.rules.join(' + ')} para no dejarlos vacíos`);
  });

  issues.sort((a, b) =>
    (VALIDATE_SEVERITY[a.severity] - VALIDATE_SEVERITY[b.severity]) || ((a.day || 0) - (b.day || 0)));

  return {
    y, m, issues, isFeriaMonth: (m === 1 || m === 7), isPostFeria: (m === 2 || m === 8),
    errors: issues.filter(i => i.severity === 'error').length,
    warns: issues.filter(i => i.severity === 'warn').length,
    infos: issues.filter(i => i.severity === 'info').length,
  };
}

// Escapa texto antes de meterlo en innerHTML. Los nombres de personas son
// editables por el usuario, así que no confiamos en su contenido.
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Abre el informe. Sin argumento, valida el mes actual en pantalla.
function openValidateModal(report) {
  const stored = state._lastRelaxLog;
  const relaxLog = (stored && stored.key === `${state.year}-${state.month}`) ? stored.log : [];
  const rep = report || validateMonth(state.year, state.month, { relaxLog });
  const modal = document.getElementById('validate-modal');
  const sub = document.getElementById('validate-sub');
  const list = document.getElementById('validate-list');
  const label = `${MES_NAMES[rep.m - 1]} ${rep.y}`;

  const icon = { error: '⛔', warn: '⚠️', info: 'ℹ️' };
  const itemHtml = (it) => `
      <div class="validate-item validate-${it.severity}" data-day="${it.day == null ? '' : it.day}">
        <span class="validate-icon">${icon[it.severity]}</span>
        <span class="validate-body"><small>${escapeHtml(it.text)}</small></span>
        ${it.day != null ? '<span class="validate-go">ver ›</span>' : ''}
      </div>`;

  // v84: checklist con TODAS las reglas y si se cumplen o no en el mes.
  let ok = 0, applicable = 0;
  const rows = VALIDATE_RULES.map(rule => {
    const na = (rule.regular && rep.isFeriaMonth) || (rule.postFeria && !rep.isPostFeria);
    const its = rep.issues.filter(i => i.rule === rule.key);
    let status, cls;
    if (na) { status = '➖'; cls = 'na'; }
    else {
      applicable++;
      if (its.some(i => i.severity === 'error')) { status = '⛔'; cls = 'error'; }
      else if (its.some(i => i.severity === 'warn')) { status = '⚠️'; cls = 'warn'; }
      else { status = '✅'; cls = 'ok'; ok++; }
    }
    const count = its.length > 0 ? `<span class="rule-count">${its.length}</span>` : '';
    const head = `
        <span class="rule-status">${status}</span>
        <span class="rule-text"><b>${escapeHtml(rule.name)}</b><small>${na ? 'No aplica este mes' : escapeHtml(rule.desc)}</small></span>
        ${count}`;
    if (its.length === 0) return `<div class="rule-row rule-${cls}">${head}</div>`;
    return `<details class="rule-row rule-${cls}" ${cls === 'error' ? 'open' : ''}>
        <summary>${head}</summary>
        <div class="rule-items">${its.map(itemHtml).join('')}</div>
      </details>`;
  });
  const notes = rep.issues.filter(i => i.rule === 'Regla relajada');
  if (notes.length > 0) {
    rows.push(`<details class="rule-row rule-info">
        <summary><span class="rule-status">ℹ️</span>
        <span class="rule-text"><b>Reglas aflojadas al generar</b><small>Dónde el generador tuvo que ceder para no dejar días vacíos.</small></span>
        <span class="rule-count">${notes.length}</span></summary>
        <div class="rule-items">${notes.map(itemHtml).join('')}</div>
      </details>`);
  }
  sub.textContent = ok === applicable
    ? `${label}: se cumplen las ${applicable} reglas. ✅`
    : `${label}: se cumplen ${ok} de ${applicable} reglas. Tocá una regla para ver el detalle.`;
  list.innerHTML = rows.join('');

  // Tocar un ítem lleva al día señalado
  list.querySelectorAll('.validate-item').forEach(el => {
    const day = el.dataset.day;
    if (!day) return;
    el.classList.add('validate-clickable');
    el.addEventListener('click', () => {
      modal.classList.add('hidden');
      state.year = rep.y; state.month = rep.m;
      reloadCurrentMonth();
      state.selectedDay = parseInt(day, 10);
      state.view = 'month';
      switchView('month');
      renderDetail();
      setTimeout(() => {
        document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 50);
    });
  });

  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('validate-modal-close').onclick = close;
  document.getElementById('validate-close-btn').onclick = close;
  modal.querySelector('.modal-backdrop').onclick = close;
}

// ---------- Modal: link de solo lectura ----------
async function openShareLinkModal() {
  const modal = document.getElementById('share-modal');
  const body = document.getElementById('share-body');
  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  document.getElementById('share-modal-close').onclick = close;
  document.getElementById('share-close-btn').onclick = close;
  modal.querySelector('.modal-backdrop').onclick = close;

  if (!_fbUser || !_fbDb) {
    body.innerHTML = `<div class="share-warn">
      <b>Primero conectá la sincronización en la nube</b>
      <span>El link de solo lectura lee el calendario desde Firebase. Andá a
      ⚙️ Ajustes → Sincronización en la nube y conectate, después volvé acá.</span>
    </div>`;
    return;
  }

  body.innerHTML = '<div class="share-warn"><b>Publicando calendario…</b></div>';
  const ok = await publishPublicSnapshot({ create: true });
  const link = buildViewerLink();

  if (!ok || !link) {
    body.innerHTML = `<div class="share-warn share-error">
      <b>No se pudo publicar</b>
      <span>Lo más probable es que falten las reglas de Firebase. Copiá esto en
      Realtime Database → Reglas:</span>
      <pre class="share-rules">${escapeHtml(FIREBASE_RULES_SNIPPET)}</pre>
    </div>`;
    return;
  }

  const cfg = loadFirebaseConfig();
  const fb = (cfg && cfg.firebase) || {};
  const esCorto = link.includes('#v=');
  const snippet = `const PUBLIC_FIREBASE_CONFIG = {
  apiKey: '${fb.apiKey || ''}',
  authDomain: '${fb.authDomain || ''}',
  databaseURL: '${fb.databaseURL || ''}',
  projectId: '${fb.projectId || ''}',
};`;

  const bloqueAcortar = esCorto ? '' : `
    <details class="share-details" open>
      <summary>✂️ Acortar el link (queda en ~70 caracteres)</summary>
      <div class="share-note">
        El link es largo porque lleva la config de Firebase adentro. Si la dejás
        fija en el código, sólo viaja el identificador.
        <br><br>
        Editá <b>data.js</b> en GitHub y reemplazá el bloque
        <code>PUBLIC_FIREBASE_CONFIG</code> por esto:
      </div>
      <pre class="share-rules">${escapeHtml(snippet)}</pre>
      <div class="share-note">
        Estos 4 valores <b>no son secretos</b> — cualquiera que abra el link ya
        los ve. Lo que protege los datos son las reglas de la base.
        <b>No confundir</b> con <code>AUTO_CONNECT_FIREBASE</code>, que lleva tu
        email y contraseña y no hay que completarlo.
      </div>
      <button id="share-copy-snippet" class="modal-btn secondary">📋 Copiar bloque</button>
    </details>`;

  body.innerHTML = `
    <div class="share-linkbox">
      <input type="text" id="share-link-input" readonly value="${escapeHtml(link)}">
      <button id="share-copy" class="modal-btn primary">📋 Copiar</button>
    </div>
    <div class="share-len">${link.length} caracteres${esCorto ? ' · formato corto ✅' : ''}</div>
    <div class="share-note">
      <b>Qué ve quien abra este link:</b> solo el calendario, en modo lectura.
      No puede generar, editar ni borrar nada. Se actualiza solo cada vez que
      guardás cambios, así que <b>el link no cambia nunca</b> — mandalo una vez.
    </div>
    ${bloqueAcortar}
    <div class="share-note">
      <b>📅 Meses que se ven en el link</b> — los que no están tildados son <b>borrador</b>:
      podés probar configuraciones tranquilo, nadie los ve hasta que los publiques.
      <div id="share-months" class="share-months">${shareMonthsHtml()}</div>
    </div>
    <div class="share-note share-note-warn">
      <b>Ojo:</b> cualquiera que tenga el link ve el calendario, sin contraseña.
      No se comparte tu configuración, contraseñas, ausencias ni cumpleaños — sólo
      turnos, reemplazos, feriados y colores. Compartilo sólo con gente de confianza.
    </div>
    <div class="share-note">
      <b>¿Se filtró el link?</b> Cambialo: el viejo deja de andar para todos y hay que
      mandar el nuevo. Si usás el Centro de Control, conviene cambiarlo desde ahí
      (Turnos → 🔗 Compartir link) así el panel toma el nuevo solo.
      <br><br><button id="share-revoke" class="modal-btn secondary">🔄 Cambiar link (anula el anterior)</button>
    </div>
    <details class="share-details">
      <summary>¿No funciona? Reglas de Firebase necesarias</summary>
      <pre class="share-rules">${escapeHtml(FIREBASE_RULES_SNIPPET)}</pre>
    </details>`;

  const copiar = async (texto, msg) => {
    try {
      await navigator.clipboard.writeText(texto);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = texto;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(msg);
  };
  document.getElementById('share-copy').onclick = () => copiar(link, '📋 Link copiado');
  document.getElementById('share-months').onchange = (ev) => {
    const cb = ev.target.closest('input[data-mk]'); if (!cb) return;
    setMonthPublished(cb.dataset.mk, cb.checked);
    cb.parentElement.classList.toggle('on', cb.checked);
    renderPubBar();
    showToast(cb.checked ? '🌐 Mes publicado' : '🔒 Mes en borrador');
  };
  document.getElementById('share-revoke').onclick = async () => {
    if (!confirm('¿Cambiar el link?\n\nEl link actual deja de andar para todos los que lo tengan y vas a tener que mandar el nuevo.')) return;
    try {
      const r = await revokeShareLink();
      if (!r) return;
      openShareLinkModal();
      if (r.noBorrados.length) alert('⚠️ El link nuevo ya anda, pero el viejo no se pudo borrar y sigue mostrando el calendario de antes (no se actualiza más).\n\nBorralo a mano: Firebase Console → proyecto turnos-intervenciones → Realtime Database → public → ' + r.noBorrados.join(', ') + ' → tacho.');
      else showToast('🔄 Link cambiado: el anterior ya no anda');
    } catch (e) {
      console.warn(e);
      const permiso = /PERMISSION_DENIED|permission/i.test((e && (e.code || e.message)) || '');
      alert('No se pudo cambiar el link' + (e && e.paso ? ' (falló al ' + e.paso + ')' : '') + ': ' + (permiso ? 'la base rechazó el cambio (permisos).' : (e && e.message || e)) + '\n\nRevisá que estén las reglas nuevas de Firebase (abajo, en "¿No funciona?"), publicadas en el proyecto turnos-intervenciones.');
    }
  };
  const snipBtn = document.getElementById('share-copy-snippet');
  if (snipBtn) snipBtn.onclick = () => copiar(snippet, '📋 Bloque copiado');
}

// v89: cambiar el link. Borra el calendario publicado en el link viejo (deja de
// andar para todos), lo anota como anulado y publica en uno nuevo.
// v90: las reglas sólo dejan borrar public/<id> si la cuenta tiene anotado ESE id
// en la nube, así que antes de borrar cada link viejo se lo anota. Si uno igual no
// se puede borrar (lo publicó otra cuenta), se sigue con el nuevo y se avisa.
// Cada paso que falla dice cuál fue (e.paso).
async function revokeShareLink() {
  if (!_fbUser || !_fbDb) { showToast('Primero conectá la sincronización en la nube'); return null; }
  const paso = async (nombre, fn) => { try { return await fn(); } catch (e) { e.paso = nombre; throw e; } };
  const base = `users/${_fbUser.uid}/data`;
  const remoto = (await paso('leer la cuenta', () => _fbDb.ref(base).once('value'))).val() || {};
  const deCuenta = remoto[SHARE_ID_KEY] || null;
  const viejos = [...new Set([deCuenta, localStorage.getItem(SHARE_ID_KEY)].filter(x => x && /^[A-Za-z0-9]+$/.test(x)))];
  const nuevo = newShareId();
  const noBorrados = [];
  let anotado = deCuenta;
  for (const v of viejos) {
    try {
      if (anotado !== v) { await _fbDb.ref(`${base}/${SHARE_ID_KEY}`).set(v); anotado = v; }
      await _fbDb.ref(`public/${v}`).set(null);
    } catch (e) { console.warn('[share] no se pudo borrar el link viejo', v, e); noBorrados.push(v); }
  }
  let rev = revokedShareIds();
  try { for (const x of JSON.parse(remoto[SHARE_REVOKED_KEY] || '[]')) if (!rev.includes(x)) rev.push(x); } catch {}
  for (const v of viejos) if (!rev.includes(v)) rev.push(v);
  const revTxt = JSON.stringify(rev.slice(-20));
  await paso('anotar el link nuevo en la cuenta', () => _fbDb.ref(base).update({ [SHARE_ID_KEY]: nuevo, [SHARE_REVOKED_KEY]: revTxt }));
  localStorage.setItem(SHARE_REVOKED_KEY, revTxt);
  localStorage.setItem(SHARE_ID_KEY, nuevo);
  await paso('publicar el calendario en el link nuevo', () => _fbDb.ref(`public/${nuevo}`).set(buildPublicSnapshot()));
  return { nuevo, noBorrados };
}

const FIREBASE_RULES_SNIPPET = `{
  "rules": {
    "users": {
      "$uid": {
        ".read": "$uid === auth.uid",
        ".write": "$uid === auth.uid"
      }
    },
    "public": {
      "$sid": {
        ".read": true,
        ".write": "auth != null && $sid.length >= 14 && root.child('users').child(auth.uid).child('data').child('turnos:share_id').val() === $sid && (!data.exists() || data.child('_owner').val() === auth.uid)",
        ".validate": "newData.child('_owner').val() === auth.uid"
      }
    }
  }
}`;

// ---------- Install prompt ----------
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.getElementById('install-btn').classList.remove('hidden');
});
async function triggerInstall() {
  if (!deferredInstallPrompt) {
    showToast('Para instalar, usá el menú de tu navegador');
    return;
  }
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  if (outcome === 'accepted') showToast('Instalación iniciada');
  deferredInstallPrompt = null;
  document.getElementById('install-btn').classList.add('hidden');
}

// ---------- Wire up ----------
function wireUp() {
  document.getElementById('prev').addEventListener('click', navPrev);
  document.getElementById('next').addEventListener('click', navNext);

  const titleBtn = document.getElementById('title-btn');
  const picker = document.getElementById('picker');
  titleBtn.addEventListener('click', () => {
    picker.classList.toggle('hidden');
    renderPicker();
  });
  document.getElementById('today-btn').addEventListener('click', goToday);
  document.getElementById('hoy-btn').addEventListener('click', goToday);

  // View toggle
  document.querySelectorAll('.vt').forEach(b => {
    b.addEventListener('click', () => switchView(b.dataset.view));
  });

  // Filtros
  document.getElementById('filter-person').addEventListener('change', (e) => {
    applyPersonFilter(e.target.value);
  });
  document.getElementById('filter-team').addEventListener('change', (e) => {
    applyTeamFilter(e.target.value);
  });
  document.getElementById('clear-filters').addEventListener('click', clearAllFilters);

  // Versión
  const v = document.getElementById('app-version');
  if (v) v.textContent = APP_VERSION;

  const menu = document.getElementById('menu');
  // 4 botones de categoría: cada uno abre el menú mostrando sólo su sección
  document.querySelectorAll('.cat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      // v84: Estadísticas es un botón directo, sin menú
      if (btn.dataset.open === 'stats') {
        menu.classList.add('hidden');
        openStatsSettings();
        return;
      }
      const cat = btn.dataset.cat;
      // Ocultar todas las secciones del menú menos la elegida
      menu.querySelectorAll('.menu-section').forEach(s => {
        s.classList.toggle('hidden', s.dataset.section !== cat);
      });
      menu.classList.remove('hidden');
    });
  });
  menu.querySelectorAll('button[data-action]').forEach(btn => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.action;
      menu.classList.add('hidden');
      // Acciones bloqueadas en modo "viewer" (solo lectura). Si el usuario aprieta,
      // mostramos un toast en vez de ejecutar. Solo lectura y configuración del rol
      // están permitidas.
      const EDIT_ACTIONS = ['generate', 'regenerate', 'clear', 'absences',
        'gen-settings', 'mark-month-feria', 'mark-range-feria', 'load-holidays',
        'colors-settings', 'birthdays-settings', 'import',
        // v80: faltaban. Sin esto, un dispositivo en "solo lectura" igual podía
        // pisar la nube con "Guardar como maestro" o cambiarse el rol solo.
        'save-as-master', 'sync-settings', 'toggle-role', 'share-link'];
      if (isViewer() && EDIT_ACTIONS.includes(a)) {
        showToast('🔒 Modo solo lectura activado — no se puede modificar');
        return;
      }
      if (a === 'export') exportData();
      else if (a === 'export-image') openExportImage();
      else if (a === 'import') document.getElementById('import-file').click();
      else if (a === 'clear') clearCurrentMonth();
      else if (a === 'generate') generateMonth();
      else if (a === 'regenerate') {
        // Recorre los desplazamientos 1 … n-1 del rotador de findes (con n equipos,
        // el desplazamiento n es igual a no desplazar). v82: absorbe a la vieja
        // "Variante al azar", que elegía uno de esos mismos desplazamientos al azar.
        const SHUFFLE_KEY = 'turnos:gen_shuffle_offset';
        const n = Math.max(2, (loadGenConfig().teams || []).length);
        const cur = parseInt(localStorage.getItem(SHUFFLE_KEY) || '0', 10);
        const next = (cur % (n - 1)) + 1;
        localStorage.setItem(SHUFFLE_KEY, String(next));
        generateMonth({ shuffleOffset: next });
      }
      // v68: handler único para exportar imagen (openExportImage usa canvas puro,
      // sin dependencias externas).
      else if (a === 'stats') openStatsSettings();
      else if (a === 'validate') openValidateModal();
      else if (a === 'absences') openAbsencesModal();
      else if (a === 'gen-settings') openGenSettings();
      else if (a === 'colors-settings') openColorsSettings();
      else if (a === 'birthdays-settings') openBirthdaysSettings();
      else if (a === 'load-holidays') preloadArgentinaHolidays();
      else if (a === 'mark-month-feria') markWholeMonthAsFeriaJud();
      else if (a === 'mark-range-feria') markRangeAsFeriaJud();
      else if (a === 'share-link') openShareLinkModal();
      else if (a === 'sync-settings') openSyncSettings();
      else if (a === 'save-as-master') saveCalendarAsMaster();
      else if (a === 'check-update') checkForUpdate();
      else if (a === 'install') triggerInstall();
      else if (a === 'toggle-role') toggleUserRole();
    });
  });

  // Modal del generador
  document.getElementById('gen-modal-close').addEventListener('click', closeGenSettings);
  document.querySelector('#gen-modal .modal-backdrop').addEventListener('click', closeGenSettings);
  document.getElementById('gen-add-team').addEventListener('click', () => {
    const cfg = loadGenConfig();
    cfg.teams.push({ a: null, b: null, maxDays: 4 });
    saveGenConfig(cfg);
    renderGenSettings();
  });
  // v64: botón "Auto-balancear cupos para este mes"
  document.getElementById('gen-auto-balance').addEventListener('click', () => {
    const cfg = loadGenConfig();
    if (!cfg.teams.length) return;
    const n = cfg.teams.length;
    const daysInMonth = new Date(state.year, state.month, 0).getDate();
    const monthName = MES_NAMES[state.month - 1];
    // Distribuir daysInMonth en n equipos: cada uno tiene base = floor(D/n)
    // y los primeros (D mod n) reciben +1.
    // Resultado: todos tienen base o base+1, diferencia máxima de 1 día.
    const base = Math.floor(daysInMonth / n);
    const extra = daysInMonth % n;
    // Si la base queda por debajo de 3 (caso extremo con muchísimos equipos),
    // avisamos pero igual aplicamos.
    if (base < 3 && !confirm(`Con ${n} equipos para ${daysInMonth} días, algunos quedarían con apenas ${base} días (menos que el mínimo recomendado de 3). ¿Aplicar igual?`)) return;
    if (base + (extra > 0 ? 1 : 0) > 5 && !confirm(`Con ${n} equipos para ${daysInMonth} días, algunos quedarían con ${base + 1} días (más del máximo recomendado de 5). ¿Aplicar igual?`)) return;
    // Aplicar: los primeros `extra` equipos toman base+1, el resto base.
    // No reordeno la lista — solo asigno valores en orden. La rotación
    // automática se encarga de turnar quién tiene cupo alto entre meses.
    cfg.teams.forEach((t, i) => {
      t.maxDays = base + (i < extra ? 1 : 0);
    });
    saveGenConfig(cfg);
    renderGenSettings();
    const high = base + 1, low = base;
    const highCount = extra, lowCount = n - extra;
    let resumen;
    if (extra === 0) resumen = `${n} equipos × ${base} días = ${daysInMonth}`;
    else resumen = `${highCount} equipo${highCount>1?'s':''} × ${high} + ${lowCount} equipo${lowCount>1?'s':''} × ${low} = ${daysInMonth}`;
    showToast(`⚖️ Cupos balanceados para ${monthName}: ${resumen}`);
  });
  document.getElementById('gen-auto-rotate-toggle').addEventListener('change', (e) => {
    saveAutoRotate(e.target.checked);
    renderGenSettings();
    showToast(e.target.checked ? '⚖️ Cupos automáticos activados' : 'Cupos manuales: definilos equipo por equipo');
  });
  document.getElementById('gen-reset').addEventListener('click', () => {
    if (!confirm('¿Restaurar los equipos por defecto?')) return;
    saveGenConfig({ teams: deepCopy(DEFAULT_TEAMS) });
    renderGenSettings();
    showToast('Equipos restaurados');
  });
  document.getElementById('gen-save').addEventListener('click', () => {
    closeGenSettings();
    setTimeout(() => generateMonth(), 200);
  });

  // Modal de colores
  document.getElementById('colors-modal-close').addEventListener('click', closeColorsSettings);
  document.getElementById('colors-close-btn').addEventListener('click', closeColorsSettings);
  document.querySelector('#colors-modal .modal-backdrop').addEventListener('click', closeColorsSettings);
  document.getElementById('colors-reset').addEventListener('click', () => {
    if (!confirm('¿Restaurar todos los colores a los defaults?')) return;
    resetPersonColors();
    renderColorsSettings();
    rerenderActiveView();
    showToast('Colores restaurados');
  });

  // Modal de cumpleaños
  document.getElementById('birthdays-modal-close').addEventListener('click', closeBirthdaysSettings);
  document.getElementById('birthdays-close-btn').addEventListener('click', closeBirthdaysSettings);
  document.querySelector('#birthdays-modal .modal-backdrop').addEventListener('click', closeBirthdaysSettings);
  document.getElementById('birthdays-reset').addEventListener('click', () => {
    if (!confirm('¿Borrar todas las fechas de cumpleaños?')) return;
    saveBirthdays({});
    renderBirthdaysSettings();
    rerenderActiveView();
    showToast('Cumpleaños borrados');
  });
  document.getElementById('birthdays-restore').addEventListener('click', () => {
    if (!confirm('¿Cargar la lista de cumpleaños precargados? Pisa los actuales.')) return;
    saveBirthdays({ ...DEFAULT_BIRTHDAYS });
    renderBirthdaysSettings();
    rerenderActiveView();
    showToast('Cumpleaños precargados restaurados');
  });

  // Modal de estadísticas
  document.getElementById('stats-modal-close').addEventListener('click', closeStatsSettings);
  document.getElementById('stats-close-btn').addEventListener('click', closeStatsSettings);
  document.querySelector('#stats-modal .modal-backdrop').addEventListener('click', closeStatsSettings);
  document.querySelectorAll('#stats-modal .scope-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      _statsScope = btn.dataset.statsScope;
      renderStats();
    });
  });

  // Modal de ausencias
  document.getElementById('absences-modal-close').addEventListener('click', closeAbsencesModal);
  document.getElementById('absences-close-btn').addEventListener('click', closeAbsencesModal);
  document.querySelector('#absences-modal .modal-backdrop').addEventListener('click', closeAbsencesModal);
  document.getElementById('absence-add-btn').addEventListener('click', addAbsenceFromForm);

  // === Candado discreto en el header (solo visible en viewer) ===
  // Dispara el mismo flujo que el botón "Cambiar a modo editor" del menú Ajustes,
  // pero accesible desde el header — útil cuando los 4 botones de abajo están
  // ocultos por estar en modo viewer.
  const unlockBtn = document.getElementById('viewer-unlock-btn');
  if (unlockBtn) {
    unlockBtn.addEventListener('click', () => {
      if (!isViewer()) return;
      toggleUserRole();
    });
  }

  // Footer compacto en modo viewer: botón "🔄 Buscar actualización"
  const viewerForceUpdate = document.getElementById('viewer-force-update');
  if (viewerForceUpdate) {
    viewerForceUpdate.addEventListener('click', () => checkForUpdate());
  }
  // Sincronizar la versión que muestra el footer compacto
  const viewerVersionEl = document.getElementById('viewer-version');
  if (viewerVersionEl) viewerVersionEl.textContent = APP_VERSION;
  // Hay 2 botones: el banner arriba de todo (más visible) y el de Datos.
  // Ambos hacen lo mismo: enviar SKIP_WAITING al SW, que dispara controllerchange
  // y recarga la página con la versión nueva.
  function triggerSwUpdate(btnEl) {
    if (btnEl) {
      btnEl.textContent = '⏳ Actualizando...';
      btnEl.disabled = true;
    }
    if (typeof applySwUpdate === 'function') applySwUpdate();
    // Fallback por si controllerchange no dispara (ej. primera vez sin SW activo)
    setTimeout(() => window.location.reload(), 2000);
  }
  const updateBtn = document.getElementById('version-update-btn');
  if (updateBtn) updateBtn.addEventListener('click', () => triggerSwUpdate(updateBtn));
  const updateBanner = document.getElementById('update-banner-btn');
  if (updateBanner) updateBanner.addEventListener('click', () => triggerSwUpdate(updateBanner));

  // Modal de sincronización
  document.getElementById('sync-modal-close').addEventListener('click', closeSyncSettings);
  document.querySelector('#sync-modal .modal-backdrop').addEventListener('click', closeSyncSettings);
  document.getElementById('sync-connect').addEventListener('click', async () => {
    setSyncInlineStatus('connecting', '🟡 Empezando conexión...');
    const cfg = {
      firebase: {
        apiKey: document.getElementById('fb-apikey').value.trim(),
        authDomain: document.getElementById('fb-authdomain').value.trim(),
        databaseURL: document.getElementById('fb-dburl').value.trim(),
        projectId: document.getElementById('fb-projectid').value.trim(),
      },
      email: document.getElementById('fb-email').value.trim(),
      password: document.getElementById('fb-password').value,
    };
    if (!cfg.firebase.apiKey || !cfg.firebase.databaseURL || !cfg.email || !cfg.password) {
      setSyncInlineStatus('error', '🔴 Faltan datos obligatorios.\nRevisá: API Key, Database URL, Email y Password.');
      return;
    }
    saveFirebaseConfig(cfg);
    const ok = await initFirebaseSync();
    if (ok) {
      // Empuje inicial de datos
      setSyncInlineStatus('syncing', '🔵 Subiendo datos al servidor...');
      try {
        await pushToCloud();
        setSyncInlineStatus('connected', '🟢 ¡Listo! Datos sincronizados.\nYa podés cerrar este modal.');
        showToast('🟢 Sincronización activa');
      } catch (e) {
        setSyncInlineStatus('error', `🔴 Error subiendo datos:\n${e.message}`);
      }
    }
  });

  // Botón de test del SDK
  document.getElementById('sync-test-sdk').addEventListener('click', () => {
    if (typeof firebase === 'undefined') {
      setSyncInlineStatus('error',
        '🔴 Firebase NO está cargado.\n\n' +
        'Esto pasa si:\n' +
        '• No hay internet cuando abriste la app\n' +
        '• El service worker tiene cache vieja\n\n' +
        'Solución: cerrá la app, fijate de tener internet, y abrila de nuevo. ' +
        'Si seguís con error, desinstalá y reinstalá la PWA.');
    } else {
      const ver = (firebase.SDK_VERSION || firebase.app.SDK_VERSION || 'desconocida');
      setSyncInlineStatus('connected',
        `🟢 Firebase SDK cargado OK\nVersión: ${ver}\n\nYa podés conectar.`);
    }
  });
  document.getElementById('sync-disconnect').addEventListener('click', async () => {
    if (!confirm('Desconectar sincronización? Tus datos seguirán en este dispositivo.')) return;
    await disconnectSync();
    setSyncInlineStatus('idle', '⚪ Desconectado');
  });
  document.getElementById('sync-force-pull').addEventListener('click', forcePullFromCloud);
  document.getElementById('sync-force-push').addEventListener('click', forcePushToCloud);
  const syncMasterBtn = document.getElementById('sync-save-as-master');
  if (syncMasterBtn) syncMasterBtn.addEventListener('click', saveCalendarAsMaster);
  document.getElementById('import-file').addEventListener('change', (e) => {
    if (e.target.files[0]) importData(e.target.files[0]);
    e.target.value = '';
  });

  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target) && !e.target.closest('.cat-btn')) menu.classList.add('hidden');
    if (!picker.contains(e.target) && !titleBtn.contains(e.target)) picker.classList.add('hidden');
  });

  // Swipe en el área principal
  let touchStartX = null, touchStartY = null;
  const area = document.querySelector('.primary');
  area.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });
  area.addEventListener('touchend', (e) => {
    if (touchStartX === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) navNext(); else navPrev();
    }
    touchStartX = null;
  }, { passive: true });
}

// ---------- Boot ----------
function boot() {
  // Link de solo lectura: arranque completamente distinto. No se toca el
  // localStorage del dispositivo, no se conecta con usuario y no se puede editar.
  const viewerPayload = parseViewerHash();
  if (viewerPayload) {
    bootViewer(viewerPayload);
    return;
  }
  initSeed();
  reloadCurrentMonth();
  rerenderActiveView();
  renderFilters();
  wireUp();
  updateRoleBadge();
  // Auto-conectar sync si hay config guardada (o creds embebidas en data.js)
  setTimeout(() => initFirebaseSync(), 500);
}

async function bootViewer(payload) {
  // VIEWER_SNAPSHOT deja de ser null → isViewerLink() pasa a true y todas las
  // lecturas salen de acá en vez del localStorage. Arranca vacío para que no se
  // vea el seed viejo mientras baja.
  VIEWER_SNAPSHOT = {};
  document.body.classList.add('viewer-link', 'role-viewer');
  const titleEl = document.getElementById('title');
  if (titleEl) titleEl.textContent = 'Cargando…';

  const fail = (msg) => {
    const cal = document.getElementById('cal');
    if (cal) {
      cal.innerHTML = `<div class="viewer-error">
        <b>No se pudo cargar el calendario</b>
        <span>${escapeHtml(msg)}</span>
        <span class="viewer-error-hint">Probá de nuevo con internet, o pedile al administrador un link nuevo.</span>
      </div>`;
    }
    if (titleEl) titleEl.textContent = 'Turnos';
  };

  if (typeof firebase === 'undefined') {
    fail('No se pudo cargar Firebase. Revisá tu conexión.');
    return;
  }

  try {
    const app = firebase.apps && firebase.apps.length
      ? firebase.app() : firebase.initializeApp(payload.c);
    const db = firebase.database(app);
    // Lectura anónima del nodo público. Si las reglas no lo permiten, esto tira
    // PERMISSION_DENIED y lo mostramos con un mensaje entendible.
    const snap = await db.ref(`public/${payload.s}`).once('value');
    const data = snap.val();
    if (!data) {
      fail('El link no tiene datos publicados todavía.');
      return;
    }
    VIEWER_SNAPSHOT = data;
    _birthdaysCache = null;
    _personColorsCache = null;
    _personColorsMonthCache = {};

    reloadCurrentMonth();
    rerenderActiveView();
    renderFilters();
    wireUp();

    // Escuchar cambios en vivo: si el admin republica, el visor se actualiza solo.
    db.ref(`public/${payload.s}`).on('value', (s) => {
      const v = s.val();
      if (!v || v._updatedAt === VIEWER_SNAPSHOT._updatedAt) return;
      VIEWER_SNAPSHOT = v;
      _birthdaysCache = null;
      _personColorsCache = null;
      _personColorsMonthCache = {};
      reloadCurrentMonth();
      rerenderActiveView();
      showToast('🔄 Calendario actualizado');
    });
  } catch (e) {
    console.error('Viewer boot failed:', e);
    const permiso = String(e && e.message || '').toLowerCase().includes('permission');
    fail(permiso
      ? 'El link no tiene permisos de lectura. El administrador tiene que habilitar la lectura pública en Firebase.'
      : (e.message || 'Error desconocido'));
  }
}
boot();
