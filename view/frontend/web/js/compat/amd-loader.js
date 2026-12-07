/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Minimal AMD loader for pages without RequireJS (standalone and Hyvä checkouts). It lets the module's own,
 * unmodified AMD files run: `Vaimo_GoogleAddressSearchV2/js/...` ids (and the `./` ids between them) are
 * resolved to URLs below one base URL, loaded as classic scripts, and their `define(deps, factory)` calls
 * are collected per script. Nothing else is supported: no plugins, no config, no other module's ids.
 *
 * `define` exists on the page only while a script of this loader is loading, and `define.amd` is truthy
 * only while one of this loader's scripts is the executing script (document.currentScript). Any other
 * UMD library that executes in the meantime sees no AMD and registers itself as usual.
 *
 *   var loader = window.VaimoGasV2Amd.create('https://shop/static/.../Vaimo_GoogleAddressSearchV2/');
 *   loader.require(['Vaimo_GoogleAddressSearchV2/js/bootstrap']).then(function (modules) { ... });
 *
 * `create(base, externals)` takes ids the page cannot provide with the value to use for them. bootstrap.js depends on
 * adapter/ui-form.js, which asks for Luma's `ko` and `uiRegistry`; where no UI component form exists, an empty
 * object does (ui-form.js only calls them from its methods, which are never reached).
 *
 * Where a real RequireJS is on the page (Luma), `create()` hands the work to it and nothing is shimmed.
 */
(function (root) {
    'use strict';

    var PREFIX = 'Vaimo_GoogleAddressSearchV2/',
        previousDefine,
        active = 0,
        ours = [];

    function isRequireJs() {
        return typeof root.require === 'function' && typeof root.require.config === 'function' &&
            typeof root.define === 'function' && !!root.define.amd && !root.define.vaimoGasV2;
    }

    function dirname(id) {
        return id.slice(0, id.lastIndexOf('/') + 1);
    }

    /** './x' and '../x' against the id of the module that asks; other ids are returned as they are. */
    function resolve(id, from) {
        var parts;

        if (id.charAt(0) !== '.') {
            return id;
        }
        parts = (dirname(from) + id).split('/');
        id = [];
        parts.forEach(function (part) {
            if (part === '..') {
                id.pop();
            } else if (part !== '.') {
                id.push(part);
            }
        });

        return id.join('/');
    }

    function installDefine(collect) {
        if (active++ === 0) {
            previousDefine = root.define;
            root.define = function (deps, factory) {
                if (typeof deps === 'function') {
                    factory = deps;
                    deps = [];
                }
                collect(document.currentScript, deps || [], factory);
            };
            root.define.vaimoGasV2 = true;
            Object.defineProperty(root.define, 'amd', {
                get: function () {
                    return ours.indexOf(document.currentScript) !== -1 ? {} : undefined;
                }
            });
        }
    }

    function releaseDefine() {
        if (--active === 0) {
            if (previousDefine === undefined) {
                delete root.define;
            } else {
                root.define = previousDefine;
            }
        }
    }

    function create(base, externals) {
        var modules = {},
            defined = [];

        function collect(script, deps, factory) {
            defined.push({script: script, deps: deps, factory: factory});
        }

        function fetchScript(id) {
            return new Promise(function (resolvePromise, reject) {
                var script = document.createElement('script');

                script.async = true;
                script.src = base + id.slice(PREFIX.length) + '.js';
                ours.push(script);
                installDefine(collect);
                script.onload = function () {
                    var entry = defined.filter(function (item) {
                        return item.script === script;
                    })[0];

                    ours.splice(ours.indexOf(script), 1);
                    releaseDefine();
                    return entry ? resolvePromise(entry) : reject(new Error('No define() in ' + id));
                };
                script.onerror = function () {
                    ours.splice(ours.indexOf(script), 1);
                    releaseDefine();
                    reject(new Error('Could not load ' + id));
                };
                (document.head || document.documentElement).appendChild(script);
            });
        }

        function load(id) {
            if (externals && Object.prototype.hasOwnProperty.call(externals, id)) {
                return Promise.resolve(externals[id]);
            }
            if (id.indexOf(PREFIX) !== 0) {
                return Promise.reject(new Error('Unsupported module id ' + id));
            }
            if (!modules[id]) {
                modules[id] = fetchScript(id).then(function (entry) {
                    return Promise.all(entry.deps.map(function (dep) {
                        return load(resolve(dep, id));
                    })).then(function (exports) {
                        return typeof entry.factory === 'function' ? entry.factory.apply(null, exports) : entry.factory;
                    });
                });
            }

            return modules[id];
        }

        return {
            require: function (ids) {
                return Promise.all(ids.map(load));
            }
        };
    }

    root.VaimoGasV2Amd = {
        /**
         * @param {string} base URL of the module's web directory, with a trailing slash
         * @param {Object<string, *>} [externals] Module id => value, for ids outside this module
         */
        create: function (base, externals) {
            if (isRequireJs()) {
                return {
                    require: function (ids) {
                        return new Promise(function (resolvePromise, reject) {
                            root.require(ids, function () {
                                resolvePromise(Array.prototype.slice.call(arguments));
                            }, reject);
                        });
                    }
                };
            }

            return create(base, externals);
        },
        resolve: resolve
    };
}(typeof self !== 'undefined' ? self : this));
