/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * The form drivers of the Vaimo Checkout and the Hyvä Checkout, run together with the module's real adapter, filler and
 * mapper (loaded through the compat loader into a fake browser).
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createContext, BASE} = require('./helpers/amd-context');

const ID = 'Vaimo_GoogleAddressSearchV2/js/';
const c = (long, short, ...types) => ({long, short, types});
const MAPPINGS = [
    {form: '', countries: [], field: 'street.0', template: '{subpremise}/{street_number} {route}'},
    {form: '', countries: ['NL'], field: 'street.0', template: '{route} {street_number}'},
    {form: '', countries: [], field: 'city', template: '{locality}'},
    {form: '', countries: [], field: 'postcode', template: '{postal_code}'},
    {form: '', countries: [], field: 'country_id', template: '{country:short}'},
    {form: '', countries: [], field: 'region', template: '{administrative_area_level_1}'}
];
const NL = [c('1', '1', 'street_number'), c('Damrak', 'Damrak', 'route'), c('Amsterdam', 'Amsterdam', 'locality'),
    c('Noord-Holland', 'NH', 'administrative_area_level_1'), c('Netherlands', 'NL', 'country'), c('1012 LG', '1012 LG', 'postal_code')];
const US = [c('6146', '6146', 'street_number'), c('Dam Road', 'Dam Rd', 'route'), c('Calder', 'Calder', 'locality'),
    c('Michigan', 'MI', 'administrative_area_level_1'), c('United States', 'US', 'country'), c('49628', '49628', 'postal_code')];
const SUGGESTION = {mainText: 'Damrak 1'};
const FILL = {mappings: MAPPINGS, missingComponent: 'clear'};

/** A form that answers querySelector('[data-vc-input="x"][data-vc-line="n"]') / ('[name="x"]') from a list of elements. */
function fakeForm(elements) {
    const match = (selector, el) => (selector.match(/\[[a-z-]+="[^"]*"\]/g) || []).every((part) => {
        const [, attr, value] = part.match(/\[([a-z-]+)="([^"]*)"\]/);
        const own = attr === 'data-vc-input' ? el.dataset.vcInput : attr === 'data-vc-line' ? el.dataset.vcLine : el[attr];

        return own === value;
    });

    return {
        querySelector: (selector) => elements.find((el) => match(selector, el)) || null,
        querySelectorAll: (selector) => elements.filter((el) => match(selector, el))
    };
}

async function loadDrivers(driver, extra) {
    const env = createContext({Event: class Event { constructor(type) { this.type = type; } }, ...extra});

    env.loadFile('js/compat/amd-loader.js');
    const amd = env.context.VaimoGasV2Amd.create(BASE, {ko: {}, uiRegistry: {}});
    const [domForm, formFiller, mapper] = await amd.require([ID + 'adapter/dom-form', ID + 'core/form-filler', ID + 'core/address-mapper', ID + 'compat/driver/' + driver]);

    return {env, domForm, formFiller, mapper};
}

/* ------------------------------------------------------------------ Vaimo Checkout */

