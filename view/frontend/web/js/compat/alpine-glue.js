/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Starts address search on pages that have Alpine but no RequireJS (the Vaimo Checkout and Hyvä Checkout).
 * Registers one Alpine component, vaimoGasV2, written for the CSP build of Alpine: no expressions, only methods.
 * The block that prints it (templates/init-bound.phtml) puts the configuration into a data attribute, so nothing
 * inline runs and no nonce is needed.
 *
 * It is lazy. Until a shopper focuses an input that matches a target selector this file does nothing except listen
 * for focus. Then it loads, in this order: the stylesheet, the AMD loader, and the module's own AMD files (the
 * form driver of this checkout, then bootstrap.js, which attaches to the focused field). Google itself is called
 * only later, once enough characters are typed. If anything fails to load the field stays a plain input.
 */
(function () {
    'use strict';

    function addScript(url) {
        return new Promise(function (resolve, reject) {
            var script = document.createElement('script');

            script.src = url;
            script.async = true;
            script.onload = resolve;
            script.onerror = function () {
                reject(new Error('Could not load ' + url));
            };
            document.head.appendChild(script);
        });
    }

    function addStyle(url) {
        var link = document.createElement('link');

        link.rel = 'stylesheet';
        link.href = url;
        document.head.appendChild(link);
    }

    document.addEventListener('alpine:init', function () {
        window.Alpine.data('vaimoGasV2', function () {
            var config = null,
                started = false;

            function matches(element) {
                return element instanceof HTMLInputElement && config.init.targets.some(function (target) {
                    return element.matches(target.selector);
                });
            }

            function start() {
                var assets = config.assets,
                    bootstrapId = 'Vaimo_GoogleAddressSearchV2/js/bootstrap';

                started = true;
                document.removeEventListener('focusin', onFocusIn, true);
                addStyle(assets.css);
                addScript(assets.loader).then(function () {
                    return window.VaimoGasV2Amd.create(assets.base, {ko: {}, uiRegistry: {}}).require(config.drivers.concat([bootstrapId]));
                }).then(function (modules) {
                    modules[modules.length - 1](config.init);
                }).catch(function (error) {
                    if (config.init.debug && window.console) {
                        console.debug('[Vaimo GAS V2] ' + error.message);
                    }
                });
            }

            function onFocusIn(event) {
                if (!started && matches(event.target)) {
                    start();
                }
            }

            return {
                init: function () {
                    try {
                        config = JSON.parse(this.$el.getAttribute('data-vaimo-gas-v2'));
                    } catch (error) {
                        return;
                    }
                    // A framed page is a preview (the Studio canvas): no search there
                    if (!config || !config.init || !config.init.targets || (config.skipInFrame && window.top !== window)) {
                        return;
                    }
                    document.addEventListener('focusin', onFocusIn, true);
                    if (document.activeElement) {
                        onFocusIn({target: document.activeElement});
                    }
                }
            };
        });
    });
}());
