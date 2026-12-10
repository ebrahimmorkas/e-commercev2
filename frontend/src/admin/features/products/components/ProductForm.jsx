import { useEffect, useMemo, useState } from 'react';
import Stepper from '../../../../components/common/Stepper';
import Button from '../../../../components/common/Buttons';
import Card from '../../../../components/common/Card';
import { useToast } from '../../../../components/common/Toast';
import ProductBasicsStep from './ProductBasicsStep';
import VariantsStep from './VariantsStep';
import ReviewStep from './ReviewStep';
import { emptyProduct, buildSubmitPayload } from '../utils/productDraft';
import theme from '../theme/theme';
import { useProductOptionsSearch } from '../hooks/useProductOptionsSearch';
import { useProductVideoUploads } from '../hooks/useProductVideoUploads';
import { useFieldConfig } from '../../fieldConfig/hooks/useFieldConfig';
import { FIELD_CONFIG_ENTITIES } from '../../fieldConfig/constants';
import { findMissingRequiredCustomField } from '../../fieldConfig/utils/fieldConfigView';

const STEPS = [
  { key: 'basics', label: 'Basic Details' },
  { key: 'variants', label: 'Variants & Sizes' },
  { key: 'review', label: 'Review & Submit' },
];

// Every validator below returns either null (no problem) or a structured
// error - { field, message, variantIndex?, sizeIndex? } - instead of a bare
// string, so the caller can both toast the message AND drive the UI to the
// exact field (open its accordion, scroll to it, mark it red) rather than
// leaving the user to hunt for what's wrong.
const validateBasics = (draft, fieldConfig) => {
  if (!draft.name.trim()) return { field: 'name', message: 'Product name is required.' };
  if (draft.colors.length === 0) return { field: 'colors', message: 'Add at least one color.' };
  const missingCustomField = findMissingRequiredCustomField(fieldConfig, draft.customFieldValues);
  if (missingCustomField) return { field: `customField:${missingCustomField.key}`, message: `${missingCustomField.label} is required.` };
  return null;
};

const validateVariants = (draft) => {
  if (draft.variants.length === 0) return { field: 'variants', message: 'Add at least one variant.' };
  for (let variantIndex = 0; variantIndex < draft.variants.length; variantIndex++) {
    const variant = draft.variants[variantIndex];
    if (variant.sizes.length === 0) {
      return {
        field: 'variantSizes',
        variantIndex,
        message: `Variant "${variant.color || variant.displayName || ''}" needs at least one size.`,
      };
    }
    for (let sizeIndex = 0; sizeIndex < variant.sizes.length; sizeIndex++) {
      const size = variant.sizes[sizeIndex];
      const base = { variantIndex, sizeIndex };
      if (!size.sizeId) return { ...base, field: 'sizeId', message: 'Every size must reference a Size Master entry.' };
      if (!size.sizeName.trim()) return { ...base, field: 'sizeName', message: 'Every size needs a display name.' };
      if (size.sizeType === 'LABEL' && !size.labelValue) return { ...base, field: 'labelValue', message: `Size "${size.sizeName}" needs a label value.` };
      if (size.sizeType === 'MEASURABLE' && size.values.length === 0) return { ...base, field: 'values', message: `Size "${size.sizeName}" needs at least one measurement value.` };
      // A measurement row can exist with only its unit (or only its value) filled in; left alone that would be
      // sent as a value of 0 / an empty unit id. Every row that exists must be complete.
      if (size.sizeType === 'MEASURABLE' && size.values.some((v) => v.value === '' || v.value == null || Number.isNaN(Number(v.value)) || !v.unit)) {
        return { ...base, field: 'values', message: `Size "${size.sizeName}": every measurement needs both a value and a unit.` };
      }
      if (size.price === '' || Number.isNaN(Number(size.price)) || Number(size.price) < 0) return { ...base, field: 'price', message: `Size "${size.sizeName}" needs a valid price.` };
      // Weight is optional, but half of it isn't: buildSubmitPayload drops a weight that lacks a value OR a unit,
      // so it would vanish without a word.
      const hasWeightValue = !!(size.weight && size.weight.value !== '' && size.weight.value != null);
      const hasWeightUnit = !!(size.weight && size.weight.unit);
      if (hasWeightValue !== hasWeightUnit) return { ...base, field: 'weight', message: `Size "${size.sizeName}": enter both a weight value and a unit, or leave both empty.` };
      // Whole units only - mirrors the backend (stock is Joi.number().integer()): cart quantities are
      // always whole, so a fractional stock would leave a part-unit nobody can buy.
      const stock = size.stock === '' ? 0 : Number(size.stock);
      if (!Number.isInteger(stock) || stock < 0) return { ...base, field: 'stock', message: `Size "${size.sizeName}" stock must be a whole number, 0 or more.` };
      // Cancelled price is the "was" price, so it has to be above the selling price (backend rule too).
      if (size.cancelledPrice !== '' && size.cancelledPrice != null && !(Number(size.cancelledPrice) > Number(size.price))) return { ...base, field: 'cancelledPrice', message: `Size "${size.sizeName}" cancelled price must be greater than its price.` };
      // International prices are optional; the same two rules apply between them (backend rules too).
      const hasInternationalPrice = size.internationalPrice !== '' && size.internationalPrice != null;
      const hasInternationalCancelledPrice = size.internationalCancelledPrice !== '' && size.internationalCancelledPrice != null;
      if (hasInternationalPrice && (Number.isNaN(Number(size.internationalPrice)) || Number(size.internationalPrice) < 0)) return { ...base, field: 'internationalPrice', message: `Size "${size.sizeName}" needs a valid international price.` };
      if (hasInternationalCancelledPrice && !hasInternationalPrice) return { ...base, field: 'internationalCancelledPrice', message: `Size "${size.sizeName}": enter the international price before the international cancelled price.` };
      if (hasInternationalCancelledPrice && !(Number(size.internationalCancelledPrice) > Number(size.internationalPrice))) return { ...base, field: 'internationalCancelledPrice', message: `Size "${size.sizeName}" international cancelled price must be greater than its international price.` };
      if (!size.sku.trim()) return { ...base, field: 'sku', message: `Size "${size.sizeName}" needs a SKU.` };
    }
  }
  return null;
};

