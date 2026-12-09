import React, { useMemo, useState } from 'react';
import moment from 'moment-timezone/builds/moment-timezone-with-data-10-year-range.min';

import {
  sobOrcamento,
  pedidoDaConversa,
  propostaDaConversa,
  MENSAGENS_ORCAMENTO,
} from '../../../util/orcamento';

import css from './OrcamentoNaConversa.module.css';

/**
 * O orçamento dentro de uma conversa sobre um espaço.
 *
 * Anfitrião: vê o pedido do cliente e envia (ou substitui) uma proposta —
 * valor, período, condições e validade.
 *
 * Cliente: vê a proposta e, enquanto estiver em vigor, aceita-a e segue para
 * o pagamento com o valor e as datas dela. O servidor volta a confirmar tudo
 * ao cobrar (server/api-util/orcamento.js); o que aqui se mostra é só a cara.
 *
 * Num anúncio sem "preço sob orçamento", o anfitrião pode na mesma propor um
 * preço numa conversa (o botão fica recolhido), e o cliente vê a proposta se
 * ela existir. Sem proposta, nesses anúncios, nada disto aparece.
 */

const FORMATO_DIA = 'YYYY-MM-DD';

const euros = (centimos, moeda, isEN) => {
  try {
    return new Intl.NumberFormat(isEN ? 'en-GB' : 'pt-PT', {
      style: 'currency',
      currency: moeda || 'EUR',
    }).format(centimos / 100);
  } catch (_) {
    return `${(centimos / 100).toFixed(2)} ${moeda || ''}`;
  }
};

const quando = (iso, timeZone, isEN, soData = false) => {
  try {
    return new Intl.DateTimeFormat(isEN ? 'en-GB' : 'pt-PT', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      ...(soData ? {} : { hour: '2-digit', minute: '2-digit' }),
    }).format(new Date(iso));
  } catch (_) {
    return iso;
  }
};

/**
 * O período como se diz a uma pessoa: num aluguer ao dia, "sáb., 19/12/2026 a
 * dom., 20/12/2026 · 2 dias", em vez de "00:00 → 00:00 do dia seguinte ao
 * último". Igual à mensagem que o servidor escreve (api/orcamento.js).
 */
const periodoLegivel = (inicio, fim, timeZone, isEN) => {
  const i = moment.tz(inicio, timeZone);
  const f = moment.tz(fim, timeZone);
  const meiaNoite = m => m.hours() === 0 && m.minutes() === 0;
  const dias = Math.round(f.diff(i, 'hours', true) / 24);
  if (meiaNoite(i) && meiaNoite(f) && dias >= 1) {
    const ultimo = f.clone().subtract(12, 'hours').toISOString();
    const de = quando(i.toISOString(), timeZone, isEN, true);
    const ate = quando(ultimo, timeZone, isEN, true);
    const n = isEN ? `${dias} ${dias === 1 ? 'day' : 'days'}` : `${dias} ${dias === 1 ? 'dia' : 'dias'}`;
    return dias === 1 ? `${de} · ${n}` : `${de} ${isEN ? 'to' : 'a'} ${ate} · ${n}`;
  }
  return `${quando(inicio, timeZone, isEN)} → ${quando(fim, timeZone, isEN)}`;
};

