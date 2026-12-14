import { useState } from 'react';
import useSessionStorageState from '../../../../hooks/useSessionStorageState';
import Card from '../../../../components/common/Card';
import Tabs from '../../../../components/common/Tabs';
import Button from '../../../../components/common/Buttons';
import Spinner from '../../../../components/common/Spinner';
import { useCompanySettings } from '../hooks/useCompanySettings';
import { emptyDraft, mapApiSettingsToDraft, buildSavePayload, invalidEmails, isValidLowStockThreshold, isValidVideoPosition, MAX_PRODUCT_VIDEO_POSITION } from '../utils/companySettingsDraft';
import { useToast } from '../../../../components/common/Toast';
import GeneralInfoSection from '../components/GeneralInfoSection';
import PoliciesSection from '../components/PoliciesSection';
import StorefrontSection from '../components/StorefrontSection';
import ProductSection from '../components/ProductSection';
import CartOrderSection from '../components/CartOrderSection';
import PaymentBankSection from '../components/PaymentBankSection';
import EmailSection from '../components/EmailSection';
import FreeCashSection from '../components/FreeCashSection';
import DiscountFreeCashSection from '../components/DiscountFreeCashSection';
import { useEmailContent } from '../hooks/useEmailContent';
import { useBankFields } from '../hooks/useBankFields';
import { validateBankValues, bankValuesFor } from '../utils/bankDetails';
import InvoiceSection from '../components/InvoiceSection';
import AbandonedCartSection from '../components/AbandonedCartSection';
import ShippingSection from '../components/ShippingSection';
import { tabForField } from '../utils/settingsFieldTabs';
import { useStoreTaxIdProfile } from '../hooks/useStoreTaxIdProfile';
import { taxIdError } from '../../../../utils/taxId';
import theme from '../theme/theme';

/**
 * The vendor's single CompanySettings document, edited as one page split
 * into tabs - there's exactly one record per vendor (create the first time,
 * update every time after), so this deliberately isn't a list+modal CRUD
 * page like Brands/Banners/Free Cash.
 */
