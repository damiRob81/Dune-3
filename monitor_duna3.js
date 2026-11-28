#!/usr/bin/env node
'use strict';

// Monitor de NUEVAS FECHAS (no horarios, funciones individuales ni butacas)
// Duna: Parte Tres - IMAX Theatre Norcenter - Showcase Argentina.
// Requiere Node.js 20 o superior; no tiene dependencias externas.

const fs = require('node:fs');
const path = require('node:path');

const API_URL = 'https://api.voyalcine.net/films/6079/tree/3250';
const COMPRA_URL = 'https://entradas.todoshowcase.com/showcase/pelicula?filmid=6079&house_id=3250';
const ESTADO = path.join(__dirname, 'estado_duna3.json');
const FECHA_VALIDA = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TEST_MODE = process.env.DUNA3_TEST_MODE === '1';

async function pedirJSON(url, options = {}) {
  let lastErr;
  for (let intento = 1; intento <= 3; intento++) {
    try {
      const r = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(20000),
        headers: {'User-Agent': 'Duna3-Showcase-fechas-monitor/1.0', 'Accept': 'application/json', ...(options.headers || {})},
      });
      if (!r.ok) {
        const e = new Error(`HTTP ${r.status} en ${new URL(url).hostname}`);
        if (r.status < 500 && r.status !== 429) throw Object.assign(e, {permanent: true});
        throw e;
      }
      return await r.json();
    } catch (e) {
      lastErr = e;
      if (e.permanent || intento === 3) break;
      await new Promise(resolve => setTimeout(resolve, intento * 1500));
    }
  }
  throw lastErr;
}

function extraerFechas(datos) {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos) || !datos.days ||
      typeof datos.days !== 'object' || Array.isArray(datos.days)) {
    throw new Error('La API no devolvió el objeto «days» esperado. No se modifica el historial.');
  }
  const fechas = Object.keys(datos.days).filter(x => FECHA_VALIDA.test(x)).sort();
  if (!fechas.length) {
    throw new Error('La API no devolvió fechas válidas. No se modifica el historial.');
  }
  return fechas;
}

function leerEstado() {
  if (!fs.existsSync(ESTADO)) throw new Error('Falta estado_duna3.json (contiene los días iniciales).');
  const estado = JSON.parse(fs.readFileSync(ESTADO, 'utf8'));
  if (!Array.isArray(estado.fechas_notificadas)) throw new Error('Estado inválido: fechas_notificadas.');
  return estado;
}

function fechaArg(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

async function avisar(nuevas) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error('Faltan los secretos TELEGRAM_BOT_TOKEN y/o TELEGRAM_CHAT_ID.');
  const texto = [
    '🎬 Duna: Parte Tres — ¡NUEVOS DÍAS EN IMAX NORCENTER!',
    '',
    ...nuevas.map(d => `🗓️ ${fechaArg(d)}`),
    '',
    `🎟️ Entrar a Showcase: ${COMPRA_URL}`,
  ].join('\n');
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const r = await pedirJSON(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({chat_id: chatId, text: texto, disable_web_page_preview: true}),
  });
  if (!r.ok) throw new Error('Telegram no confirmó el envío. Se preserva el estado anterior.');
}

async function main() {
  const estado = leerEstado();
  const datos = TEST_MODE
    ? JSON.parse(fs.readFileSync(path.join(__dirname, 'respuesta_prueba.json'), 'utf8'))
    : await pedirJSON(API_URL);
  const disponibles = extraerFechas(datos);
  const yaVistas = new Set(estado.fechas_notificadas);
  const nuevas = disponibles.filter(d => !yaVistas.has(d));
  console.log(`Fechas actuales: ${disponibles.join(', ')}`);
  if (nuevas.length === 0) {
    console.log('Sin nuevos días: no se envía ningún aviso.');
    return;
  }
  console.log(`Nuevos días: ${nuevas.join(', ')}`);
  if (TEST_MODE) {
    console.log('MODO PRUEBA: no se envía Telegram ni se modifica el historial.');
    return;
  }
  await avisar(nuevas);
  // Guardar SOLO tras confirmar el envío de Telegram; el workflow commitea este archivo.
  estado.fechas_notificadas = [...new Set([...estado.fechas_notificadas, ...nuevas])].sort();
  fs.writeFileSync(ESTADO, JSON.stringify(estado, null, 2) + '\n', 'utf8');
  console.log('Aviso enviado y estado actualizado.');
}

if (require.main === module) {
  main().catch(e => { console.error('ERROR:', e.message); process.exitCode = 1; });
}
module.exports = { extraerFechas, fechaArg };
