/**
 * Preço sob orçamento e acréscimo de fim de semana, do lado do browser.
 *
 * As regras que contam (o que se cobra, o que se recusa) estão no servidor:
 * server/api-util/orcamento.js e server/api-util/fimDeSemana.js. Aqui só se
 * decide o que mostrar.
 */

import moment from 'moment-timezone/builds/moment-timezone-with-data-10-year-range.min';

/**
 * Como mostrar as datas de uma reserva paga por orçamento.
 *
 * A linha `line-item/orcamento` não diz se a reserva é ao dia ou à hora. Se
 * começa e acaba à meia-noite do espaço, mostra-se como as reservas ao dia
 * (datas, com o último dia incluído: "19/12 a 20/12"); senão, com horas. Para
 * as outras linhas devolve o código tal como veio.
 *
 * @returns {string} o código de linha a usar para decidir as datas
 */
export const codigoParaDatas = (codigo, booking, timeZone) => {
  if (codigo !== 'line-item/orcamento') return codigo;
  const { start, end, displayStart, displayEnd } = booking?.attributes || {};
  const ini = displayStart || start;
  const fim = displayEnd || end;
  if (!ini || !fim) return 'line-item/hour';
  const meiaNoite = d => {
    const m = moment.tz(d, timeZone || 'Etc/UTC');
    return m.hours() === 0 && m.minutes() === 0;
  };
  return meiaNoite(ini) && meiaNoite(fim) ? 'line-item/day' : 'line-item/hour';
};

/** O anúncio só se reserva por orçamento. */
export const sobOrcamento = listing => listing?.attributes?.publicData?.precoSobOrcamento === true;

/** Percentagem de acréscimo ao fim de semana, ou 0. */
export const acrescimoFimDeSemana = listing => {
  const v = Number(listing?.attributes?.publicData?.acrescimoFimDeSemana);
  return Number.isFinite(v) && v > 0 && v <= 200 ? v : 0;
};

/** O pedido de orçamento que o cliente enviou (protectedData da conversa). */
export const pedidoDaConversa = transaction =>
  transaction?.attributes?.protectedData?.pedidoOrcamento || null;

/**
 * A proposta do anfitrião (metadata da conversa) e se ainda está em vigor.
 *
 * @returns {{proposta: Object, emVigor: boolean} | null}
 */
export const propostaDaConversa = (transaction, agora = new Date()) => {
  const p = transaction?.attributes?.metadata?.proposta;
  if (!p || !Number.isInteger(p.valorEmCentimos) || !p.inicio || !p.fim) return null;
  const validaAte = new Date(p.validaAte);
  return { proposta: p, emVigor: !Number.isNaN(validaAte.getTime()) && validaAte > agora };
};

/** Mensagens de erro do servidor, em português. */
export const MENSAGENS_ORCAMENTO = {
  'valor-invalido': 'Indique um valor maior do que zero.',
  'valor-demasiado-alto': 'O valor é demasiado alto. Fale connosco se for mesmo este.',
  'datas-invalidas': 'O fim tem de ser depois do início.',
  'inicio-no-passado': 'O início já passou.',
  'periodo-demasiado-longo': 'O período não pode passar de um ano.',
  'validade-invalida': 'A validade tem de ser uma data futura.',
  'validade-demasiado-longa': 'A proposta pode ser válida no máximo 60 dias.',
  'condicoes-demasiado-longas': 'As condições são demasiado longas (máximo 2000 caracteres).',
  'conversa-ja-avancou': 'Esta conversa já passou a reserva; já não aceita propostas.',
  'so-o-anfitriao': 'Só o anfitrião pode enviar uma proposta.',
  'sem-proposta': 'Ainda não há proposta para aceitar.',
  'proposta-expirada': 'A proposta expirou. Peça uma nova ao anfitrião.',
  'datas-diferentes': 'As datas não correspondem às da proposta.',
  'orcamento-obrigatorio': 'Este espaço só se reserva por orçamento.',
};
