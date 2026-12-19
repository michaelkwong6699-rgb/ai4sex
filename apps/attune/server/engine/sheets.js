// Prompt builder for the actor assistant (character / pet reference sheets) and the set assistant (3D cutaway set sheets).
// Every element is optional; the user ticks what the sheet should contain. Prompts are English (image models follow
// English layout instructions best); on-sheet captions use the language the user picks.
const EXPR = ['neutral', 'gentle smile', 'laughing', 'serious', 'thinking', 'doubtful', 'angry', 'sad', 'surprised', 'in pain', 'determined', 'contempt'];
const PET_EXPR = ['calm', 'happy', 'curious', 'alert', 'sleepy', 'playful', 'sad', 'defensive', 'surprised', 'begging', 'yawning', 'tongue out'];
const POSES = ['standing front', 'standing side', 'standing back', 'hands in pockets', 'arms crossed', 'sitting', 'walking', 'turning to look back'];
const PET_POSES = ['sitting', 'lying down', 'standing', 'running', 'jumping', 'rolling over', 'stretching', 'sleeping curled up'];
const SCENES = ['office', 'bar at night', 'rainy night street', 'underground car park', 'home with soft daylight', 'old alley', 'rooftop at dusk', 'café by a window'];
const clampN = (n, lo, hi, d) => Math.max(lo, Math.min(hi, Number(n) || d));

