const Joi = require('joi');
const { ADMIN_PRODUCT_PAGE_SIZES } = require('../../constants/productListConstants');
const { MAX_VIDEOS_PER_SIZE } = require('../../constants/productVideoConstants');
const { CUSTOM_FIELD_KEY_PATTERN, MAX_CUSTOM_FIELDS_PER_ENTITY, CUSTOM_FIELD_TEXT_MAX_LENGTH } = require('../../constants/fieldConfigConstants');

// Ids are common.encodeId-encoded (see productController.js's
// decodeProductPayloadIds/formatProductForResponse), never raw hex
// ObjectIds - so this is a loose opaque-string check, not a hex/length one.
const objectId = () => Joi.string().trim().min(1).messages({
    'string.min': '{{#label}} must be a valid id.',
});

// --- description entry (matches descriptionEntrySchema in Product.js) -------
// key and value are both required whenever an entry is present - there's no
// scenario where one is filled without the other, so this is enforced as a
// plain pairing rather than a conditional XOR rule.
const descriptionEntrySchema = Joi.object({
    key: Joi.string().trim().min(1).required().label('Key'),
    value: Joi.string().trim().min(1).required().label('Value')
});

const descriptionArraySchema = Joi.array()
    .items(descriptionEntrySchema)
    .unique((a, b) => a.key.trim().toLowerCase() === b.key.trim().toLowerCase())
    .messages({ 'array.unique': 'Description keys must be unique.' })
    .label('Description');
// Description itself stays fully optional (no .required()/.min(1) here) -
// a product/variant/size can have zero description entries.

// --- Custom field values (the vendor's own extra fields - VendorFieldConfig) --
// Only the shape is checked here; productService checks each value against the
// vendor's field definitions (type, options, required) and drops unknown keys.
const customFieldValuesSchema = Joi.array()
    .items(Joi.object({
        key: Joi.string().trim().pattern(CUSTOM_FIELD_KEY_PATTERN).required().label('Custom field key'),
        value: Joi.alternatives(
            Joi.string().trim().allow('').max(CUSTOM_FIELD_TEXT_MAX_LENGTH),
            Joi.number()
        ).allow(null).label('Custom field value')
    }))
    .max(MAX_CUSTOM_FIELDS_PER_ENTITY)
    .unique('key')
    .messages({ 'array.unique': 'A custom field is sent more than once.' })
    .label('Custom fields');

// --- Bulk pricing (matches bulkPricingSchema in Product.js) -----------------
const bulkPricingItemSchema = Joi.object({
    minimumQuantity: Joi.number().min(1).required().label('Minimum quantity'),
    maximumQuantity: Joi.number().min(1).required()
        .greater(Joi.ref('minimumQuantity'))
        .label('Maximum quantity')
        .messages({ 'number.greater': '{{#label}} must be greater than minimum quantity.' }),
    price: Joi.number().min(0).required().label('Price'),
    // Optional - empty means the local tier price, converted.
    internationalPrice: Joi.number().min(0).allow(null).label('International price')
});

// --- Measurement value (matches measurementValueSchema in Product.js) -------
const measurementValueSchema = Joi.object({
    measurementId: objectId().required().label('Measurement'),
    unit: objectId().required().label('Unit'),
    value: Joi.number().required().label('Value')
});

// --- Weight (matches weightSchema in Product.js) ------------------------------
const weightSchema = Joi.object({
    value: Joi.number().min(0).required().label('Weight value'),
    unit: objectId().required().label('Weight unit')
});

// --- Policy (matches policySchema in Product.js - warranty/return/exchange) --
const policySchema = Joi.object({
    isAvailable: Joi.boolean().default(false),
    duration: Joi.number().min(0).when('isAvailable', {
        is: true,
        then: Joi.required(),
        otherwise: Joi.optional().allow(null)
    }).label('Duration'),
    durationType: Joi.string().valid('DAYS', 'MONTHS', 'YEARS').when('isAvailable', {
        is: true,
        then: Joi.required(),
        otherwise: Joi.optional().allow(null)
    }).label('Duration type')
});

// --- Shipping (matches shippingSchema in Product.js) --------------------------
const shippingSchema = Joi.object({
    type: Joi.string().valid('CUSTOM', 'COMPANY_SETTINGS').required().label('Shipping type'),
    value: Joi.number().when('type', {
        is: 'CUSTOM',
        then: Joi.required(),
        otherwise: Joi.forbidden()
    }).label('Shipping value')
});

