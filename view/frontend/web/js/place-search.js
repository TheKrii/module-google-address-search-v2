/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Location search for features that need a place rather than a filled address form (store locator,
 * find in store, click & collect). Uses the same Places API (New) client, key, suggestion list and cost controls
 * as address search, and needs the page configuration (layout handle "vaimo_google_address_search_v2_config").
 *
 * A place is {name, text, components: [{long, short, types}], location: {lat, lng}, types}.
 */
define([
    'Vaimo_GoogleAddressSearchV2/js/bootstrap',
    'Vaimo_GoogleAddressSearchV2/js/core/places-client',
    'Vaimo_GoogleAddressSearchV2/js/core/suggestion-list',
    'Vaimo_GoogleAddressSearchV2/js/core/search-controller'
], function (bootstrap, PlacesClient, SuggestionList, SearchController) {
    'use strict';

    // Place Details Essentials only
    var FIELDS = ['addressComponents', 'location', 'types'],
        attached = new WeakMap();

    function log(config) {
        return function (message) {
            if (config.debug && window.console) {
                console.debug('[Vaimo GAS V2 place search] ' + message);
            }
        };
    }

    function createClient(config, options) {
        return new PlacesClient({
            apiKey: config.google.apiKey,
            language: config.google.language,
            region: config.google.region,
            primaryTypes: options.types || [],
            maxSuggestions: config.search.maxSuggestions,
            sessionTimeoutMs: config.search.sessionTimeoutMs,
            skipDeadPrefixes: config.search.skipDeadPrefixes,
            detailFields: FIELDS,
            log: log(config)
        });
    }

    function regions(options) {
        var countries = options.countries || [];

        return (Array.isArray(countries) ? countries : [countries]).filter(Boolean).map(function (code) {
            return String(code).toUpperCase();
        });
    }

    function toPlace(item, result) {
        return {
            name: item.mainText,
            text: item.text,
            components: result.components,
            location: result.location,
            types: result.types
        };
    }

    return {
        /**
         * Shows suggestions under the input and calls back with the chosen place.
         *
         * @param {HTMLInputElement|string} input Element or element id
         * @param {{countries: (string[]|string|undefined), types: (string[]|undefined), onSelect: Function}} options
         */
        attach: function (input, options) {
            var element = typeof input === 'string' ? document.getElementById(input) : input;

            if (!element || attached.has(element)) {
                return;
            }
            attached.set(element, true);

            bootstrap.onConfig(function (config) {
                var client = createClient(config, options),
                    list,
                    controller;

                if (client.availability() === 'fatal') {
                    return;
                }

                list = new SuggestionList(element, {
                    i18n: config.i18n,
                    onPick: function (item) {
                        controller.pick(item);
                    }
                });

                controller = new SearchController(element, {
                    client: client,
                    list: list,
                    minChars: config.search.minChars,
                    debounceMs: config.search.debounceMs,
                    minIntervalMs: config.search.minIntervalMs,
                    log: log(config),
                    getRegions: function () {
                        return regions(options);
                    },
                    onPick: function (item) {
                        return client.place(item).then(function (result) {
                            element.value = item.text;
                            options.onSelect(toPlace(item, result));
                        });
                    },
                    onCleared: function () {
                        client.endSession();
                    }
                });

                if (config.search.disableBrowserAutofill) {
                    element.setAttribute('autocomplete', 'off');
                }
            });
        },

        /**
         * Resolves typed text to the best matching place (first suggestion), or null when there is none.
         *
         * @param {string} text
         * @param {{countries: (string[]|string|undefined), types: (string[]|undefined)}} [options]
         * @return {Promise<?Object>}
         */
        geocode: function (text, options) {
            options = options || {};

            return new Promise(function (resolve) {
                bootstrap.onConfig(resolve);
            }).then(function (config) {
                var client = createClient(config, options);

                return client.suggest(text, regions(options)).then(function (items) {
                    if (!items.length) {
                        client.endSession();

                        return null;
                    }

                    return client.place(items[0]).then(function (result) {
                        return toPlace(items[0], result);
                    });
                });
            });
        }
    };
});
