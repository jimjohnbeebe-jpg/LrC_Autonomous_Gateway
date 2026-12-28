// `npm run metadata:check` (GitHub issues #352, #359): the steps are in metadata-check.ts, what it needs in photo-check.ts.

import { METADATA_CHECK } from "./metadata-check.js";
import { photoCheckMain } from "./photo-check.js";

photoCheckMain(METADATA_CHECK);
