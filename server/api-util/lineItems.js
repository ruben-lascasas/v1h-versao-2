const {
  calculateQuantityFromDates,
  calculateQuantityFromHours,
  calculateShippingFee,
  calculateTotalFromLineItems,
  getProviderCommissionMaybe,
  getCustomerCommissionMaybe,
} = require('./lineItemHelpers');
const { types } = require('sharetribe-flex-sdk');
const { Money } = types;
const { precosDoAnuncio, modoACobrar, diasCobertos } = require('./modosDePreco');
const { sobOrcamento, erro400 } = require('./orcamento');
const { percentagemDoAnuncio, unidadesDeFimDeSemana } = require('./fimDeSemana');

const LINE_ITEM_ORCAMENTO = 'line-item/orcamento';
const LINE_ITEM_ACRESCIMO_FDS = 'line-item/acrescimo-fim-de-semana';

const LINE_ITEM_DAY = 'line-item/day';

/**
 * Get quantity and add extra line-items that are related to delivery method
 *
 * @param {Object} orderData should contain stockReservationQuantity and deliveryMethod
 * @param {*} publicData should contain shipping prices
 * @param {*} currency should point to the currency of listing's price.
 */
const getItemQuantityAndLineItems = (orderData, publicData, currency) => {
  // Check delivery method and shipping prices
  const quantity = orderData ? orderData.stockReservationQuantity : null;
  const deliveryMethod = orderData && orderData.deliveryMethod;
  const isShipping = deliveryMethod === 'shipping';
  const isPickup = deliveryMethod === 'pickup';
  const { shippingPriceInSubunitsOneItem, shippingPriceInSubunitsAdditionalItems } =
    publicData || {};

  // Calculate shipping fee if applicable
  const shippingFee = isShipping
    ? calculateShippingFee(
        shippingPriceInSubunitsOneItem,
        shippingPriceInSubunitsAdditionalItems,
        currency,
        quantity
      )
    : null;

  // Add line-item for given delivery method.
  // Note: by default, pickup considered as free and, therefore, we don't add pickup fee line-item
  const deliveryLineItem = !!shippingFee
    ? [
        {
          code: 'line-item/shipping-fee',
          unitPrice: shippingFee,
          quantity: 1,
          includeFor: ['customer', 'provider'],
        },
      ]
    : [];

  return { quantity, extraLineItems: deliveryLineItem };
};

const getOfferQuantityAndLineItems = orderData => {
  return { quantity: 1, extraLineItems: [] };
};

/**
 * Get quantity for fixed bookings with seats.
 * @param {Object} orderData
 * @param {number} [orderData.seats]
 */
const getFixedQuantityAndLineItems = orderData => {
  const { seats } = orderData || {};
  const hasSeats = !!seats;
  // If there are seats, the quantity is split to factors: units and seats.
  // E.g. 1 session x 2 seats (aka unit price is multiplied by 2)
  return hasSeats ? { units: 1, seats, extraLineItems: [] } : { quantity: 1, extraLineItems: [] };
};

/**
 * Get quantity for arbitrary units for time-based bookings.
 *
 * @param {Object} orderData
 * @param {string} orderData.bookingStart
 * @param {string} orderData.bookingEnd
 * @param {number} [orderData.seats]
 */
const getHourQuantityAndLineItems = orderData => {
  const { bookingStart, bookingEnd, seats, protectedData } = orderData || {};
  const multipleBookings = orderData?.multipleBookings || protectedData?.multipleBookings;
  const hasSeats = !!seats;
  const baseUnits =
    bookingStart && bookingEnd ? calculateQuantityFromHours(bookingStart, bookingEnd) : null;

  // For multi-booking: sum hours across all additional slots and add to the
  // primary slot's units. The booking entity uses the first slot only; the
  // remaining slots are billed via this combined quantity.
  const additionalSlots = multipleBookings?.additionalBookings || [];
  const additionalUnits = additionalSlots.reduce((sum, s) => {
    const u = calculateQuantityFromHours(s.bookingStart, s.bookingEnd);
    return sum + (Number.isInteger(u) ? u : 0);
  }, 0);
  const units = (baseUnits || 0) + additionalUnits;

  // If there are seats, the quantity is split to factors: units and seats.
  // E.g. 3 hours x 2 seats (aka unit price is multiplied by 6)
  return hasSeats ? { units, seats, extraLineItems: [] } : { quantity: units, extraLineItems: [] };
};

