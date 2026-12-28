/** The owner's PayPal link. Empty = no button. */
const COFFEE_URL = '';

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