// The backend's Joi errors carry a dotted path ("name", "variants.0.sizes.1.price"). Turn the first one into
// the same structured error the client validators produce so the form can jump to and mark that field.
const serverErrorToFieldError = (errors) => {
  const first = Array.isArray(errors) ? errors.find((e) => e?.field) : null;
  if (!first) return null;
  const parts = String(first.field).split('.');
  if (parts[0] === 'variants' && parts.length >= 2 && /^\d+$/.test(parts[1])) {
    const variantIndex = Number(parts[1]);
    if (parts[2] === 'sizes' && /^\d+$/.test(parts[3] || '')) {
      return { field: parts[4] || 'sizeName', variantIndex, sizeIndex: Number(parts[3]), message: first.message, step: 1 };
    }
    return { field: 'variantSizes', variantIndex, message: first.message, step: 1 };
  }
  if (parts[0] === 'variants') return { field: 'variants', message: first.message, step: 1 };
  if (parts[0] === 'customFieldValues' && parts[1]) return { field: `customField:${parts[1]}`, message: first.message, step: 0 };
  return { field: parts[0], message: first.message, step: 0 };
};

// Serializable fingerprint of a draft, used only to tell "the admin has typed something" from "untouched".
// Files can't be JSON-stringified (they'd all become {}), so they're reduced to name + size.
const draftSnapshot = (draft) => JSON.stringify(draft, (key, value) => (value instanceof File ? `file:${value.name}:${value.size}` : value));

/**
 * Multi-step product create/edit form. Holds the full draft tree in local
 * state and only calls onSubmit once the whole thing has passed the
 * client-side sanity checks above (final authority is still the backend's
 * Joi schema + business rules).
 */
