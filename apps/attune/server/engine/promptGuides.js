// How each video model family wants its prompt written. Used by the director's "optimise prompts for model X".
// Sources (Nov 2026): BytePlus / Volcengine Seedance 2.x prompt guide and reference syntax (@Image1 …),
// Alibaba Model Studio Wan prompt guide (Wan 2.7 / 3.0: "Image 1" in media order, "Generate single shot."),
// MiniMax H3 (V2 API: camera intent in plain language; the bracketed [Pan left] commands belong to the older Hailuo V1 models).
// An admin can override the guide per model (models.prompt_guide), so new vendors need no code change.
const GUIDES = {
  seedance: {
    label: 'Seedance (ByteDance)',
    ref: (i, kind) => (kind === 'video' ? `@Video${i}` : `@Image${i}`),
    guide: `Target model: ByteDance Seedance 2.x (reference-to-video, native audio).
- Formula: Subject -> Action -> Environment -> Camera -> Style -> Constraints. The first 20-30 words carry the most weight: open with who and what happens.
- Name reference images with their tags (@Image1, @Image2 ...) exactly as listed in REFERENCES, e.g. "@Image1 (Lin Wan) walks into @Image3 (ballroom)". Keep face, hair and costume of each referenced character.
- Describe motion second by second in plain present tense; one clear camera instruction per shot using film terms (dolly in, push in, truck left, arc shot, crane up, handheld follow, locked-off).
- Seedance generates sound: write spoken lines in quotes with the speaker, plus ambience and SFX.
- Concrete lighting and lens words (soft key light, rim light, 35mm, shallow depth of field). No on-screen text or subtitles.
- 60-160 words, English.`,
  },
  minimax: {
    label: 'MiniMax H3 / Hailuo',
    ref: (i, kind) => (kind === 'video' ? `reference video ${i}` : `reference image ${i}`),
    guide: `Target model: MiniMax H3 (Hailuo 3, V2 API, native audio).
- Structure: opening frame -> action beats in order -> camera -> sound layers (dialogue / ambience / music) -> what must stay consistent.
- Express camera moves in plain language ("the camera slowly pushes in", "fixed camera"); do NOT use bracket commands like [Pan left] (those are for older Hailuo V1 models).
- Refer to people by name and appearance; mention "same face, hairstyle and outfit as the reference" for each character.
- Strong physical detail: body mechanics, micro-expressions, contact between objects. One main action per shot.
- Dialogue in quotes with the speaker; keep it speakable in the shot length.
- 50-130 words, English.`,
  },
  wan: {
    label: 'Wan (Alibaba)',
    ref: (i, kind) => (kind === 'video' ? `Video ${i}` : `Image ${i}`),
    guide: `Target model: Alibaba Wan 2.7 / Wan 3.0 (Model Studio).
- Formula: Subject (+ description) + Scene (+ description) + Motion + Aesthetic control (lighting, shot size, camera angle, camera movement) + Stylisation + Sound.
- Refer to references as "Image 1", "Image 2" (capital letter, space, number) in the order listed in REFERENCES; images and videos are counted separately.
- Camera wording: "camera pushes in", "camera moves left", "fixed camera". For one continuous take end with "Generate single shot."
- Sound: describe voice lines (speaker + quoted line), sound effects and background music and how they change.
- Chinese or English both work; write English unless the dialogue is Chinese (keep dialogue in its original language).
- 60-150 words.`,
  },
  generic: {
    label: 'Generic',
    ref: (i, kind) => (kind === 'video' ? `reference video ${i}` : `reference image ${i}`),
    guide: `Target model: a general reference-to-video model.
- Subject and look, action step by step, setting, lighting and colour, shot size, camera angle and movement, style.
- Keep characters consistent with their reference images. No on-screen text.
- 50-120 words, English.`,
  },
};
const STYLES = Object.keys(GUIDES);
const guideOf = (vm) => (String(vm?.prompt_guide || '').trim() || (GUIDES[vm?.prompt_style] || GUIDES.generic).guide);
const refTag = (vm, i, kind) => (GUIDES[vm?.prompt_style] || GUIDES.generic).ref(i, kind);

module.exports = { GUIDES, STYLES, guideOf, refTag };