function checkoutPage(country = 'GB') {
    const events = [];
    const input = (name, extra = {}) => ({dataset: {vcInput: name}, value: '', tagName: 'INPUT', dispatchEvent: (e) => events.push(e.type), ...extra});
    const elements = [
        input('street', {dataset: {vcInput: 'street', vcLine: '0'}}),
        input('street', {dataset: {vcInput: 'street', vcLine: '1'}, value: 'Flat 4'}),
        input('city'), input('postcode'), input('region'), input('region_id', {tagName: 'SELECT', options: []}),
        input('country_id', {tagName: 'SELECT', value: country, options: [{value: 'GB'}, {value: 'NL'}, {value: 'US'}], addEventListener() {}})
    ];
    const form = fakeForm(elements);
    const log = [];
    const root = {closest: () => root};
    const component = {
        $root: root,
        values: {country_id: country, street: ['briv', 'Flat 4'], city: '', postcode: '', region: '', region_id: ''},
        touched: {},
        pendingTimer: 123,
        profiles: {
            GB: {region: {mode: 'text', options: []}},
            NL: {region: {mode: 'text', options: []}},
            US: {region: {mode: 'select', options: [[12, 'California'], [33, 'Michigan']]}}
        },
        field: (name) => (name === 'street' ? {name, lines: 2} : ['city', 'postcode', 'region', 'country_id'].includes(name) ? {name} : null),
        get regionIsSelect() {
            return this.profiles[this.values.country_id].region.mode === 'select';
        },
        get regionOptions() {
            return this.profiles[this.values.country_id].region.options.map(([id, name]) => ({id: String(id), name}));
        },
        applyCountry(next) {
            log.push('country ' + next);
            this.values.country_id = next;
        },
        writeDom(name) {
            log.push('write ' + name);
        },
        syncRegionSelect() {
            log.push('sync region');
        },
        $nextTick: (fn) => fn(),
        validate: (name) => log.push('validate ' + name),
        commit: (reason) => log.push('commit ' + reason)
    };

    elements[0].closest = (selector) => (selector === 'form' ? form : root);
    elements[0].ownerDocument = {};

    return {elements, form, component, log, events, searchInput: elements[0]};
}

async function pick(page, components, env) {
    const {domForm, formFiller} = env;
    const adapter = domForm.create(page.searchInput, {
        form: 'vaimo_checkout_shipping',
        fields: {
            'street.0': '[data-vc-input="street"][data-vc-line="0"]',
            'street.1': '[data-vc-input="street"][data-vc-line="1"]',
            city: '[data-vc-input="city"]',
            postcode: '[data-vc-input="postcode"]',
            country_id: '[data-vc-input="country_id"]',
            region_id: '[data-vc-input="region_id"]',
            region: '[data-vc-input="region"]'
        }
    });

    const written = formFiller.fill(adapter, components, SUGGESTION, FILL, 'vaimo_checkout_shipping');

    await new Promise((resolve) => setImmediate(resolve));

    return written;
}

test('vaimo checkout: a pick is one batched update and ONE commit, country first', async () => {
    const env = await loadDrivers('vaimo-checkout', {});
    const page = checkoutPage('GB');

    env.env.context.Alpine = {$data: () => page.component};
    const written = await pick(page, NL, env);

    assert.deepEqual(page.component.values, {
        country_id: 'NL', street: ['Damrak 1', 'Flat 4'], city: 'Amsterdam', postcode: '1012 LG', region: 'Noord-Holland', region_id: ''
    });
    assert.equal(page.log[0], 'country NL');
    assert.equal(page.log.filter((entry) => entry.startsWith('commit')).length, 1);
    assert.equal(page.log[page.log.length - 1], 'commit postcode');
    assert.equal(page.component.pendingTimer, null);
    assert.deepEqual(page.events, []); // no input/change events per field: the component owns the values
    assert.deepEqual(page.component.touched, {street: true, city: true, postcode: true, region: true});
    assert.equal(written['street.0'], 'Damrak 1');
    assert.equal(written.city, 'Amsterdam');
});

test('vaimo checkout: a place in a country with a region list picks the option by name', async () => {
    const env = await loadDrivers('vaimo-checkout', {});
    const page = checkoutPage('NL');

    env.env.context.Alpine = {$data: () => page.component};
    await pick(page, US, env);

    assert.equal(page.component.values.country_id, 'US');
    assert.equal(page.component.values.region_id, '33');
    assert.equal(page.component.values.region, '');
    assert.equal(page.component.values.street[0], '6146 Dam Road');
    assert.equal(page.log.filter((entry) => entry.startsWith('commit')).length, 1);
});

