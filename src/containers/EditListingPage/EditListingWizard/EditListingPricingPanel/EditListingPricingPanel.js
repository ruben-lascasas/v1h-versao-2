import React, { useState } from 'react';
import classNames from 'classnames';

// Import configs and util modules
import { FormattedMessage } from '../../../../util/reactIntl';
import { LISTING_STATE_DRAFT, propTypes } from '../../../../util/types';
import { types as sdkTypes } from '../../../../util/sdkLoader';
import { isPriceVariationsEnabled } from '../../../../util/configHelpers';
import { isValidCurrencyForTransactionProcess } from '../../../../util/fieldHelpers';
import { FIXED, isBookingProcess } from '../../../../transactions/transaction';
import { aceitaDoisModos, outroModo, precosDoAnuncio } from '../../../../util/modosDePreco';

// Import shared components
import { H3, ListingLink } from '../../../../components';

// Import modules from this directory
import EditListingPricingForm from './EditListingPricingForm';
import OpcoesDePreco, { opcoesIniciais, publicDataDasOpcoes } from './OpcoesDePreco';
import {
  getInitialValuesForPriceVariants,
  handleSubmitValuesForPriceVariants,
} from './BookingPriceVariants';
import {
  getInitialValuesForStartTimeInterval,
  handleSubmitValuesForStartTimeInterval,
} from './StartTimeInverval';
import css from './EditListingPricingPanel.module.css';

const { Money } = sdkTypes;

const getListingTypeConfig = (publicData, listingTypes) => {
  const selectedListingType = publicData.listingType;
  return listingTypes.find(conf => conf.listingType === selectedListingType);
};

// NOTE: components that handle price variants and start time interval are currently
// exporting helper functions that handle the initial values and the submission values.
// This is a tentative approach to contain logic in one place.
const getInitialValues = props => {
  const { listing, listingTypes } = props;
  const { publicData } = listing?.attributes || {};
  const { unitType } = publicData || {};
  const listingTypeConfig = getListingTypeConfig(publicData, listingTypes);
  // Note: publicData contains priceVariationsEnabled if listing is created with priceVariations enabled.
  const isPriceVariationsInUse = isPriceVariationsEnabled(publicData, listingTypeConfig);

  if (unitType === FIXED || isPriceVariationsInUse) {
    return {
      ...getInitialValuesForPriceVariants(props, isPriceVariationsInUse),
      ...getInitialValuesForStartTimeInterval(props),
    };
  }

  // O segundo preço vive em publicData.precos; o principal continua em
  // attributes.price, que é o que a Sharetribe indexa e o que o cartão mostra.
  const outro = outroModo(unitType);
  const guardado = outro ? precosDoAnuncio(listing)[outro] : null;
  const moeda = listing?.attributes?.price?.currency;
  const precoSegundoModoMaybe =
    Number.isInteger(guardado) && moeda ? { precoSegundoModo: new Money(guardado, moeda) } : {};

  return { price: listing?.attributes?.price, ...precoSegundoModoMaybe };
};

// This is needed to show the listing's price consistently over XHR calls.
// I.e. we don't change the API entity saved to Redux store.
// Instead, we use a temporary entity inside the form's state.
const getOptimisticListing = (listing, updateValues) => {
  const tmpListing = {
    ...listing,
    attributes: {
      ...listing.attributes,
      ...updateValues,
      publicData: {
        ...listing.attributes?.publicData,
        ...updateValues?.publicData,
      },
    },
  };
  return tmpListing;
};

/**
 * The EditListingPricingPanel component.
 *
 * @component
 * @param {Object} props
 * @param {string} [props.className] - Custom class that extends the default class for the root element
 * @param {string} [props.rootClassName] - Custom class that overrides the default class for the root element
 * @param {propTypes.ownListing} props.listing - The listing object
 * @param {string} props.marketplaceCurrency - The marketplace currency
 * @param {number} props.listingMinimumPriceSubUnits - The listing minimum price sub units
 * @param {boolean} props.disabled - Whether the form is disabled
 * @param {boolean} props.ready - Whether the form is ready
 * @param {Function} props.onSubmit - The submit function
 * @param {string} props.submitButtonText - The submit button text
 * @param {Array<propTypes.listingType>} props.listingTypes - The listing types
 * @param {boolean} props.panelUpdated - Whether the panel is updated
 * @param {boolean} props.updateInProgress - Whether the panel is updating
 * @param {Object} props.errors - The errors
 * @returns {JSX.Element}
 */
