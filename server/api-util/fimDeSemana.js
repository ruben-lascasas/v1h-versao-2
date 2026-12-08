/**
 * Acréscimo de fim de semana: quanto de uma reserva cai em sábado e domingo.
 *
 * O anfitrião define, no anúncio, `publicData.acrescimoFimDeSemana` em
 * percentagem (ex.: 20). A reserva paga o preço normal em todas as unidades e,
 * numa linha à parte, o acréscimo sobre as unidades de fim de semana — assim o
 * detalhe do preço diz ao cliente porque paga mais, e as reservas de dias úteis
 * não mudam um cêntimo.
 *
 * Os dias contam-se no fuso do espaço: uma reserva que começa sábado às 00:00
 * em Lisboa começa sexta às 23:00 UTC no verão.
 */

const moment = require('moment-timezone/builds/moment-timezone-with-data-10-year-range.min');
const { diasCobertos } = require('./modosDePreco');

const ACRESCIMO_MAXIMO = 200;

const eFimDeSemana = m => m.day() === 0 || m.day() === 6;

/** A percentagem do anúncio, ou 0 se não houver (ou for inválida). */
const percentagemDoAnuncio = listing => {
  const v = Number(listing?.attributes?.publicData?.acrescimoFimDeSemana);
  return Number.isFinite(v) && v > 0 && v <= ACRESCIMO_MAXIMO ? v : 0;
};

/** Quantos dos dias cobrados caem ao fim de semana. */
const diasDeFimDeSemana = (inicio, fim, timeZone = 'Etc/UTC') => {
  const total = diasCobertos(inicio, fim, timeZone);
  if (!total) return 0;
  const primeiro = moment.tz(inicio, timeZone).startOf('day');
  let n = 0;
  for (let i = 0; i < total; i++) {
    if (eFimDeSemana(primeiro.clone().add(i, 'days'))) n++;
  }
  return n;
};

/** Quantas das horas reservadas caem ao fim de semana (pode ser fracionário). */
const horasDeFimDeSemana = (inicio, fim, timeZone = 'Etc/UTC') => {
  const i = moment.tz(inicio, timeZone);
  const f = moment.tz(fim, timeZone);
  if (!i.isValid() || !f.isValid() || !f.isAfter(i)) return 0;
  let ms = 0;
  const dia = i.clone().startOf('day');
  while (dia.isBefore(f)) {
    const seguinte = dia.clone().add(1, 'day');
    if (eFimDeSemana(dia)) {
      const de = moment.max(dia, i);
      const ate = moment.min(seguinte, f);
      if (ate.isAfter(de)) ms += ate.diff(de);
    }
    dia.add(1, 'day');
  }
  return ms / (60 * 60 * 1000);
};

/**
 * Unidades de fim de semana de uma encomenda, contando os períodos extra das
 * reservas múltiplas.
 */
const unidadesDeFimDeSemana = ({ modo, orderData, timeZone }) => {
  const { bookingStart, bookingEnd, protectedData } = orderData || {};
  const multipleBookings = orderData?.multipleBookings || protectedData?.multipleBookings;
  const periodos = [
    { bookingStart, bookingEnd },
    ...(multipleBookings?.additionalBookings || []),
  ].filter(p => p.bookingStart && p.bookingEnd);
  const contar = modo === 'hour' ? horasDeFimDeSemana : modo === 'day' ? diasDeFimDeSemana : null;
  if (!contar) return 0;
  return periodos.reduce((soma, p) => soma + contar(p.bookingStart, p.bookingEnd, timeZone), 0);
};

module.exports = {
  ACRESCIMO_MAXIMO,
  percentagemDoAnuncio,
  diasDeFimDeSemana,
  horasDeFimDeSemana,
  unidadesDeFimDeSemana,
};
