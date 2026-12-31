/** What the server draws for an overlay, made with the server's own code, so a picture cannot drift from it. */
import { compareSvg, lineSvg, stintSvg } from '../../../server/src/entities/overlays/charts/svg.js';
import {
  SAMPLE_LINES,
  SAMPLE_NAMES,
  SAMPLE_ROWS,
  SAMPLE_STINTS,
} from '../../../server/src/entities/overlays/charts/sample.js';
import { createEnvironment } from '../../../server/src/entities/overlays/environment.js';
import { errorPage } from '../../../server/src/entities/overlays/error-page.js';
import { sampleContext } from '../../../server/src/entities/overlays/sample.js';

export { compareSvg, lineSvg, stintSvg, SAMPLE_LINES, SAMPLE_NAMES, SAMPLE_ROWS, SAMPLE_STINTS };
export { createEnvironment, errorPage, sampleContext };
