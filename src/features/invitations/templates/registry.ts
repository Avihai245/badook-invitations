/**
 * Template registry — the pack templates are imported straight from `invitation-templates-pack/`
 * (read, never retyped) and validated with the §3 schemas when this module loads.
 * `npm run build` runs scripts/validate-templates.ts first, so an invalid pack fails the build.
 */
import almondDefaults from '@pack/almond-blossom/defaults.json';
import almondManifest from '@pack/almond-blossom/manifest.json';
import ataraDefaults from '@pack/atara/defaults.json';
import ataraManifest from '@pack/atara/manifest.json';
import bukharaDefaults from '@pack/bukhara/defaults.json';
import bukharaManifest from '@pack/bukhara/manifest.json';
import caesareaDefaults from '@pack/caesarea-shore/defaults.json';
import celestialDefaults from '@pack/celestial/defaults.json';
import celestialManifest from '@pack/celestial/manifest.json';
import caesareaManifest from '@pack/caesarea-shore/manifest.json';
import cloudArchDefaults from '@pack/cloud-arch/defaults.json';
import cloudArchManifest from '@pack/cloud-arch/manifest.json';
import cocoaDefaults from '@pack/cocoa-teddy/defaults.json';
import cocoaManifest from '@pack/cocoa-teddy/manifest.json';
import coquetteDefaults from '@pack/coquette-bow/defaults.json';
import coquetteManifest from '@pack/coquette-bow/manifest.json';
import decoDefaults from '@pack/deco-gatsby/defaults.json';
import decoManifest from '@pack/deco-gatsby/manifest.json';
import dinoDefaults from '@pack/dino-hatch/defaults.json';
import dinoManifest from '@pack/dino-hatch/manifest.json';
import honeyDefaults from '@pack/honey-meadow/defaults.json';
import honeyManifest from '@pack/honey-meadow/manifest.json';
import jasperDefaults from '@pack/jasper-cameo/defaults.json';
import jasperManifest from '@pack/jasper-cameo/manifest.json';
import jerusalemDefaults from '@pack/jerusalem-stone/defaults.json';
import jerusalemManifest from '@pack/jerusalem-stone/manifest.json';
import jetSetDefaults from '@pack/jet-set/defaults.json';
import jetSetManifest from '@pack/jet-set/manifest.json';
import kalanitDefaults from '@pack/kalanit/defaults.json';
import kalanitManifest from '@pack/kalanit/manifest.json';
import klafDefaults from '@pack/klaf/defaults.json';
import klafManifest from '@pack/klaf/manifest.json';
import majolicaDefaults from '@pack/majolica/defaults.json';
import majolicaManifest from '@pack/majolica/manifest.json';
import marrakechDefaults from '@pack/marrakech/defaults.json';
import marrakechManifest from '@pack/marrakech/manifest.json';
import martiniDefaults from '@pack/martini-olive/defaults.json';
import martiniManifest from '@pack/martini-olive/manifest.json';
import matchDayDefaults from '@pack/match-day/defaults.json';
import matchDayManifest from '@pack/match-day/manifest.json';
import midnightDefaults from '@pack/midnight-bloom/defaults.json';
import midnightManifest from '@pack/midnight-bloom/manifest.json';
import neonDefaults from '@pack/neon-night/defaults.json';
import neonManifest from '@pack/neon-night/manifest.json';
import nitzanDefaults from '@pack/nitzan/defaults.json';
import nitzanManifest from '@pack/nitzan/manifest.json';
import papercutDefaults from '@pack/papercut-gold/defaults.json';
import papercutManifest from '@pack/papercut-gold/manifest.json';
import ramonDefaults from '@pack/ramon-dusk/defaults.json';
import ramonManifest from '@pack/ramon-dusk/manifest.json';
import rooftopDefaults from '@pack/rooftop-dusk/defaults.json';
import rooftopManifest from '@pack/rooftop-dusk/manifest.json';
import saharDefaults from '@pack/sahar-bordeaux/defaults.json';
import saharManifest from '@pack/sahar-bordeaux/manifest.json';
import scribbleDefaults from '@pack/scribble-love/defaults.json';
import scribbleManifest from '@pack/scribble-love/manifest.json';
import whiteCityDefaults from '@pack/white-city/defaults.json';
import whiteCityManifest from '@pack/white-city/manifest.json';
// T1: little ones
import safariDefaults from '@pack/safari-pals/defaults.json';
import safariManifest from '@pack/safari-pals/manifest.json';
import digItDefaults from '@pack/dig-it/defaults.json';
import digItManifest from '@pack/dig-it/manifest.json';
import oceanDefaults from '@pack/ocean-friends/defaults.json';
import oceanManifest from '@pack/ocean-friends/manifest.json';
import rocketDefaults from '@pack/rocket-launch/defaults.json';
import rocketManifest from '@pack/rocket-launch/manifest.json';
import unicornDefaults from '@pack/unicorn-dream/defaults.json';
import unicornManifest from '@pack/unicorn-dream/manifest.json';
// T4: grown-ups & golden years
import tropicalDefaults from '@pack/tropical-tiki/defaults.json';
import tropicalManifest from '@pack/tropical-tiki/manifest.json';
import vineyardDefaults from '@pack/vineyard-harvest/defaults.json';
import vineyardManifest from '@pack/vineyard-harvest/manifest.json';
import campfireDefaults from '@pack/campfire-night/defaults.json';
import campfireManifest from '@pack/campfire-night/manifest.json';
import goldenDefaults from '@pack/golden-years/defaults.json';
import goldenManifest from '@pack/golden-years/manifest.json';
import grandmaDefaults from '@pack/grandma-garden/defaults.json';
import grandmaManifest from '@pack/grandma-garden/manifest.json';
// T3: teens & music
import pixelQuestDefaults from '@pack/pixel-quest/defaults.json';
import pixelQuestManifest from '@pack/pixel-quest/manifest.json';
import discoBallDefaults from '@pack/disco-ball/defaults.json';
import discoBallManifest from '@pack/disco-ball/manifest.json';
import balletRoseDefaults from '@pack/ballet-rose/defaults.json';
import balletRoseManifest from '@pack/ballet-rose/manifest.json';
import vinylGrooveDefaults from '@pack/vinyl-groove/defaults.json';
import vinylGrooveManifest from '@pack/vinyl-groove/manifest.json';
import retro80sDefaults from '@pack/retro-80s/defaults.json';
import retro80sManifest from '@pack/retro-80s/manifest.json';
import { TemplateDefaultsSchema, TemplateManifestSchema } from '../contracts/schemas';
import type { TemplateDefaults, TemplateManifest } from '../contracts/types';
// T2: sports & action
import hoopStarsDefaults from '@pack/hoop-stars/defaults.json';
import hoopStarsManifest from '@pack/hoop-stars/manifest.json';
import superheroDefaults from '@pack/superhero-pow/defaults.json';
import superheroManifest from '@pack/superhero-pow/manifest.json';
import circusDefaults from '@pack/circus-top/defaults.json';
import circusManifest from '@pack/circus-top/manifest.json';
import grandPrixDefaults from '@pack/grand-prix/defaults.json';
import grandPrixManifest from '@pack/grand-prix/manifest.json';
import skateDefaults from '@pack/skate-graffiti/defaults.json';
import skateManifest from '@pack/skate-graffiti/manifest.json';
// the animated designs: scroll scenes, each a film of its own
import jerusalemGoldDefaults from '@pack/jerusalem-gold/defaults.json';
import jerusalemGoldManifest from '@pack/jerusalem-gold/manifest.json';
import enchantedGardenDefaults from '@pack/enchanted-garden/defaults.json';
import enchantedGardenManifest from '@pack/enchanted-garden/manifest.json';
import parisNightsDefaults from '@pack/paris-nights/defaults.json';
import parisNightsManifest from '@pack/paris-nights/manifest.json';
import hennaLanternsDefaults from '@pack/henna-lanterns/defaults.json';
import hennaLanternsManifest from '@pack/henna-lanterns/manifest.json';
import forestLightsDefaults from '@pack/forest-lights/defaults.json';
import forestLightsManifest from '@pack/forest-lights/manifest.json';
import buzzerBeaterDefaults from '@pack/buzzer-beater/defaults.json';
import buzzerBeaterManifest from '@pack/buzzer-beater/manifest.json';
import goldenGoalDefaults from '@pack/golden-goal/defaults.json';
import goldenGoalManifest from '@pack/golden-goal/manifest.json';
import moonshotDefaults from '@pack/moonshot/defaults.json';
import moonshotManifest from '@pack/moonshot/manifest.json';
import lullabySkyDefaults from '@pack/lullaby-sky/defaults.json';
import lullabySkyManifest from '@pack/lullaby-sky/manifest.json';
import sunsetShoreDefaults from '@pack/sunset-shore/defaults.json';
import sunsetShoreManifest from '@pack/sunset-shore/manifest.json';
import galaNightDefaults from '@pack/gala-night/defaults.json';
import galaNightManifest from '@pack/gala-night/manifest.json';
import spotlightStageDefaults from '@pack/spotlight-stage/defaults.json';
import spotlightStageManifest from '@pack/spotlight-stage/manifest.json';
import firstTefillinDefaults from '@pack/first-tefillin/defaults.json';
import firstTefillinManifest from '@pack/first-tefillin/manifest.json';
import nightMissionDefaults from '@pack/night-mission/defaults.json';
import nightMissionManifest from '@pack/night-mission/manifest.json';
// the photographic flagship (unlisted until its real photos are in)
import lumiereDefaults from '@pack/lumiere/defaults.json';
import lumiereManifest from '@pack/lumiere/manifest.json';

