/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * A fake browser for the compat loader: a vm context whose document "loads" a script by running the real file from
 * view/frontend/web with document.currentScript set, as a browser does, then calls onload.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WEB = path.join(__dirname, '..', '..', '..', 'view', 'frontend', 'web');
const BASE = 'https://shop.test/static/Vaimo_GoogleAddressSearchV2/';

function createContext(extra = {}) {
    const loaded = [];
    const context = vm.createContext({console, setTimeout, clearTimeout, Promise, Object, Array, JSON, Date, ...extra});

    context.self = context;
    context.window = context;
    context.document = {
        currentScript: null,
        createElement: () => ({}),
        head: {
            appendChild(script) {
                setImmediate(() => {
                    const file = path.join(WEB, script.src.slice(BASE.length));

                    if (!fs.existsSync(file)) {
                        script.onerror();

                        return;
                    }
                    loaded.push(script.src.slice(BASE.length));
                    context.document.currentScript = script;
                    try {
                        vm.runInContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
                    } finally {
                        context.document.currentScript = null;
                    }
                    script.onload();
                });
            }
        }
    };

    return {context, loaded, run: (code) => vm.runInContext(code, context), loadFile: (relative) => vm.runInContext(fs.readFileSync(path.join(WEB, relative), 'utf8'), context)};
}

module.exports = {createContext, BASE, WEB};
