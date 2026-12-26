import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

test('the ring of the tick can be seen in both themes: 3:1 on the card', () => {
  // Each token is written twice, light first and then dark.
  const token = (name: string) => [...css.matchAll(new RegExp(`--${name}: (#[0-9a-f]{6});`, 'g'))].map((m) => m[1]);
  const rings = token('control-border');
  const cards = token('surface');
  assert.equal(rings.length, 2);
  assert.equal(cards.length, 2);
  rings.forEach((ring, theme) => {
    assert.ok(contrast(ring, cards[theme]) >= 3, `${ring} on ${cards[theme]}`);
  });
  assert.match(css, /\.check \{[^}]*border: [^;]*var\(--control-border\)/);
});