const EditListingPricingPanel = props => {
  const [state, setState] = useState({ initialValues: getInitialValues(props) });

  const {
    className,
    rootClassName,
    listing,
    marketplaceCurrency,
    listingMinimumPriceSubUnits,
    listingMaximumPriceSubUnits,
    disabled,
    ready,
    onSubmit,
    submitButtonText,
    listingTypes,
    panelUpdated,
    updateInProgress,
    errors,
    updatePageTitle: UpdatePageTitle,
    intl,
  } = props;

  const classes = classNames(rootClassName || css.root, className);
  const initialValues = state.initialValues;
  const isPublished = listing?.id && listing?.attributes?.state !== LISTING_STATE_DRAFT;

  const publicData = listing?.attributes?.publicData;
  const listingTypeConfig = getListingTypeConfig(publicData, listingTypes);
  const transactionProcessAlias = listingTypeConfig?.transactionType?.alias;
  const process = listingTypeConfig?.transactionType?.process;
  const isBooking = isBookingProcess(process);

  /**
   * As variações de preço podem ser ligadas aqui, anúncio a anúncio (ver
   * OpcoesDePreco). O estado começa no que o anúncio tem gravado; ao mudar,
   * o formulário volta a abrir com os campos do outro modo.
   */
  const [usaVariantes, setUsaVariantes] = useState(() =>
    Boolean(isPriceVariationsEnabled(publicData, listingTypeConfig))
  );
  const isPriceVariationsInUse = usaVariantes;
  const [opcoes, setOpcoes] = useState(() => opcoesIniciais(publicData));
  const mostraOpcoes = isBooking && ['day', 'hour'].includes(publicData?.unitType);

  const mudarVariantes = liga => {
    setUsaVariantes(liga);
    setState({
      initialValues: getInitialValues({
        listing: getOptimisticListing(listing, { publicData: { priceVariationsEnabled: liga } }),
        listingTypes,
      }),
    });
  };

  const isCompatibleCurrency = isValidCurrencyForTransactionProcess(
    transactionProcessAlias,
    marketplaceCurrency
  );

  const priceCurrencyValid = !isCompatibleCurrency
    ? false
    : marketplaceCurrency && initialValues.price instanceof Money
    ? initialValues.price.currency === marketplaceCurrency
    : !!marketplaceCurrency;
  const unitType = listing?.attributes?.publicData?.unitType;

  const panelHeadingProps = isPublished
    ? {
        id: 'EditListingPricingPanel.title',
        values: { listingTitle: <ListingLink listing={listing} />, lineBreak: <br /> },
        messageProps: { listingTitle: listing.attributes.title },
      }
    : {
        id: 'EditListingPricingPanel.createListingTitle',
        values: { lineBreak: <br /> },
        messageProps: {},
      };

  return (
    <main className={classes}>
      <UpdatePageTitle
        panelHeading={intl.formatMessage(
          { id: panelHeadingProps.id },
          { ...panelHeadingProps.messageProps }
        )}
      />
      <H3 as="h1">
        <FormattedMessage id={panelHeadingProps.id} values={{ ...panelHeadingProps.values }} />
      </H3>
      {priceCurrencyValid ? (
        <EditListingPricingForm
          className={css.form}
          initialValues={initialValues}
          key={usaVariantes ? 'variantes' : 'preco-unico'}
          opcoesDePreco={
            mostraOpcoes ? (
              <OpcoesDePreco
                valores={opcoes}
                onChange={mudanca => setOpcoes(o => ({ ...o, ...mudanca }))}
                usaVariantes={usaVariantes}
                onChangeVariantes={mudarVariantes}
                porHora={publicData?.unitType === 'hour'}
              />
            ) : null
          }
          onSubmit={values => {
            const { price } = values;
            const publicDataOpcoes = mostraOpcoes ? publicDataDasOpcoes(opcoes) : {};
            if (publicDataOpcoes === null) {
              // Percentagem inválida: o aviso já está à vista junto ao campo.
              return;
            }

            // New values for listing attributes
            let updateValues = {};

            if (unitType === FIXED || isPriceVariationsInUse) {
              let publicDataUpdates = { priceVariationsEnabled: isPriceVariationsInUse };
              // NOTE: components that handle price variants and start time interval are currently
              // exporting helper functions that handle the initial values and the submission values.
              // This is a tentative approach to contain logic in one place.
              // We might remove or improve this setup in the future.

              // This adds startTimeInterval to publicData
              const startTimeIntervalChanges = handleSubmitValuesForStartTimeInterval(
                values,
                publicDataUpdates
              );
              // This adds lowest price variant to the listing.attributes.price and priceVariants to listing.attributes.publicData
              const priceVariantChanges = handleSubmitValuesForPriceVariants(
                values,
                publicDataUpdates,
                unitType,
                listingTypeConfig
              );
              updateValues = {
                ...priceVariantChanges,
                ...startTimeIntervalChanges,
                publicData: {
                  priceVariationsEnabled: isPriceVariationsInUse,
                  ...startTimeIntervalChanges.publicData,
                  ...priceVariantChanges.publicData,
                },
              };
            } else {
              /**
               * OS DOIS PREÇOS
               *
               * `attributes.price` continua a ser o do modo principal — é ele
               * que a Sharetribe indexa para o filtro de preço e o que aparece
               * no cartão. Mexer nisso mudava preços à vista em anúncios que
               * já existem.
               *
               * `publicData.precos` guarda os dois, em cêntimos, e é de lá que o
               * servidor cobra. Apagar o segundo preço escreve `null`: deixar a
               * chave de fora não a remove em publicData, e o anúncio ficava a
               * vender um modo que o anfitrião acabou de tirar.
               */
              const { precoSegundoModo } = values;
              const outro = outroModo(unitType);
              const guardaOsDois = aceitaDoisModos({
                unitType,
                isBooking,
                isPriceVariationsInUse,
              });

              const precosMaybe = guardaOsDois
                ? {
                    precos: {
                      [unitType]: price?.amount ?? null,
                      [outro]: precoSegundoModo?.amount ?? null,
                    },
                  }
                : {};

              const publicDataMaybe = isBooking
                ? { publicData: { priceVariationsEnabled: false, ...precosMaybe } }
                : Object.keys(precosMaybe).length
                ? { publicData: { ...precosMaybe } }
                : {};

              /**
               * A Sharetribe exige um preço no anúncio, e indexa esse para o
               * filtro de pesquisa. Com os dois modos lado a lado, o anfitrião
               * pode preencher só um — e se for o outro, é esse que vale.
               * Sem isto, um espaço que só se alugue à hora ficava sem preço
               * nenhum e a API recusava a gravação.
               */
              const precoDoAnuncio = price || precoSegundoModo || null;

              updateValues = { price: precoDoAnuncio, ...publicDataMaybe };
            }

            if (mostraOpcoes) {
              updateValues = {
                ...updateValues,
                publicData: { ...(updateValues.publicData || {}), ...publicDataOpcoes },
              };
            }

            // Save the initialValues to state
            // Otherwise, re-rendering would overwrite the values during XHR call.
            setState({
              initialValues: getInitialValues({
                listing: getOptimisticListing(listing, updateValues),
                listingTypes,
              }),
            });
            onSubmit(updateValues);
          }}
          marketplaceCurrency={marketplaceCurrency}
          unitType={unitType}
          listingTypeConfig={listingTypeConfig}
          isPriceVariationsInUse={isPriceVariationsInUse}
          listingMinimumPriceSubUnits={listingMinimumPriceSubUnits}
          listingMaximumPriceSubUnits={listingMaximumPriceSubUnits}
          saveActionMsg={submitButtonText}
          disabled={disabled}
          ready={ready}
          updated={panelUpdated}
          updateInProgress={updateInProgress}
          fetchErrors={errors}
        />
      ) : (
        <div className={css.priceCurrencyInvalid}>
          <FormattedMessage
            id="EditListingPricingPanel.listingPriceCurrencyInvalid"
            values={{ marketplaceCurrency }}
          />
        </div>
      )}
    </main>
  );
};

export default EditListingPricingPanel;
