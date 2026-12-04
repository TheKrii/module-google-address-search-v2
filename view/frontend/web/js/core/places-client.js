/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Google Places API (New) client. Calls the Places REST API directly from the browser with the module's own key,
 * so it does not depend on (or clash with) a Maps JavaScript API that another module loaded with a different
 * key. One client per search field.
 *
 * Cost controls:
 *  - one session token per search, reused for every autocomplete request and the final details call,
 *    so the autocomplete requests of a completed session are not billed separately;
 *  - details are requested for addressComponents only, plus location when a mapping uses
 *    {latitude}/{longitude} (both Place Details Essentials);
 *  - identical input within a session is answered from memory (never persisted);
 *  - input extending a query that had no results is not sent again in the same session;
 *  - auth/API errors disable the client for the page, quota errors back off exponentially.
 */
(function (root, factory) {
    'use strict';

    if (typeof define === 'function' && define.amd) {
        define([], factory);
    } else if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.VaimoGasV2 = root.VaimoGasV2 || {};
        root.VaimoGasV2.PlacesClient = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var CACHE_LIMIT = 50,
        QUOTA_BACKOFF_MIN = 30000,
        QUOTA_BACKOFF_MAX = 600000,
        FATAL = /REQUEST_DENIED|PERMISSION_DENIED|UNAUTHENTICATED|INVALID_ARGUMENT.*key|API_KEY|ApiNotActivated|ApiTargetBlocked|RefererNotAllowed|InvalidKey|not authorized|has not been used|is disabled|billing/i,
        QUOTA = /OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|QUOTA|rate.?limit|\b429\b/i,
        KEY_PATTERN = /AIza[0-9A-Za-z_\-]{20,}/g,
        /** Places API (New) rejects with an RpcError carrying a numeric gRPC status code. */
        RPC_CODES = {7: 'PERMISSION_DENIED', 8: 'RESOURCE_EXHAUSTED', 16: 'UNAUTHENTICATED'},
        API = 'https://places.googleapis.com/v1/',
        shared = {
            /** Keys rejected by Google on this page (invalid, API not enabled, referrer not allowed) */
            fatalKeys: {},
            quotaUntil: 0,
            quotaBackoff: 0
        };

    function now() {
        return Date.now();
    }

    function gasError(kind, message) {
        var error = new Error(String(message || kind).replace(KEY_PATTERN, '[redacted]'));

        error.kind = kind;

        return error;
    }

    function classify(error, apiKey) {
        // REST errors carry status ("PERMISSION_DENIED") and an HTTP code; JS library errors a gRPC code
        var code = error ? [RPC_CODES[error.code], error.status, error.code].filter(Boolean).join(' ') : '',
            text = String(code + ' ' + (error && error.message || error));

        if (error && error.kind) {
            return error;
        }
        if (FATAL.test(text)) {
            shared.fatalKeys[apiKey || ''] = true;

            return gasError('fatal', text);
        }
        if (QUOTA.test(text)) {
            shared.quotaBackoff = Math.min(Math.max(QUOTA_BACKOFF_MIN, shared.quotaBackoff * 2), QUOTA_BACKOFF_MAX);
            shared.quotaUntil = now() + shared.quotaBackoff;

            return gasError('quota', text);
        }

        return gasError('transient', text);
    }

    function sessionToken() {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }

        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0;

            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
    }

    /** POST/GET against the Places REST API; rejects with the API's error object ({code, status, message}). */
    function call(options, path, fieldMask, body) {
        var init = {
            method: body ? 'POST' : 'GET',
            headers: {'X-Goog-Api-Key': options.apiKey, 'X-Goog-FieldMask': fieldMask}
        };

        if (body) {
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }

        return fetch(API + path, init).then(function (response) {
            return response.json().catch(function () {
                return {};
            }).then(function (data) {
                if (!response.ok) {
                    throw data && data.error ? data.error : {code: response.status, message: response.statusText};
                }

                return data;
            });
        });
    }

    /**
     * REST implementation of the small part of the Maps JS Places library the client uses
     * (AutocompleteSessionToken, AutocompleteSuggestion.fetchAutocompleteSuggestions, prediction.toPlace().fetchFields).
     */
    function restPlaces(options) {
        function Place(prediction) {
            this.id = prediction.placeId;
            this.token = prediction.sessionToken;
        }

        Place.prototype.fetchFields = function (request) {
            var self = this,
                query = [];

            if (this.token) {
                query.push('sessionToken=' + encodeURIComponent(this.token));
            }
            if (options.language) {
                query.push('languageCode=' + encodeURIComponent(options.language));
            }
            if (options.region) {
                query.push('regionCode=' + encodeURIComponent(options.region));
            }

            return call(options, 'places/' + encodeURIComponent(this.id) + (query.length ? '?' + query.join('&') : ''),
                request.fields.join(',')).then(function (data) {
                self.addressComponents = data.addressComponents || [];
                self.location = data.location ? {lat: data.location.latitude, lng: data.location.longitude} : null;

                return {place: self};
            });
        };

        function AutocompleteSessionToken() {
            this.value = sessionToken();
        }

        return {
            AutocompleteSessionToken: AutocompleteSessionToken,
            AutocompleteSuggestion: {
                fetchAutocompleteSuggestions: function (request) {
                    var body = {input: request.input};

                    if (request.sessionToken) {
                        body.sessionToken = request.sessionToken.value;
                    }
                    if (request.language) {
                        body.languageCode = request.language;
                    }
                    if (request.region) {
                        body.regionCode = request.region;
                    }
                    if (request.includedRegionCodes) {
                        body.includedRegionCodes = request.includedRegionCodes;
                    }
                    if (request.includedPrimaryTypes) {
                        body.includedPrimaryTypes = request.includedPrimaryTypes;
                    }

                    return call(options, 'places:autocomplete',
                        'suggestions.placePrediction.placeId,suggestions.placePrediction.text,' +
                        'suggestions.placePrediction.structuredFormat', body).then(function (data) {
                        return {
                            suggestions: (data.suggestions || []).map(function (suggestion) {
                                var prediction = suggestion.placePrediction,
                                    format;

                                if (!prediction) {
                                    return suggestion;
                                }
                                format = prediction.structuredFormat || {};

                                return {placePrediction: {
                                    placeId: prediction.placeId,
                                    text: prediction.text,
                                    mainText: format.mainText || null,
                                    secondaryText: format.secondaryText || null,
                                    sessionToken: body.sessionToken,
                                    toPlace: function () {
                                        return new Place(this);
                                    }
                                }};
                            })
                        };
                    });
                }
            }
        };
    }

    function loadPlaces(options) {
        return typeof fetch === 'function' ? Promise.resolve(restPlaces(options)) :
            Promise.reject(gasError('fatal', 'fetch is not supported'));
    }

    /**
     * Exposes the place location as pseudo components so mappings can use {latitude} and {longitude}.
     * Only present when "location" was requested (see detailFieldsFor in bootstrap.js).
     */
    function locationComponents(location) {
        var lat,
            lng;

        if (!location) {
            return [];
        }
        lat = typeof location.lat === 'function' ? location.lat() : location.lat;
        lng = typeof location.lng === 'function' ? location.lng() : location.lng;

        if (typeof lat !== 'number' || typeof lng !== 'number' || !isFinite(lat) || !isFinite(lng)) {
            return [];
        }

        return [
            {long: lat.toFixed(7), short: lat.toFixed(7), types: ['latitude']},
            {long: lng.toFixed(7), short: lng.toFixed(7), types: ['longitude']}
        ];
    }

    function normalizeInput(input) {
        return String(input).trim().replace(/\s+/g, ' ').toLowerCase();
    }

    function toSuggestion(prediction) {
        var main = prediction.mainText,
            secondary = prediction.secondaryText;

        return {
            id: prediction.placeId,
            text: prediction.text ? prediction.text.text : '',
            mainText: main ? main.text : (prediction.text ? prediction.text.text : ''),
            mainMatches: main && main.matches ? main.matches.map(function (match) {
                return {start: match.startOffset || 0, end: match.endOffset || 0};
            }) : [],
            secondaryText: secondary ? secondary.text : '',
            prediction: prediction
        };
    }

    /**
     * @param {Object} options
     * @param {string} options.apiKey
     * @param {string} [options.fallbackApiKey] Used once options.apiKey is rejected (a form's own key falls back
     *                                          to the module key)
     * @param {string} [options.language]
     * @param {string} [options.region]
     * @param {string[]} [options.primaryTypes]
     * @param {number} [options.maxSuggestions]
     * @param {number} [options.sessionTimeoutMs]
     * @param {boolean} [options.skipDeadPrefixes]
     * @param {string[]} [options.detailFields] Place Details fields, default ['addressComponents']
     * @param {Function} [options.log]
     * @param {Function} [options.loader] Test seam, defaults to the Places REST API
     */
    function PlacesClient(options) {
        this.options = options;
        this.loader = options.loader || loadPlaces;
        this.log = options.log || function () {};
        this.token = null;
        this.lastActivity = 0;
        this.cache = new Map();
        this.deadPrefixes = [];
        this.stats = {requests: 0, cacheHits: 0, deadPrefixSkips: 0, details: 0, sessions: 0};
    }

    /**
     * Switches to the fallback key (the module key, when a form brings its own) once the current key is rejected.
     *
     * @return {boolean} true when the client can carry on with the fallback key
     */
    PlacesClient.prototype.useFallback = function () {
        var fallback = this.options.fallbackApiKey;

        if (!fallback || fallback === this.options.apiKey || shared.fatalKeys[fallback]) {
            return false;
        }
        this.log('form key rejected, using the module key');
        this.options.apiKey = fallback;
        this.endSession();

        return true;
    };

    PlacesClient.prototype.availability = function () {
        if (shared.fatalKeys[this.options.apiKey || ''] && !this.useFallback()) {
            return 'fatal';
        }
        if (now() < shared.quotaUntil) {
            return 'quota';
        }

        return 'ok';
    };

    /** Kept for the bootstrap's focus hook; the REST client has nothing to load. */
    PlacesClient.prototype.preload = function () {
        if (this.availability() === 'fatal') {
            return Promise.resolve(null);
        }

        return this.loader(this.options).catch(function () {
            return null;
        });
    };

    PlacesClient.prototype.expireIdleSession = function () {
        if (this.token && now() - this.lastActivity > (this.options.sessionTimeoutMs || 180000)) {
            this.log('session expired');
            this.endSession();
        }
    };

    PlacesClient.prototype.endSession = function () {
        this.token = null;
        this.cache.clear();
        this.deadPrefixes = [];
    };

    PlacesClient.prototype.ensureSession = function (places) {
        if (!this.token) {
            this.token = new places.AutocompleteSessionToken();
            this.stats.sessions++;
            this.log('session started');
        }
        this.lastActivity = now();
    };

    PlacesClient.prototype.lookupMemory = function (cacheKey, regionsKey, normalized) {
        var i;

        if (this.cache.has(cacheKey)) {
            this.stats.cacheHits++;
            this.lastActivity = now();
            this.log('cache hit');

            return this.cache.get(cacheKey);
        }

        if (this.options.skipDeadPrefixes) {
            for (i = 0; i < this.deadPrefixes.length; i++) {
                if (this.deadPrefixes[i].regions === regionsKey &&
                    normalized.indexOf(this.deadPrefixes[i].input) === 0) {
                    this.stats.deadPrefixSkips++;
                    this.log('skipped: extends a query without results');

                    return [];
                }
            }
        }

        return null;
    };

    PlacesClient.prototype.remember = function (cacheKey, regionsKey, normalized, items) {
        if (this.cache.size >= CACHE_LIMIT) {
            this.cache.delete(this.cache.keys().next().value);
        }
        this.cache.set(cacheKey, items);

        if (!items.length) {
            this.deadPrefixes.push({regions: regionsKey, input: normalized});
        }
    };

    /**
     * @param {string} input
     * @param {string[]} regions ISO country codes, at most 15
     * @return {Promise<Array>}
     */
    PlacesClient.prototype.suggest = function (input, regions) {
        var self = this,
            state = this.availability(),
            normalized = normalizeInput(input),
            regionsKey = (regions || []).join(','),
            cacheKey = regionsKey + '|' + normalized,
            remembered;

        if (state !== 'ok') {
            return Promise.reject(gasError(state));
        }

        this.expireIdleSession();
        remembered = this.lookupMemory(cacheKey, regionsKey, normalized);

        if (remembered) {
            return Promise.resolve(remembered);
        }

        return this.loader(this.options).then(function (places) {
            var request = {input: String(input).trim()};

            self.ensureSession(places);
            request.sessionToken = self.token;

            if (self.options.language) {
                request.language = self.options.language;
            }
            if (self.options.region) {
                request.region = self.options.region;
            }
            if (regions && regions.length) {
                request.includedRegionCodes = regions.slice(0, 15);
            }
            if (self.options.primaryTypes && self.options.primaryTypes.length) {
                request.includedPrimaryTypes = self.options.primaryTypes.slice(0, 5);
            }

            self.stats.requests++;
            self.log('autocomplete request #' + self.stats.requests);

            return places.AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
        }).then(function (response) {
            var items = ((response && response.suggestions) || [])
                .filter(function (suggestion) {
                    return suggestion.placePrediction;
                })
                .map(function (suggestion) {
                    return toSuggestion(suggestion.placePrediction);
                })
                .slice(0, self.options.maxSuggestions || 5);

            shared.quotaBackoff = 0;
            self.remember(cacheKey, regionsKey, normalized, items);

            return items;
        }, function (error) {
            var classified = classify(error, self.options.apiKey);

            if (classified.kind === 'fatal' && self.useFallback()) {
                return self.suggest(input, regions);
            }
            throw classified;
        });
    };

    /**
     * Fetches only the requested fields of the selected place and concludes the session.
     *
     * @return {Promise<Array<{long: string, short: string, types: string[]}>>}
     */
    PlacesClient.prototype.details = function (suggestion) {
        var self = this,
            state = this.availability(),
            place;

        if (state !== 'ok') {
            return Promise.reject(gasError(state));
        }

        return this.loader(this.options).then(function () {
            // toPlace() carries the session token of the prediction into the details request
            place = suggestion.prediction.toPlace();
            self.stats.details++;
            self.log('place details request');

            return place.fetchFields({fields: self.options.detailFields || ['addressComponents']});
        }).then(function () {
            var components = (place.addressComponents || []).map(function (component) {
                return {
                    long: component.longText || '',
                    short: component.shortText || '',
                    types: component.types || []
                };
            });

            self.endSession();

            return components.concat(locationComponents(place.location));
        }, function (error) {
            var classified = classify(error, self.options.apiKey);

            if (classified.kind === 'fatal' && self.useFallback()) {
                return self.details(suggestion);
            }
            throw classified;
        });
    };

    /** Test helper: resets page-wide error state. */
    PlacesClient.resetSharedState = function () {
        shared.fatalKeys = {};
        shared.quotaUntil = 0;
        shared.quotaBackoff = 0;
    };

    PlacesClient.classify = classify;
    PlacesClient.restPlaces = restPlaces;

    return PlacesClient;
}));
