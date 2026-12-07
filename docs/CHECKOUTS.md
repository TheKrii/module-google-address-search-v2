# Checkouts without RequireJS: Vaimo Checkout and Hyvä Checkout

The module's JavaScript is AMD (RequireJS). The standalone Vaimo Checkout (`/vcheckout`, Vaimo_Checkout) and the
Hyvä Checkout have Alpine and Magewire but **no RequireJS**. This part of the module runs the unmodified AMD files
there. It is additive: no existing file of the module is changed; it only adds files and form codes.

| Checkout | Layout handle | Layout file | Form codes | Verified |
|---|---|---|---|---|
| Vaimo Checkout | `vaimo_checkout_index_index` | `view/frontend/layout/vaimo_checkout_index_index.xml` | `vaimo_checkout_shipping`, `vaimo_checkout_billing` | Yes: unit tests and Playwright E2E against the Vaimo Checkout in a Warden sandbox (Google faked) |
| Hyvä Checkout | `hyva_checkout_index_index` | `view/frontend/layout/hyva_checkout_index_index.xml` | `hyva_checkout_shipping`, `hyva_checkout_billing` | **Partly.** Handle, field names and ids are read from `hyva-themes/magento2-hyva-checkout` 1.1.27 (templates and PHP); the driver is unit tested against a fake. **Not run in a browser against a Hyvä store.** |

## Enable

1. Install and enable the module as usual (see the README), and add the browser key (Stores > Configuration > Vaimo
   Frontend > Google Address Search V2; Google Cloud setup is in the README).
2. Select the checkout's form codes under *General Settings > Enabled On Forms*. New installs get them by default
   (`etc/config.xml`); a store that saved its own list has to tick them once.

With the module disabled, without a key, or without these forms enabled, the block prints nothing: no script, no
stylesheet, no request.

## How it works

```
layout xml of the checkout (targets + field selectors, driver id)
        │ block with templates/init-bound.phtml
        ▼
<div hidden x-data="vaimoGasV2" data-vaimo-gas-v2="{config}">  +  js/compat/alpine-glue.js   (page load: ~1 KB)
        │ first focusin on a target field
        ▼
css/plain.css  →  js/compat/amd-loader.js  →  driver + js/bootstrap.js (AMD files, as shipped)
        │                                          │ attaches to the focused field, as on Luma
        ▼                                          ▼
Google Places (New) REST: only after min. characters are typed
```

- **Lazy.** At page load only the glue script and one hidden element exist. The stylesheet, the AMD loader and the
  module's AMD files load on the first focus of a target field; Google is called only once enough characters are typed.
- **Alpine, CSP build.** `alpine-glue.js` registers one Alpine component (`vaimoGasV2`) with methods only, no
  expressions. The configuration is a data attribute, so nothing inline runs and no nonce is needed.
- **CSP.** Scripts and the stylesheet are same-origin files. The REST calls need `connect-src https://places.googleapis.com`
  (`etc/csp_whitelist.xml`). `suggestion-list.js` positions the dropdown through the CSSOM (`element.style.top = ...`),
  which a strict `style-src` allows; the dropdown's look is the additive stylesheet `css/plain.css`.
- **Frames.** The glue does nothing in a framed page (the Studio canvas of the Vaimo Checkout is a frame); block
  argument `skip_in_frame` = `false` turns that off.

### The AMD loader (`js/compat/amd-loader.js`)

A plain script, no dependencies. `VaimoGasV2Amd.create(base, externals).require(ids)` returns a promise of the modules.

- `Vaimo_GoogleAddressSearchV2/js/x/y` resolves to `base + 'js/x/y.js'`; `./` and `../` ids resolve against the module
  that asks. Each file is loaded once, as a classic script.
- `define(deps, factory)` calls are collected per script (`document.currentScript`); when the script has loaded, its
  dependencies are loaded the same way and the factory runs with them.
- `define` exists on `window` only while one of the loader's scripts is loading, and `define.amd` is truthy only while
  one of them is the executing script. A UMD library that runs in the meantime sees no AMD and registers as usual.
- `externals` supplies ids the page cannot: `bootstrap.js` depends on `adapter/ui-form.js`, which asks for Luma's `ko` and
  `uiRegistry`; the glue passes `{}` for both (`ui-form.js` only uses them from methods that no target here reaches).
- Where a real RequireJS is on the page, `create()` hands the work to it and shims nothing.

### Form drivers (`js/compat/form-driver.js`, `js/compat/driver/*.js`)