test('vaimo checkout: a country the form does not offer writes nothing and commits nothing', async () => {
    const env = await loadDrivers('vaimo-checkout', {});
    const page = checkoutPage('NL');

    env.env.context.Alpine = {$data: () => page.component};
    await pick(page, [...US.filter((x) => !x.types.includes('country')), c('Brazil', 'BR', 'country')], env);

    assert.equal(page.component.values.street[0], 'briv');
    assert.equal(page.component.values.city, '');
    assert.deepEqual(page.log, []);
});

test('vaimo checkout: other form codes keep the plain dom-form adapter', async () => {
    const env = await loadDrivers('vaimo-checkout', {});
    const page = checkoutPage('GB');
    const adapter = env.domForm.create(page.searchInput, {form: 'customer_address', fields: {}});

    assert.equal(adapter.setValue.length, 3);
    assert.equal(Object.getPrototypeOf(adapter).constructor.name, 'DomFormAdapter');
});

/* ------------------------------------------------------------------ Hyvä Checkout */

function hyvaPage() {
    const events = [];
    const input = (name, extra = {}) => ({name, dataset: {}, value: '', tagName: 'INPUT', disabled: false, offsetWidth: 100, getClientRects: () => [1], dispatchEvent: (e) => events.push(name + ':' + e.type), ...extra});
    const country = input('country_id', {tagName: 'SELECT', value: 'GB', options: [{value: 'GB', textContent: 'UK'}, {value: 'US', textContent: 'USA'}], addEventListener() {}});
    const region = input('region');
    const elements = [input('street[0]'), input('street[1]'), input('city'), input('postcode'), region, country];

    elements[0].closest = () => fakeForm(elements);

    return {elements, country, region, events, searchInput: elements[0]};
}

const HYVA_FIELDS = {
    'street.0': '[name="street[0]"]', 'street.1': '[name="street[1]"]', city: '[name="city"]', postcode: '[name="postcode"]',
    country_id: '[name="country_id"]', region: '[name="region"]'
};

test('hyva checkout: the search field is written at once, the country change is awaited, then the rest follows', async () => {
    const env = await loadDrivers('hyva-checkout', {});
    const page = hyvaPage();
    const adapter = env.domForm.create(page.searchInput, {form: 'hyva_checkout_shipping', fields: HYVA_FIELDS});

    // Magewire disables the country select while its request runs; the response re-enables it
    page.country.addEventListener = () => {};
    const originalDispatch = page.country.dispatchEvent;

    page.country.dispatchEvent = (event) => {
        originalDispatch(event);
        if (event.type === 'change') {
            page.country.disabled = true;
            setTimeout(() => {
                page.country.disabled = false;
            }, 400);
        }
    };
    env.formFiller.fill(adapter, US, SUGGESTION, FILL, 'hyva_checkout_shipping');

    assert.equal(page.searchInput.value, '6146 Dam Road'); // synchronous: before the pick resolves
    assert.equal(page.elements[2].value, ''); // city waits for the country round trip
    await new Promise((resolve) => setTimeout(resolve, 900));

    assert.equal(page.country.value, 'US');
    assert.equal(page.elements[2].value, 'Calder');
    assert.equal(page.elements[3].value, '49628');
    assert.equal(page.region.value, 'Michigan');
    const order = page.events.filter((entry) => entry.startsWith('country_id') || entry.startsWith('city'));

    assert.ok(order.indexOf('country_id:change') < order.indexOf('city:input'));
});

test('hyva checkout: with the country unchanged nothing waits', async () => {
    const env = await loadDrivers('hyva-checkout', {});
    const page = hyvaPage();
    const adapter = env.domForm.create(page.searchInput, {form: 'hyva_checkout_billing', fields: HYVA_FIELDS});

    page.country.value = 'US';
    env.formFiller.fill(adapter, US, SUGGESTION, FILL, 'hyva_checkout_billing');
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(page.elements[2].value, 'Calder');
});
