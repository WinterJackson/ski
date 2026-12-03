import * as adEffects from '../../src/content/adEffects';
import * as detector from '../../src/content/detector';
import * as observer from '../../src/content/observer';
import * as hotkey from '../../src/content/hotkey';
import * as idlePrompt from '../../src/content/idlePrompt';
import * as channel from '../../src/content/channel';
import * as settings from '../../src/shared/settings';

(window as unknown as Record<string, unknown>).__skiE2E = {
  adEffects,
  detector,
  observer,
  hotkey,
  idlePrompt,
  channel,
  settings,
};