// --- Size (matches sizeSchema in Product.js) ----------------------------------
// cancelledPrice remains optional (point 7); when present, price must be
// strictly less than it (point 1) - enforced via the object-level .custom()
// below since it's a cross-field rule Joi.number() alone can't express
// cleanly against a sibling that may be null/absent.
const sizeSchema = Joi.object({
    isDefaultSize: Joi.boolean().default(false),
    sizeType: Joi.string().valid('MEASURABLE', 'LABEL').required().label('Size type'),
    sizeName: Joi.string().trim().min(1).required().label('Size name'),
    // Product videos of this size, in gallery order: ids returned by
    // /products/upload-product-video. Left out on update = keep the size's
    // current videos; [] = remove them all. The per-product count limit,
    // ownership and the feature switch are checked in productVideoService.
    videos: Joi.array().items(objectId().label('Video ID')).max(MAX_VIDEOS_PER_SIZE).unique()
        .messages({
            'array.unique': 'The same video is listed more than once in this size.',
            'array.max': `A size can list at most ${MAX_VIDEOS_PER_SIZE} videos.`,
            'array.base': 'Videos must be a list of video ids.'
        })
        .label('Videos'),
    sizeAdditionalDisclaimer: Joi.string().trim().allow('', null).label('Size additional disclaimer'),
    sizeAdditionalDescription: descriptionArraySchema.label('Size additional description'),
    sizeAdditionalBulkPricing: Joi.array().items(bulkPricingItemSchema).label('Size additional bulk pricing'),
    warranty: policySchema.label('Warranty'),
    return: policySchema.label('Return'),
    exchange: policySchema.label('Exchange'),
    shipping: shippingSchema.allow(null).label('Shipping'),
    isDescriptionSameFromVariantsDetails: Joi.boolean().default(true),
    isDisclaimerSameFromVariantsDetails: Joi.boolean().default(true),
    isBulkPricingSameFromVariantsDetails: Joi.boolean().default(true),
    precedence: Joi.number().min(1).label('Precedence'),
    excludeCountries: Joi.array().items(objectId()).label('Exclude countries'),
    excludeStates: Joi.array().items(objectId()).label('Exclude states'),
    excludeCities: Joi.array().items(objectId()).label('Exclude cities'),
    excludeZipCodes: Joi.array().items(Joi.string().trim()).label('Exclude zip codes'),
    brandId: objectId().allow(null).label('Brand'),
    sizeId: objectId().required().label('Size master reference'),
    values: Joi.array().items(measurementValueSchema)
        .unique((a, b) => a.measurementId === b.measurementId)
        .messages({ 'array.unique': 'Duplicate measurement in values.' })
        .label('Values')
        .when('sizeType', {
            is: 'MEASURABLE',
            then: Joi.array().min(1).required(),
            otherwise: Joi.forbidden()
        }),
    labelValue: Joi.string().trim().label('Label value').when('sizeType', {
        is: 'LABEL',
        then: Joi.required(),
        otherwise: Joi.forbidden()
    }),
    price: Joi.number().min(0).required().label('Price'),
    cancelledPrice: Joi.number().min(0).allow(null).label('Cancelled price'),
    // Both optional (CompanyMaster.internationalCurrency). An international
    // cancelled price only makes sense next to an international price - the
    // two are shown together, struck through over the actual price.
    internationalPrice: Joi.number().min(0).allow(null).label('International price'),
    internationalCancelledPrice: Joi.number().min(0).allow(null).label('International cancelled price'),
    // Whole units only: the cart/order flow only ever adds or removes whole
    // quantities (quantity is .integer() there), so a fractional stock such as
    // 1.5 would leave a half unit nobody can buy.
    stock: Joi.number().integer().min(0).default(0).label('Stock'),
    weight: weightSchema.allow(null).label('Weight'),
    sku: Joi.string().trim().min(1).required().label('SKU'),
    barcode: Joi.string().trim().allow('', null).label('Barcode'),
    sizeCode: Joi.string().trim().label('Size code')
})
    .custom((size, helpers) => {
        if (size.cancelledPrice !== null && size.cancelledPrice !== undefined && size.price >= size.cancelledPrice) {
            return helpers.error('size.priceNotLessThanCancelledPrice');
        }
        const hasInternationalPrice = size.internationalPrice !== null && size.internationalPrice !== undefined;
        const hasInternationalCancelledPrice = size.internationalCancelledPrice !== null && size.internationalCancelledPrice !== undefined;
        if (hasInternationalCancelledPrice && !hasInternationalPrice) {
            return helpers.error('size.internationalCancelledPriceWithoutPrice');
        }
        if (hasInternationalCancelledPrice && size.internationalPrice >= size.internationalCancelledPrice) {
            return helpers.error('size.internationalPriceNotLessThanCancelledPrice');
        }
        return size;
    })
    .messages({
        'size.priceNotLessThanCancelledPrice': 'Price must be less than cancelled price.',
        'size.internationalCancelledPriceWithoutPrice': 'Enter the international price before the international cancelled price.',
        'size.internationalPriceNotLessThanCancelledPrice': 'International price must be less than international cancelled price.'
    });

