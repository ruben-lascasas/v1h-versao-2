import React from 'react';

import css from './OpcoesDePreco.module.css';

/**
 * Opções de preço que cada anfitrião liga no seu anúncio, só se quiser.
 *
 * Todas começam desligadas: um anúncio onde ninguém mexe aqui reserva-se
 * exatamente como antes, ao dia ou à hora.
 *
 *  - Preço sob orçamento: em vez de "Reservar", os clientes pedem um
 *    orçamento; o anfitrião responde com uma proposta, que o cliente aceita e
 *    paga (server/api-util/orcamento.js).
 *  - Preços por tipo de utilização: as variações de preço da Sharetribe,
 *    ligadas só neste anúncio (ex.: Evento privado, Produção fotográfica). O
 *    cliente escolhe ao reservar.
 *  - Acréscimo de fim de semana: percentagem sobre o preço nas unidades que
 *    caem ao sábado ou domingo (server/api-util/fimDeSemana.js).
 */
const OpcoesDePreco = props => {
  const { valores, onChange, usaVariantes, onChangeVariantes, porHora } = props;
  const { precoSobOrcamento, acrescimoFimDeSemana } = valores;

  const pct = Number(acrescimoFimDeSemana);
  const pctInvalida =
    acrescimoFimDeSemana !== '' && !(Number.isInteger(pct) && pct >= 1 && pct <= 200);

  return (
    <section className={css.root}>
      <h3 className={css.titulo}>Mais opções de preço</h3>
      <p className={css.intro}>
        Opcionais. Se não selecionar nenhuma das opções abaixo, o anúncio reserva-se como
        até aqui.
      </p>

      <label className={css.opcao}>
        <input
          type="checkbox"
          checked={precoSobOrcamento}
          onChange={e => onChange({ precoSobOrcamento: e.target.checked })}
        />
        <span>
          <strong>Preço sob orçamento</strong>
          <span className={css.explicacao}>
            Os clientes não reservam diretamente: pedem um orçamento com as datas e o que
            pretendem. Responde na conversa com uma proposta (valor, datas, condições e
            validade), que o cliente aceita e paga na plataforma. O preço deste formulário
            aparece como valor base, “desde”.
          </span>
        </span>
      </label>

      <label className={css.opcao}>
        <input
          type="checkbox"
          checked={usaVariantes}
          onChange={e => onChangeVariantes(e.target.checked)}
        />
        <span>
          <strong>Preços diferentes por tipo de utilização</strong>
          <span className={css.explicacao}>
            Por exemplo “Evento privado”, “Produção fotográfica” ou “Filmagem”, cada um com o seu
            preço {porHora ? 'à hora' : 'ao dia'}. O cliente escolhe ao reservar. Substitui o
            preço único (e o segundo preço, se o tiver) deste anúncio.
          </span>
        </span>
      </label>

      <label className={css.campo}>
        <strong>Acréscimo ao fim de semana</strong>
        <span className={css.explicacao}>
          Percentagem a somar ao preço {porHora ? 'nas horas' : 'nos dias'} de sábado e domingo.
          Deixe vazio para cobrar o mesmo todos os dias.
        </span>
        <span className={css.percentagem}>
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max="200"
            step="1"
            placeholder="ex.: 20"
            value={acrescimoFimDeSemana}
            onChange={e => onChange({ acrescimoFimDeSemana: e.target.value })}
            aria-invalid={pctInvalida}
          />
          <span>%</span>
        </span>
        {pctInvalida ? (
          <span className={css.erro}>Use um número inteiro entre 1 e 200.</span>
        ) : null}
      </label>
    </section>
  );
};

/** Os valores para publicData, ou null se a percentagem for inválida. */
export const publicDataDasOpcoes = valores => {
  const texto = String(valores.acrescimoFimDeSemana ?? '').trim();
  const pct = Number(texto);
  if (texto !== '' && !(Number.isInteger(pct) && pct >= 1 && pct <= 200)) return null;
  return {
    precoSobOrcamento: valores.precoSobOrcamento === true,
    acrescimoFimDeSemana: texto === '' ? null : pct,
  };
};

export const opcoesIniciais = publicData => ({
  precoSobOrcamento: publicData?.precoSobOrcamento === true,
  acrescimoFimDeSemana:
    Number(publicData?.acrescimoFimDeSemana) > 0 ? String(publicData.acrescimoFimDeSemana) : '',
});

export default OpcoesDePreco;
