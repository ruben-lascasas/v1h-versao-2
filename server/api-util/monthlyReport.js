/**
 * Relatório mensal do anfitrião — o resumo que o plano Pro envia por email.
 *
 * Separado do job por a decisão do que se conta e do que se escreve não ter
 * nada a ver com ir buscar dados e enviar emails: assim testa-se sem rede e sem
 * caixa de correio.
 *
 * O relatório é sempre do mês *anterior* completo. Enviar o mês a decorrer daria
 * um número que muda depois de o anfitrião o ler.
 */

const { detailedMetrics, isCancelled } = require('./hostMetrics');
const L = require('./emailLayout');

const MONTHS_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
const MONTHS_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Primeiro e último instante do mês anterior ao de referência. */
const previousMonthRange = (reference = new Date()) => {
  const start = new Date(reference.getFullYear(), reference.getMonth() - 1, 1);
  const end = new Date(reference.getFullYear(), reference.getMonth(), 1);
  return { start, end };
};

const within = (tx, start, end) => {
  const d = new Date(tx?.attributes?.createdAt);
  return !isNaN(d) && d >= start && d < end;
};

const money = (cents, isEN) =>
  `${((cents || 0) / 100).toLocaleString(isEN ? 'en-GB' : 'pt-PT', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })} €`;

/**
 * Constrói os números do relatório.
 *
 * @param {Array} transactions todas as transações do anfitrião
 * @param {Object} listingsMap uuid → anúncio incluído
 * @param {Date} reference data a partir da qual se calcula "o mês anterior"
 * @returns {Object|null} null quando não houve actividade nenhuma no mês —
 *   nesse caso não se envia email, porque um relatório de zeros todos os meses
 *   é a forma mais rápida de ser marcado como spam.
 */
const buildReport = (transactions = [], listingsMap = {}, reference = new Date()) => {
  const { start, end } = previousMonthRange(reference);
  const ofMonth = (transactions || []).filter(tx => within(tx, start, end));

  if (ofMonth.length === 0) return null;

  // As métricas correm sobre o mês, com a referência posta no fim do período
  // para a comparação olhar para o mês anterior a esse.
  const metrics = detailedMetrics(ofMonth, listingsMap, new Date(end.getTime() - 1));
  const effective = ofMonth.filter(tx => !isCancelled(tx));

  return {
    monthIndex: start.getMonth(),
    year: start.getFullYear(),
    bookings: effective.length,
    cancelled: metrics.cancelledCount,
    revenue: effective.reduce((s, tx) => s + (tx.attributes?.payinTotal?.amount || 0), 0),
    avgTicket: metrics.avgTicket,
    cancellationRate: metrics.cancellationRate,
    byListing: metrics.revenueByListing,
  };
};

/** Assunto e corpo, bilingues conforme o locale do anfitrião. */
const renderEmail = (report, locale = 'pt', name = null) => {
  const isEN = String(locale).toLowerCase().startsWith('en');
  const monthName = (isEN ? MONTHS_EN : MONTHS_PT)[report.monthIndex];
  const mesAno = isEN
    ? `${monthName} ${report.year}`
    : `${monthName.charAt(0).toUpperCase()}${monthName.slice(1)} de ${report.year}`;

  const subject = isEN
    ? `Your ${monthName} ${report.year} summary`
    : `O seu resumo de ${monthName} de ${report.year}`;

  const C = L.COR;
  const porEspaco = (report.byListing || [])
    .map(
      l => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid ${C.linha};color:${C.texto};font-size:14px;">${L.escapeHtml(
          l.title || (isEN ? 'Removed listing' : 'Anúncio removido')
        )}</td>
        <td style="padding:8px 8px;border-bottom:1px solid ${C.linha};text-align:right;color:${C.discreto};font-size:14px;white-space:nowrap;">${l.bookings}</td>
        <td style="padding:8px 0;border-bottom:1px solid ${C.linha};text-align:right;color:${C.texto};font-size:14px;font-weight:bold;white-space:nowrap;">${money(l.revenue, isEN)}</td>
      </tr>`
    )
    .join('');

  const corpo =
    L.p(L.saudacao(isEN, name)) +
    L.p(isEN ? `Here is how ${mesAno} went on Venue1Hub:` : `Este foi o seu mês de ${mesAno.toLowerCase().replace(/ de \d+$/, '')} na Venue1Hub:`) +
    L.ficha([
      [isEN ? 'Bookings' : 'Reservas', String(report.bookings)],
      [isEN ? 'Revenue' : 'Receita', money(report.revenue, isEN)],
      [isEN ? 'Average booking' : 'Valor médio por reserva', money(report.avgTicket, isEN)],
      [
        isEN ? 'Cancellation rate' : 'Taxa de cancelamento',
        report.cancellationRate == null ? '—' : `${report.cancellationRate}%`,
      ],
    ]) +
    (porEspaco
      ? `<p style="margin:20px 0 6px;font-size:15px;font-weight:bold;color:${C.texto};">${
          isEN ? 'By venue' : 'Por espaço'
        }</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;font-family:${L.FONTE};margin:0 0 16px;">
          <tr>
            <td style="padding:0 0 6px;font-size:12px;color:${C.discreto};">${isEN ? 'Listing' : 'Anúncio'}</td>
            <td style="padding:0 8px 6px;font-size:12px;color:${C.discreto};text-align:right;">${isEN ? 'Bookings' : 'Reservas'}</td>
            <td style="padding:0 0 6px;font-size:12px;color:${C.discreto};text-align:right;">${isEN ? 'Revenue' : 'Receita'}</td>
          </tr>
          ${porEspaco}
        </table>`
      : '') +
    L.p(
      `<span style="font-size:13px;">${
        isEN
          ? 'You receive this because your plan includes monthly reports.'
          : 'Recebe este resumo porque o seu plano inclui relatórios mensais.'
      }</span>`
    );

  const html = L.moldura({ en: isEN, titulo: mesAno, corpo, preheader: subject });
  return { subject, html };
};

module.exports = { buildReport, renderEmail, previousMonthRange };
