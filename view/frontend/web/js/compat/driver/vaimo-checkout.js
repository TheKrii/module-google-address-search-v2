/**
 * Copyright © Vaimo Group. All rights reserved.
 *
 * Driver for the Vaimo Checkout (standalone checkout at /vcheckout). Its address forms are an Alpine component
 * (vcAddressForm) that owns the values and saves them through Magewire. A picked place is written to that
 * component the way a shopper's changes would be: values and inputs together, the country first (the region list
 * follows it), then one save. Writing the inputs and dispatching events field by field would save once per field.
 *
 * Form codes: vaimo_checkout_shipping, vaimo_checkout_billing.
 */
define([
    'Vaimo_GoogleAddressSearchV2/js/core/address-mapper',
    'Vaimo_GoogleAddressSearchV2/js/compat/form-driver'
], function (addressMapper, formDriver) {
    'use strict';

    var STREET = /^street\.(\d+)$/;

    /** The Alpine data of the address form the input sits in. */
    function componentOf(input) {
        var root = input.closest('[x-data="vcAddressForm"]');

        if (!root) {
            return null;
        }

        return (window.Alpine && window.Alpine.$data ? window.Alpine.$data(root) : null) ||
            (root._x_dataStack && root._x_dataStack[0]) || null;
    }

    function countryKnown(adapter, value) {
        var select = adapter.resolve('country_id');

        return !!select && Array.prototype.some.call(select.options, function (option) {
            return option.value === value;
        });
    }

    function writeRegion(form, write) {
        var options,
            match;

        if (form.regionIsSelect) {
            options = form.regionOptions.map(function (option) {
                return {value: option.id, label: option.name};
            });
            match = write.value === '' ? null : addressMapper.matchOption(options, write.value, write.alt);
            form.values.region_id = match ? match.value : '';
            form.values.region = '';
            form.$nextTick(function () {
                form.syncRegionSelect();
            });
        } else {
            form.values.region = write.value;
            form.values.region_id = '';
            form.writeDom('region');
        }
    }

    function writeStreet(form, line, value) {
        var field = form.field('street'),
            lines = Array.apply(null, {length: field ? field.lines : 1}).map(function (unused, index) {
                return (Array.isArray(form.values.street) && form.values.street[index]) || '';
            });

        lines[line] = value;
        form.values.street = lines;
        form.writeDom('street');
    }

    function apply(input, writes, adapter) {
        var form = componentOf(input),
            country = writes.filter(function (write) {
                return write.target === 'country_id';
            })[0];

        if (!form) {
            // Not the checkout's component (markup changed): the plain write, field by field
            writes.forEach(function (write) {
                return write.target === 'region' ? adapter.setRegion(write.value, write.alt) : adapter.setValue(write.target, write.value, write.alt);
            });

            return;
        }

        if (country && form.values.country_id !== country.value) {
            adapter.resolve('country_id').value = country.value;
            form.applyCountry(country.value);
        }

        writes.forEach(function (write) {
            var name = write.target,
                street = STREET.exec(name);

            if (name === 'country_id') {
                return;
            }
            if (name === 'region') {
                writeRegion(form, write);
            } else if (street) {
                writeStreet(form, Number(street[1]), write.value);
                name = 'street';
            } else if (form.field(name)) {
                form.values[name] = write.value;
                form.writeDom(name);
            } else {
                return;
            }
            form.touched[name] = true;
            form.validate(name);
        });

        clearTimeout(form.pendingTimer);
        form.pendingTimer = null;
        form.commit('postcode');
    }

    formDriver.register(['vaimo_checkout_shipping', 'vaimo_checkout_billing'], function (adapter, input) {
        return formDriver.batched(adapter, function (writes, base) {
            apply(input, writes, base);
        }, {
            accepts: function (target, value) {
                return target !== 'country_id' || countryKnown(adapter, value);
            }
        });
    });
});
