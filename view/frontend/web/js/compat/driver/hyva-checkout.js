/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Driver for the Hyvä Checkout address forms (shipping, billing). Their fields are Magewire models
 * (wire:model.defer, country_id with wire:select): a change of country is sent at once and re-renders the form
 * (region list), so the rest of the place waits until that round trip is over, then every field is written with
 * the input and change events the models listen to. The search field itself is written at once.
 *
 * Form codes: hyva_checkout_shipping, hyva_checkout_billing.
 * Written from the Hyvä Checkout templates and PHP (see docs/hyva-checkout.md); not run against a Hyvä store.
 */
define([
    'Vaimo_GoogleAddressSearchV2/js/compat/form-driver'
], function (formDriver) {
    'use strict';

    var SETTLE_MS = 150,
        POLL_MS = 50,
        MAX_WAIT_MS = 4000;

    /** Resolves once the country select is no longer disabled by wire:loading (the request is over). */
    function settled(adapter) {
        return new Promise(function (resolve) {
            var started = Date.now();

            setTimeout(function poll() {
                var select = adapter.resolve('country_id');

                if (!select || !select.disabled || Date.now() - started > MAX_WAIT_MS) {
                    resolve();

                    return;
                }
                setTimeout(poll, POLL_MS);
            }, SETTLE_MS);
        });
    }

    function writeAll(adapter, writes) {
        writes.forEach(function (write) {
            return write.target === 'region' ?
                adapter.setRegion(write.value, write.alt) :
                adapter.setValue(write.target, write.value, write.alt);
        });
    }

    function apply(writes, adapter) {
        var country = writes.filter(function (write) {
                return write.target === 'country_id';
            })[0],
            rest = writes.filter(function (write) {
                return write !== country;
            });

        if (country && adapter.getValue('country_id') !== country.value) {
            writeAll(adapter, [country]);

            return settled(adapter).then(function () {
                writeAll(adapter, rest);
            });
        }
        writeAll(adapter, rest);

        return null;
    }

    formDriver.register(['hyva_checkout_shipping', 'hyva_checkout_billing'], function (adapter) {
        return formDriver.batched(adapter, apply, {searchNow: true});
    });
});
