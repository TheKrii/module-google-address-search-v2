/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Lets a form that is bound to a JavaScript framework (Alpine + Magewire in the checkouts) take over how a
 * picked place is written, without touching the module's adapters. It wraps `create()` of the dom-form adapter
 * (the one registry bootstrap.js uses): for a target whose form code has a driver, the adapter is handed to that
 * driver, which returns the adapter the form filler will use. Every other form gets the unchanged dom-form adapter.
 *
 * It also keeps a late answer from opening the list over the next field: the suggestion list opens only while its
 * input has focus (an answer that arrives after the shopper tabbed away would otherwise open under the next control; the
 * controller shows the closed list again when the field gets focus back).
 *
 * `batched()` is the helper drivers share. The form filler writes field by field; a framework-bound form wants one
 * update and one save. A batched adapter queues what the filler writes (country first, region last, as the filler
 * orders it), answers reads from the queue, and hands the whole list to `apply` once, in a microtask.
 */
define([
    'Vaimo_GoogleAddressSearchV2/js/adapter/dom-form',
    'Vaimo_GoogleAddressSearchV2/js/core/suggestion-list'
], function (domForm, SuggestionList) {
    'use strict';

    var drivers = domForm.vaimoDrivers,
        create;

    if (!drivers) {
        drivers = domForm.vaimoDrivers = {};
        create = domForm.create;
        domForm.create = function (input, target) {
            var adapter = create(input, target),
                driver = drivers[target.form];

            return driver ? driver(adapter, input, target) : adapter;
        };
    }

    if (!SuggestionList.prototype.vaimoFocusGuard) {
        SuggestionList.prototype.vaimoFocusGuard = true;
        SuggestionList.prototype.open = (function (open) {
            return function () {
                if (this.input.ownerDocument.activeElement === this.input) {
                    open.call(this);
                }
            };
        }(SuggestionList.prototype.open));
    }

    function hasRegion(adapter) {
        var elements = adapter.regionElements();

        return !!(elements.select || elements.text);
    }

    /**
     * @param {Object} adapter dom-form adapter
     * @param {Function} apply (writes: Array<{target, value, alt}>, adapter) => void|Promise, called once per pick
     * @param {Object} [options]
     * @param {Function} [options.accepts] (target, value) => boolean; false refuses the write, and with it the whole pick
     * @param {boolean} [options.searchNow] write the search field at once instead of with the batch
     */
    function batched(adapter, apply, options) {
        var wrapped = Object.create(adapter),
            settings = options || {},
            pending = null;

        function queue(target, value, alt) {
            if (!pending) {
                pending = {writes: [], refused: false};
                Promise.resolve().then(function () {
                    var batch = pending;

                    pending = null;

                    return batch.refused ? null : apply(batch.writes, adapter);
                });
            }
            pending.writes.push({target: target, value: value, alt: alt});
        }

        function queued(target) {
            var found = pending && pending.writes.filter(function (write) {
                return write.target === target;
            }).pop();

            return found ? found.value : undefined;
        }

        wrapped.setValue = function (target, value, alt) {
            if (!adapter.resolve(target)) {
                return false;
            }
            if (settings.accepts && !settings.accepts(target, value)) {
                if (!pending) {
                    queue(target, value, alt);
                }
                pending.refused = true;

                return false;
            }
            if (settings.searchNow && adapter.isSearchField(target)) {
                return adapter.setValue(target, value, alt);
            }
            queue(target, value, alt);

            return true;
        };
        wrapped.setRegion = function (value, alt) {
            if (!hasRegion(adapter)) {
                return false;
            }
            queue('region', value, alt);

            return true;
        };
        wrapped.setSearchText = function (text) {
            if (settings.searchNow) {
                adapter.setSearchText(text);

                return;
            }
            queue('street.0', text, '');
        };
        wrapped.getValue = function (target) {
            var value = queued(target);

            return value === undefined ? adapter.getValue(target) : value;
        };
        wrapped.getRegionValue = function () {
            var value = queued('region');

            return value === undefined ? adapter.getRegionValue() : value;
        };

        return wrapped;
    }

    return {
        /**
         * @param {string[]} forms Form codes (registered in di.xml, enabled in the admin)
         * @param {Function} driver (adapter, input, target) => adapter
         */
        register: function (forms, driver) {
            forms.forEach(function (form) {
                drivers[form] = driver;
            });
        },
        batched: batched
    };
});
