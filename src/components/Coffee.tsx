/** The owner's bit link. Empty = no button. */
const COFFEE_URL = 'https://www.bitpay.co.il/app/me/E1A1FADE-F03F-6FFE-9F2A-3F0CF896C6078E36';

/** The same link as a QR code (the path of an SVG). A new link needs a new code. */
const COFFEE_QR =
  'M4 4.5h7m3 0h1m1 0h1m2 0h2m2 0h1m1 0h3m2 0h7m-33 1h1m5 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h2m2 0h1m2 0h1m1 0h1m5 0h1m-33 1h1m1 0h3m1 0h1m5 0h1m1 0h2m5 0h1m2 0h1m1 0h1m1 0h3m1 0h1m-33 1h1m1 0h3m1 0h1m1 0h3m1 0h1m1 0h3m3 0h1m5 0h1m1 0h3m1 0h1m-33 1h1m1 0h3m1 0h1m2 0h1m8 0h2m3 0h1m2 0h1m1 0h3m1 0h1m-33 1h1m5 0h1m1 0h2m1 0h5m1 0h1m4 0h1m3 0h1m5 0h1m-33 1h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7m-24 1h3m4 0h1m1 0h5m1 0h1m-25 1h5m1 0h4m1 0h3m1 0h1m1 0h2m3 0h1m1 0h2m1 0h1m1 0h1m1 0h1m-31 1h1m1 0h2m5 0h1m1 0h7m1 0h1m2 0h1m1 0h2m3 0h3m-32 1h3m2 0h2m2 0h1m1 0h1m2 0h2m3 0h3m4 0h1m1 0h1m1 0h1m-25 1h1m4 0h1m7 0h4m6 0h1m-29 1h1m1 0h1m1 0h5m1 0h2m1 0h5m2 0h4m2 0h2m-29 1h1m2 0h1m2 0h2m3 0h3m4 0h1m1 0h1m1 0h2m1 0h1m4 0h2m-33 1h1m2 0h2m1 0h1m1 0h1m3 0h1m2 0h3m2 0h3m1 0h1m6 0h1m-32 1h1m2 0h1m1 0h1m4 0h2m2 0h3m1 0h1m1 0h3m2 0h1m1 0h2m1 0h1m-31 1h1m2 0h6m1 0h1m2 0h1m9 0h3m1 0h2m2 0h1m-28 1h1m3 0h1m2 0h2m1 0h1m3 0h1m1 0h1m2 0h1m1 0h2m2 0h1m1 0h2m-33 1h1m2 0h2m1 0h1m1 0h2m3 0h5m4 0h1m3 0h4m1 0h1m-31 1h2m1 0h2m1 0h1m1 0h4m2 0h1m2 0h1m1 0h3m1 0h2m1 0h1m2 0h1m-31 1h3m1 0h1m1 0h2m1 0h1m4 0h2m5 0h4m2 0h2m2 0h1m-32 1h1m1 0h2m4 0h5m2 0h2m1 0h1m1 0h2m1 0h1m2 0h1m2 0h1m1 0h2m-33 1h1m1 0h1m2 0h4m1 0h1m2 0h1m1 0h1m1 0h1m2 0h3m1 0h6m1 0h1m-32 1h1m1 0h4m1 0h1m2 0h1m3 0h1m3 0h1m2 0h3m2 0h1m1 0h3m-31 1h1m2 0h1m1 0h2m1 0h3m1 0h2m1 0h2m6 0h7m2 0h1m-25 1h1m1 0h1m3 0h1m3 0h1m1 0h3m1 0h1m3 0h3m1 0h1m-33 1h7m1 0h1m1 0h1m1 0h4m5 0h1m1 0h2m1 0h1m1 0h2m1 0h1m-32 1h1m5 0h1m3 0h1m1 0h1m3 0h1m2 0h4m1 0h1m3 0h3m-31 1h1m1 0h3m1 0h1m1 0h4m1 0h1m1 0h1m1 0h2m2 0h2m1 0h6m2 0h1m-33 1h1m1 0h3m1 0h1m1 0h2m1 0h2m1 0h5m1 0h2m1 0h1m1 0h1m1 0h4m-31 1h1m1 0h3m1 0h1m1 0h1m6 0h2m3 0h2m1 0h1m2 0h2m1 0h1m1 0h1m-32 1h1m5 0h1m1 0h4m3 0h1m5 0h2m5 0h3m-31 1h7m1 0h1m4 0h1m2 0h3m1 0h1m2 0h4m2 0h1m1 0h1';

/**
 * "Buy me a coffee!", under everything else. bit opens its link only on a phone,
 * so on a computer the button shows a QR code to scan. Rendered after mount
 * only, so it can read the browser's name.
 */
export default function Coffee() {
  if (!COFFEE_URL) return null;
  const label = (
    <>
      <span aria-hidden="true">☕</span> Buy me a coffee!
    </>
  );
  if (/Android|iPhone|iPad|iPod/.test(navigator.userAgent)) {
    return (
      <p className="footer">
        <a className="icon-button coffee" href={COFFEE_URL} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      </p>
    );
  }
  return (
    <details
      className="footer coffee-qr"
      onToggle={(e) => e.currentTarget.open && e.currentTarget.scrollIntoView({ block: 'nearest' })}
    >
      <summary className="icon-button coffee">{label}</summary>
      <svg viewBox="0 0 41 41" shapeRendering="crispEdges" role="img" aria-label="QR code for paying with bit">
        <path stroke="#000" d={COFFEE_QR} />
      </svg>
      <p>Scan with your phone to pay with bit</p>
    </details>
  );
}