const CompanySettingsPage = () => {
  const { settings, exists, companyMaster, orderSteps, loading, error, saving, save } = useCompanySettings();
  // Email attachments/images - saved on their own, never through the draft/Save.
  const emailContent = useEmailContent(settings);
  const [draft, setDraft] = useState(emptyDraft());
  // Persisted so a refresh lands back on the same tab.
  const [storedTab, setActiveTab] = useSessionStorageState('ecom.admin.companySettings.tab', 'general');
  const [formErrors, setFormErrors] = useState({});
  const toast = useToast();
  // The store country's bank fields - the Payment & Bank form is drawn from them.
  const bankTransferEnabled = !!companyMaster?.showPaymentQRCodeAndBankDetails;
  const bankFields = useBankFields(draft.storeCountryId, bankTransferEnabled);
  // TRN (UAE) / GSTIN (India) / Tax ID, by the store country on the General tab.
  const taxIdProfile = useStoreTaxIdProfile(draft.storeCountryId);

  // Load the form from the settings whenever they change (loaded / saved).
  const [draftFor, setDraftFor] = useState(null);
  if (settings && draftFor !== settings) {
    setDraftFor(settings);
    setDraft(mapApiSettingsToDraft(settings));
  }

  // Editing a field clears its red error (and the tab dot once the tab has none left).
  const ERROR_KEY_ALIASES = { ccList: 'emailLists', bccList: 'emailLists', bankDetailsByCountry: 'bank' };
  const patchDraft = (patch) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFormErrors((prev) => {
      const keys = Object.keys(patch).flatMap((key) => [key, ERROR_KEY_ALIASES[key]]).filter((key) => key && prev[key]);
      if (keys.length === 0) return prev;
      const next = { ...prev };
      keys.forEach((key) => delete next[key]);
      return next;
    });
  };

  const validate = () => {
    const nextErrors = {};
    if (!draft.adminName.trim()) nextErrors.adminName = 'Admin name is required';
    if (!draft.adminEmail.trim()) nextErrors.adminEmail = 'Admin email is required';
    const taxIdProblem = isInvoiceTabOn ? taxIdError(draft.taxRegistrationNumber, taxIdProfile) : '';
    if (taxIdProblem) nextErrors.taxRegistrationNumber = taxIdProblem;
    if (invalidEmails(draft.ccList).length || invalidEmails(draft.bccList).length) {
      nextErrors.emailLists = 'Fix the invalid CC/BCC email addresses';
    }
    if (isLowStockAlertOn && draft.receiveLowStockAlert && !isValidLowStockThreshold(draft.lowStockAlertThreshold)) {
      nextErrors.lowStockAlertThreshold = 'Enter a whole number (0 or more)';
    }
    if (isProductVideoOn && !isValidVideoPosition(draft.productVideoPositionInGallery)) {
      nextErrors.productVideoPositionInGallery = `Enter a whole number from 1 to ${MAX_PRODUCT_VIDEO_POSITION}`;
    }
    if (bankTransferEnabled && bankFields.fields.length > 0) {
      const bankErrors = validateBankValues(bankFields.fields, bankValuesFor(draft, draft.storeCountryId));
      if (Object.keys(bankErrors).length > 0) nextErrors.bank = bankErrors;
    }
    setFormErrors(nextErrors);
    return nextErrors;
  };

  // Every problem as { tab, message }, in the order the tabs appear.
  const describeErrors = (errors) => {
    const order = tabs.map((t) => t.key);
    const items = Object.entries(errors).flatMap(([field, message]) => {
      const tab = tabForField(field);
      const messages = message && typeof message === 'object' ? Object.values(message) : [message];
      return messages.filter(Boolean).map((text) => ({ tab, message: String(text).replace(/.$/, '') }));
    });
    return items.sort((a, b) => {
      const ia = order.indexOf(a.tab);
      const ib = order.indexOf(b.tab);
      return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
    });
  };

  // Jump to the first tab with a problem and list every problem, grouped by tab.
  const reportErrors = (errors) => {
    const items = describeErrors(errors);
    if (items.length === 0) return;
    const labelOf = (key) => tabs.find((t) => t.key === key)?.labelText;
    const firstTab = items.find((item) => labelOf(item.tab))?.tab;
    if (firstTab) setActiveTab(firstTab);
    const groups = [];
    items.forEach(({ tab, message }) => {
      const label = labelOf(tab) || 'Other';
      const group = groups.find((g) => g.label === label);
      if (group) group.messages.push(message);
      else groups.push({ label, messages: [message] });
    });
    toast.error(`Not saved - ${groups.map((g) => `${g.label} tab: ${g.messages.join(', ')}`).join('. ')}.`);
  };

  const handleSave = async () => {
    const errors = validate();
    if (Object.keys(errors).length > 0) {
      reportErrors(errors);
      return;
    }
    const { fields, files } = buildSavePayload(draft, {
      bankTransferEnabled,
      // null while the store country's fields are loading - bank details are then left out.
      bankFields: bankFields.loading ? null : bankFields.fields,
      gpayEnabled: !!companyMaster?.showGpayNumber,
      lowStockAlertEnabled: isLowStockAlertOn,
    });
    await save(fields, files, {
      // The server's own checks: mark the fields, jump to their tab, say what is wrong.
      onValidationErrors: (serverErrors) => {
        const byField = {};
        serverErrors.forEach(({ field, message }) => {
          const key = String(field || '').split('.')[0] || '_';
          if (!byField[key]) byField[key] = message;
        });
        setFormErrors(byField);
        reportErrors(byField);
      },
    });
  };

  // A feature switched off in CompanyMaster/WebsiteMaster is hidden here
  // (companyMaster flags already hold the combined value). A vendor's own
  // Company Settings toggle is different: it stays visible so they can turn it
  // back on. Unknown (master data not loaded) shows everything.
  const flagOn = (flag) => companyMaster?.[flag] !== false;
  const isInvoiceTabOn = flagOn('isPDFDownloadableFeatureOn');
  // Low stock alert: only offered once it is known to be on for the account
  // (WebsiteMaster AND CompanyMaster) - unlike the tabs above, unknown hides it.
  const isLowStockAlertOn = companyMaster?.isReceivingLowStockAlertFeatureOn === true;
  // Product video settings: only once product videos are known to be on
  // (both switches, combined with WebsiteMaster) - unknown hides them.
  const isProductVideoOn = companyMaster?.isProductVideoFeatureOn === true && companyMaster?.isVideoUploadingFeatureOn === true;

  const sectionProps = { draft, onChange: patchDraft };
  // The master email switch (WebsiteMaster AND CompanyMaster); before the
  // settings exist only CompanyMaster is known.
  const isEmailOn = settings?.emailFeatureAccess
    ? settings.emailFeatureAccess.isEmailOn !== false
    : companyMaster?.isSendingEmailFeatureOn !== false;

  const tabDefs = [
    { key: 'general', label: 'General', content: <GeneralInfoSection {...sectionProps} errors={formErrors} companyMaster={companyMaster} /> },
    { key: 'policies', label: 'Policies', content: <PoliciesSection {...sectionProps} /> },
    { key: 'storefront', label: 'Storefront', content: <StorefrontSection {...sectionProps} companyMaster={companyMaster} catalogues={settings?.catalogues || []} settingsExist={exists} /> },
    { key: 'product', label: 'Product', content: <ProductSection {...sectionProps} errors={formErrors} isLowStockAlertOn={isLowStockAlertOn} isProductVideoOn={isProductVideoOn} /> },
    { key: 'cartOrder', label: 'Cart & Order', content: <CartOrderSection {...sectionProps} orderSteps={orderSteps} companyMaster={companyMaster} /> },
    { key: 'payment', label: 'Payment & Bank', content: <PaymentBankSection {...sectionProps} companyMaster={companyMaster} bankFields={bankFields} bankErrors={formErrors.bank} settingsExist={exists} /> },
    // Email and its Discount/Free Cash email settings only while email is on
    // for the account (the master isSendingEmailFeatureOn switch).
    ...(isEmailOn
      ? [
          {
            key: 'email',
            label: 'Email',
            content: (
              <EmailSection
                {...sectionProps}
                access={settings?.emailFeatureAccess || null}
                companyMaster={companyMaster}
                exists={exists}
                emailContent={emailContent}
              />
            ),
          },
        ]
      : []),
    ...(isInvoiceTabOn
      ? [{ key: 'invoice', label: 'Invoice', content: <InvoiceSection {...sectionProps} errors={formErrors} taxIdProfile={taxIdProfile} /> }]
      : []),
    ...(flagOn('isFreeCashFeatureOn')
      ? [{ key: 'freeCash', label: 'Free Cash', content: <FreeCashSection {...sectionProps} companyMaster={companyMaster} /> }]
      : []),
    ...(isEmailOn && (flagOn('isDiscountFeatureOn') || flagOn('isFreeCashFeatureOn'))
      ? [{ key: 'discountFreeCash', label: 'Discount and Free Cash', content: <DiscountFreeCashSection {...sectionProps} /> }]
      : []),
    ...(flagOn('isAbondonedCartFeatureOn')
      ? [{ key: 'abandonedCart', label: 'Abandoned Cart', content: <AbandonedCartSection {...sectionProps} /> }]
      : []),
    // Hidden entirely unless the platform has enabled shipping pricing for this vendor.
    ...(companyMaster?.isShippingPriceFeatureOn
      ? [{ key: 'shipping', label: 'Shipping', content: <ShippingSection companyMaster={companyMaster} /> }]
      : []),
  ];

  const tabsWithErrors = new Set(Object.keys(formErrors).filter((key) => formErrors[key]).map(tabForField));
  const tabs = tabDefs.map((tab) => ({
    ...tab,
    labelText: tab.label,
    label: tabsWithErrors.has(tab.key) ? (
      <span className="inline-flex items-center gap-1.5">
        {tab.label}
        <span className="h-2 w-2 rounded-full bg-red-500" aria-label="has errors" />
      </span>
    ) : (
      tab.label
    ),
  }));

  // A stored tab that isn't available for this vendor (e.g. Email off) falls back to the first.
  const activeTab = tabs.some((t) => t.key === storedTab) ? storedTab : tabs[0].key;

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto p-4 sm:p-6 flex justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6">
      <Card
        title={<span className="font-bold">Company Settings</span>}
        subtitle={exists ? 'Manage your storefront, orders, payments and more.' : 'Set up your company profile to get started.'}
        // Shipping saves through its own button (separate endpoint), so this one would only mislead there.
        headerActions={
          activeTab === 'shipping' ? null : (
            <Button variant={theme.button.primary} onClick={handleSave} loading={saving}>
              {exists ? 'Save Changes' : 'Create Settings'}
            </Button>
          )
        }
      >
        {error && (
          <p className={`mb-4 text-sm ${theme.alert.error.text} ${theme.alert.error.background} border ${theme.alert.error.border} rounded-lg px-4 py-2`}>
            {error}
          </p>
        )}
        {!exists && !error && (
          <p className={`mb-4 text-sm ${theme.alert.info.text} ${theme.alert.info.background} border ${theme.alert.info.border} rounded-lg px-4 py-2`}>
            You haven't set up company settings yet. Fill in at least the Admin Name and Admin Email below, then save to create them.
          </p>
        )}

        <Tabs items={tabs} value={activeTab} onChange={setActiveTab} variant="line" />

      </Card>
    </div>
  );
};

export default CompanySettingsPage;
