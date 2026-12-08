import React from 'react';
import { FormattedMessage, intlShape } from '../../util/reactIntl';
import { formatMoney } from '../../util/currency';
import { LINE_ITEM_ACRESCIMO_FDS, LINE_ITEM_HOUR, propTypes } from '../../util/types';

import css from './OrderBreakdown.module.css';

/**
 * O acréscimo de fim de semana, numa linha própria logo a seguir ao preço base.
 *
 * Só aparece nos anúncios que o definem e nas reservas que tocam sábado ou
 * domingo (ver server/api-util/fimDeSemana.js). Diz quantas unidades estão em
 * causa, para o cliente perceber de onde vem a diferença.
 *
 * @component
 * @param {Object} props
 * @param {Array<propTypes.lineItem>} props.lineItems
 * @param {string} [props.code] código da linha base (dia ou hora)
 * @param {intlShape} props.intl
 */
const LineItemAcrescimoFdsMaybe = props => {
  const { lineItems, code, intl } = props;
  const linha = lineItems.find(item => item.code === LINE_ITEM_ACRESCIMO_FDS && !item.reversal);
  if (!linha) return null;

  const quantidade = Number(linha.quantity?.toString?.() ?? linha.quantity);
  return (
    <div className={css.lineItem}>
      <span className={css.itemLabel}>
        <FormattedMessage
          id={
            code === LINE_ITEM_HOUR
              ? 'OrderBreakdown.acrescimoFimDeSemanaHoras'
              : 'OrderBreakdown.acrescimoFimDeSemanaDias'
          }
          values={{ quantity: quantidade }}
        />
      </span>
      <span className={css.itemValue}>{formatMoney(intl, linha.lineTotal)}</span>
    </div>
  );
};

export default LineItemAcrescimoFdsMaybe;
