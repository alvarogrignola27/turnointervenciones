// ============================================================
// generador.js — MOTOR del generador de turnos (sin pantalla)
// ============================================================
// Es el ÚNICO lugar donde vive la lógica de generar un mes y de revisar sus
// reglas. Lo usan:
//   · esta app (app.js), y
//   · el Centro de Control (panel logístico), que lo carga directamente desde
//     https://turnointervenciones.vercel.app/generador.js
// Así cualquier cambio en el generador sale en las dos apps a la vez.
//
// No toca el DOM, no muestra mensajes y NO guarda nada: lee los datos a través
// de un "almacén" y devuelve el resultado. Quien lo usa decide qué hacer con él.
//
//   const motor = TurnosGen.motor({
//     get(key)        → string | null   (mismo formato que localStorage: 'turnos:2026-03', …)
//     keys()          → [claves]        (todas las que haya)
//     monthData(y, m) → {dia: slots}    (opcional: datos del mes ya leídos; si no, se parsea get())
//     defaults: { teams, birthdays }    (opcional: equipos / cumpleaños si no hay nada guardado)
//   });
//   motor.prechequeo(y, m)                 → { ok, error?, … }
//   motor.generar(y, m, { shuffleOffset }) → { data, weekendIdx, recentWeekends, relaxLog, unassigned, … }
//   motor.validar(y, m, { relaxLog, data }) → informe de reglas
//
// ⚠️ Script clásico (no módulo) a propósito: así otra página lo puede cargar con
// un <script src> sin depender de CORS. Si lo cambiás, subí GEN_VERSION.
// ============================================================
(function (root) {
  'use strict';

  const GEN_VERSION = '2';

  const MES_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const K = {
    prefix: 'turnos:',
    genConfig: 'turnos:gen_config',
    weekendIdx: 'turnos:gen_weekend_idx',
    weekendRecent: 'turnos:gen_weekend_recent',
    autoRotate: 'turnos:gen_auto_rotate',
    absences: 'turnos:absences',
    birthdays: 'turnos:birthdays',
    feriado: 'turnos:feriado:',
    feriaJud: 'turnos:feria_jud:',
  };
  const WEEKEND_RECENT_MIN_GAP = 6;
  // Equipos por defecto (si la cuenta nunca configuró los suyos). Hasta 3 personas
  // por equipo (a + b + opcional c); maxDays sólo cuenta con cupos manuales.
  const DEFAULT_TEAMS = [
    { a: 'Frias',     b: 'Echague',                  maxDays: 5 },
    { a: 'Hidalgo',   b: 'Laporta',                  maxDays: 5 },
    { a: 'Capdevila', b: 'Gomez',                    maxDays: 5 },
    { a: 'Campi',     b: 'Montilla',                 maxDays: 4 },
    { a: 'Sallas',    b: 'Ibañez',   c: 'Martinez',  maxDays: 4 },
    { a: 'Cabeza',    b: 'Celina',                   maxDays: 4 },
    { a: 'Milisenda', b: 'Diaz',                     maxDays: 4 }
  ];

  const GESTION_MATERIALES = ['ALVARO', 'MARTIN'];

  const deepCopy = (obj) => JSON.parse(JSON.stringify(obj));
  const pad2 = (n) => String(n).padStart(2, '0');
  const monthKeyOf = (y, m) => `${y}-${pad2(m)}`;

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
  const _nationalHolidayCache = {};
  function nationalHolidayName(y, m, d) {
    if (!_nationalHolidayCache[y]) {
      const map = {};
      getArgentinaHolidays(y).forEach(h => { map[`${h.month}-${h.day}`] = h.name; });
      _nationalHolidayCache[y] = map;
    }
    return _nationalHolidayCache[y][`${m}-${d}`] || null;
  }

  // ---------- Helpers de equipos (no dependen de los datos) ----------
  // Cada equipo identificado por su "key" (nombres ordenados alfabéticamente).
  function teamKey(team) {
    const parts = [team.a, team.b];
    if (team.c) parts.push(team.c);
    return parts.filter(Boolean).sort().join('|');
  }
  // v67: a qué equipo "pertenece" un slot: el que tenga MÁS integrantes en él.
  // Empates → primer equipo en orden de definición. Sin coincidencias → -1.
  function teamIdxForSlotFlexible(slot, teams) {
    if (!slot || (!slot[0] && !slot[1])) return -1;
    let bestIdx = -1, bestScore = 0;
    teams.forEach((t, i) => {
      const members = [t.a, t.b, t.c].filter(Boolean);
      let score = 0;
      if (slot[0] && members.includes(slot[0])) score++;
      if (slot[1] && members.includes(slot[1])) score++;
      if (score > bestScore) { bestScore = score; bestIdx = i; }
    });
    return bestIdx;
  }
  // Slot del día que contiene un G.MAT (ALVARO o MARTIN solos).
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
  // Calcula los maxDays "rotados" para este mes (cola FIFO de "último mes con
  // cupo alto"; en empate, el menos usado; en empate, el índice).
  function computeRotatedMaxes(teams, teamHistory, teamKeys, template) {
    template = [...(template || teams.map(t => t.maxDays || 0))].sort((a, b) => b - a);
    const sortKey = teams.map((_, i) => {
      const h = teamHistory[teamKeys[i]];
      return { i, lastHigh: (h && h.lastHighMonth) || 0, total: (h && h.totalDays) || 0 };
    });
    sortKey.sort((a, b) => a.lastHigh - b.lastHigh || a.total - b.total || a.i - b.i);
    const result = new Array(teams.length);
    sortKey.forEach((entry, position) => { result[entry.i] = template[position]; });
    return result;
  }

  // Reglas que revisa el informe, en el orden en que se muestran.
  const VALIDATE_SEVERITY = { error: 0, warn: 1, info: 2 };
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

  // ============================================================
  // Motor ligado a un almacén de datos
  // ============================================================
  function motor(S) {
    S = S || {};
    const defaults = S.defaults || {};
    // Caché sólo mientras dura UNA llamada (generar/validar/…): los datos pueden
    // cambiar entre llamadas, pero adentro de una se leen miles de veces.
    let C = null;
    const raw = (k) => {
      if (C && C.r.has(k)) return C.r.get(k);
      let v; try { v = S.get(k); if (v === undefined) v = null; } catch (e) { v = null; }
      if (C) C.r.set(k, v);
      return v;
    };
    const json = (k, def) => {
      if (C && C.j.has(k)) { const v = C.j.get(k); return v === undefined ? def : v; }
      let v; try { const r = raw(k); v = r === null ? undefined : JSON.parse(r); } catch (e) { v = undefined; }
      if (C) C.j.set(k, v);
      return v === undefined ? def : v;
    };
    const conCache = (fn) => function () {
      if (C) return fn.apply(this, arguments);
      C = { r: new Map(), j: new Map() };
      try { return fn.apply(this, arguments); } finally { C = null; }
    };
    const allKeys = () => { try { return S.keys() || []; } catch (e) { return []; } };

    function loadMonthData(y, m) {
      if (S.monthData) return S.monthData(y, m) || {};
      return json(K.prefix + monthKeyOf(y, m), null) || {};
    }
    function loadGenConfig() {
      const c = json(K.genConfig, null);
      if (c) return c;
      return { teams: deepCopy(defaults.teams || DEFAULT_TEAMS) };
    }
    // v83: activado por defecto. Sólo queda apagado si alguien lo apagó a mano ('0').
    function loadAutoRotate() { return raw(K.autoRotate) !== '0'; }
    function loadFeriados(y, m) { return json(K.feriado + monthKeyOf(y, m), {}) || {}; }
    function loadFeriaJud(y, m) { return json(K.feriaJud + monthKeyOf(y, m), {}) || {}; }
    const isFeriado = (y, m, d) => !!loadFeriados(y, m)[String(d)];
    const isFeriaJud = (y, m, d) => !!loadFeriaJud(y, m)[String(d)];
    // Día que NO se asigna: sólo la feria judicial (los feriados SÍ se trabajan).
    const isSkipDay = (y, m, d) => isFeriaJud(y, m, d);
    // ¿Feriado? Marcado a mano o nacional del calendario.
    const isHoliday = (y, m, d) => isFeriado(y, m, d) || nationalHolidayName(y, m, d) !== null;

    function loadBirthdays() {
      const r = raw(K.birthdays);
      if (r === null) return Object.assign({}, defaults.birthdays || {});
      try { return JSON.parse(r || '{}') || {}; } catch (e) { return Object.assign({}, defaults.birthdays || {}); }
    }
    function birthdaysOn(y, m, d) {
      const b = loadBirthdays();
      const target = `${pad2(m)}-${pad2(d)}`;
      const list = [];
      for (const person in b) if (b[person] === target) list.push(person);
      return list;
    }
    function loadAbsences() {
      const v = json(K.absences, []);
      return Array.isArray(v) ? v : [];
    }
    function absentPeopleOn(y, m, d, absences) {
      const target = `${y}-${pad2(m)}-${pad2(d)}`;
      const out = new Set();
      (absences || loadAbsences()).forEach(a => {
        if (!a || !a.name || !a.from || !a.to) return;
        if (a.from <= target && target <= a.to) out.add(a.name);
      });
      return out;
    }

    // Reconstruye el historial (recentWeekends, weekendIdx, teamHistory, lastGmat)
    // escaneando los meses guardados ANTERIORES al mes que se genera (v82).
    // Enero/julio (feria) sólo aportan los findes al historial de equipos... y v87:
    // los findes de feria NO entran en la rotación.
    function rebuildHistoryFromMonths(beforeY, beforeM) {
      const cfg = loadGenConfig();
      const teams = cfg.teams || [];
      const teamKeys = teams.map(t => teamKey(t));
      const findTeamIdxByNames = (a, b) => {
        if (!a || !b) return -1;
        return teams.findIndex(t => (t.a === a && t.b === b) || (t.a === b && t.b === a));
      };
      const monthKeys = [];
      allKeys().forEach(key => {
        const match = key && key.match(/^turnos:(\d{4})-(\d{2})$/);
        if (!match) return;
        const yy = parseInt(match[1], 10), mm = parseInt(match[2], 10);
        if (yy * 12 + mm >= beforeY * 12 + beforeM) return;
        monthKeys.push({ y: yy, m: mm, key });
      });
      monthKeys.sort((a, b) => (a.y * 12 + a.m) - (b.y * 12 + b.m));

      const recentWeekends = [];
      let weekendIdx = 0;
      const teamHistory = {};
      let lastGmat = null;

      monthKeys.forEach(({ y, m, key }) => {
        let data;
        try { data = JSON.parse(raw(key) || '{}'); } catch (e) { return; }
        if (!data || typeof data !== 'object') return;
        const dim = new Date(y, m, 0).getDate();
        const isFeriaMonth = (m === 1 || m === 7);
        const monthCountByTeam = {};
        for (let d = 1; d <= dim; d++) {
          const dt = new Date(y, m - 1, d);
          const isSat = dt.getDay() === 6;
          const isSunAfterFeria = d === 1 && dt.getDay() === 0 && (m === 2 || m === 8);
          if ((isSat || isSunAfterFeria) && !isFeriaMonth) {
            const slot = data[String(d)] && data[String(d)][0];
            const teamIdx = slot ? teamIdxForSlotFlexible(slot, teams) : -1;
            if (teamIdx >= 0) { recentWeekends.push(teamIdx); weekendIdx++; }
          }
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
        if (!isFeriaMonth) {
          const monthIdx = y * 12 + m;
          // v83: "cupo alto" = más días que el reparto parejo del mes.
          const evenShare = Math.floor(dim / Math.max(1, teams.length));
          Object.keys(monthCountByTeam).forEach(k => {
            if (monthCountByTeam[k] > evenShare) {
              if (!teamHistory[k]) teamHistory[k] = { totalDays: 0, lastHighMonth: 0 };
              teamHistory[k].lastHighMonth = monthIdx;
            }
          });
          // Último ALVARO/MARTIN que hizo G.MAT en un finde (para alternarlo).
          for (let d = 1; d <= dim; d++) {
            const dt = new Date(y, m - 1, d);
            const sunAfterFeria = d === 1 && dt.getDay() === 0 && (m === 2 || m === 8);
            if (dt.getDay() !== 6 && !sunAfterFeria) continue;
            const daySlots = data[String(d)] || [];
            for (const s of daySlots) {
              if (!s) continue;
              const name = s[0] || s[1];
              if (name === 'ALVARO' || name === 'MARTIN') lastGmat = name;
            }
          }
        }
      });
      return { recentWeekends, weekendIdx, teamHistory, lastGmat };
    }

    // v83: cupos automáticos: los días a cubrir (todos menos la feria judicial)
    // en partes iguales; los que sobran son el "cupo alto" y rotan.
    function autoCapsTemplate(n, y, m) {
      const dim = new Date(y, m, 0).getDate();
      let work = 0;
      for (let d = 1; d <= dim; d++) if (!isSkipDay(y, m, d)) work++;
      const base = Math.floor(work / n), extra = work % n;
      return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
    }
    function capsForMonth(teams, y, m, teamHistory) {
      if (!loadAutoRotate()) return teams.map(t => t.maxDays || 0);
      const hist = teamHistory || rebuildHistoryFromMonths(y, m).teamHistory;
      return computeRotatedMaxes(teams, hist, teams.map(teamKey), autoCapsTemplate(teams.length, y, m));
    }

    // ¿Se puede generar el mes? (sin preguntar nada: eso lo hace quien llama)
    function prechequeo(y, m) {
      const teams = loadGenConfig().teams || [];
      if (teams.length < 4) return { ok: false, error: 'pocosEquipos', texto: 'Definí al menos 4 equipos en la configuración del generador.' };
      if (m === 1 || m === 7) return { ok: false, error: 'feria', texto: `${MES_NAMES[m - 1]} es mes de feria judicial. La generación automática no se aplica porque los equipos rotan de forma diferente.\n\nPodés cargar los turnos manualmente o marcar los días con feria judicial desde el panel del día.` };
      const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1;
      const prevIsFeriaJud = (prevM === 1 || prevM === 7);
      if (!prevIsFeriaJud && Object.keys(loadMonthData(prevY, prevM)).length === 0) {
        return { ok: false, error: 'sinMesAnterior', prevY, prevM, texto: `No se puede generar ${MES_NAMES[m - 1]} ${y}.\n\nPrimero generá ${MES_NAMES[prevM - 1]} ${prevY} (no tiene datos) para que el generador pueda continuar la rotación.` };
      }
      return { ok: true, teams, autoRotate: loadAutoRotate() };
    }

    // ---------- Generador de mes ----------
    // - Por semana hay 4 "slots": Lun+Mar, Mié+Jue, Vie y Sáb+Dom (rotación global).
    // - Los slots de SEMANA van al equipo menos usado del mes (balanceado) sin
    //   repetir un equipo dentro de la misma semana.
    // - Se respetan los topes (maxDays por equipo), cumpleaños, ausencias y la feria.
    // Devuelve el mes nuevo; NO lo guarda.
    function generar(y, m, opts) {
      opts = opts || {};
      const pre = prechequeo(y, m);
      if (!pre.ok) return pre;
      const teams = pre.teams;

      // shuffleOffset: si > 0, cambia la semilla de los desempates ("Probar otra distribución").
      const shuffleOffset = opts.shuffleOffset || 0;
      const prevY = m === 1 ? y - 1 : y;
      const prevM = m === 1 ? 12 : m - 1;
      const prevIsFeriaJud = (prevM === 1 || prevM === 7);
      const prevData = loadMonthData(prevY, prevM);

      const daysInMonth = new Date(y, m, 0).getDate();
      const newData = {};
      const usage = teams.map(() => 0);

      const rebuilt = rebuildHistoryFromMonths(y, m);
      let weekendIdx = rebuilt.weekendIdx;
      if (shuffleOffset > 0) weekendIdx = (weekendIdx + shuffleOffset) % teams.length;
      const recentWeekends = rebuilt.recentWeekends;
      const teamHistory = rebuilt.teamHistory;
      let lastGmat = rebuilt.lastGmat;
      const teamKeys = teams.map(t => teamKey(t));
      const histDays = teams.map((_, i) => ((teamHistory[teamKeys[i]] && teamHistory[teamKeys[i]].totalDays) || 0));
      const unassignedDays = [];
      // v78: slots donde hubo que aflojar alguna regla para no dejar el día vacío.
      const relaxLog = [];

      // v74/v87: quien trabajó la ÚLTIMA SEMANA de feria descansa Lun-Vie de la
      // primera semana del mes post-feria (regla blanda).
      const postFeriaRestTeams = new Set();
      if (prevM === 1 || prevM === 7) {
        const prevDim = new Date(prevY, prevM, 0).getDate();
        const nameToTeam = {};
        teams.forEach((t, tIdx) => { [t.a, t.b, t.c].filter(Boolean).forEach(name => { nameToTeam[name] = tIdx; }); });
        const startD = Math.max(1, prevDim - 6);
        for (let dd = startD; dd <= prevDim; dd++) {
          (prevData[String(dd)] || []).forEach(slot => {
            if (!slot) return;
            [slot[0], slot[1]].forEach(name => {
              if (!name) return;
              const tIdx = nameToTeam[name];
              if (tIdx !== undefined) postFeriaRestTeams.add(tIdx);
            });
          });
        }
      }

      const effectiveMaxes = capsForMonth(teams, y, m, teamHistory);
      // v83: feriados ya trabajados por cada equipo (historial + lo asignado este mes).
      const feriadosHist = teams.map((_, i) => (teamHistory[teamKeys[i]] && teamHistory[teamKeys[i]].feriados) || 0);
      const feriadosNow = teams.map(() => 0);

      // v77: índice del equipo de una dupla: par exacto o, si no, matcher flexible.
      function findTeamIdxBySlot(slotPair) {
        if (!slotPair) return -1;
        const exact = teams.findIndex(t =>
          (t.a === slotPair[0] && t.b === slotPair[1]) || (t.a === slotPair[1] && t.b === slotPair[0]));
        if (exact >= 0) return exact;
        return teamIdxForSlotFlexible(slotPair, teams);
      }
      // Descansos a nivel PERSONA (no equipo): siguen valiendo con reemplazos.
      function peopleOnDay(dayData) {
        const out = new Set();
        (dayData || []).forEach(slot => {
          if (!slot) return;
          [slot[0], slot[1]].forEach(n => { if (n && !GESTION_MATERIALES.includes(n)) out.add(n); });
        });
        return out;
      }
      // Lunes (Date) de la semana `wk` (0=Lun … 6=Dom), aunque la semana sea parcial.
      function weekMondayDate(wk) {
        for (let i = 0; i <= 6; i++) {
          if (wk[i] === null) continue;
          const dt = new Date(y, m - 1, wk[i]);
          dt.setDate(dt.getDate() - i);
          return dt;
        }
        return null;
      }
      // Personas del VIERNES de la semana anterior (lee el mes que corresponda).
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
      function teamsWithAnyMember(nameSet) {
        const out = new Set();
        if (!nameSet || nameSet.size === 0) return out;
        teams.forEach((t, i) => {
          const members = [t.a, t.b, t.c].filter(Boolean);
          if (members.some(n => nameSet.has(n))) out.add(i);
        });
        return out;
      }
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
      // Score: menos días este mes (peso fuerte) y menos históricos (suave);
      // feriados repartidos (v83); desempate pseudoaleatorio por intento (v87).
      let _attempt = 0, _curWeek = 0;
      function attemptNoise(idx) {
        if (_attempt === 0 && !shuffleOffset) return 0;
        let h = ((_attempt + shuffleOffset * 1000) * 73856093) ^ (_curWeek * 19349663) ^ ((idx + 1) * 83492791);
        h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
        return h % 9;
      }
      function effectiveScore(idx, feriado) {
        const fer = feriado ? (feriadosHist[idx] + feriadosNow[idx]) * 10 : 0;
        return usage[idx] * 10 + histDays[idx] + fer + attemptNoise(idx);
      }
      function pickBest(excludeHard, addDays, preferAvoid, o) {
        o = o || {};
        const capOk = (i) => o.ignoreCap || canUse(i, addDays);
        let bestIdx = -1, bestScore = Infinity;
        for (let i = 0; i < teams.length; i++) {
          if (excludeHard.has(i)) continue;
          if (preferAvoid && preferAvoid.has(i)) continue;
          if (!capOk(i)) continue;
          const s = effectiveScore(i, o.feriado);
          if (s < bestScore) { bestIdx = i; bestScore = s; }
        }
        if (bestIdx >= 0) return bestIdx;
        for (let i = 0; i < teams.length; i++) {
          if (excludeHard.has(i)) continue;
          if (!capOk(i)) continue;
          const s = effectiveScore(i, o.feriado);
          if (s < bestScore) { bestIdx = i; bestScore = s; }
        }
        return bestIdx;
      }
      // Asigna 1+ días al mismo equipo (salta la feria y los cumpleaños).
      // o.slotsOverride: composición exacta (continuar el turno del mes anterior).
      function assignSlot(teamIdx, days, o) {
        o = o || {};
        if (teamIdx < 0) return -1;
        const t = teams[teamIdx];
        const override = o.slotsOverride;
        const members = override
          ? [...new Set(override.flatMap(s => [s[0], s[1]]).filter(Boolean))]
          : [t.a, t.b, t.c].filter(Boolean);
        days.forEach(d => {
          if (d === null) return;
          if (isSkipDay(y, m, d)) return;
          const bd = birthdaysOn(y, m, d);
          if (members.some(name => bd.includes(name))) { unassignedDays.push(d); return; }
          let slots;
          if (override) slots = deepCopy(override);
          else { slots = [[t.a, t.b]]; if (t.c) slots.push([t.c, null]); }
          newData[String(d)] = slots;
          usage[teamIdx]++;
          if (isHoliday(y, m, d)) feriadosNow[teamIdx]++;
        });
        return teamIdx;
      }
      // Un equipo distinto para cada día, sin asignar todavía (null si no alcanza).
      function planSplit(realDays, excludeHard, preferAvoid, o) {
        const localUsed = new Set(excludeHard);
        const picks = [];
        for (const d of realDays) {
          const i = pickBest(localUsed, 1, preferAvoid, o);
          if (i < 0) return null;
          localUsed.add(i);
          picks.push(i);
        }
        return picks;
      }
      // Slot de 2 días: un equipo o, si no hay, partido entre dos.
      function assignTwoDaySlot(days, excludeHard, preferAvoid) {
        const realDays = days.filter(d => d !== null && !isSkipDay(y, m, d));
        const addDays = realDays.length;
        if (addDays === 0) return -1;
        const idx = pickBest(excludeHard, addDays, preferAvoid);
        if (idx >= 0) { assignSlot(idx, days); return idx; }
        if (addDays === 2) {
          const localUsed = new Set(excludeHard);
          let lastUsed = -1;
          for (const d of days) {
            if (d === null || isSkipDay(y, m, d)) continue;
            const i = pickBest(localUsed, 1, preferAvoid);
            if (i >= 0) { assignSlot(i, [d]); localUsed.add(i); lastUsed = i; }
            else unassignedDays.push(d);
          }
          return lastUsed;
        }
        days.forEach(d => { if (d !== null && !isSkipDay(y, m, d)) unassignedDays.push(d); });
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
      // Si el mes anterior terminó en medio de un slot (Lun, Mié o Sáb), el día 1
      // continúa ese slot con la composición EXACTA del último día (v77).
      const prevDaysInMonth = new Date(prevY, prevM, 0).getDate();
      const lastDow = new Date(prevY, prevM - 1, prevDaysInMonth).getDay();
      const lastTeamSlot = prevData[String(prevDaysInMonth)] && prevData[String(prevDaysInMonth)][0];
      const lastTeamIdx = findTeamIdxBySlot(lastTeamSlot);
      let preAssignedDay1 = false;
      let preAssignedSlotType = null;  // 'monTue' | 'wedThu' | 'satSun'
      let preAssignedTeamIdx = -1;
      // v87: después de la feria no se continúa su último turno.
      if (lastTeamIdx >= 0 && !prevIsFeriaJud) {
        if (lastDow === 1) preAssignedSlotType = 'monTue';
        else if (lastDow === 3) preAssignedSlotType = 'wedThu';
        else if (lastDow === 6) preAssignedSlotType = 'satSun';
        if (preAssignedSlotType) {
          const prevLastSlots = (prevData[String(prevDaysInMonth)] || [])
            .filter(s => s && (s[0] || s[1]) && ![s[0], s[1]].every(n => !n || GESTION_MATERIALES.includes(n)));
          assignSlot(lastTeamIdx, [1], { slotsOverride: prevLastSlots.length > 0 ? prevLastSlots : null });
          preAssignedDay1 = true;
          preAssignedTeamIdx = lastTeamIdx;
        }
      }

      // Última semana completa del mes anterior (para no repetir slot).
      let spanStart;
      if (lastDow === 0) spanStart = null;
      else spanStart = prevDaysInMonth - (lastDow - 1);
      const lastFullWeekEnd = spanStart !== null ? spanStart - 1 : prevDaysInMonth;
      const lastFullWeekStart = Math.max(1, lastFullWeekEnd - 6);
      const lastSlotTeam = { weekend: -1, monTue: -1, wedThu: -1, fri: -1 };

      // Descanso post-finde (v87, PERSONA, cruzando meses).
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
      // Último tipo de slot SEMANAL de cada equipo (preferir uno distinto).
      const teamLastWeekdaySlot = {};

      for (let d = lastFullWeekEnd; d >= lastFullWeekStart; d--) {
        if (d < 1 || prevIsFeriaJud) break;
        const dow = new Date(prevY, prevM - 1, d).getDay();
        const slot = prevData[String(d)] && prevData[String(d)][0];
        if (!slot) continue;
        const teamIdx = findTeamIdxBySlot(slot);
        if (teamIdx < 0) continue;
        if (dow === 1 || dow === 2) { if (lastSlotTeam.monTue < 0) lastSlotTeam.monTue = teamIdx; }
        else if (dow === 3 || dow === 4) { if (lastSlotTeam.wedThu < 0) lastSlotTeam.wedThu = teamIdx; }
        else if (dow === 5) { if (lastSlotTeam.fri < 0) lastSlotTeam.fri = teamIdx; }
        else { if (lastSlotTeam.weekend < 0) lastSlotTeam.weekend = teamIdx; }
      }
      if (preAssignedDay1) {
        if (preAssignedSlotType === 'monTue') lastSlotTeam.monTue = preAssignedTeamIdx;
        else if (preAssignedSlotType === 'wedThu') lastSlotTeam.wedThu = preAssignedTeamIdx;
        else if (preAssignedSlotType === 'satSun') lastSlotTeam.weekend = preAssignedTeamIdx;
      }

      // v87: primero TODOS los findes y después los días de semana.
      const weekendTeams = [];
      weeks.forEach((wk, weekIdx) => {
        const used = new Set();
        if (weekIdx === 0 && preAssignedDay1) used.add(preAssignedTeamIdx);
        const hasSat = wk[5] !== null;
        const hasSun = wk[6] !== null;
        let thisWeekendTeam = -1;
        if ((hasSat || hasSun) && !(weekIdx === 0 && preAssignedSlotType === 'satSun')) {
          const realCount = (hasSat && !isSkipDay(y, m, wk[5]) ? 1 : 0) +
                            (hasSun && !isSkipDay(y, m, wk[6]) ? 1 : 0);
          // v87: el finde le toca al equipo que hace MÁS TIEMPO que no hace uno.
          const blocked = new Set(used);
          teamsBlockedByBirthday([wk[5], wk[6]]).forEach(i => blocked.add(i));
          teamsBlockedByAbsence([wk[5], wk[6]]).forEach(i => blocked.add(i));
          const rotStart = weekendIdx % teams.length;
          let bestKey = null;
          for (let i = 0; i < teams.length; i++) {
            if (blocked.has(i) || !canUse(i, realCount)) continue;
            const key = [recentWeekends.lastIndexOf(i), (i - rotStart + teams.length) % teams.length];
            if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
              bestKey = key;
              thisWeekendTeam = i;
            }
          }
          if (thisWeekendTeam < 0) thisWeekendTeam = pickBest(used, realCount, null);
          if (realCount === 2 && thisWeekendTeam < 0) thisWeekendTeam = assignTwoDaySlot([wk[5], wk[6]], used, null);
          else if (thisWeekendTeam >= 0) assignSlot(thisWeekendTeam, [wk[5], wk[6]]);
          if (thisWeekendTeam >= 0) {
            used.add(thisWeekendTeam);
            lastSlotTeam.weekend = thisWeekendTeam;
            recentWeekends.push(thisWeekendTeam);
            weekendIdx++;
            // G.MAT: alternar Alvaro/Martín cada finde no-feria.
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
          // Domingo 1 continúa el finde del mes anterior (v82: también el G.MAT).
          thisWeekendTeam = preAssignedTeamIdx;
          lastSlotTeam.weekend = preAssignedTeamIdx;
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
      // v87: se corre varias veces y se queda la que menos reglas aflojó.
      function runWeekdayPass() {
        weeks.forEach((wk, weekIdx) => {
          _curWeek = weekIdx;
          const used = new Set();
          if (weekIdx === 0 && preAssignedDay1) used.add(preAssignedTeamIdx);
          const thisWeekendTeam = weekendTeams[weekIdx];
          if (thisWeekendTeam >= 0) used.add(thisWeekendTeam);
          const prevFridayPeople = peopleOnPrevWeekFriday(weekMondayDate(wk));
          const prevWeekendTeams = teamsWithAnyMember(peopleOnPrevWeekend(weekMondayDate(wk)));

          // v78: relajación POR CAPAS, de la regla más débil a la más fuerte.
          // Nunca se relajan: equipo ya usado esta semana, cumpleaños, ausencias
          // y el descanso post-viernes.
          function assignWeekdaySlot(slotName, days, sameSlotTeam) {
            const realDays = days.filter(d => d !== null && !isSkipDay(y, m, d));
            if (realDays.length === 0) return -1;
            const addDays = realDays.length;
            const feriado = realDays.some(d => isHoliday(y, m, d));
            const base = new Set(used);
            teamsBlockedByBirthday(days).forEach(i => base.add(i));
            teamsBlockedByAbsence(days).forEach(i => base.add(i));
            teamsWithAnyMember(prevFridayPeople).forEach(i => base.add(i));
            const layers = [];
            if (sameSlotTeam >= 0) layers.push({ label: 'rotación de slot', set: new Set([sameSlotTeam]) });
            // v82: el descanso post-finde es sólo Lun-Mar.
            if (slotName === 'monTue' && prevWeekendTeams.size > 0) layers.push({ label: 'descanso post-finde', set: new Set(prevWeekendTeams) });
            if (weekIdx === 0 && postFeriaRestTeams.size > 0) layers.push({ label: 'descanso post-feria', set: new Set(postFeriaRestTeams) });
            const preferAvoid = new Set();
            teams.forEach((_, i) => { if (teamLastWeekdaySlot[i] === slotName) preferAvoid.add(i); });

            const commit = (idx, relaxed) => {
              if (relaxed.length > 0) relaxLog.push({ days: realDays.slice(), rules: relaxed });
              used.add(idx);
              lastSlotTeam[slotName] = idx;
              teamLastWeekdaySlot[idx] = slotName;
              return idx;
            };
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
              if (idx >= 0) { assignSlot(idx, days); return commit(idx, relaxed); }
              // v82: partir el slot sólo si se cubren LOS DOS días.
              if (drop === layers.length && addDays === 2) {
                const picks = planSplit(realDays, ex, preferAvoid, { feriado });
                if (picks) return commitSplit(picks, [...relaxed, 'slot partido en dos equipos']);
              }
            }
            // Último recurso: pasarse del cupo del equipo.
            const allLayers = layers.map(l => l.label);
            const idxCap = pickBest(base, addDays, preferAvoid, { ignoreCap: true, feriado });
            if (idxCap >= 0) { assignSlot(idxCap, days); return commit(idxCap, [...allLayers, 'cupo máximo del equipo']); }
            if (addDays === 2) {
              const picks = planSplit(realDays, base, preferAvoid, { ignoreCap: true, feriado });
              if (picks) return commitSplit(picks, [...allLayers, 'slot partido en dos equipos', 'cupo máximo del equipo']);
            }
            realDays.forEach(d => unassignedDays.push(d));
            return -1;
          }

          const hasMon = wk[0] !== null, hasTue = wk[1] !== null;
          if ((hasMon || hasTue) && !(weekIdx === 0 && preAssignedSlotType === 'monTue')) {
            assignWeekdaySlot('monTue', [wk[0], wk[1]], lastSlotTeam.monTue);
          } else if (weekIdx === 0 && preAssignedSlotType === 'monTue') {
            lastSlotTeam.monTue = preAssignedTeamIdx;
            teamLastWeekdaySlot[preAssignedTeamIdx] = 'monTue';
          }
          const hasWed = wk[2] !== null, hasThu = wk[3] !== null;
          if ((hasWed || hasThu) && !(weekIdx === 0 && preAssignedSlotType === 'wedThu')) {
            assignWeekdaySlot('wedThu', [wk[2], wk[3]], lastSlotTeam.wedThu);
          } else if (weekIdx === 0 && preAssignedSlotType === 'wedThu') {
            lastSlotTeam.wedThu = preAssignedTeamIdx;
            teamLastWeekdaySlot[preAssignedTeamIdx] = 'wedThu';
          }
          if (wk[4] !== null) assignWeekdaySlot('fri', [wk[4]], lastSlotTeam.fri);
        });
      }

      // Costo de un intento: reglas aflojadas (las importantes pesan más) y días vacíos.
      const RELAX_COST = { 'cupo máximo del equipo': 5, 'descanso post-finde': 4,
        'slot partido en dos equipos': 3, 'descanso post-feria': 2, 'rotación de slot': 1 };
      const snap = {
        data: deepCopy(newData), usage: usage.slice(), fer: feriadosNow.slice(),
        lastSlot: Object.assign({}, lastSlotTeam), lastWeekday: Object.assign({}, teamLastWeekdaySlot),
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

      return {
        ok: true, y, m, data: newData, weekendIdx, recentWeekends: recentWeekends.slice(-(WEEKEND_RECENT_MIN_GAP + 2)),
        relaxLog, unassigned: unassignedDays.slice(), caps: effectiveMaxes.slice(), teams: deepCopy(teams),
        // Lo que hay que guardar, en el mismo formato que localStorage de la app:
        claves: {
          [K.prefix + monthKeyOf(y, m)]: Object.keys(newData).length ? JSON.stringify(newData) : null,
          [K.weekendIdx]: String(weekendIdx),
          [K.weekendRecent]: JSON.stringify(recentWeekends.slice(-(WEEKEND_RECENT_MIN_GAP + 2))),
        },
      };
    }

    // ---------- Validador de reglas ----------
    // Audita un mes (generado o cargado a mano) contra las reglas del turnero.
    // Mira el mes anterior y el siguiente para las reglas que cruzan semanas.
    // opts.data: datos del mes a revisar (si todavía no se guardaron).
    function validar(y, m, opts) {
      opts = opts || {};
      const cfg = loadGenConfig();
      const teams = cfg.teams || [];
      const issues = [];
      const dim = new Date(y, m, 0).getDate();
      const add = (severity, rule, day, text) => issues.push({ severity, rule, day, text });

      const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1;
      const nextY = m === 12 ? y + 1 : y, nextM = m === 12 ? 1 : m + 1;
      const dataOf = (yy, mm) => (yy === y && mm === m && opts.data) ? opts.data : loadMonthData(yy, mm);

      const timeline = [];
      [[prevY, prevM], [y, m], [nextY, nextM]].forEach(([yy, mm]) => {
        const data = dataOf(yy, mm);
        const n = new Date(yy, mm, 0).getDate();
        for (let d = 1; d <= n; d++) {
          const people = [];
          (data[String(d)] || []).forEach(slot => {
            if (!slot) return;
            [slot[0], slot[1]].forEach(nm => { if (nm && !GESTION_MATERIALES.includes(nm)) people.push(nm); });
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
      const fmt = (x) => `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][x.dt.getDay()]} ${x.d}/${x.m}`;

      // R1: descanso post-viernes (PERSONA)
      timeline.filter(x => x.dt.getDay() === 5 && x.m !== 1 && x.m !== 7).forEach(vie => {
        const nextWeek = mondayOf(vie.dt) + WEEK;
        vie.people.forEach(p => {
          timeline.forEach(x => {
            const dow = x.dt.getDay();
            if (dow === 0 || dow === 6) return;
            if (mondayOf(x.dt) !== nextWeek) return;
            if (!x.people.includes(p)) return;
            if (!vie.isCurrent && !x.isCurrent) return;
            add('error', 'Descanso post-viernes', x.isCurrent ? x.d : vie.d, `${p} trabaja el viernes ${fmt(vie)} y vuelve el ${fmt(x)}`);
          });
        });
      });
      // R2: descanso post-finde (PERSONA)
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
            add('warn', 'Descanso post-finde', x.isCurrent ? x.d : sab.d, `${p} hace el finde del ${fmt(sab)} y vuelve el ${fmt(x)}`);
          });
        });
      });
      // R3: días sin turno (ignora la feria judicial; los feriados se trabajan)
      const data = dataOf(y, m);
      for (let d = 1; d <= dim; d++) {
        if (isSkipDay(y, m, d)) continue;
        const slots = data[String(d)] || [];
        const hasReal = slots.some(s => s && (s[0] || s[1]) && ![s[0], s[1]].every(n => !n || GESTION_MATERIALES.includes(n)));
        if (!hasReal) add('error', 'Día sin turno', d, `El día ${d} no tiene ningún equipo asignado`);
      }
      // R4: cupo máximo por equipo (el rotado, el mismo que usó el generador)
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
        if (max > 0 && usage[i] > max) add('warn', 'Cupo excedido', null, `${t.a} + ${t.b} tiene ${usage[i]} días y su cupo es ${max}`);
      });
      // R5: cumpleaños trabajando
      for (let d = 1; d <= dim; d++) {
        const bd = birthdaysOn(y, m, d);
        if (bd.length === 0) continue;
        const t = timeline.find(x => x.isCurrent && x.d === d);
        const dayPeople = (t && t.people) || [];
        bd.filter(p => dayPeople.includes(p)).forEach(p => add('warn', 'Cumpleaños', d, `${p} está de turno el día ${d} y es su cumpleaños`));
      }
      // R6: ausencia planificada trabajando
      const absences = loadAbsences();
      if (absences.length > 0) {
        for (let d = 1; d <= dim; d++) {
          const absent = absentPeopleOn(y, m, d, absences);
          if (absent.size === 0) continue;
          const t = timeline.find(x => x.isCurrent && x.d === d);
          const dayPeople = (t && t.people) || [];
          dayPeople.filter(p => absent.has(p)).forEach(p => add('error', 'Ausencia', d, `${p} está de turno el día ${d} pero figura ausente`));
        }
      }
      // v84: reglas de estructura del turnero
      const shortName = (i) => [teams[i].a, teams[i].b].filter(Boolean).join(' + ');
      const mainTeam = (dd) => {
        const main = (data[String(dd)] || [])[0];
        return main ? teamIdxForSlotFlexible(main, teams) : -1;
      };
      const blockOf = (dow) => (dow === 1 || dow === 2) ? 'monTue' : (dow === 3 || dow === 4) ? 'wedThu' : dow === 5 ? 'fri' : 'weekend';
      const BLOCK_NAME = { monTue: 'Lun-Mar', wedThu: 'Mié-Jue', fri: 'Viernes', weekend: 'Sáb-Dom' };
      const isFeriaMonth = (m === 1 || m === 7);
      if (!isFeriaMonth) {
        // R8: un equipo, un solo bloque por semana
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
          if (e.blocks.size > 1) add('error', 'Un bloque por semana', e.day, `${shortName(idx)} hace ${[...e.blocks].map(b => BLOCK_NAME[b]).join(' y ')} en la misma semana`);
        }));
        // R9: bloques de 2 días con el mismo equipo
        for (let d = 1; d < dim; d++) {
          const dow = new Date(y, m - 1, d).getDay();
          if (dow !== 1 && dow !== 3) continue;
          if (isSkipDay(y, m, d) || isSkipDay(y, m, d + 1)) continue;
          const a = mainTeam(d), b = mainTeam(d + 1);
          if (a >= 0 && b >= 0 && a !== b) add('warn', 'Bloques completos', d, `${BLOCK_NAME[blockOf(dow)]} ${d}-${d + 1} partido entre ${shortName(a)} y ${shortName(b)}`);
        }
        // R10: rotación de bloque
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
            add('warn', 'Rotación de bloque', d, `${shortName(idx)} repite ${BLOCK_NAME[blk]} dos semanas seguidas`);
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
              add('warn', 'Rotación de findes', d, `${shortName(idx)} repite finde el sáb ${d}: lo hizo hace ${seq.length - last} finde(s) y tienen que pasar ${WEEKEND_RECENT_MIN_GAP}`);
            }
            seq.push(idx);
          }
          // R12: G. MAT. en el finde, alternando ALVARO / MARTIN
          const sat = findGmatSlot(data[String(d)]);
          if (!isSkipDay(y, m, d)) {
            if (!sat) add('warn', 'Gestión de materiales', d, `El sáb ${d} no tiene G. MAT.`);
            else if (lastGmat && sat.name === lastGmat) add('warn', 'Gestión de materiales', d, `${sat.name} repite G. MAT. dos findes seguidos (sáb ${d})`);
          }
          if (d + 1 <= dim && !isSkipDay(y, m, d + 1)) {
            const sun = findGmatSlot(data[String(d + 1)]);
            if (!sun) add('warn', 'Gestión de materiales', d + 1, `El dom ${d + 1} no tiene G. MAT.`);
            else if (sat && sun.name !== sat.name) add('info', 'Gestión de materiales', d + 1, `El finde ${d}-${d + 1} tiene G. MAT. distinto cada día`);
          }
          if (sat) lastGmat = sat.name;
        }
        if (new Date(y, m - 1, 1).getDay() === 0 && !isSkipDay(y, m, 1) && !findGmatSlot(data['1'])) {
          add('warn', 'Gestión de materiales', 1, 'El dom 1 no tiene G. MAT.');
        }
      }
      // R7: reglas que el generador tuvo que aflojar
      (opts.relaxLog || []).forEach(entry => {
        add('info', 'Regla relajada', entry.days[0], `Día(s) ${entry.days.join(', ')}: hubo que aflojar ${entry.rules.join(' + ')} para no dejarlos vacíos`);
      });
      issues.sort((a, b) => (VALIDATE_SEVERITY[a.severity] - VALIDATE_SEVERITY[b.severity]) || ((a.day || 0) - (b.day || 0)));
      return {
        y, m, issues, isFeriaMonth: (m === 1 || m === 7), isPostFeria: (m === 2 || m === 8),
        errors: issues.filter(i => i.severity === 'error').length,
        warns: issues.filter(i => i.severity === 'warn').length,
        infos: issues.filter(i => i.severity === 'info').length,
      };
    }

    return {
      prechequeo: conCache(prechequeo), generar: conCache(generar), validar: conCache(validar),
      rebuildHistoryFromMonths: conCache(rebuildHistoryFromMonths), capsForMonth: conCache(capsForMonth),
      autoCapsTemplate: conCache(autoCapsTemplate), loadGenConfig, loadAutoRotate, isSkipDay, isHoliday, birthdaysOn, absentPeopleOn,
    };
  }

  root.TurnosGen = {
    version: GEN_VERSION, motor, MES_NAMES, DEFAULT_TEAMS, K, WEEKEND_RECENT_MIN_GAP, GESTION_MATERIALES,
    VALIDATE_RULES, VALIDATE_SEVERITY, teamKey, teamIdxForSlotFlexible, findGmatSlot, computeRotatedMaxes,
    easterDate, getArgentinaHolidays, nationalHolidayName,
  };
})(typeof window !== 'undefined' ? window : globalThis);