export interface TemplateEntry {
  manifest: TemplateManifest;
  defaults: TemplateDefaults;
}

/**
 * Gallery order: the 8 originals as in design-reference/app.html, the animated scroll-scene designs,
 * then the scene templates, their event types mixed so every filter has something near the top.
 */
const PACK: readonly { manifest: unknown; defaults: unknown }[] = [
  { manifest: saharManifest, defaults: saharDefaults },
  { manifest: papercutManifest, defaults: papercutDefaults },
  { manifest: caesareaManifest, defaults: caesareaDefaults },
  { manifest: ramonManifest, defaults: ramonDefaults },
  { manifest: ataraManifest, defaults: ataraDefaults },
  { manifest: nitzanManifest, defaults: nitzanDefaults },
  { manifest: rooftopManifest, defaults: rooftopDefaults },
  { manifest: honeyManifest, defaults: honeyDefaults },
  // the scroll scene (renderer/scene): the invitation as one film
  { manifest: celestialManifest, defaults: celestialDefaults },
  // the animated designs: a film each, some with a prop that travels the whole scroll
  { manifest: jerusalemGoldManifest, defaults: jerusalemGoldDefaults },
  { manifest: enchantedGardenManifest, defaults: enchantedGardenDefaults },
  { manifest: parisNightsManifest, defaults: parisNightsDefaults },
  { manifest: hennaLanternsManifest, defaults: hennaLanternsDefaults },
  { manifest: forestLightsManifest, defaults: forestLightsDefaults },
  { manifest: buzzerBeaterManifest, defaults: buzzerBeaterDefaults },
  { manifest: goldenGoalManifest, defaults: goldenGoalDefaults },
  { manifest: moonshotManifest, defaults: moonshotDefaults },
  { manifest: lullabySkyManifest, defaults: lullabySkyDefaults },
  { manifest: sunsetShoreManifest, defaults: sunsetShoreDefaults },
  { manifest: galaNightManifest, defaults: galaNightDefaults },
  { manifest: spotlightStageManifest, defaults: spotlightStageDefaults },
  { manifest: firstTefillinManifest, defaults: firstTefillinDefaults },
  { manifest: nightMissionManifest, defaults: nightMissionDefaults },
  { manifest: midnightManifest, defaults: midnightDefaults },
  { manifest: klafManifest, defaults: klafDefaults },
  { manifest: cocoaManifest, defaults: cocoaDefaults },
  { manifest: neonManifest, defaults: neonDefaults },
  { manifest: cloudArchManifest, defaults: cloudArchDefaults },
  { manifest: marrakechManifest, defaults: marrakechDefaults },
  { manifest: dinoManifest, defaults: dinoDefaults },
  { manifest: jasperManifest, defaults: jasperDefaults },
  { manifest: matchDayManifest, defaults: matchDayDefaults },
  { manifest: almondManifest, defaults: almondDefaults },
  { manifest: decoManifest, defaults: decoDefaults },
  { manifest: coquetteManifest, defaults: coquetteDefaults },
  { manifest: kalanitManifest, defaults: kalanitDefaults },
  { manifest: jetSetManifest, defaults: jetSetDefaults },
  { manifest: scribbleManifest, defaults: scribbleDefaults },
  { manifest: jerusalemManifest, defaults: jerusalemDefaults },
  { manifest: bukharaManifest, defaults: bukharaDefaults },
  { manifest: martiniManifest, defaults: martiniDefaults },
  { manifest: majolicaManifest, defaults: majolicaDefaults },
  { manifest: whiteCityManifest, defaults: whiteCityDefaults },
  // T1: little ones
  { manifest: safariManifest, defaults: safariDefaults },
  { manifest: digItManifest, defaults: digItDefaults },
  { manifest: oceanManifest, defaults: oceanDefaults },
  { manifest: rocketManifest, defaults: rocketDefaults },
  { manifest: unicornManifest, defaults: unicornDefaults },
  // T4: grown-ups & golden years
  { manifest: tropicalManifest, defaults: tropicalDefaults },
  { manifest: vineyardManifest, defaults: vineyardDefaults },
  { manifest: campfireManifest, defaults: campfireDefaults },
  { manifest: goldenManifest, defaults: goldenDefaults },
  { manifest: grandmaManifest, defaults: grandmaDefaults },
  // T2: sports & action
  { manifest: hoopStarsManifest, defaults: hoopStarsDefaults },
  { manifest: superheroManifest, defaults: superheroDefaults },
  { manifest: circusManifest, defaults: circusDefaults },
  { manifest: grandPrixManifest, defaults: grandPrixDefaults },
  { manifest: skateManifest, defaults: skateDefaults },
  // T3: teens & music
  { manifest: pixelQuestManifest, defaults: pixelQuestDefaults },
  { manifest: discoBallManifest, defaults: discoBallDefaults },
  { manifest: balletRoseManifest, defaults: balletRoseDefaults },
  { manifest: vinylGrooveManifest, defaults: vinylGrooveDefaults },
  { manifest: retro80sManifest, defaults: retro80sDefaults },
  // the photographic flagship: unlisted (`listed: false`) — admins and /dev see it
  { manifest: lumiereManifest, defaults: lumiereDefaults },
];

function loadTemplates(): Map<string, TemplateEntry> {
  const map = new Map<string, TemplateEntry>();
  for (const raw of PACK) {
    const manifest = TemplateManifestSchema.parse(raw.manifest);
    const defaults = TemplateDefaultsSchema.parse(raw.defaults);
    if (defaults.templateId !== manifest.id) {
      throw new Error(`defaults.json templateId "${defaults.templateId}" ≠ manifest id "${manifest.id}"`);
    }
    if (map.has(manifest.id)) throw new Error(`Duplicate template id "${manifest.id}"`);
    map.set(manifest.id, { manifest, defaults });
  }
  return map;
}

export const TEMPLATES: ReadonlyMap<string, TemplateEntry> = loadTemplates();
export const TEMPLATE_IDS: readonly string[] = [...TEMPLATES.keys()];

export function getTemplate(id: string): TemplateEntry | undefined {
  return TEMPLATES.get(id);
}

export function requireTemplate(id: string): TemplateEntry {
  const entry = TEMPLATES.get(id);
  if (!entry) throw new Error(`Unknown template "${id}"`);
  return entry;
}