const ProductForm = ({ mode = 'add', initialDraft, lookups, onSubmit, onCancel, onDirtyChange, submitting = false }) => {
  const [draft, setDraft] = useState(initialDraft || emptyProduct());
  const [initialSnapshot] = useState(() => draftSnapshot(initialDraft || emptyProduct()));

  // Tells the page whether there is anything to lose, so it can ask before Cancel / the back arrow throws it away.
  useEffect(() => {
    onDirtyChange?.(draftSnapshot(draft) !== initialSnapshot);
  }, [draft, initialSnapshot, onDirtyChange]);
  const [step, setStep] = useState(0);
  // `id` is bumped on every failed validation (even a repeat of the same
  // field) so the scroll-to-field effect below re-fires even when the error
  // itself is unchanged - e.g. the user clicks Submit twice in a row without
  // fixing anything.
  const [fieldError, setFieldError] = useState(null);
  const toast = useToast();

  // Product videos upload as soon as they're picked (see the hook).
  const videoControls = useProductVideoUploads({ draft, setDraft, toast });

  // Any edit clears the last error mark rather than leaving a red field
  // sitting there once the user has already fixed it - it's only ever
  // re-set by the next failed validation, on the next Next/Submit click.
  const handleDraftChange = (nextDraft) => {
    setDraft(nextDraft);
    if (fieldError) setFieldError(null);
  };

  // Drives the user to whatever field just failed validation instead of
  // leaving them to hunt for it after the toast: waits a tick for the step
  // switch / accordion auto-open (triggered by fieldError below in the child
  // steps) to render, then scrolls to and focuses the first marked field.
  useEffect(() => {
    if (!fieldError) return;
    const timer = setTimeout(() => {
      const el = document.querySelector('[aria-invalid="true"], [data-field-error="true"]');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus?.({ preventScroll: true });
    }, 100);
    return () => clearTimeout(timer);
  }, [fieldError]);

  const { companySettings, companyMaster } = lookups;
  // The vendor's hidden / renamed / extra fields (field config).
  const fieldConfig = useFieldConfig(FIELD_CONFIG_ENTITIES.PRODUCT);
  const isBulkPricingFeatureOn = companyMaster ? !!companyMaster.isBulkPricingFeatureOn : true;
  const isCategoryFeatureOn = companyMaster ? !!companyMaster.isCategoryFeatureOn : true;
  const isCategoryNestingAllowed = companyMaster ? !!companyMaster.isCategoryNestingAllowed : true;
  // A missing flag means auto-generated - same rule as the backend (productService isCodeAutoGenerated),
  // so the code inputs only appear when the vendor has explicitly switched auto-generation off.
  // A hidden code is always auto-generated (the backend forces it too).
  const isProductCodeAutoGenerated = fieldConfig.isHidden('productCode') || companySettings?.isProductCodeAutoGenerated !== false;
  const isVariantCodeAutoGenerated = fieldConfig.isHidden('variantCode') || companySettings?.isVariantCodeAutoGenerated !== false;
  const isSizeCodeAutoGenerated = fieldConfig.isHidden('sizeCode') || companySettings?.isSizeCodeAutoGenerated !== false;
  const codeLabels = {
    productCode: fieldConfig.labelOf('productCode', 'Product Code'),
    variantCode: fieldConfig.labelOf('variantCode', 'Variant Code'),
    sizeCode: fieldConfig.labelOf('sizeCode', 'Size Code'),
  };
  const maxVariants = companyMaster?.numberOfProductsVaiantsAllowed;
  // The backend refuses a size with Return / Exchange switched on when the store doesn't have the feature
  // (403 on submit), so the switches are disabled up front instead. Unknown (companyMaster not loaded) = allow.
  const policyFeatures = {
    returnOff: companyMaster ? !companyMaster.isReturnFeatureOn : false,
    exchangeOff: companyMaster ? !companyMaster.isExchangeFeatureOn : false,
  };
  // The backend rejects a main/additional image over the store's own limit (CompanyMaster.allowedProductImageMB)
  // and, when configured, one whose extension isn't in allowedProductImagesFormat - so the uploader must use the
  // same numbers instead of a hardcoded guess, or the admin only finds out on the final Create click.
  const imageLimits = {
    maxMB: typeof companyMaster?.allowedProductImageMB === 'number' ? companyMaster.allowedProductImageMB : null,
    formats: [].concat(companyMaster?.allowedProductImagesFormat || []).map((f) => String(f).toLowerCase().replace(/^\./, '')),
  };

  const colorOptions = useMemo(() => draft.colors.map((c) => ({ value: c, label: c })), [draft.colors]);

  // Searched on the server as the admin types (the catalogue can be far too
  // big for one dropdown). Only active products can be recommended - the
  // backend rejects I/D ones - and a product can't recommend itself.
  const { options: recommendedProductOptions, onSearchChange: onRecommendedSearchChange } = useProductOptionsSearch({
    selectedIds: draft.recommendedProducts,
    status: 'A',
    excludeId: draft._id,
  });

  const goNext = () => {
    const error = step === 0 ? validateBasics(draft, fieldConfig) : step === 1 ? validateVariants(draft) : null;
    if (error) {
      toast.error(error.message);
      setFieldError({ ...error, id: Date.now() });
      return;
    }
    setFieldError(null);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };
  const goBack = () => setStep((s) => Math.max(s - 1, 0));

  const handleSubmit = async () => {
    const basicsError = validateBasics(draft, fieldConfig);
    const variantsError = validateVariants(draft);
    const error = basicsError || variantsError;
    if (error) {
      toast.error(error.message);
      setFieldError({ ...error, id: Date.now() });
      setStep(basicsError ? 0 : 1);
      return;
    }
    if (videoControls.isUploading) {
      toast.error('Please wait until the videos have finished uploading.');
      return;
    }
    setFieldError(null);
    const { payload, mainImages, additionalImageUploads } = buildSubmitPayload(draft, { isProductCodeAutoGenerated });
    // Marked before the call: on success the page closes the form straight
    // away, and the uploaded videos must not be removed then.
    videoControls.markSaving();
    const isSaved = await onSubmit(payload, mainImages, additionalImageUploads, (errors) => {
      const serverError = serverErrorToFieldError(errors);
      if (!serverError) return;
      setStep(serverError.step);
      setFieldError({ ...serverError, id: Date.now() });
    });
    if (isSaved === false) videoControls.markSaveFailed();
    else videoControls.markSaved();
  };

  return (
    <div className="space-y-4 pb-4">
      <Card padding="none" className="overflow-visible">
        <div className="px-4 sm:px-6 pt-5 pb-4 border-b border-gray-100">
          <Stepper steps={STEPS} currentStep={step} onStepClick={setStep} />
        </div>
        <div className="p-4 sm:p-6 space-y-4">
      {step === 0 && (
        <ProductBasicsStep
          draft={draft}
          onChange={handleDraftChange}
          fieldError={fieldError}
          categories={lookups.categories}
          taxOptions={lookups.taxOptions}
          recommendedProductOptions={recommendedProductOptions}
          onRecommendedSearchChange={onRecommendedSearchChange}
          isCategoryFeatureOn={isCategoryFeatureOn}
          isCategoryNestingAllowed={isCategoryNestingAllowed}
          isBulkPricingFeatureOn={isBulkPricingFeatureOn}
          isProductCodeAutoGenerated={isProductCodeAutoGenerated}
          fieldConfig={fieldConfig}
          productCodeLabel={codeLabels.productCode}
        />
      )}

      {step === 1 && (
        <VariantsStep
          draft={draft}
          onChange={handleDraftChange}
          fieldError={fieldError}
          colorOptions={colorOptions}
          sizeOptions={lookups.sizeOptions}
          getSizeMasterById={lookups.getSizeMasterById}
          unitOptions={lookups.unitOptions}
          weightOptions={lookups.weightOptions}
          brandOptions={lookups.brandOptions}
          countryOptions={lookups.countryOptions}
          stateOptions={lookups.stateOptions}
          cityOptions={lookups.cityOptions}
          isBulkPricingFeatureOn={isBulkPricingFeatureOn}
          isSizeCodeAutoGenerated={isSizeCodeAutoGenerated}
          isVariantCodeAutoGenerated={isVariantCodeAutoGenerated}
          codeLabels={codeLabels}
          maxVariants={maxVariants}
          imageLimits={imageLimits}
          policyFeatures={policyFeatures}
          videoControls={videoControls}
        />
      )}

      {step === 2 && <ReviewStep draft={draft} fieldConfig={fieldConfig} />}
        </div>
      </Card>

      <div className="sticky bottom-3 sm:bottom-4 z-10 flex items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white/95 backdrop-blur px-4 sm:px-6 py-3 shadow-lg">
        <Button type="button" variant={theme.button.ghost} onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <div className="flex items-center gap-2 sm:gap-3">
          {step > 0 && (
            <Button type="button" variant={theme.button.secondary} onClick={goBack} disabled={submitting}>
              Back
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button type="button" variant={theme.button.primary} onClick={goNext}>
              Next
            </Button>
          ) : (
            <Button type="button" variant={theme.button.primary} onClick={handleSubmit} loading={submitting}>
              {mode === 'edit' ? 'Save Changes' : 'Create Product'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ProductForm;
