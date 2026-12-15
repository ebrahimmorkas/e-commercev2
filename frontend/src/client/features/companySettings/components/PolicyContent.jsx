import { MANDATORY_PRIVACY_NOTICE_HTML } from '../../../../utils/mandatoryPrivacyNotice';

// The store's own text often opens with its own "Privacy Policy" heading, which
// would repeat the page title below the fixed notice. Only a heading that says
// exactly that, at the very start, is renamed.
const REPEATED_TITLE = /^(\s*<(h[1-6]|p)\b[^>]*>(?:\s|<[^>]+>|&nbsp;)*?)privacy(?:\s|&nbsp;)+policy((?:\s|<[^>]+>|&nbsp;|:)*?<\/\2>)/i;
const renameRepeatedTitle = (html) => html.replace(REPEATED_TITLE, '$1Additional information$3');

/**
 * Renders one CompanySettings HTML field (privacyPolicy, aboutUs, ...) as
 * page content. The HTML is the vendor's own trusted content, entered
 * through the admin's HtmlEditor - same trust level as any other
 * vendor-authored storefront text, not user-generated content, so it's
 * rendered directly rather than sandboxed.
 *
 * The bracketed selectors give the vendor's raw <h1>/<p>/<ul> etc a sensible
 * look with no typography plugin installed.
 *
 * The Privacy Policy (policyKey 'privacyPolicy') always starts with a fixed notice
 * the vendor cannot remove (utils/mandatoryPrivacyNotice.js); their own text follows it.
 *
 * @param {string} props.html
 * @param {string} [props.policyKey] - which CompanySettings field this is
 */
const PolicyContent = ({ html, policyKey }) => {
  const isPrivacy = policyKey === 'privacyPolicy';
  const hasOwnText = !!html && !!html.trim();
  if (!hasOwnText && !isPrivacy) {
    return <p className="text-sm text-slate-500">This page hasn't been filled in yet.</p>;
  }
  const fullHtml = isPrivacy ? `${MANDATORY_PRIVACY_NOTICE_HTML}${hasOwnText ? renameRepeatedTitle(html) : ''}` : html;

  return (
    <div
      className="text-slate-700 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-4 [&_h1]:mt-6
        [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-3 [&_h2]:mt-5
        [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:mb-2 [&_h3]:mt-4
        [&_p]:mb-4 [&_p]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-4
        [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-4
        [&_li]:mb-1 [&_a]:text-amber-600 [&_a]:underline [&_strong]:font-semibold"
      dangerouslySetInnerHTML={{ __html: fullHtml }}
    />
  );
};

export default PolicyContent;
