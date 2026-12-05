import { useStorefrontCompanySettings } from '../../../../client/features/companySettings/hooks/useStorefrontCompanySettings';

/**
 * The vendor's uploaded logo for the admin login / forgot-password screens.
 * Uses the public company-settings read (vendor is picked by domain, no login
 * needed). src is '' when no logo is uploaded, so the screens show none.
 */
export const useLoginLogo = () => {
  const { companySettings } = useStorefrontCompanySettings();
  return {
    src: companySettings?.companyLogo?.url || '',
    alt: companySettings?.companyName || '',
  };
};

export default useLoginLogo;
