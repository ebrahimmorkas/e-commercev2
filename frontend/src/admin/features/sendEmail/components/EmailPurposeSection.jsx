import theme from '../theme/theme';

const OPTIONS = [
  {
    value: true,
    title: 'Promotional',
    description:
      "Offers, new products, news. Only customers who agreed to marketing emails get it, each with an unsubscribe link. Others you picked are left out.",
  },
  {
    value: false,
    title: 'Service message',
    description: 'About an order or the customer’s account (delivery, payment, policy change). Goes to everyone you picked.',
  },
];

/**
 * What kind of email this is - decides who may receive it. Customers choose
 * whether they get marketing emails (storefront "Privacy & communication" page
 * or the unsubscribe link); service messages are not marketing.
 *
 * @param {boolean} props.isPromotional
 * @param {(isPromotional: boolean) => void} props.onChange
 */
const EmailPurposeSection = ({ isPromotional, onChange }) => (
  <fieldset className="border border-gray-200 rounded-lg p-4">
    <legend className={`px-1 text-sm font-semibold ${theme.text.heading}`}>Type of email</legend>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
      {OPTIONS.map((option) => {
        const checked = isPromotional === option.value;
        return (
          <label
            key={option.title}
            className={`flex gap-3 rounded-lg border p-3 cursor-pointer ${checked ? 'border-indigo-500 bg-indigo-50/50' : 'border-gray-200 hover:border-gray-300'}`}
          >
            <input
              type="radio"
              name="emailPurpose"
              className="mt-1 accent-indigo-600"
              checked={checked}
              onChange={() => onChange(option.value)}
            />
            <span>
              <span className={`block text-sm font-medium ${theme.text.heading}`}>{option.title}</span>
              <span className={`block text-xs mt-0.5 ${theme.text.body}`}>{option.description}</span>
            </span>
          </label>
        );
      })}
    </div>
  </fieldset>
);

export default EmailPurposeSection;
