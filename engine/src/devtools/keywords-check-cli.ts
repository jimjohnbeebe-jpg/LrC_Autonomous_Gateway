// `npm run keywords:check` (GitHub issue #376): the steps are in keywords-check.ts, what it needs in photo-check.ts.

import { KEYWORDS_CHECK } from "./keywords-check.js";
import { photoCheckMain } from "./photo-check.js";

photoCheckMain(KEYWORDS_CHECK);
