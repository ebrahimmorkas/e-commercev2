import InputField from '../../../../components/common/InputField';
import Dropdown from '../../../../components/common/DropDown';
import FileUpload from '../../../../components/common/FileUpload';
import Avatar from '../../../../components/common/Avatar';
import Switch from '../../../../components/common/Switch';
import theme from '../theme/theme';
import { useStoreLocationOptions } from '../hooks/useStoreLocationOptions';

/**
 * Admin contact details, company identity (name + logo) and social links.
 *
 * @param {Object} props.draft
 * @param {(patch: Object) => void} props.onChange
 * @param {Object} [props.errors]
 * @param {Object|null} [props.companyMaster] - combined (WebsiteMaster AND CompanyMaster) flags.
 */
const GeneralInfoSection = ({ draft, onChange, errors = {}, companyMaster = null }) => {
  const set = (patch) => onChange(patch);
  const { countryOptions, stateOptions, cityOptions, currencyOptions } = useStoreLocationOptions(draft.storeCountryId, draft.storeStateId);
  // The vendor's conversion toggle is only offered once the platform has the
  // feature on for this account; otherwise customers always get the store currency.
  const isConversionFeatureOn = companyMaster?.isCurrencyConversionFeatureOn === true;
  const isConverting = isConversionFeatureOn && draft.isCurrencyConversionFeatureOn;

  return (
    <div className="space-y-6">
      <div>
        <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Store Currency</h3>
        <p className={`text-xs ${theme.text.muted} mt-0.5`}>
          Every price, shipping charge, discount and free cash amount is entered in this currency.{' '}
          {isConverting
            ? 'Customers from another country you serve see prices converted to their own currency.'
            : 'Every customer, from any country, sees and pays in this currency.'}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-3">
          <Dropdown
            label="Store Currency"
            name="currencyId"
            placeholder={currencyOptions.length ? 'Select a currency' : 'No currencies available'}
            options={currencyOptions}
            value={draft.currencyId}
            onChange={(value) => set({ currencyId: value || draft.currencyId })}
            searchable
          />
        </div>
        {isConversionFeatureOn && (
          <div className="mt-4">
            <Switch
              label="Convert Prices to Customer's Currency"
              description="When on, customers from another country you serve see and pay in their own currency, converted at the current exchange rate. When off, everyone sees and pays in your store currency. Orders already placed keep their currency."
              checked={draft.isCurrencyConversionFeatureOn}
              onChange={(e) => set({ isCurrencyConversionFeatureOn: e.target.checked })}
              color={theme.switch.color}
            />
          </div>
        )}
      </div>

      <div className="pt-4 border-t border-gray-100">
        <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Store Location</h3>
        <p className={`text-xs ${theme.text.muted} mt-0.5`}>
          Used to work out tax whenever the customer&apos;s location is unknown - walk-in sales, admin orders with a typed-in address, and cart estimates for visitors with no location. Leave the country empty to charge no tax in those cases.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-3">
          <Dropdown
            label="Store Country"
            name="storeCountryId"
            placeholder={countryOptions.length ? 'Select a country' : 'No countries available'}
            options={countryOptions}
            value={draft.storeCountryId}
            // A new country invalidates the state and city picked under the old one.
            onChange={(value) => set({ storeCountryId: value || '', storeStateId: '', storeCityId: '' })}
            clearable
            searchable
          />
          <Dropdown
            label="Store State"
            name="storeStateId"
            placeholder={draft.storeCountryId ? 'Select a state' : 'Select a country first'}
            options={stateOptions}
            value={draft.storeStateId}
            onChange={(value) => set({ storeStateId: value || '', storeCityId: '' })}
            disabled={!draft.storeCountryId}
            clearable
            searchable
          />
          <Dropdown
            label="Store City"
            name="storeCityId"
            placeholder={draft.storeStateId ? 'Select a city' : 'Select a state first'}
            options={cityOptions}
            value={draft.storeCityId}
            onChange={(value) => set({ storeCityId: value || '' })}
            disabled={!draft.storeStateId}
            clearable
            searchable
          />
        </div>
        {/* Indian GST: the store's state decides CGST + SGST (same state) vs IGST (another state). */}
        {draft.storeCountryId && !draft.storeStateId
          && countryOptions.find((option) => option.value === draft.storeCountryId)?.label === 'India' && (
          <p className="text-xs text-amber-600 mt-2">
            Select the Store State. Without it, GST can&apos;t be split into CGST + SGST or IGST on orders and invoices.
          </p>
        )}
      </div>

      <div className="pt-4 border-t border-gray-100">
        <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Customer Location</h3>
        <div className="border border-gray-200 rounded-lg p-3 mt-3">
          <Switch
            label="Make City Optional"
            description="When on, a city is no longer mandatory: customers can register and save a delivery address without choosing one, and you can add or edit customers and delivery agents without it. Country and state stay required. When off, a city is required everywhere."
            checked={draft.isCityOptional}
            onChange={(e) => set({ isCityOptional: e.target.checked })}
            color={theme.switch.color}
          />
        </div>
      </div>

      <div className="pt-4 border-t border-gray-100">
        <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Admin Contact</h3>
        <p className={`text-xs ${theme.text.muted} mt-0.5`}>Shown internally and used for order/system notifications.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
          <div>
            <InputField
              label="Admin Name"
              name="adminName"
              placeholder="e.g. Jane Doe"
              value={draft.adminName}
              onChange={(e) => set({ adminName: e.target.value })}
              required
              showError={false}
            />
            {errors.adminName && <p className={`mt-1 text-sm ${theme.text.error}`} role="alert">{errors.adminName}</p>}
          </div>
          <div>
            <InputField
              type="email"
              label="Admin Email"
              name="adminEmail"
              placeholder="admin@example.com"
              value={draft.adminEmail}
              onChange={(e) => set({ adminEmail: e.target.value })}
              required
              showError={false}
            />
            {errors.adminEmail && <p className={`mt-1 text-sm ${theme.text.error}`} role="alert">{errors.adminEmail}</p>}
          </div>
          <InputField
            label="WhatsApp Number"
            name="adminWhatsappNumber"
            placeholder="e.g. +91 98765 43210"
            value={draft.adminWhatsappNumber}
            onChange={(e) => set({ adminWhatsappNumber: e.target.value })}
          />
          <InputField
            label="Phone Number"
            name="adminPhoneNumber"
            placeholder="e.g. +91 98765 43210"
            value={draft.adminPhoneNumber}
            onChange={(e) => set({ adminPhoneNumber: e.target.value })}
          />
        </div>
        <div className="mt-4">
          <InputField
            label="Address"
            name="adminAddress"
            placeholder="Street address"
            value={draft.adminAddress}
            onChange={(e) => set({ adminAddress: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
          <InputField
            label="City"
            name="adminCity"
            value={draft.adminCity}
            onChange={(e) => set({ adminCity: e.target.value })}
          />
          <InputField
            label="State"
            name="adminState"
            value={draft.adminState}
            onChange={(e) => set({ adminState: e.target.value })}
          />
          <InputField
            label="Pincode"
            name="adminPincode"
            value={draft.adminPincode}
            onChange={(e) => set({ adminPincode: e.target.value })}
          />
        </div>
      </div>

      <div className="pt-4 border-t border-gray-100">
        <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Company Identity</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
          <InputField
            label="Company Name"
            name="companyName"
            placeholder="e.g. Your Company Name"
            value={draft.companyName}
            onChange={(e) => set({ companyName: e.target.value })}
          />
        </div>

        <div className="mt-4 flex items-start gap-4">
          {draft.companyLogo?.url && !(draft.companyLogo instanceof File) && (
            <Avatar src={draft.companyLogo.url} name={draft.companyName} shape="square" size="xl" />
          )}
          <div className="flex-1">
            <FileUpload
              label={draft.companyLogo?.url ? 'Replace Logo' : 'Company Logo'}
              accept="image/*"
              maxSize={5 * 1024 * 1024}
              onFilesSelected={(files) => set({ companyLogo: files[0] || (draft.companyLogo?.url ? draft.companyLogo : null) })}
              helperText="JPG, JPEG or PNG. Up to 5MB."
            />
          </div>
        </div>
      </div>

      <div className="pt-4 border-t border-gray-100">
        <h3 className={`text-sm font-semibold ${theme.text.heading}`}>Social Links</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
          <InputField
            label="Instagram ID"
            name="instagramId"
            placeholder="e.g. @yourbrand"
            value={draft.instagramId}
            onChange={(e) => set({ instagramId: e.target.value })}
          />
          <InputField
            label="Facebook ID"
            name="facebookId"
            placeholder="e.g. yourbrand"
            value={draft.facebookId}
            onChange={(e) => set({ facebookId: e.target.value })}
          />
        </div>
      </div>
    </div>
  );
};

export default GeneralInfoSection;