/**
 * Calculate quantity based on days or nights between given bookingDates.
 *
 * @param {Object} orderData
 * @param {string} orderData.bookingStart
 * @param {string} orderData.bookingEnd
 * @param {number} [orderData.seats]
 * @param {'line-item/day' | 'line-item/night'} code
 */
const getDateRangeQuantityAndLineItems = (orderData, code, timeZone) => {
  const { bookingStart, bookingEnd, seats, protectedData } = orderData;
  const multipleBookings = orderData?.multipleBookings || protectedData?.multipleBookings;
  const hasSeats = !!seats;

  /**
   * Com um "dia" a valer o horário de abertura do espaço, uma reserva deixa de
   * começar e acabar à meia-noite, e a diferença entre as duas datas deixa de
   * contar dias: das 09:00 às 18:00 dá zero, e sairia de graça. Conta-se, em
   * vez disso, os dias de calendário tocados — que para as reservas de
   * meia-noite a meia-noite dá exatamente o mesmo de sempre.
   *
   * Sem fuso conhecido fica o cálculo antigo: contar dias de calendário no fuso
   * errado mudava preços, e um anúncio sem plano de disponibilidade também não
   * tem horário de abertura para vender.
   */
  const contar = (ini, fim) =>
    code === LINE_ITEM_DAY && timeZone
      ? diasCobertos(ini, fim, timeZone)
      : calculateQuantityFromDates(ini, fim, code);

  const baseUnits = bookingStart && bookingEnd ? contar(bookingStart, bookingEnd) : null;

  // For multi-booking: sum days/nights across all additional slots and add
  // to the primary slot's units. The booking entity uses the first slot
  // only; the remaining slots are billed via this combined quantity.
  const additionalSlots = multipleBookings?.additionalBookings || [];
  const additionalUnits = additionalSlots.reduce((sum, s) => {
    const u = contar(s.bookingStart, s.bookingEnd);
    return sum + (Number.isInteger(u) ? u : 0);
  }, 0);
  const units = (baseUnits || 0) + additionalUnits;

  // If there are seats, the quantity is split to factors: units and seats.
  // E.g. 3 nights x 4 seats (aka unit price is multiplied by 12)
  return hasSeats ? { units, seats, extraLineItems: [] } : { quantity: units, extraLineItems: [] };
};

/**
 * Returns collection of lineItems (max 50)
 *
 * All the line-items dedicated to _customer_ define the "payin total".
 * Similarly, the sum of all the line-items included for _provider_ create "payout total".
 * Platform gets the commission, which is the difference between payin and payout totals.
 *
 * Each line items has following fields:
 * - `code`: string, mandatory, indentifies line item type (e.g. \"line-item/cleaning-fee\"), maximum length 64 characters.
 * - `unitPrice`: money, mandatory
 * - `lineTotal`: money
 * - `quantity`: number
 * - `percentage`: number (e.g. 15.5 for 15.5%)
 * - `seats`: number
 * - `units`: number
 * - `includeFor`: array containing strings \"customer\" or \"provider\", default [\":customer\"  \":provider\" ]
 *
 * Line item must have either `quantity` or `percentage` or both `seats` and `units`.
 *
 * `includeFor` defines commissions. Customer commission is added by defining `includeFor` array `["customer"]` and provider commission by `["provider"]`.
 *
 * @param {Object} listing
 * @param {Object} orderData
 * @param {string} [orderData.priceVariantName] - The name of the price variant (potentially used with bookable unit types)
 * @param {Money} [orderData.offer] - The offer for the offer (if transition intent is "make-offer")
 * @param {Object} providerCommission
 * @param {Object} customerCommission
 * @param {Object} [doServidor] dados que só o servidor pode dar, nunca o browser
 * @param {Object} [doServidor.proposta] proposta em vigor, já validada (api-util/orcamento.js)
 * @returns {Array} lineItems
 */
