/**
 * Copyright © Vaimo Group. All rights reserved.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'view', 'frontend', 'web', 'js', 'compat', 'alpine-glue.js'), 'utf8');
const CONFIG = {
    init: {targets: [{selector: '#street'}], debug: false},
    drivers: ['Vaimo_GoogleAddressSearchV2/js/compat/driver/vaimo-checkout'],
    skipInFrame: true,
    assets: {base: 'https://shop.test/static/', loader: 'https://shop.test/static/amd-loader.js', css: 'https://shop.test/static/plain.css'}
};

class FakeInput {
    constructor(id) {
        this.id = id;
    }

    matches(selector) {
        return selector === '#' + this.id;
    }
}

function boot({config = CONFIG, framed = false, active = null} = {}) {
    const listeners = {};
    const added = [];
    const document = {
        activeElement: active,
        head: {appendChild: (el) => added.push(el)},
        createElement: (tag) => ({tag}),
        addEventListener: (type, fn) => (listeners[type] = fn),
        removeEventListener: (type) => delete listeners[type]
    };
    const window = {console};
    let component;

    window.window = window;
    window.top = framed ? {} : window;
    window.Alpine = {data: (name, factory) => (component = {name, factory})};
    vm.runInNewContext(SOURCE, {window, document, HTMLInputElement: FakeInput, Promise, JSON, console, Error});
    listeners['alpine:init']();

    const data = component.factory();

    data.$el = {getAttribute: () => JSON.stringify(config)};
    data.init();

    return {listeners, added, window, component};
}

test('registers one Alpine component, and until a matching field is focused nothing is added to the page', () => {
    const page = boot();

    assert.equal(page.component.name, 'vaimoGasV2');
    assert.deepEqual(page.added, []);
    assert.equal(typeof page.listeners.focusin, 'function');

    page.listeners.focusin({target: new FakeInput('other')});
    assert.deepEqual(page.added, []);
});

test('the first focus on a target loads the stylesheet and the loader, once', () => {
    const page = boot();

    page.listeners.focusin({target: new FakeInput('street')});
    assert.deepEqual(page.added.map((el) => el.href || el.src), ['https://shop.test/static/plain.css', 'https://shop.test/static/amd-loader.js']);
    assert.equal(page.listeners.focusin, undefined); // listener removed: no second start
});

test('a field that has focus before the component starts counts as the first focus', () => {
    const page = boot({active: new FakeInput('street')});

    assert.equal(page.added.length, 2);
});

test('a framed page (the Studio canvas) never starts', () => {
    const page = boot({framed: true});

    assert.equal(page.listeners.focusin, undefined);
    assert.deepEqual(page.added, []);
});

test('broken or empty configuration is ignored', () => {
    assert.equal(boot({config: {}}).listeners.focusin, undefined);
    assert.equal(boot({config: {init: {}}}).listeners.focusin, undefined);
});