// Cross-item rules within one variant's sizes array: at most one default
// size, and no two sizes may resolve to the exact same sizeId + value.
const validateSizesArray = (sizesArray, helpers) => {
    const seenKeys = new Set();
    let defaultCount = 0;

    for (const size of sizesArray) {
        let key;
        if (size.sizeType === 'LABEL') {
            key = `${size.sizeId}::LABEL::${(size.labelValue || '').trim().toLowerCase()}`;
        } else {
            const sortedValues = [...(size.values || [])]
                .map(v => `${v.measurementId}:${v.unit}:${v.value}`)
                .sort()
                .join('|');
            key = `${size.sizeId}::MEASURABLE::${sortedValues}`;
        }

        if (seenKeys.has(key)) {
            return helpers.error('sizes.duplicate');
        }
        seenKeys.add(key);

        if (size.isDefaultSize) {
            defaultCount++;
        }
    }

    if (defaultCount > 1) {
        return helpers.error('sizes.multipleDefaults');
    }

    return sizesArray;
};

// --- Variant (matches variantSchema in Product.js) ----------------------------
// color stays optional (not every product line needs color-based variants);
// when present, it's checked against the product's own `colors` array by
// the whole-schema validateProductLevelRules custom below (point 2).
const variantSchema = Joi.object({
    isDefaultVariant: Joi.boolean().default(false),
    color: Joi.string().trim().allow(null).label('Color'),
    displayName: Joi.string().trim().allow(null).label('Display name'),
    sizes: Joi.array().items(sizeSchema).min(1).required().custom(validateSizesArray)
        .messages({
            'sizes.duplicate': 'Duplicate size detected within this variant - the same size and value combination was added more than once.',
            'sizes.multipleDefaults': 'Only one size can be marked as the default size within a variant.'
        })
        .label('Sizes'),
    variantAdditionalDisclaimer: Joi.string().trim().allow('', null).label('Variant additional disclaimer'),
    variantAdditionalDescription: descriptionArraySchema.label('Variant additional description'),
    variantAdditionalBulkPricing: Joi.array().items(bulkPricingItemSchema).label('Variant additional bulk pricing'),
    isDescriptionSameFromProductBasicDetails: Joi.boolean().default(true),
    isDisclaimerSameFromProductBasicDetails: Joi.boolean().default(true),
    isBulkPricingSameFromProductBasicDetails: Joi.boolean().default(true),
    variantCode: Joi.string().trim().label('Variant code')
});

const validateVariantsArray = (variantsArray, helpers) => {
    const seenColors = new Set();
    let defaultCount = 0;

    for (const variant of variantsArray) {
        if (variant.color) {
            const normalizedColor = variant.color.trim().toLowerCase();
            if (seenColors.has(normalizedColor)) {
                return helpers.error('variants.duplicateColor', { color: variant.color });
            }
            seenColors.add(normalizedColor);
        }
        if (variant.isDefaultVariant) {
            defaultCount++;
        }
    }

    if (defaultCount > 1) {
        return helpers.error('variants.multipleDefaults');
    }

    return variantsArray;
};

// Whole-product-level rule (point 2): every variant.color that is set must
// be an EXACT match (case-sensitive - frontend supplies a dropdown built
// from product.colors, not free text) to one of the entries in the
// product's own `colors` array. Needs access to both sibling fields at
// once, which is why this lives as a top-level .custom() on
// createProductSchema rather than inside variantSchema/validateVariantsArray.
const validateColorsAgainstVariants = (product, helpers) => {
    const productColors = new Set(product.colors || []);

    for (const variant of (product.variants || [])) {
        if (variant.color && !productColors.has(variant.color)) {
            return helpers.error('product.invalidVariantColor', { color: variant.color });
        }
    }

    return product;
};

