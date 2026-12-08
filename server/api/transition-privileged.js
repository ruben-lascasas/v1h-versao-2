const sharetribeSdk = require('sharetribe-flex-sdk');
const { transactionLineItems } = require('../api-util/lineItems');
const { prenderVersoesSemFalhar } = require('../api-util/congelarContrato');
const {
  addOfferToMetadata,
  getAmountFromPreviousOffer,
  isIntentionToMakeCounterOffer,
  isIntentionToMakeOffer,
  isIntentionToRevokeCounterOffer,
  isIntentionToUpdateOffer,
  throwErrorIfNegotiationOfferHasInvalidHistory,
} = require('../api-util/negotiation');
const {
  getSdk,
  getTrustedSdk,
  getIntegrationSdk,
  handleError,
  serialize,
  fetchCommission,
} = require('../api-util/sdk');
const log = require('../log');
const { resolveCommission, hostMetadataFrom } = require('../api-util/hostCommission');
const { sobOrcamento, propostaParaPagamento, erro400 } = require('../api-util/orcamento');

const PEDIDO_APOS_CONVERSA = 'transition/request-payment-after-inquiry';

// After a multi-booking transaction is created, block the dates of the
// additional slots on the listing's availability calendar so other users
// can't reserve them. Uses the Integration SDK (operator-level access).
// Failures are logged but do not abort the transaction — the transaction
// already succeeded; this is best-effort blocking.
const createMultiBookingExceptions = (listingId, multipleBookings) => {
  const integrationSdk = getIntegrationSdk();
  const additional = multipleBookings?.additionalBookings || [];
  if (!integrationSdk || additional.length === 0 || !listingId) return Promise.resolve();
  return Promise.all(
    additional.map(slot =>
      integrationSdk.availabilityExceptions
        .create({
          listingId,
          start: new Date(slot.bookingStart),
          end: new Date(slot.bookingEnd),
          seats: 0,
        })
        .catch(e => {
          log.error(e, 'multi-booking-exception-create-failed', {
            slotStart: slot.bookingStart,
            slotEnd: slot.bookingEnd,
          });
        })
    )
  );
};

const { Money } = sharetribeSdk.types;

const transactionPromise = (sdk, id) =>
  // listing.author para se saber o modelo de comissao do anfitriao.
  sdk.transactions.show({ id, include: ['listing', 'listing.author'] });
const getListingRelationShip = transactionShowAPIData => {
  const { data, included } = transactionShowAPIData;
  const { relationships } = data;
  const { listing: listingRef } = relationships;
  return included.find(i => i.id.uuid === listingRef.data.id.uuid);
};

// When a provider is making an offer, make sure that customer related
// protected data is not being saved
const getRoleBasedBodyParams = (orderData, bodyParams) => {
  const { offerInSubunits } = orderData || {};
  const transitionName = bodyParams?.transition;
  const isProviderOffer =
    isIntentionToMakeOffer(offerInSubunits, transitionName) ||
    isIntentionToUpdateOffer(offerInSubunits, transitionName);

  if (!isProviderOffer) {
    return bodyParams;
  } else {
    const protectedData = bodyParams?.params?.protectedData || {};

    const filteredProtectedData = Object.entries(protectedData).reduce(
      (validEntries, [key, value]) => {
        if (key === 'customerDefaultMessage' || key.startsWith('customer_')) {
          return validEntries;
        } else {
          return { ...validEntries, [key]: value };
        }
      },
      {}
    );

    return {
      ...bodyParams,
      params: {
        ...bodyParams.params,
        protectedData: filteredProtectedData,
      },
    };
  }
};

const getFullOrderData = (orderData, bodyParams, currency, offers) => {
  const { offerInSubunits } = orderData || {};
  const transitionName = bodyParams.transition;

  const roleBasedBodyParams = getRoleBasedBodyParams(orderData, bodyParams);
  const orderDataAndParams = { ...orderData, ...roleBasedBodyParams.params, currency };

  const isNewOffer =
    isIntentionToMakeOffer(offerInSubunits, transitionName) ||
    isIntentionToMakeCounterOffer(offerInSubunits, transitionName) ||
    isIntentionToUpdateOffer(offerInSubunits, transitionName);

  return isNewOffer
    ? {
        ...orderDataAndParams,
        offer: new Money(offerInSubunits, currency),
      }
    : isIntentionToRevokeCounterOffer(transitionName)
    ? {
        ...orderDataAndParams,
        offer: new Money(getAmountFromPreviousOffer(offers), currency),
      }
    : orderDataAndParams;
};

const getUpdatedMetadata = (orderData, transition, existingMetadata) => {
  const { actor, offerInSubunits } = orderData || {};
  // NOTE: for default-negotiation process, the actor is always "provider" when making an offer.
  const hasActor = ['provider', 'customer'].includes(actor);
  const by = hasActor ? actor : null;

  const isNewOffer =
    isIntentionToMakeOffer(offerInSubunits, transition) ||
    isIntentionToMakeCounterOffer(offerInSubunits, transition) ||
    isIntentionToUpdateOffer(offerInSubunits, transition);

  return isNewOffer
    ? addOfferToMetadata(existingMetadata, {
        offerInSubunits,
        by,
        transition,
      })
    : isIntentionToRevokeCounterOffer(transition)
    ? addOfferToMetadata(existingMetadata, {
        offerInSubunits: getAmountFromPreviousOffer(existingMetadata.offers),
        by,
        transition,
      })
    : addOfferToMetadata(existingMetadata, null);
};

