// Vendors the Lucide icons and Nunito font the app uses into public/assets,
// so nothing is loaded from a CDN at runtime.
//
//   npm install && npm run build:assets
//
// Add an icon name to UI_ICONS or CHORE_ICONS, then re-run. Add everyday chore
// words to KEYWORDS so the icon picker can match it from a chore's title.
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
  'heart', 'star', 'bubbles', 'balloon', 'tablet', 'pause', 'gauge', 'feather',
];

// Icons people can pick for a chore. Order = order in the picker.
export const CHORE_ICONS = [
  'bed', 'bed-double', 'shirt', 'washing-machine', 'utensils', 'cooking-pot', 'soup',
  'trash-2', 'recycle', 'dog', 'cat', 'fish', 'bird', 'paw-print', 'bone', 'sprout',
  'flower-2', 'leaf', 'trees', 'shovel', 'droplets', 'spray-can', 'bath', 'shower-head',
  'toilet', 'toothbrush', 'brush', 'paintbrush', 'sparkles', 'book-open', 'book-open-check', 'pencil',
  'backpack', 'graduation-cap', 'music', 'guitar', 'piano', 'dumbbell', 'bike', 'footprints',
  'hand', 'heart', 'baby', 'car', 'mail', 'package', 'shopping-cart', 'shopping-basket',
  'coffee', 'glass-water', 'milk', 'apple', 'carrot', 'salad', 'sandwich', 'egg', 'cookie',
  'pill', 'archive', 'boxes', 'sofa', 'lamp', 'lightbulb', 'sun', 'moon', 'sunrise',
  'alarm-clock', 'tv', 'gamepad-2', 'laptop', 'phone', 'wrench', 'hammer', 'scissors',
  'key', 'door-open', 'house', 'fence', 'tree-pine', 'snowflake', 'umbrella', 'gift',
  'star', 'smile-plus', 'heart-handshake', 'list-checks',
];

// Household words for each chore icon, on top of Lucide's own search tags.
// The picker matches these against the words in a chore's title.
const KEYWORDS = {
  bed: 'bed make bedroom sleep nap pillow sheets',
  'bed-double': 'bed make bedroom sheets change',
  shirt: 'clothes laundry fold dress outfit uniform put away',
  'washing-machine': 'laundry wash washer dryer clothes load',
  utensils: 'dishes dishwasher table set clear eat dinner lunch breakfast meal silverware',
  'cooking-pot': 'cook dinner meal stove soup',
  soup: 'cook dinner lunch meal',
  'trash-2': 'trash garbage bin rubbish empty',
  recycle: 'recycling recycle bin cans bottles',
  dog: 'dog puppy feed walk pet',
  cat: 'cat kitten feed litter pet',
  fish: 'fish tank feed aquarium pet',
  bird: 'bird cage feed pet',
  'paw-print': 'pet feed walk litter',
  bone: 'dog treat feed',
  sprout: 'plants water garden seeds',
  'flower-2': 'flowers plants water garden',
  leaf: 'leaves rake yard plants',
  trees: 'yard outside garden',
  shovel: 'dig garden snow shovel yard',
  droplets: 'water plants spill',
  'spray-can': 'spray clean wipe counters windows dust',
  bath: 'bath bathtub tub wash',
  'shower-head': 'shower wash',
  toilet: 'toilet bathroom potty',
  toothbrush: 'brush teeth tooth floss dental',
  brush: 'brush hair scrub',
  paintbrush: 'paint art craft',
  sparkles: 'clean tidy shine polish',
  'book-open': 'read reading book story library',
  'book-open-check': 'homework read study reading log',
  pencil: 'homework write writing draw journal',
  backpack: 'backpack bag school pack lunch',
  'graduation-cap': 'homework study school class',
  music: 'music practice sing instrument',
  guitar: 'guitar practice music',
  piano: 'piano practice music keyboard lessons',
  dumbbell: 'exercise workout gym stretch',
  bike: 'bike ride cycle',
  footprints: 'walk steps run shoes',
  hand: 'wash hands help',
  heart: 'kind help hug love',
  baby: 'baby sibling diaper',
  car: 'car wash drive vacuum',
  mail: 'mail letters post mailbox',
  package: 'package delivery boxes',
  'shopping-cart': 'shopping groceries store',
  'shopping-basket': 'groceries unpack put away',
  coffee: 'coffee tea',
  'glass-water': 'water drink',
  milk: 'milk drink breakfast',
  apple: 'snack fruit eat healthy lunch',
  carrot: 'vegetables veggies eat cook',
  salad: 'salad vegetables veggies eat dinner',
  sandwich: 'lunch make pack sandwich',
  egg: 'breakfast chickens eggs',
  cookie: 'bake treat snack',
  pill: 'medicine vitamins pills',
  archive: 'organize sort storage',
  boxes: 'toys put away organize storage',
  sofa: 'living room tidy couch cushions',
  lamp: 'lights bedroom desk',
  lightbulb: 'lights turn off',
  sun: 'morning wake',
  moon: 'bedtime night sleep pajamas',
  sunrise: 'morning wake up',
  'alarm-clock': 'wake up alarm morning',
  tv: 'tv screen time',
  'gamepad-2': 'games video game screen time',
  laptop: 'computer homework',
  phone: 'phone charge call',
  wrench: 'fix repair',
  hammer: 'fix build repair',
  scissors: 'cut craft hair',
  key: 'lock door keys',
  'door-open': 'door shoes coat entry',
  house: 'house home chores clean',
  fence: 'yard outside',
  'tree-pine': 'yard outside',
  snowflake: 'snow shovel winter',
  umbrella: 'rain coat',
  gift: 'gift thank you note',
  star: 'star special',
  'smile-plus': 'smile kind',
  'heart-handshake': 'help share kind',
  'list-checks': 'list tasks',
};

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
// [{ name, words, tags }]. "words" are household keywords plus the icon's own name
// (strong matches); "tags" come from Lucide (weaker matches).
const lucideTags = JSON.parse(readFileSync(join(root, 'node_modules/lucide-static/tags.json'), 'utf8'));
const split = (text) => [...new Set(text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3))];
const choreIcons = CHORE_ICONS.map((name) => {
  const words = split(`${name.replace(/-\d+$/, '')} ${KEYWORDS[name] ?? ''}`);
  const tags = split((lucideTags[name] ?? []).join(' ')).filter((t) => !words.includes(t));
  return { name, words, tags };
});
writeFileSync(join(out, 'icons/chore-icons.json'), JSON.stringify(choreIcons) + '\n');
copyFileSync(join(root, 'node_modules/lucide-static/LICENSE'), join(out, 'icons/LICENSE-lucide.txt'));

const fontDir = join(root, 'node_modules/@fontsource-variable/nunito');
copyFileSync(join(fontDir, 'files/nunito-latin-wght-normal.woff2'), join(out, 'fonts/nunito-latin-wght.woff2'));
copyFileSync(join(fontDir, 'LICENSE'), join(out, 'fonts/LICENSE-nunito.txt'));

console.log(`Sprite: ${names.length} icons. Font copied.`);
