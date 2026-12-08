import React, { useState } from 'react';

import css from './PedidoOrcamentoForm.module.css';

/**
 * "Pedir orçamento", no lugar do formulário de reserva, nos anúncios com
 * `publicData.precoSobOrcamento`.
 *
 * As datas aqui são uma indicação para o anfitrião: as que contam são as da
 * proposta que ele enviar, e é aí que se verifica a disponibilidade (ao pagar,
 * a reserva só se cria se o espaço estiver livre). Por isso não se usa o
 * calendário de disponibilidade: um pedido de orçamento pode ser para datas
 * em que o anfitrião ainda tem de mexer na agenda.
 *
 * O envio abre uma conversa no processo de reserva, com o pedido guardado na
 * própria conversa (ver ListingPage.shared.js, handlePedidoOrcamento).
 */

const hoje = () => {
  const d = new Date();
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

const PedidoOrcamentoForm = props => {
  const { porHora, isOwnListing, onSubmit, isEN } = props;
  const t = (pt, en) => (isEN ? en : pt);

  const [valores, setValores] = useState({
    dataInicio: '',
    dataFim: '',
    horaInicio: '',
    horaFim: '',
    pessoas: '',
    tipo: '',
    mensagem: '',
  });
  const [erro, setErro] = useState(null);
  const [aEnviar, setAEnviar] = useState(false);

  const mudar = campo => e => {
    setErro(null);
    setValores(v => ({ ...v, [campo]: e.target.value }));
  };

  const enviar = async e => {
    e.preventDefault();
    const { dataInicio, dataFim, horaInicio, horaFim, mensagem } = valores;
    if (!dataInicio) return setErro(t('Indique a data pretendida.', 'Please choose a date.'));
    if (!porHora && dataFim && dataFim < dataInicio) {
      return setErro(t('A data de fim tem de ser depois da de início.', 'The end date must be after the start date.'));
    }
    if (porHora && horaInicio && horaFim && horaFim <= horaInicio) {
      return setErro(t('A hora de fim tem de ser depois da de início.', 'The end time must be after the start time.'));
    }
    if (!mensagem.trim()) {
      return setErro(t('Descreva o que pretende para o anfitrião poder orçamentar.', 'Describe what you need so the host can quote.'));
    }
    setAEnviar(true);
    try {
      await onSubmit({
        ...valores,
        dataFim: porHora ? dataInicio : dataFim || dataInicio,
        mensagem: mensagem.trim(),
        unidade: porHora ? 'hour' : 'day',
      });
    } catch (_) {
      setErro(t('Não foi possível enviar o pedido. Tente outra vez.', 'The request could not be sent. Please try again.'));
    } finally {
      setAEnviar(false);
    }
  };

  return (
    <form className={css.root} onSubmit={enviar}>
      <p className={css.intro}>
        {t(
          'Este espaço trabalha por orçamento. Diga ao anfitrião o que pretende: ele responde com uma proposta, que pode aceitar e pagar aqui.',
          'This venue works by quote. Tell the host what you need: they will reply with a proposal you can accept and pay for here.'
        )}
      </p>

      <div className={css.linha}>
        <label className={css.campo}>
          <span>{porHora ? t('Data', 'Date') : t('De', 'From')}</span>
          <input type="date" min={hoje()} value={valores.dataInicio} onChange={mudar('dataInicio')} />
        </label>
        {porHora ? null : (
          <label className={css.campo}>
            <span>{t('Até', 'To')}</span>
            <input
              type="date"
              min={valores.dataInicio || hoje()}
              value={valores.dataFim}
              onChange={mudar('dataFim')}
            />
          </label>
        )}
      </div>

      {porHora ? (
        <div className={css.linha}>
          <label className={css.campo}>
            <span>{t('Das', 'From')}</span>
            <input type="time" step="900" value={valores.horaInicio} onChange={mudar('horaInicio')} />
          </label>
          <label className={css.campo}>
            <span>{t('Às', 'To')}</span>
            <input type="time" step="900" value={valores.horaFim} onChange={mudar('horaFim')} />
          </label>
        </div>
      ) : null}

      <div className={css.linha}>
        <label className={css.campo}>
          <span>{t('Pessoas', 'Guests')}</span>
          <input type="number" min="1" inputMode="numeric" value={valores.pessoas} onChange={mudar('pessoas')} />
        </label>
        <label className={css.campoLargo}>
          <span>{t('Tipo de evento', 'Type of event')}</span>
          <input
            type="text"
            maxLength={80}
            placeholder={t('ex.: jantar de empresa', 'e.g. company dinner')}
            value={valores.tipo}
            onChange={mudar('tipo')}
          />
        </label>
      </div>

      <label className={css.campoInteiro}>
        <span>{t('O que precisa', 'What you need')}</span>
        <textarea
          rows={4}
          maxLength={2000}
          placeholder={t(
            'Horários, montagem, serviços que pretende incluídos, necessidades técnicas…',
            'Times, set-up, services you would like included, technical needs…'
          )}
          value={valores.mensagem}
          onChange={mudar('mensagem')}
        />
      </label>

      {erro ? <p className={css.erro}>{erro}</p> : null}

      <button type="submit" className={css.botao} disabled={aEnviar || isOwnListing}>
        {aEnviar ? t('A enviar…', 'Sending…') : t('Pedir orçamento', 'Request a quote')}
      </button>
      <p className={css.nota}>
        {isOwnListing
          ? t('É o seu anúncio: os clientes veem este formulário.', 'This is your listing: guests see this form.')
          : t('Ainda não paga nada. Só paga se aceitar a proposta.', "You don't pay anything yet. You only pay if you accept the proposal.")}
      </p>
    </form>
  );
};

export default PedidoOrcamentoForm;