module.exports = (req, res) => {
  const { isSpeculative, orderData, bodyParams, queryParams } = req.body || {};

  const sdk = getSdk(req, res);
  const transitionName = bodyParams.transition;
  let lineItems = null;
  let metadataMaybe = {};

  Promise.all([transactionPromise(sdk, bodyParams?.id), fetchCommission(sdk)])
    .then(responses => {
      const [showTransactionResponse, fetchAssetsResponse] = responses;
      const transaction = showTransactionResponse.data.data;
      const listing = getListingRelationShip(showTransactionResponse.data);
      const commissionAsset = fetchAssetsResponse.data.data[0];

      const existingMetadata = transaction?.attributes?.metadata;
      const existingOffers = existingMetadata?.offers || [];
      const transitions = transaction.attributes.transitions;

      // Check if the transition is related to negotiation offers and if the offers are valid
      throwErrorIfNegotiationOfferHasInvalidHistory(transitionName, existingOffers, transitions);

      const currency =
        transaction.attributes.payinTotal?.currency ||
        listing.attributes.price?.currency ||
        orderData.currency;
      const { providerCommission, customerCommission } = resolveCommission(
        commissionAsset?.type === 'jsonAsset' ? commissionAsset.attributes.data : {},
        hostMetadataFrom(showTransactionResponse)
      );

      /**
       * PREÇO SOB ORÇAMENTO (ver api-util/orcamento.js)
       *
       * O valor sai da proposta gravada na transação, nunca do browser, e só
       * se as datas pedidas forem exatamente as da proposta. Num anúncio sob
       * orçamento é o único caminho para pagar.
       */
      const pagaProposta = sobOrcamento(listing) || orderData?.orcamento === true;
      let propostaMaybe = {};
      if (pagaProposta) {
        if (transitionName !== PEDIDO_APOS_CONVERSA) {
          throw erro400('orcamento-so-apos-conversa');
        }
        propostaMaybe = {
          proposta: propostaParaPagamento({
            metadata: existingMetadata,
            bookingStart: bodyParams?.params?.bookingStart,
            bookingEnd: bodyParams?.params?.bookingEnd,
          }),
        };
      }

      lineItems = transactionLineItems(
        listing,
        getFullOrderData(orderData, bodyParams, currency, existingOffers),
        providerCommission,
        customerCommission,
        propostaMaybe
      );

      // A proposta já está na metadata da transação e nenhuma ação deste
      // processo a reescreve; não se manda metadata nenhuma neste caminho.
      metadataMaybe = pagaProposta
        ? {}
        : getUpdatedMetadata(orderData, transitionName, existingMetadata);

      return getTrustedSdk(req);
    })
    .then(trustedSdk => {
      // Pass role based params to make sure that protectedData only contains protected data
      // for the correct role.
      // - For the default-negotiation process, this removes any customer
      //   related protected data fields if the transition is from a provider
      // - If you customize the transaction process to allow customers to update protected data
      //   after a provider's offer, you can add that logic in this same function.
      const roleBasedBodyParams = getRoleBasedBodyParams(orderData, bodyParams);
      // Omit listingId from params (transition/request-payment-after-inquiry does not need it)
      const { listingId, ...restParams } = roleBasedBodyParams?.params || {};

      // Add lineItems to the body params
      const body = {
        ...bodyParams,
        params: {
          ...restParams,
          lineItems,
          ...metadataMaybe,
        },
      };

      if (isSpeculative) {
        return trustedSdk.transactions.transitionSpeculative(body, queryParams);
      }
      return trustedSdk.transactions.transition(body, queryParams);
    })
    .then(apiResponse => {
      const { status, statusText, data } = apiResponse;
      // After a successful (non-speculative) multi-booking transition,
      // create availability exceptions for the extra slots so the listing
      // calendar properly reflects the bookings.
      if (!isSpeculative) {
        // Mesma razão que em initiate-privileged: prender as versões o mais
      // cedo possível. É idempotente, por isso quem chegar primeiro manda.
        prenderVersoesSemFalhar(data);
      }

      if (!isSpeculative) {
        const protectedData = bodyParams?.params?.protectedData || {};
        const multipleBookings = protectedData.multipleBookings;
        const listingId = data?.data?.relationships?.listing?.data?.id;
        if (multipleBookings && listingId) {
          createMultiBookingExceptions(listingId, multipleBookings).catch(() => {});
        }
      }
      res
        .status(status)
        .set('Content-Type', 'application/transit+json')
        .send(
          serialize({
            status,
            statusText,
            data,
          })
        )
        .end();
    })
    .catch(e => {
      handleError(res, e);
    });
};
