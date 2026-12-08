/**
 * Preço sob orçamento: o anfitrião propõe, o cliente aceita e paga.
 *
 * O PERCURSO
 *
 *   1. Num anúncio com `publicData.precoSobOrcamento`, o cliente não reserva:
 *      pede um orçamento. Isso abre uma conversa (transition/inquire) no
 *      processo de reserva de sempre, com o pedido em protectedData.
 *   2. O anfitrião responde com uma proposta: valor, início, fim, condições e
 *      validade. Fica em `metadata.proposta` da própria transação, escrita pelo
 *      servidor (só o operador escreve metadata), por isso nenhum dos dois a
 *      pode alterar depois por fora.
 *   3. O cliente aceita: segue para o checkout com as datas da proposta, e a
 *      transição request-payment-after-inquiry cobra o valor da proposta.
 *      A partir daí é uma reserva como as outras: bloqueia o calendário, cobra
 *      comissão, segue a política de cancelamento e precisa que o anfitrião a
 *      aceite.
 *
 * PORQUE NÃO O PROCESSO DE NEGOCIAÇÃO DA SHARETRIBE
 *
 * Esse processo não cria reservas com datas: um orçamento aceite não bloquearia
 * a sala no calendário, e duas pessoas podiam pagar o mesmo sábado.
 *
 * O QUE O SERVIDOR GARANTE
 *
 * O valor nunca vem do browser. Ao pagar, lê-se a proposta da transação e
 * confirma-se que está em vigor e que as datas pedidas são exatamente as dela.
 * Num anúncio sob orçamento não há outro caminho para pagar: sem proposta, o
 * cálculo do preço recusa.
 */

const DIA_MS = 24 * 60 * 60 * 1000;
const VALOR_MAXIMO = 10000000; // 100 000,00 € em cêntimos
const VALIDADE_MAXIMA_DIAS = 60;
const CONDICOES_MAX = 2000;

const sobOrcamento = listing => listing?.attributes?.publicData?.precoSobOrcamento === true;

const data = v => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Valida o que o anfitrião envia e devolve a proposta a gravar.
 *
 * @param {Object} entrada { valorEmCentimos, moeda, inicio, fim, condicoes, validaAte }
 * @returns {{ok: true, proposta: Object} | {ok: false, erro: string}}
 */
const validarNovaProposta = (entrada, { agora = new Date() } = {}) => {
  const valor = Number(entrada?.valorEmCentimos);
  if (!Number.isInteger(valor) || valor <= 0) return { ok: false, erro: 'valor-invalido' };
  if (valor > VALOR_MAXIMO) return { ok: false, erro: 'valor-demasiado-alto' };

  const moeda = String(entrada?.moeda || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(moeda)) return { ok: false, erro: 'moeda-invalida' };

  const inicio = data(entrada?.inicio);
  const fim = data(entrada?.fim);
  if (!inicio || !fim || !(fim > inicio)) return { ok: false, erro: 'datas-invalidas' };
  if (inicio < agora) return { ok: false, erro: 'inicio-no-passado' };
  if (fim - inicio > 366 * DIA_MS) return { ok: false, erro: 'periodo-demasiado-longo' };

  const validaAte = data(entrada?.validaAte);
  if (!validaAte || validaAte <= agora) return { ok: false, erro: 'validade-invalida' };
  if (validaAte - agora > VALIDADE_MAXIMA_DIAS * DIA_MS) return { ok: false, erro: 'validade-demasiado-longa' };

  const condicoes = String(entrada?.condicoes || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (condicoes.length > CONDICOES_MAX) return { ok: false, erro: 'condicoes-demasiado-longas' };

  return {
    ok: true,
    proposta: {
      valorEmCentimos: valor,
      moeda,
      inicio: inicio.toISOString(),
      fim: fim.toISOString(),
      condicoes,
      // A proposta não pode durar mais do que o próprio evento demora a chegar.
      validaAte: (validaAte < inicio ? validaAte : inicio).toISOString(),
      criadaEm: agora.toISOString(),
    },
  };
};

/** A proposta gravada na transação, se ainda estiver em vigor. */
const propostaEmVigor = (metadata, agora = new Date()) => {
  const p = metadata?.proposta;
  if (!p || !Number.isInteger(p.valorEmCentimos) || !p.inicio || !p.fim) return null;
  const validaAte = data(p.validaAte);
  if (!validaAte || validaAte <= agora) return null;
  return p;
};

const erro400 = mensagem => {
  const e = new Error(mensagem);
  e.status = 400;
  e.statusText = mensagem;
  e.data = { error: mensagem };
  return e;
};

/**
 * Confirma que o pagamento pedido corresponde à proposta em vigor.
 *
 * @returns {Object} a proposta
 * @throws erro 400 com 'sem-proposta', 'proposta-expirada' ou 'datas-diferentes'
 */
const propostaParaPagamento = ({ metadata, bookingStart, bookingEnd, agora = new Date() }) => {
  if (!metadata?.proposta) throw erro400('sem-proposta');
  const p = propostaEmVigor(metadata, agora);
  if (!p) throw erro400('proposta-expirada');
  const ini = data(bookingStart);
  const fim = data(bookingEnd);
  if (!ini || !fim || ini.getTime() !== data(p.inicio).getTime() || fim.getTime() !== data(p.fim).getTime()) {
    throw erro400('datas-diferentes');
  }
  return p;
};

module.exports = {
  sobOrcamento,
  validarNovaProposta,
  propostaEmVigor,
  propostaParaPagamento,
  erro400,
  VALIDADE_MAXIMA_DIAS,
};