/** "1.250,50" ou "1250.5" → cêntimos. */
const paraCentimos = texto => {
  const limpo = String(texto || '')
    .replace(/\s|€/g, '')
    .replace(/\.(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');
  const n = Number(limpo);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

/** Valores iniciais do formulário a partir do pedido do cliente. */
const inicialDoPedido = (pedido, porDia) => {
  const hoje = moment().format(FORMATO_DIA);
  const validade = moment()
    .add(7, 'days')
    .format(FORMATO_DIA);
  return {
    valor: '',
    diaInicio: pedido?.dataInicio || hoje,
    diaFim: porDia ? pedido?.dataFim || pedido?.dataInicio || hoje : pedido?.dataInicio || hoje,
    horaInicio: pedido?.horaInicio || '09:00',
    horaFim: pedido?.horaFim || '18:00',
    condicoes: '',
    validaAte: validade,
  };
};

const Pedido = ({ pedido, isEN }) => {
  if (!pedido) return null;
  const t = (pt, en) => (isEN ? en : pt);
  const data = d => (d ? d.split('-').reverse().join('/') : '');
  const periodo =
    pedido.unidade === 'hour'
      ? `${data(pedido.dataInicio)}${pedido.horaInicio ? `, ${pedido.horaInicio}–${pedido.horaFim || ''}` : ''}`
      : pedido.dataFim && pedido.dataFim !== pedido.dataInicio
      ? `${data(pedido.dataInicio)} – ${data(pedido.dataFim)}`
      : data(pedido.dataInicio);
  return (
    <div className={css.pedido}>
      <p className={css.etiqueta}>{t('Pedido de orçamento', 'Quote request')}</p>
      <dl className={css.lista}>
        <dt>{t('Quando', 'When')}</dt>
        <dd>{periodo}</dd>
        {pedido.pessoas ? (
          <>
            <dt>{t('Pessoas', 'Guests')}</dt>
            <dd>{pedido.pessoas}</dd>
          </>
        ) : null}
        {pedido.tipo ? (
          <>
            <dt>{t('Evento', 'Event')}</dt>
            <dd>{pedido.tipo}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
};

const OrcamentoNaConversa = props => {
  const {
    transaction,
    listing,
    isProvider,
    isEN,
    onAceitar,
    onPropostaEnviada,
    podeAceitar = true,
  } = props;
  const t = (pt, en) => (isEN ? en : pt);

  const timeZone = listing?.attributes?.availabilityPlan?.timezone || 'Europe/Lisbon';
  const moeda = listing?.attributes?.price?.currency || 'EUR';
  const porDia = listing?.attributes?.publicData?.unitType !== 'hour';
  const exigeOrcamento = sobOrcamento(listing);
  const pedido = pedidoDaConversa(transaction);
  const atual = propostaDaConversa(transaction);
  const emConversa = transaction?.attributes?.lastTransition === 'transition/inquire';

  const [aberto, setAberto] = useState(isProvider && exigeOrcamento && !atual);
  const [form, setForm] = useState(() => inicialDoPedido(pedido, porDia));
  const [erro, setErro] = useState(null);
  const [aEnviar, setAEnviar] = useState(false);

  const mudar = campo => e => {
    setErro(null);
    setForm(f => ({ ...f, [campo]: e.target.value }));
  };

  // O período que vai ser proposto, em instantes do fuso do espaço.
  const periodo = useMemo(() => {
    const inicio = porDia
      ? moment.tz(form.diaInicio, FORMATO_DIA, timeZone)
      : moment.tz(`${form.diaInicio} ${form.horaInicio}`, `${FORMATO_DIA} HH:mm`, timeZone);
    const fim = porDia
      ? moment.tz(form.diaFim, FORMATO_DIA, timeZone).add(1, 'day')
      : moment.tz(`${form.diaInicio} ${form.horaFim}`, `${FORMATO_DIA} HH:mm`, timeZone);
    return { inicio, fim };
  }, [form, porDia, timeZone]);

  if (!emConversa && !atual) return null;
  if (!isProvider && !atual && !exigeOrcamento) return null;
  if (isProvider && !emConversa && !atual) return null;

  const enviar = async e => {
    e.preventDefault();
    const valorEmCentimos = paraCentimos(form.valor);
    if (!Number.isInteger(valorEmCentimos) || valorEmCentimos <= 0) {
      return setErro(t('Indique o valor total da proposta.', 'Enter the total amount.'));
    }
    const { inicio, fim } = periodo;
    if (!inicio.isValid() || !fim.isValid() || !fim.isAfter(inicio)) {
      return setErro(MENSAGENS_ORCAMENTO['datas-invalidas']);
    }
    const validaAte = moment.tz(form.validaAte, FORMATO_DIA, timeZone).endOf('day');
    setAEnviar(true);
    setErro(null);
    try {
      const res = await fetch('/api/orcamento/proposta', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionId: transaction.id.uuid,
          valorEmCentimos,
          inicio: inicio.toISOString(),
          fim: fim.toISOString(),
          condicoes: form.condicoes,
          validaAte: validaAte.toISOString(),
        }),
      });
      const dados = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErro(
          MENSAGENS_ORCAMENTO[dados.error] ||
            t('Não foi possível enviar a proposta. Tente outra vez.', 'The proposal could not be sent.')
        );
        return;
      }
      setAberto(false);
      if (onPropostaEnviada) onPropostaEnviada();
    } catch (_) {
      setErro(t('Não foi possível enviar a proposta. Verifique a ligação.', 'The proposal could not be sent.'));
    } finally {
      setAEnviar(false);
    }
  };

  const proposta = atual?.proposta;

  return (
    <section className={css.root}>
      <Pedido pedido={pedido} isEN={isEN} />

      {proposta ? (
        <div className={atual.emVigor ? css.proposta : css.propostaExpirada}>
          <p className={css.etiqueta}>
            {isProvider ? t('A sua proposta', 'Your proposal') : t('Proposta do anfitrião', 'Host proposal')}
          </p>
          <p className={css.valor}>{euros(proposta.valorEmCentimos, proposta.moeda, isEN)}</p>
          <p className={css.periodo}>
            {periodoLegivel(proposta.inicio, proposta.fim, timeZone, isEN)}
          </p>
          {proposta.condicoes ? <p className={css.condicoes}>{proposta.condicoes}</p> : null}
          <p className={css.validade}>
            {atual.emVigor
              ? t(
                  `Válida até ${quando(proposta.validaAte, timeZone, isEN)}.`,
                  `Valid until ${quando(proposta.validaAte, timeZone, isEN)}.`
                )
              : t('Esta proposta expirou.', 'This proposal has expired.')}
          </p>

          {!isProvider && emConversa ? (
            atual.emVigor ? (
              <>
                <button
                  type="button"
                  className={css.botao}
                  onClick={() => onAceitar && onAceitar(proposta)}
                  disabled={!podeAceitar}
                >
                  {t('Aceitar e pagar', 'Accept and pay')}
                </button>
                <p className={css.nota}>
                  {t(
                    'Segue para o pagamento com este valor e estas datas. O anfitrião confirma a reserva depois do pagamento.',
                    'You go to payment with this amount and these dates. The host confirms the booking after payment.'
                  )}
                </p>
              </>
            ) : (
              <p className={css.nota}>
                {t('Peça uma nova proposta ao anfitrião, aqui na conversa.', 'Ask the host for a new proposal in this conversation.')}
              </p>
            )
          ) : null}
        </div>
      ) : !isProvider ? (
        <p className={css.espera}>
          {t(
            'O anfitrião ainda não enviou a proposta. Recebe um aviso por email quando ela chegar.',
            'The host has not sent a proposal yet. You will get an email when it arrives.'
          )}
        </p>
      ) : null}

      {isProvider && emConversa ? (
        aberto ? (
          <form className={css.form} onSubmit={enviar}>
            <p className={css.etiqueta}>
              {proposta ? t('Nova proposta (substitui a anterior)', 'New proposal (replaces the previous one)') : t('Enviar proposta', 'Send proposal')}
            </p>

            <label className={css.campo}>
              <span>{t('Valor total (€)', 'Total amount (€)')}</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="ex.: 1200"
                value={form.valor}
                onChange={mudar('valor')}
              />
            </label>

            <div className={css.linha}>
              <label className={css.campo}>
                <span>{porDia ? t('Primeiro dia', 'First day') : t('Dia', 'Day')}</span>
                <input type="date" value={form.diaInicio} onChange={mudar('diaInicio')} />
              </label>
              {porDia ? (
                <label className={css.campo}>
                  <span>{t('Último dia', 'Last day')}</span>
                  <input type="date" min={form.diaInicio} value={form.diaFim} onChange={mudar('diaFim')} />
                </label>
              ) : null}
            </div>

            {porDia ? null : (
              <div className={css.linha}>
                <label className={css.campo}>
                  <span>{t('Das', 'From')}</span>
                  <input type="time" step="900" value={form.horaInicio} onChange={mudar('horaInicio')} />
                </label>
                <label className={css.campo}>
                  <span>{t('Às', 'To')}</span>
                  <input type="time" step="900" value={form.horaFim} onChange={mudar('horaFim')} />
                </label>
              </div>
            )}

            <label className={css.campo}>
              <span>{t('Condições (opcional)', 'Conditions (optional)')}</span>
              <textarea
                rows={3}
                maxLength={2000}
                placeholder={t(
                  'O que está incluído, horários de montagem, regras do espaço…',
                  'What is included, set-up times, venue rules…'
                )}
                value={form.condicoes}
                onChange={mudar('condicoes')}
              />
            </label>

            <label className={css.campo}>
              <span>{t('Válida até', 'Valid until')}</span>
              <input type="date" value={form.validaAte} onChange={mudar('validaAte')} />
            </label>

            {erro ? <p className={css.erro}>{erro}</p> : null}

            <div className={css.acoes}>
              <button type="submit" className={css.botao} disabled={aEnviar}>
                {aEnviar ? t('A enviar…', 'Sending…') : t('Enviar proposta', 'Send proposal')}
              </button>
              {proposta || !exigeOrcamento ? (
                <button type="button" className={css.botaoSecundario} onClick={() => setAberto(false)}>
                  {t('Cancelar', 'Cancel')}
                </button>
              ) : null}
            </div>
            <p className={css.nota}>
              {t(
                'O cliente recebe a proposta nesta conversa e por email. Quando aceitar e pagar, a reserva fica à espera da sua confirmação, como as outras.',
                'The guest gets the proposal in this conversation and by email. When they accept and pay, the booking waits for your confirmation, like any other.'
              )}
            </p>
          </form>
        ) : (
          <button type="button" className={css.botaoSecundario} onClick={() => setAberto(true)}>
            {proposta
              ? t('Enviar nova proposta', 'Send a new proposal')
              : t('Propor um preço', 'Propose a price')}
          </button>
        )
      ) : null}
    </section>
  );
};

export default OrcamentoNaConversa;
