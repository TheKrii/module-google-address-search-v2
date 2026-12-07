/**
 * Copyright © Vaimo Group. All rights reserved.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const PlacesClient = require('../../view/frontend/web/js/core/places-client');

const calls = [];
let reply;

global.fetch = async (url, init) => {
    calls.push({url, init, body: init.body ? JSON.parse(init.body) : null});
    const {status, data} = reply(url, init);

    return {ok: status < 400, status, statusText: 'x', json: async () => data};
};

function client() {
    return new PlacesClient({
        apiKey: 'key-1',
        maxSuggestions: 5,
        language: 'en',
        region: 'za',
        primaryTypes: ['street_address'],
        detailFields: ['addressComponents', 'location']
    });
}

test.beforeEach(() => {
    PlacesClient.resetSharedState();
    calls.length = 0;
    reply = (url) => url.includes('places:autocomplete') ? {status: 200, data: {suggestions: [
        {placePrediction: {
            placeId: 'p1',
            text: {text: '10 Bree Street, Cape Town'},
            structuredFormat: {
                mainText: {text: '10 Bree Street', matches: [{endOffset: 4}]},
                secondaryText: {text: 'Cape Town'}
            }
        }}
    ]}} : {status: 200, data: {
        addressComponents: [{longText: 'Cape Town', shortText: 'Cape Town', types: ['locality']}],
        location: {latitude: -33.9, longitude: 18.4}
    }};
});

test('autocomplete posts to the REST API with its own key, a session token and restrictions', async () => {
    const items = await client().suggest('10 Bree', ['ZA']);
    const call = calls[0];

    assert.equal(call.url, 'https://places.googleapis.com/v1/places:autocomplete');
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.headers['X-Goog-Api-Key'], 'key-1');
    assert.match(call.init.headers['X-Goog-FieldMask'], /suggestions\.placePrediction\.placeId/);
    assert.equal(call.body.input, '10 Bree');
    assert.equal(call.body.languageCode, 'en');
    assert.equal(call.body.regionCode, 'za');
    assert.deepEqual(call.body.includedRegionCodes, ['ZA']);
    assert.deepEqual(call.body.includedPrimaryTypes, ['street_address']);
    assert.ok(call.body.sessionToken);
    assert.deepEqual(items.map((item) => [item.id, item.mainText, item.secondaryText]),
        [['p1', '10 Bree Street', 'Cape Town']]);
    assert.deepEqual(items[0].mainMatches, [{start: 0, end: 4}]);
});

test('details reuse the session token and return components with the location', async () => {
    const places = client();
    const [item] = await places.suggest('10 Bree', ['ZA']);
    const components = await places.details(item);
    const detail = calls[1];

    assert.match(detail.url, /^https:\/\/places\.googleapis\.com\/v1\/places\/p1\?sessionToken=/);
    assert.ok(detail.url.includes(encodeURIComponent(calls[0].body.sessionToken)));
    assert.equal(detail.init.method, 'GET');
    assert.equal(detail.init.headers['X-Goog-FieldMask'], 'addressComponents,location');
    assert.deepEqual(components, [
        {long: 'Cape Town', short: 'Cape Town', types: ['locality']},
        {long: '-33.9000000', short: '-33.9000000', types: ['latitude']},
        {long: '18.4000000', short: '18.4000000', types: ['longitude']}
    ]);
});

test('a 403 PERMISSION_DENIED response disables the client', async () => {
    reply = () => ({status: 403, data: {error: {code: 403, status: 'PERMISSION_DENIED', message: 'denied'}}});

    await assert.rejects(client().suggest('10 Bree', []), (error) => error.kind === 'fatal');
    assert.equal(client().availability(), 'fatal');
});

test('a 429 response backs off', async () => {
    reply = () => ({status: 429, data: {error: {code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota'}}});

    await assert.rejects(client().suggest('10 Bree', []), (error) => error.kind === 'quota');
    assert.equal(client().availability(), 'quota');
});

test('place returns components, location and types for location search', async () => {
    reply = (url) => url.includes('places:autocomplete') ? {status: 200, data: {suggestions: [
        {placePrediction: {placeId: 'p2', text: {text: 'Sandton, Johannesburg'}}}
    ]}} : {status: 200, data: {
        addressComponents: [{longText: 'Sandton', shortText: 'Sandton', types: ['sublocality']}],
        location: {latitude: -26.1, longitude: 28.05},
        types: ['sublocality', 'political']
    }};

    const places = client();
    const [item] = await places.suggest('Sandton', ['ZA']);
    const result = await places.place(item, ['addressComponents', 'location', 'types']);

    assert.equal(calls[1].init.headers['X-Goog-FieldMask'], 'addressComponents,location,types');
    assert.deepEqual(result, {
        components: [{long: 'Sandton', short: 'Sandton', types: ['sublocality']}],
        location: {lat: -26.1, lng: 28.05},
        types: ['sublocality', 'political']
    });
    assert.equal(places.token, null);
});

test('a rejected key is fatal for that key only', async () => {
    reply = () => ({status: 403, data: {error: {code: 403, status: 'PERMISSION_DENIED', message: 'denied'}}});

    await assert.rejects(new PlacesClient({apiKey: 'key-1'}).suggest('10 Bree', []), {kind: 'fatal'});
    assert.equal(new PlacesClient({apiKey: 'key-1'}).availability(), 'fatal');
    assert.equal(new PlacesClient({apiKey: 'other'}).availability(), 'ok');
});