// --- Product (pass 2 + 3 + 4, plus cross-cutting validations) -----------------
// colors is now required with at least one entry (point 2) - the frontend
// gates variant creation on this being filled first, so Joi enforces the
// same rule server-side.
const createProductSchema = Joi.object({
    name: Joi.string().trim().min(1).required().label('Product name'),
    description: descriptionArraySchema,
    disclaimer: Joi.string().trim().allow('', null).label('Disclaimer'),
    colors: Joi.array().items(Joi.string().trim()).min(1).required().label('Colors'),
    mainCategory: objectId().allow(null).label('Main category'),
    subCategory: objectId().allow(null).label('Sub category'),
    searchKeywords: Joi.array().items(Joi.string().trim()).label('Search keywords'),
    recommendedProducts: Joi.array().items(objectId()).label('Recommended products'),
    taxIds: Joi.array().items(objectId()).label('Taxes'),
    precedence: Joi.number().min(1).label('Precedence'),
    productCode: Joi.string().trim().label('Product code'),
    customFieldValues: customFieldValuesSchema,
    bulkPricing: Joi.array().items(bulkPricingItemSchema).label('Bulk pricing'),
    variants: Joi.array().items(variantSchema).min(1).required().custom(validateVariantsArray)
        .messages({
            'variants.duplicateColor': 'Color "{{#color}}" is used in more than one variant - colors must be distinct across variants.',
            'variants.multipleDefaults': 'Only one variant can be marked as the default variant.'
        })
        .label('Variants')
})
    .with('subCategory', 'mainCategory') // can't send a sub category without also naming the main category it falls under
    .custom(validateColorsAgainstVariants)
    .messages({
        'product.invalidVariantColor': 'Variant color "{{#color}}" is not one of the product\'s selected colors.'
    });

const idParamSchema = Joi.object({
    id: objectId().required().label('Product ID')
});

// Query string of the paginated product lists (storefront + admin). `ids` is a
// comma-separated list of encoded product ids (recommended products lookup).
const productListQuerySchema = Joi.object({
    page: Joi.number().integer().min(1).max(100000).label('Page'),
    limit: Joi.number().integer().min(1).max(100).label('Limit'),
    sort: Joi.string().valid('featured', 'newest', 'price_asc', 'price_desc', 'name_asc').label('Sort'),
    q: Joi.string().trim().allow('').max(100).label('Search'),
    status: Joi.string().valid('A', 'I').label('Status'),
    ids: Joi.string().trim().allow('').max(5000).label('Product IDs')
});

// The admin list adds filters and stock/Z-A sorts on top of the storefront's.
// categoryId is an encoded id (decoded in the controller) and matches that
// category plus every sub category below it. minPrice/maxPrice match a product
// with at least one size priced inside the range. stockStatus works on the
// product's TOTAL stock (all sizes): out_of_stock = 0, low_stock = 1 up to the
// low stock threshold, in_stock = above it. minStock/maxStock are a range on
// that same total (min = max = exact), used INSTEAD of stockStatus, never with it.
const adminProductListQuerySchema = productListQuerySchema.keys({
    // Left out = the vendor's Company Settings default (adminProductsPerPage).
    limit: Joi.number().integer().valid(...ADMIN_PRODUCT_PAGE_SIZES)
        .messages({ 'any.only': `{{#label}} must be one of ${ADMIN_PRODUCT_PAGE_SIZES.join(', ')}.` })
        .label('Limit'),
    sort: Joi.string().valid('newest', 'price_asc', 'price_desc', 'name_asc', 'name_desc', 'stock_asc', 'stock_desc').label('Sort'),
    categoryId: Joi.string().trim().min(1).max(200).label('Category'),
    minPrice: Joi.number().min(0).max(1000000000).label('Minimum price'),
    maxPrice: Joi.number().min(0).max(1000000000)
        .when('minPrice', { is: Joi.exist(), then: Joi.number().min(Joi.ref('minPrice')) })
        .messages({ 'number.min': '{{#label}} must be greater than or equal to the minimum price' })
        .label('Maximum price'),
    stockStatus: Joi.string().valid('in_stock', 'low_stock', 'out_of_stock').label('Stock status'),
    minStock: Joi.number().integer().min(0).max(1000000000).label('Minimum stock'),
    maxStock: Joi.number().integer().min(0).max(1000000000)
        .when('minStock', { is: Joi.exist(), then: Joi.number().min(Joi.ref('minStock')) })
        .messages({ 'number.min': '{{#label}} must be greater than or equal to the minimum stock' })
        .label('Maximum stock')
}).without('stockStatus', ['minStock', 'maxStock'])
    .messages({ 'object.without': 'Use either a stock status or a stock range, not both.' });