// [key, prompt fragment(count) ] — order = order of panels on the sheet
const ELEMENTS = {
  person: [
    ['views', () => 'three-view turnaround: full body front, side and back views side by side, neutral standing pose, plain light-grey studio background'],
    ['expressions', (n) => `expression sheet: ${n} head-and-shoulders close-ups of the same face — ${EXPR.slice(0, n).join(', ')}`],
    ['face', () => 'facial feature detail crops: eyes, nose, lips and ears'],
    ['skin', () => 'macro skin texture crops showing natural pores, fine vellus hair, freckles and moles — no beauty filter, no airbrushing'],
    ['hands', () => 'hand detail: both hands, palm and back, natural nails'],
    ['feet', () => 'feet and footwear detail from the front and the side'],
    ['hair', () => 'hairstyle detail from front, side and back, including hair accessories'],
    ['outfit', () => 'costume breakdown: circular detail crops of each key garment, accessory and prop'],
    ['wardrobe', (n) => `wardrobe: ${n} alternative full-body outfits worn by the same person (e.g. business, casual, sportswear, home wear)`],
    ['poses', (n) => `body and movement reference: ${n} full-body poses — ${POSES.slice(0, n).join(', ')}`],
    ['scenes', (n) => `scene tests: ${n} small cinematic frames of the same person in different places and light — ${SCENES.slice(0, n).join(', ')}`],
    ['marks', () => 'identity marks: callouts with thin arrows pointing to distinctive features (moles, scars, eyebrow shape, jawline)'],
    ['props', () => 'signature props the character carries, shown as small object crops'],
    ['profile', () => 'profile panel: name, age, height, occupation and personality keywords as a tidy info table'],
  ],
  pet: [
    ['views', () => 'three-view turnaround: full body front, side and back, plain light studio background'],
    ['expressions', (n) => `expression sheet: ${n} head close-ups — ${PET_EXPR.slice(0, n).join(', ')}`],
    ['face', () => 'detail crops of the eyes, nose and ears'],
    ['fur', () => 'macro fur texture and colour pattern crops (back, belly, tail)'],
    ['paws', () => 'paw and claw detail, top and pads'],
    ['size', () => 'size and proportion chart next to a simple human silhouette with height and length marks'],
    ['collar', () => 'collar, tag and accessories detail'],
    ['poses', (n) => `pose reference: ${n} full-body poses — ${PET_POSES.slice(0, n).join(', ')}`],
    ['scenes', (n) => `scene tests: ${n} small frames of the same animal in different places and light`],
    ['profile', () => 'profile panel: name, breed, age, weight and personality keywords'],
  ],
  set: [
    ['cutaway', () => 'hero image: large 3D isometric cutaway of the whole space with the roof removed, warm practical lighting, every zone labelled with its name and area in m², overall dimension lines along two sides'],
    ['plan', () => 'top-down floor plan with walls, doors, windows, furniture and dimension lines in metres'],
    ['section', () => 'section A-A: a long cross-section showing ceiling height and window height with dimension marks'],
    ['elevations', () => 'elevations: left, rear and right elevation views in a row'],
    ['angles', (n) => `${n} numbered camera-angle frames for filming (photoreal interior views from typical shooting positions)`],
    ['zones', () => 'zone list with the area of each zone in m²'],
    ['params', () => 'parameter panel: total area, building dimensions, ceiling height, window height and width'],
    ['materials', () => 'material and colour palette swatches with names'],
    ['elements', () => 'key design elements and soft furnishings as small labelled crops'],
    ['lighting', () => 'lighting study: the same view in daylight and at night side by side'],
    ['furniture', () => 'furniture and props list with small icons'],
  ],
};
const COUNTED = { expressions: [6, 12, 6], wardrobe: [2, 6, 4], poses: [4, 8, 8], scenes: [4, 8, 8], angles: [2, 6, 4] };
const SUBS = { actor: ['person', 'pet'], set: ['interior', 'commercial', 'outdoor'] };
const STYLES = {
  photoreal: 'photorealistic, real camera photography, natural skin and material textures, cinematic colour grade',
  cg: 'high-end semi-realistic CG render, cinematic lighting',
  anime: 'clean anime / manga illustration style, consistent line art and cel shading',
  toon3d: 'stylised 3D animated-film character style, soft global illumination',
  guofeng: 'Chinese ink-and-colour illustration style (guofeng), elegant brushwork',
  arch: 'architectural visualisation render, physically based materials, soft global illumination, crisp linework for plans',
};
const LANGS = { zh: 'Simplified Chinese', en: 'English', ms: 'Malay', id: 'Indonesian', vi: 'Vietnamese', th: 'Thai', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French' };
const SIZES = { portrait: ['1536x2048', '3:4'], landscape: ['2304x1536', '3:2'] };

const clean = (s, n = 400) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

// returns { prompt, size, aspect_ratio } for one sheet
function build(o) {
  const kind = o.kind === 'set' ? 'set' : 'actor';
  const sub = SUBS[kind].includes(o.sub) ? o.sub : SUBS[kind][0];
  const group = kind === 'set' ? 'set' : sub === 'pet' ? 'pet' : 'person';
  const chosen = new Set(Array.isArray(o.elements) ? o.elements : []);
  const counts = o.counts || {};
  const panels = ELEMENTS[group].filter(([k]) => chosen.has(k)).map(([k, f]) => { const c = COUNTED[k]; return f(c ? clampN(counts[k], c[0], c[1], c[2]) : 0); });
  const orient = o.orientation === 'landscape' || (o.orientation !== 'portrait' && kind === 'set') ? 'landscape' : 'portrait';
  const [size, aspect] = SIZES[orient];
  const style = STYLES[o.style] || (kind === 'set' ? STYLES.arch : STYLES.photoreal);
  const lang = o.text_lang === 'none' ? null : LANGS[o.text_lang] || 'English';
  const a = o.attrs || {};
  const refs = Number(o.refs) || 0;
  const lines = [];
  if (kind === 'actor') {
    const who = group === 'pet'
      ? [clean(a.name, 40), clean(a.breed, 60), a.age && `${clean(a.age, 10)} old`, clean(a.weight, 20)].filter(Boolean).join(', ')
      : [clean(a.name, 40), clean(a.gender, 20), a.age && `${clean(a.age, 10)} years old`, a.height && `${clean(a.height, 20)} tall`, clean(a.occupation, 60)].filter(Boolean).join(', ');
    lines.push(`Create ONE high-resolution ${group === 'pet' ? 'animal' : 'character'} reference sheet (a character bible page for AI film and short-drama production). Its purpose is to keep this ${group === 'pet' ? 'animal' : 'character'} looking exactly the same in every later shot.`);
    if (who) lines.push(`Subject: ${who}.`);
    if (clean(o.description)) lines.push(`Description: ${clean(o.description, 1200)}`);
    if (refs) lines.push(`Identity reference: the ${refs > 1 ? `${refs} attached images show` : 'attached image shows'} this exact ${group === 'pet' ? 'animal' : 'person'}. Keep the same ${group === 'pet' ? 'breed, markings, fur colour, eye colour and body shape' : 'face, facial proportions, skin tone, hairstyle and body type'} in every panel.`);
    const age = parseInt(a.age, 10);
    if (group === 'person' && age && age < 18) lines.push('The character is a minor: age-appropriate, fully clothed everyday outfits only; no swimwear, underwear or revealing clothing.');
    lines.push(`Layout: a clean, well-organised ${orient} presentation board with thin dividers. A large hero portrait of the ${group === 'pet' ? 'animal' : 'character'}${panels.length ? ', then these panels:' : '.'}`);
  } else {
    const what = [clean(a.name, 60), { interior: 'interior space', commercial: 'commercial space (shop / café / showroom)', outdoor: 'outdoor location' }[sub],
      a.area && `total area ${clean(a.area, 20)} m²`, a.dims && `footprint ${clean(a.dims, 40)}`, a.ceiling && `ceiling height ${clean(a.ceiling, 20)}`, clean(a.style, 80) && `style: ${clean(a.style, 80)}`].filter(Boolean).join(', ');
    lines.push('Create ONE high-resolution set design sheet for a fixed film / short-drama location. Its purpose is to keep this space identical in every shot filmed there.');
    if (what) lines.push(`Location: ${what}.`);
    if (clean(o.description)) lines.push(`Description: ${clean(o.description, 1200)}`);
    if (refs) lines.push(`Reference: the ${refs > 1 ? `${refs} attached images show` : 'attached image shows'} the intended space or style. Keep its layout, materials, colours and key furniture.`);
    lines.push(`Layout: a ${orient} presentation board on a dark charcoal background with gold accents and thin dividers${panels.length ? ', containing:' : ', with one large 3D isometric cutaway of the space.'}`);
  }
  panels.forEach((x, i) => lines.push(`${i + 1}. ${x}`));
  lines.push(kind === 'set'
    ? 'All views must describe the SAME space: identical walls, window positions, furniture placement and materials across the cutaway, plan, sections and camera views.'
    : `Every panel shows the SAME ${group === 'pet' ? 'animal' : 'person'} with identical ${group === 'pet' ? 'markings' : 'face'}, consistent lighting and colours.`);
  lines.push(`Style: ${style}.`);
  lines.push(lang ? `Text: a title at the top${kind === 'actor' && a.name ? ` reading "${clean(a.name, 40)}"` : ''} and short captions under each panel in ${lang}; keep text small, sharp and correctly spelled.` : 'Text: no text, captions or labels anywhere.');
  lines.push('Avoid: watermarks, logos, brand names, distorted hands, extra fingers, mismatched faces between panels, cluttered layout.');
  return { prompt: lines.join('\n').slice(0, 3900), size, aspect_ratio: aspect, resolution: '2k' };
}
const elementKeys = (group) => ELEMENTS[group].map(([k]) => k);
module.exports = { build, ELEMENTS, COUNTED, SUBS, STYLES, LANGS, elementKeys };
