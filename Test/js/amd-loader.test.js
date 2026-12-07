/**
 * Copyright © Vaimo Group. All rights reserved.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createContext, BASE} = require('./helpers/amd-context');

function loader(extra) {
    const env = createContext(extra);

    env.loadFile('js/compat/amd-loader.js');
    env.amd = env.context.VaimoGasV2Amd.create(BASE, {ko: {}, uiRegistry: {}});

    return env;
}

test('relative ids resolve against the module that asks', () => {
    const {resolve} = loader().context.VaimoGasV2Amd;

    assert.equal(resolve('./address-mapper', 'Vaimo_GoogleAddressSearchV2/js/core/form-filler'), 'Vaimo_GoogleAddressSearchV2/js/core/address-mapper');
    assert.equal(resolve('../core/x', 'Vaimo_GoogleAddressSearchV2/js/adapter/dom-form'), 'Vaimo_GoogleAddressSearchV2/js/core/x');
    assert.equal(resolve('Vaimo_GoogleAddressSearchV2/js/y', 'A/b'), 'Vaimo_GoogleAddressSearchV2/js/y');
});

test('the unmodified bootstrap and its whole dependency chain load and run', async () => {
    const env = loader();
    const [bootstrap] = await env.amd.require(['Vaimo_GoogleAddressSearchV2/js/bootstrap']);

    assert.equal(typeof bootstrap, 'function');
    assert.equal(typeof bootstrap.addTarget, 'function');
    assert.deepEqual(env.loaded.sort(), [
        'js/adapter/dom-form.js', 'js/adapter/ui-form.js', 'js/bootstrap.js', 'js/core/address-mapper.js', 'js/core/form-filler.js',
        'js/core/places-client.js', 'js/core/search-controller.js', 'js/core/suggestion-list.js'
    ]);
});

test('a module is fetched once, however many ask', async () => {
    const env = loader();

    await Promise.all([
        env.amd.require(['Vaimo_GoogleAddressSearchV2/js/core/form-filler']),
        env.amd.require(['Vaimo_GoogleAddressSearchV2/js/core/address-mapper']),
        env.amd.require(['Vaimo_GoogleAddressSearchV2/js/core/form-filler'])
    ]);
    assert.equal(env.loaded.filter((file) => file === 'js/core/address-mapper.js').length, 1);
});

test('define exists only while a script is loading, and define.amd only while one of the loader\'s scripts runs', async () => {
    const env = loader();
    const seen = [];
    const appendChild = env.context.document.head.appendChild;

    env.context.document.head.appendChild = (script) => {
        // another library executing while the loader's script is still on its way
        seen.push(env.run('typeof define === "function" && define.amd'));
        appendChild(script);
    };
    assert.equal(env.run('typeof define'), 'undefined');
    await env.amd.require(['Vaimo_GoogleAddressSearchV2/js/core/address-mapper']);

    assert.ok(seen.length > 0);
    seen.forEach((value) => assert.equal(value, undefined));
    assert.equal(env.run('typeof define'), 'undefined');
    assert.equal(env.run('typeof require'), 'undefined');
});

test('an existing define is put back', async () => {
    const env = loader({define: function previous() {}});

    await env.amd.require(['Vaimo_GoogleAddressSearchV2/js/core/address-mapper']);
    assert.equal(env.run('define.name'), 'previous');
});

test('ids outside the module are refused unless the page supplies them; a missing file rejects', async () => {
    const env = loader();

    await assert.rejects(env.amd.require(['jquery']), /Unsupported module id/);
    await assert.rejects(env.amd.require(['Vaimo_GoogleAddressSearchV2/js/nope']), /Could not load/);
    assert.deepEqual(await env.amd.require(['ko']), [{}]);
});

test('with RequireJS on the page the work goes to it', async () => {
    const calls = [];
    const env = createContext({
        define: Object.assign(() => {}, {amd: {}}),
        require: Object.assign((ids, done) => {
            calls.push(ids);
            done('exports');
        }, {config() {}})
    });

    env.loadFile('js/compat/amd-loader.js');
    const result = await env.context.VaimoGasV2Amd.create(BASE).require(['Vaimo_GoogleAddressSearchV2/js/bootstrap']);

    assert.deepEqual(calls, [['Vaimo_GoogleAddressSearchV2/js/bootstrap']]);
    assert.deepEqual(result, ['exports']);
    assert.deepEqual(env.loaded, []);
});
