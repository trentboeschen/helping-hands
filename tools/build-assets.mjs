// Vendors the Lucide icons and Nunito font the app uses into public/assets,
// so nothing is loaded from a CDN at runtime.
//
//   npm install && npm run build:assets
//
// Add an icon name to UI_ICONS or CHORE_ICONS, then re-run.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lucideDir = join(root, 'node_modules/lucide-static/icons');
const out = join(root, 'public/assets');

// Icons used by the interface itself.
const UI_ICONS = [
  'plus', 'x', 'check', 'settings-2', 'pencil', 'trash-2', 'chevron-up', 'chevron-down',
  'chevron-left', 'chevron-right', 'users-round', 'list-checks', 'lock', 'lock-open', 'delete',
  'cloud-off', 'sun-moon', 'monitor', 'party-popper', 'trophy', 'sparkles', 'rotate-ccw',
  'user-round', 'palette', 'calendar-check', 'eye', 'sun', 'moon', 'smartphone', 'house',
  'heart', 'star', 'bubbles', 'balloon',
];

// Icons people can pick for a chore. Order = order in the picker.
export const CHORE_ICONS = [
  'bed', 'bed-double', 'shirt', 'washing-machine', 'utensils', 'cooking-pot', 'soup',
  'trash-2', 'recycle', 'dog', 'cat', 'fish', 'bird', 'paw-print', 'bone', 'sprout',
  'flower-2', 'leaf', 'trees', 'shovel', 'droplets', 'spray-can', 'bath', 'shower-head',
  'toilet', 'brush', 'paintbrush', 'sparkles', 'book-open', 'book-open-check', 'pencil',
  'backpack', 'graduation-cap', 'music', 'guitar', 'piano', 'dumbbell', 'bike', 'footprints',
  'hand', 'heart', 'baby', 'car', 'mail', 'package', 'shopping-cart', 'shopping-basket',
  'coffee', 'glass-water', 'milk', 'apple', 'carrot', 'salad', 'sandwich', 'egg', 'cookie',
  'pill', 'archive', 'boxes', 'sofa', 'lamp', 'lightbulb', 'sun', 'moon', 'sunrise',
  'alarm-clock', 'tv', 'gamepad-2', 'laptop', 'phone', 'wrench', 'hammer', 'scissors',
  'key', 'door-open', 'house', 'fence', 'tree-pine', 'snowflake', 'umbrella', 'gift',
  'star', 'smile-plus', 'heart-handshake', 'list-checks',
];

mkdirSync(join(out, 'icons'), { recursive: true });
mkdirSync(join(out, 'fonts'), { recursive: true });

const names = [...new Set([...UI_ICONS, ...CHORE_ICONS])];
const symbols = names.map((name) => {
  const svg = readFileSync(join(lucideDir, `${name}.svg`), 'utf8');
  const inner = svg
    .replace(/<!--.*?-->/gs, '')
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/\s*\n\s*/g, '')
    .replace(/\s+\/>/g, '/>');
  return `<symbol id="i-${name}" viewBox="0 0 24 24">${inner}</symbol>`;
});

writeFileSync(
  join(out, 'icons/lucide-sprite.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" style="display:none">\n${symbols.join('\n')}\n</svg>\n`,
);
writeFileSync(join(out, 'icons/chore-icons.json'), JSON.stringify(CHORE_ICONS) + '\n');
copyFileSync(join(root, 'node_modules/lucide-static/LICENSE'), join(out, 'icons/LICENSE-lucide.txt'));

const fontDir = join(root, 'node_modules/@fontsource-variable/nunito');
copyFileSync(join(fontDir, 'files/nunito-latin-wght-normal.woff2'), join(out, 'fonts/nunito-latin-wght.woff2'));
copyFileSync(join(fontDir, 'LICENSE'), join(out, 'fonts/LICENSE-nunito.txt'));

console.log(`Sprite: ${names.length} icons. Font copied.`);