The existing adapters write one field at a time and dispatch events per field. A form bound to a framework wants one
update. `bootstrap.js` creates adapters through `adapter/dom-form.create`, so `form-driver.js` wraps that function: for
a target whose form code has a driver, the driver gets the dom-form adapter and returns the adapter the form filler
uses; every other form code keeps the unchanged adapter. Targets use the dom-form adapter with the `fields` override
map of the layout xml to name the checkout's own inputs.

`form-driver.js` also guards the suggestion list: it opens only while its input has focus. Without that, an answer that
arrives after the shopper tabbed away opens the list under the next control (`search-controller.js` does not drop the
request when the field is left); the controller shows the closed list again when the field gets focus back.

`batched(adapter, apply, options)` is the shared helper: the filler's writes are queued (it already orders country
first, region last), reads answer from the queue, and `apply(writes, adapter)` runs once, in a microtask.

- **Vaimo Checkout** (`driver/vaimo-checkout.js`): the address forms are the Alpine component `vcAddressForm`, which owns
  the values and saves through Magewire. The driver sets the country first (`applyCountry`, the region list follows
  synchronously), writes street, city, postcode and region to the component's values and inputs, validates them, and
  commits once. A country the form does not offer writes nothing.
- **Hyvä Checkout** (`driver/hyva-checkout.js`): the fields are Magewire models (`wire:model.defer`; `country_id` with
  `wire:select` sends at once and re-renders the form). The search field is written immediately; a changed country is
  written with its events, the driver waits until Magewire's `wire:loading` has re-enabled the select (at most 4 s), then
  writes the rest with `input` and `change` events.

## Field selectors per checkout

| | Vaimo Checkout | Hyvä Checkout |
|---|---|---|
| Search field | `#vc-shipping-address-street-0`, `#vc-billing-address-street-0` | `form#shipping input[name="street[0]"]`, `form#billing input[name="street[0]"]` |
| Street lines | `[data-vc-input="street"][data-vc-line="0"\|"1"]` | `input[name="street[0]"]`, `input[name="street[1]"]` |
| City, postcode | `[data-vc-input="city"]`, `[data-vc-input="postcode"]` | `[name="city"]`, `[name="postcode"]` |
| Country | `[data-vc-input="country_id"]` | `[name="country_id"]` |
| Region | `[data-vc-input="region_id"]` (list), `[data-vc-input="region"]` (text) | `[name="region"]` (text, or a select once the country has a region list) |

Hyvä: from `Model/Form/EntityFormModifier/WithBaseAttributesModifier` (the form id is the namespace `shipping` or
`billing`; names and ids come from the field id; the first street line is `street[0]`), `MagewireAddressModifier`
(`wire:model.defer`, `wire:loading.attr="disabled"`) and `WithRegionModifier` (one `region` field, options when the country
has regions). A customised Hyvä theme that changes the form markup needs its own selectors: copy the layout file's block
into the theme and change the `selector` and `fields` items.

## Adding another checkout

1. Register form codes in `etc/di.xml` (`Model\Config\Source\Forms`), as for any form.
2. Add a layout xml for the checkout's page handle with one block, `Vaimo_GoogleAddressSearchV2::init-bound.phtml`,
   arguments `view_model`, `targets` (selector, `adapter` = `dom-form`, `form`, `fields`) and `drivers`. Print it before the
   framework starts Alpine, or Alpine will not find the component (in the Vaimo Checkout: `before="magewire"`).
3. If one update per pick is needed, add a driver module that calls `formDriver.register(formCodes, driver)` and list its id
   in `drivers`.

## Known limits

- No cookie-consent gate: the module does not check Cookie Restriction Mode. Nothing is called from Google until the
  shopper types in the field, but a store that must wait for consent has to leave the form codes disabled until then.
- A pick overwrites the fields of the mapping, including ones the shopper edited while the place was being fetched (the
  module's own behaviour on every form).
- The default field mapping is South African (suburb on street line 2). In a checkout where line 2 belongs to the
  shopper, remove the `street.1` row or restrict it to a form code in the admin field mapping.

## Tests

```bash
node --test Test/js/*.test.js
```

`amd-loader.test.js` loads the real AMD files through the loader into a fake browser; `checkout-drivers.test.js` runs the
real adapter, filler and mapper with the two drivers; `alpine-glue.test.js` covers laziness and the frame guard. The
Vaimo Checkout's Playwright E2E (Google faked with `route.fulfill`) is in the Vaimo_Checkout package,
`src/Test/E2E/tests-address-search`.
