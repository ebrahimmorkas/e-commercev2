import { useState } from 'react';
import FileUpload from '../../../../components/common/FileUpload';
import InputField from '../../../../components/common/InputField';
import Switch from '../../../../components/common/Switch';
import Button from '../../../../components/common/Buttons';
import { useToast } from '../../../../components/common/Toast';
import * as companySettingsApi from '../api/companySettingsApi';
import theme from '../theme/theme';

const MAX_MB = 25;
const MAX_NAME = 60;

const formatSize = (bytes) => {
  if (!bytes && bytes !== 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/**
 * The catalogue PDFs customers pick from the storefront navbar's "Catalogue"
 * menu. Files are added/removed immediately through their own endpoints (like
 * email attachments), so they never touch the page's unsaved draft; the
 * Show Catalogue switch is part of the draft and saved with the page.
 * Rendered only when the platform turned Catalogue Download on for this
 * vendor (isCatalogueDownloadFeatureOn).
 *
 * @param {Array} props.catalogues - [{ _id, name, originalName, size, uploadedAt }]
 * @param {boolean} props.settingsExist - the settings record must exist first
 * @param {number|null} props.maxCount - CompanyMaster.numberOfCataloguesAllowed (null = no limit)
 * @param {boolean} props.showCatalogue - draft value
 * @param {(value: boolean) => void} props.onShowCatalogueChange
 */
const CatalogueCard = ({ catalogues: initial, settingsExist, maxCount = null, showCatalogue, onShowCatalogueChange }) => {
  // undefined until the first change here; the loaded settings are used till then.
  const [changed, setChanged] = useState(undefined);
  // Picked but not yet uploaded: [{ file, name }] - each PDF gets its own name.
  const [pending, setPending] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uploaderKey, setUploaderKey] = useState(0);
  const toast = useToast();

  const catalogues = changed === undefined ? (initial || []) : changed;
  const atLimit = maxCount != null && catalogues.length >= maxCount;
  const remaining = maxCount != null ? Math.max(0, maxCount - catalogues.length) : null;
  const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

  const run = async (action, success) => {
    setBusy(true);
    setError('');
    try {
      const data = await action();
      setChanged(data?.catalogues || []);
      toast.success(success);
      return true;
    } catch (err) {
      setError(err.message || 'Something went wrong');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleSelect = (files) => {
    setError('');
    const picked = files || [];
    if (picked.some((f) => !/\.pdf$/i.test(f.name))) setError('Only PDF files can be uploaded as catalogues.');
    setPending((prev) =>
      picked
        .filter((f) => /\.pdf$/i.test(f.name))
        // Keep a name already typed for a file; otherwise suggest one from the file, e.g. "Summer 2026.pdf" -> "Summer 2026".
        .map((f) => prev.find((p) => p.file === f) || { file: f, name: f.name.replace(/\.pdf$/i, '').slice(0, MAX_NAME) })
    );
  };

  const setPendingName = (index, value) => {
    setError('');
    setPending((prev) => prev.map((p, i) => (i === index ? { ...p, name: value } : p)));
  };

  const handleUpload = async () => {
    if (pending.length === 0) return setError('Choose at least one PDF file to upload.');
    if (remaining != null && pending.length > remaining) {
      return setError(`You can add ${remaining} more catalogue(s). Remove some files first.`);
    }
    for (let i = 0; i < pending.length; i += 1) {
      const n = pending[i].name.trim();
      if (!n) return setError(`Give file ${i + 1} (${pending[i].file.name}) a name.`);
      if (catalogues.some((c) => sameName(c.name, n)) || pending.some((p, j) => j !== i && sameName(p.name, n))) {
        return setError(`A catalogue named "${n}" already exists.`);
      }
    }

    setBusy(true);
    setError('');
    let uploaded = 0;
    let latest = null;
    let failure = '';
    // One at a time: the server checks the limit and duplicate names against the saved list.
    for (const item of pending) {
      try {
        latest = await companySettingsApi.addCatalogue(item.file, item.name.trim());
        uploaded += 1;
      } catch (err) {
        failure = `"${item.name.trim()}": ${err.message || 'upload failed'}`;
        break;
      }
    }
    if (latest) setChanged(latest.catalogues || []);
    if (uploaded > 0) toast.success(uploaded === 1 ? 'Catalogue uploaded' : `${uploaded} catalogues uploaded`);
    // On a failure the files after it were not sent; the message names the one that failed.
    if (failure) setError(`${failure}${uploaded < pending.length - 1 ? ' - the files after it were not uploaded.' : ''}`);
    setPending([]);
    setUploaderKey((k) => k + 1);
    setBusy(false);
  };

  return (
    <div className="border border-gray-200 rounded-lg p-3 space-y-3">
      <Switch
        label="Show Catalogue"
        description='Adds a "Catalogue" menu to the storefront, after Brands. Customers hover it, pick a catalogue by name and it downloads. Saved with the page.'
        checked={showCatalogue}
        onChange={(e) => onShowCatalogueChange(e.target.checked)}
        color={theme.switch.color}
      />

      {!settingsExist ? (
        <p className={`text-xs ${theme.text.muted}`}>Save your company settings first, then upload catalogues here.</p>
      ) : (
        <>
          <div>
            <p className={`text-sm font-medium ${theme.text.heading}`}>
              Catalogues{maxCount != null ? ` (${catalogues.length} of ${maxCount})` : ''}
            </p>
            {catalogues.length === 0 && (
              <p className={`text-xs ${theme.text.muted}`}>No catalogues yet. The menu appears once at least one is uploaded.</p>
            )}
          </div>

          {catalogues.length > 0 && (
            <ul className="space-y-2">
              {catalogues.map((catalogue) => (
                <li key={catalogue._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2">
                  <div className="min-w-0">
                    <p className={`text-sm font-medium truncate ${theme.text.heading}`}>{catalogue.name}</p>
                    <p className={`text-xs truncate ${theme.text.muted}`}>
                      {catalogue.originalName}
                      {catalogue.size != null ? ` · ${formatSize(catalogue.size)}` : ''}
                      {catalogue.uploadedAt ? ` · uploaded ${new Date(catalogue.uploadedAt).toLocaleDateString()}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={companySettingsApi.catalogueDownloadUrl(catalogue._id)}
                      className="text-sm font-medium text-violet-700 hover:underline"
                      title="Works while Show Catalogue is saved as on"
                    >
                      Download
                    </a>
                    <Button
                      variant={theme.button.danger}
                      size="sm"
                      onClick={() => run(() => companySettingsApi.removeCatalogue(catalogue._id), `"${catalogue.name}" removed`)}
                      disabled={busy}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {atLimit ? (
            <p className={`text-xs ${theme.text.muted}`}>You have reached the limit of {maxCount} catalogue(s). Remove one to add another.</p>
          ) : (
            <div className="space-y-3 border-t border-gray-100 pt-3">
              <p className={`text-sm font-medium ${theme.text.heading}`}>
                Add catalogues{remaining != null ? ` (up to ${remaining} more)` : ''}
              </p>
              <FileUpload
                key={uploaderKey}
                label="PDF Files"
                accept=".pdf,application/pdf"
                multiple
                maxFiles={remaining ?? undefined}
                maxSize={MAX_MB * 1024 * 1024}
                onFilesSelected={handleSelect}
                disabled={busy}
                error={error}
              />
              {pending.length > 0 && (
                <div className="space-y-2">
                  <p className={`text-xs ${theme.text.muted}`}>Name each catalogue - customers see this name in the menu.</p>
                  {pending.map((item, index) => (
                    <InputField
                      key={`${item.file.name}-${item.file.size}-${item.file.lastModified}`}
                      className="w-full"
                      label={item.file.name}
                      maxLength={MAX_NAME}
                      placeholder="e.g. Summer Collection 2026"
                      value={item.name}
                      onChange={(e) => setPendingName(index, e.target.value)}
                      disabled={busy}
                    />
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <p className={`text-xs ${theme.text.muted}`}>PDF only, up to {MAX_MB} MB each. You can pick several files at once.</p>
                <Button variant={theme.button.primary} size="sm" onClick={handleUpload} loading={busy} disabled={busy || pending.length === 0}>
                  {pending.length > 1 ? `Upload ${pending.length}` : 'Upload'}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default CatalogueCard;