exports.transactionLineItems = (
  listing,
  orderData,
  providerCommission,
  customerCommission,
  doServidor = {}
) => {
  const publicData = listing.attributes.publicData;
  // Note: the unitType needs to be one of the following:
  // day, night, hour, fixed, or item (these are related to payment processes)
  const { unitType, priceVariants, priceVariationsEnabled } = publicData;

  const isBookable = ['day', 'night', 'hour', 'fixed'].includes(unitType);
  const isNegotiationUnitType = ['offer', 'request'].includes(unitType);
  const priceAttribute = listing.attributes.price;
  const currency = priceAttribute?.currency || orderData.currency;

  const { priceVariantName, offer, modoDePreco } = orderData || {};
  const { proposta } = doServidor || {};

  /**
   * PREÇO SOB ORÇAMENTO
   *
   * `proposta` nunca vem do browser — por isso chega num parâmetro à parte e
   * não dentro de orderData, que o browser preenche. O servidor lê-a da
   * transação (transition-privileged.js), depois de confirmar que está
   * em vigor e que as datas são as dela. O valor é o total acordado, numa linha
   * só, e a comissão calcula-se sobre ele como sobre qualquer reserva.
   *
   * Num anúncio sob orçamento não há preço de tabela para cobrar: sem
   * proposta, recusa-se. É o que impede uma reserva direta por fora do botão.
   */
  if (proposta) {
    const acordado = {
      code: LINE_ITEM_ORCAMENTO,
      unitPrice: new Money(proposta.valorEmCentimos, proposta.moeda || currency),
      quantity: 1,
      includeFor: ['customer', 'provider'],
    };
    return [
      acordado,
      ...getProviderCommissionMaybe(providerCommission, acordado, currency),
      ...getCustomerCommissionMaybe(customerCommission, acordado, currency),
    ];
  }
  if (sobOrcamento(listing)) {
    throw erro400('orcamento-obrigatorio');
  }
  const priceVariantConfig = priceVariants
    ? priceVariants.find(pv => pv.name === priceVariantName)
    : null;
  const { priceInSubunits } = priceVariantConfig || {};
  const isPriceInSubunitsValid = Number.isInteger(priceInSubunits) && priceInSubunits >= 0;

  /**
   * MODO DE ALUGUER: à hora ou ao dia, no mesmo anúncio.
   *
   * `modoDePreco` vem do browser, mas só como *nome*: o valor é sempre lido do
   * anúncio (ver api-util/modosDePreco.js). Um nome que este anúncio não venda
   * cai no modo principal, que é o `unitType` de sempre — por isso um anúncio
   * sem segundo preço comporta-se exatamente como antes desta funcionalidade.
   *
   * As variantes de preço nativas mandam sobre isto quando estão ligadas: são
   * duas maneiras de dizer a mesma coisa, e misturar as duas no mesmo anúncio
   * daria um preço que ninguém consegue explicar.
   */
  const usaVariantes = isBookable && priceVariationsEnabled && isPriceInSubunitsValid;
  const modo = usaVariantes ? unitType : modoACobrar(listing, modoDePreco);
  const precoDoModo = precosDoAnuncio(listing)[modo];

  const unitPrice = usaVariantes
    ? new Money(priceInSubunits, currency)
    : offer instanceof Money && isNegotiationUnitType
    ? offer
    : Number.isInteger(precoDoModo)
    ? new Money(precoDoModo, currency)
    : priceAttribute;

  /**
   * Pricing starts with order's base price:
   * Listing's price is related to a single unit. It needs to be multiplied by quantity
   *
   * Initial line-item needs therefore:
   * - code (based on unitType)
   * - unitPrice
   * - quantity
   * - includedFor
   */

  const code = `line-item/${modo}`;
  const timeZone = listing.attributes.availabilityPlan?.timezone;

  // Here "extra line-items" means line-items that are tied to unit type
  // E.g. by default, "shipping-fee" is tied to 'item' aka buying products.
  const quantityAndExtraLineItems =
    modo === 'item'
      ? getItemQuantityAndLineItems(orderData, publicData, currency)
      : modo === 'fixed'
      ? getFixedQuantityAndLineItems(orderData)
      : modo === 'hour'
      ? getHourQuantityAndLineItems(orderData)
      : ['day', 'night'].includes(modo)
      ? getDateRangeQuantityAndLineItems(orderData, code, timeZone)
      : isNegotiationUnitType
      ? getOfferQuantityAndLineItems(orderData)
      : {};

  const { quantity, units, seats, extraLineItems } = quantityAndExtraLineItems;

  // Throw error if there is no quantity information given
  if (!quantity && !(units && seats)) {
    const missingFields = [];

    if (!quantity) missingFields.push('quantity');
    if (!units) missingFields.push('units');
    if (!seats) missingFields.push('seats');

    const message = `Error: orderData is missing the following information: ${missingFields.join(
      ', '
    )}. Quantity or either units & seats is required.`;

    const error = new Error(message);
    error.status = 400;
    error.statusText = message;
    error.data = {};
    throw error;
  }

  /**
   * If you want to use pre-defined component and translations for printing the lineItems base price for order,
   * you should use one of the codes:
   * line-item/night, line-item/day, line-item/hour or line-item/item.
   *
   * Pre-definded commission components expects line item code to be one of the following:
   * 'line-item/provider-commission', 'line-item/customer-commission'
   *
   * By default OrderBreakdown prints line items inside LineItemUnknownItemsMaybe if the lineItem code is not recognized. */

  const quantityOrSeats = !!units && !!seats ? { units, seats } : { quantity };
  const order = {
    code,
    unitPrice,
    ...quantityOrSeats,
    includeFor: ['customer', 'provider'],
  };

  /**
   * ACRÉSCIMO DE FIM DE SEMANA
   *
   * Só nos anúncios que o definem, e só nas reservas à hora ou ao dia. Fica
   * numa linha à parte para o cliente ver porque paga mais; as unidades de dias
   * úteis continuam ao preço de sempre.
   */
  const percentagemFds = ['day', 'hour'].includes(modo) ? percentagemDoAnuncio(listing) : 0;
  const unidadesFds = percentagemFds
    ? unidadesDeFimDeSemana({ modo, orderData, timeZone })
    : 0;
  const lugares = !!units && !!seats ? seats : 1;
  const acrescimo =
    unidadesFds > 0
      ? [
          {
            code: LINE_ITEM_ACRESCIMO_FDS,
            unitPrice: new Money(Math.round((unitPrice.amount * percentagemFds) / 100), currency),
            quantity: Math.round(unidadesFds * lugares * 100) / 100,
            includeFor: ['customer', 'provider'],
          },
        ]
      : [];

  // A comissão incide sobre tudo o que é preço do espaço, acréscimo incluído.
  const baseDaComissao = acrescimo.length
    ? {
        code: order.code,
        unitPrice: calculateTotalFromLineItems([order, ...acrescimo]),
        quantity: 1,
      }
    : order;

  // Let's keep the base price (order) as first line item and provider and customer commissions as last.
  // Note: the order matters only if OrderBreakdown component doesn't recognize line-item.
  const lineItems = [
    order,
    ...acrescimo,
    ...extraLineItems,
    ...getProviderCommissionMaybe(providerCommission, baseDaComissao, currency),
    ...getCustomerCommissionMaybe(customerCommission, baseDaComissao, currency),
  ];

  return lineItems;
};
