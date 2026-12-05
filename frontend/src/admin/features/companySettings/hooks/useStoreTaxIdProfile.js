import { useEffect, useState } from 'react';
import { getLocationTaxBundle } from '../api/lookupApi';
import { getTaxIdProfile } from '../../../../utils/taxId';

/**
 * The tax registration number rules (TRN / GSTIN / Tax ID, see utils/taxId.js)
 * for the store country picked on the General tab. Follows the draft, so
 * changing the store country updates the Invoice tab straight away. Until the
 * country list loads (or with no store country) the generic Tax ID rules apply;
 * the backend checks the real rules on save either way.
 *
 * @param {string} storeCountryId - draft.storeCountryId
 */
export const useStoreTaxIdProfile = (storeCountryId) => {
  const [isoById, setIsoById] = useState({});

  useEffect(() => {
    let cancelled = false;
    getLocationTaxBundle()
      .then((bundle) => {
        if (cancelled) return;
        const map = {};
        (bundle?.countries || []).forEach((country) => {
          map[String(country._id)] = country.short_country_name;
        });
        setIsoById(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return getTaxIdProfile(storeCountryId ? isoById[String(storeCountryId)] : null);
};

export default useStoreTaxIdProfile;
