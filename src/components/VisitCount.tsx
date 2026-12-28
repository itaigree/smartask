'use client';

import { useEffect } from 'react';

/** Public by design: it ends up in the page of every site that uses it. Empty = off. */
const TOKEN = '4864148512d8457ba7273e41117cb49d';
/** The Cloudflare site the token belongs to. Its other apps are told apart by path. */
const HOST = 'itaigree.github.io';

/**
 * True for visits that aren't real ones: a browser run by a program, and the
 * owner's own devices, which carry a mark that all the apps on HOST share.
 */
function isOwnVisit() {
  if (navigator.webdriver) return true;
  try {
    return localStorage.getItem('noVisitCount') !== null;
  } catch {
    return false; // storage is blocked: count as usual
  }
}

/**
 * Counts visits with Cloudflare Web Analytics (README, "Visit count"): no
 * cookies, nothing stored on the device. Loads only on the published site, so
 * dev runs, local builds and copies on other hosts are not counted.
 */
export default function VisitCount() {
  useEffect(() => {
    if (!TOKEN || location.protocol !== 'https:' || location.hostname !== HOST) return;
    if (isOwnVisit()) return;
    const script = document.createElement('script');
    script.defer = true;
    script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    // spa: false -- one page view per page load. The app's pushState only makes
    // the back button close a sheet; it never changes the address.
    script.dataset.cfBeacon = JSON.stringify({ token: TOKEN, spa: false });
    document.head.append(script);
  }, []);
  return null;
}
