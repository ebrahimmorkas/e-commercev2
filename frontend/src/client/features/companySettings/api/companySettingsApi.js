import { apiRequest } from '../../../../utils/apiClient';

/**
 * Storefront (public, unauthenticated) read of the current vendor's
 * CompanySettings - server-side filtered to a public-safe subset (company
 * identity, policies, show/hide toggles) - see
 * PUBLIC_COMPANY_SETTINGS_FIELDS in backend/controllers/companySettingsController.js.
 * Vendor is resolved server-side from the request domain (see
 * backend/middlewares/vendorDetection.js) - no token needed, same convention
 * as the other storefront api modules under client/features/*.
 */
export const getStorefrontCompanySettings = () =>
  apiRequest('/company-settings/get-company-settings', { auth: false });

// Public link to one of the vendor's catalogue PDFs (id from companySettings.catalogues).
export const catalogueDownloadUrl = (id) =>
  `${import.meta.env.VITE_API_BASE_URL || '/api'}/company-settings/catalogues/${encodeURIComponent(id)}/download`;

/**
 * Fetches one catalogue and saves it. A plain `<a download>` would save the
 * server's JSON error (e.g. 404 when the file is gone) as "download.json", so
 * the response is checked first. Returns true when a PDF was saved.
 *
 * @param {string} id - catalogue id
 * @param {string} [fallbackName] - file name when the server sends none
 */
export const downloadCatalogue = async (id, fallbackName = 'catalogue') => {
  const response = await fetch(catalogueDownloadUrl(id));
  if (!response.ok || !(response.headers.get('content-type') || '').includes('application/pdf')) {
    return false;
  }
  const disposition = response.headers.get('content-disposition') || '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  const plain = /filename="([^"]+)"/.exec(disposition);
  const fileName = utf8 ? decodeURIComponent(utf8[1]) : (plain ? plain[1] : `${fallbackName}.pdf`);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
};

export default { getStorefrontCompanySettings, catalogueDownloadUrl, downloadCatalogue };