// Products page > Download: the admin list's search/filters/sort (every page,
// so no page/limit), or `ids` = comma-separated encoded ids of ticked products
// (up to one page of 100, hence the longer max).
const productExportQuerySchema = adminProductListQuerySchema.keys({
    page: Joi.any().strip(),
    limit: Joi.any().strip(),
    ids: Joi.string().trim().allow('').max(10000).label('Product IDs')
});

const brandIdParamSchema = Joi.object({
    brandId: objectId().required().label('Brand ID')
});

const categoryIdParamSchema = Joi.object({
    categoryId: objectId().required().label('Category ID')
});

// --- Update (full replace, same shape/rules as create) -----------------------
// _id is added to size/variant items so incoming rows can be matched back
// to existing subdocuments - present + matching _id = update in place,
// no _id = new insert, existing-but-missing-from-the-array = removed.
// Everything else (required fields, cross-item rules, custom validators)
// is identical to createProductSchema - update uses the exact same rules.
const updateSizeSchema = sizeSchema.keys({
    _id: objectId().label('Size ID'),
    // Explicit "clear this image" signal - only meaningful on update, since
    // a brand-new size has no existing image to remove. Ignored by
    // productService whenever a replacement file is uploaded for the same
    // slot in the same request (the new file always wins).
    removeImage: Joi.boolean().default(false).label('Remove main image'),
    removeAdditionalImages: Joi.boolean().default(false).label('Remove additional images')
});

const updateVariantSchema = variantSchema.keys({
    _id: objectId().label('Variant ID'),
    sizes: Joi.array().items(updateSizeSchema).min(1).required().custom(validateSizesArray)
        .messages({
            'sizes.duplicate': 'Duplicate size detected within this variant - the same size and value combination was added more than once.',
            'sizes.multipleDefaults': 'Only one size can be marked as the default size within a variant.'
        })
        .label('Sizes')
});

const updateProductSchema = createProductSchema.keys({
    // null removes a saved precedence (the admin form sends it for an emptied box).
    precedence: Joi.number().min(1).allow(null).label('Precedence'),
    productId: objectId().required().label('Product ID'),
    variants: Joi.array().items(updateVariantSchema).min(1).required().custom(validateVariantsArray)
        .messages({
            'variants.duplicateColor': 'Color "{{#color}}" is used in more than one variant - colors must be distinct across variants.',
            'variants.multipleDefaults': 'Only one variant can be marked as the default variant.'
        })
        .label('Variants')
});

// --- Status toggle (active/inactive - one shared endpoint) --------------------
const toggleProductStatusSchema = Joi.object({
    productId: objectId().required().label('Product ID'),
    status: Joi.string().valid('A', 'I').required().label('Status')
});

// --- Delete (soft delete) -----------------------------------------------------
const deleteProductSchema = Joi.object({
    productId: objectId().required().label('Product ID')
});

// --- Clone (single) ------------------------------------------------------------
const cloneProductSchema = Joi.object({
    productId: objectId().required().label('Product ID')
});

// --- Clone (bulk) ----------------------------------------------------------------
// Capped at 50 per request - a generous batch size for a manual multi-select
// action on the frontend, while still bounding how much work one request can
// trigger (each clone is its own DB round trip, not a single bulk insert).
const bulkCloneProductSchema = Joi.object({
    productIds: Joi.array().items(objectId()).min(1).max(50).unique().required().label('Product IDs')
});

// --- Bulk status / delete (multi-select checkbox actions) --------------------
const bulkProductStatusSchema = Joi.object({
    productIds: Joi.array().items(objectId()).min(1).max(50).unique().required().label('Product IDs'),
    status: Joi.string().valid('A', 'I').required().label('Status')
});

const bulkDeleteProductSchema = Joi.object({
    productIds: Joi.array().items(objectId()).min(1).max(50).unique().required().label('Product IDs')
});

module.exports = {
    createProductSchema,
    updateProductSchema,
    toggleProductStatusSchema,
    deleteProductSchema,
    cloneProductSchema,
    bulkCloneProductSchema,
    bulkProductStatusSchema,
    bulkDeleteProductSchema,
    idParamSchema,
    productListQuerySchema,
    adminProductListQuerySchema,
    productExportQuerySchema,
    brandIdParamSchema,
    categoryIdParamSchema
};