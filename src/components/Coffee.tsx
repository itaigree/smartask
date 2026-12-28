/** The owner's bit link. Empty = no button. */
const COFFEE_URL = 'https://www.bitpay.co.il/app/me/E1A1FADE-F03F-6FFE-9F2A-3F0CF896C6078E36';

/** "Buy me a coffee!", under everything else. */
export default function Coffee() {
  if (!COFFEE_URL) return null;
  return (
    <p className="footer">
      <a className="icon-button coffee" href={COFFEE_URL} target="_blank" rel="noopener noreferrer">
        <span aria-hidden="true">☕</span> Buy me a coffee!
      </a>
    </p>
  );
}
