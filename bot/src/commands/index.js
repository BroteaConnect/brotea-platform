import status from './status.js';
import feature from './feature.js';
import idea from './idea.js';
import editfeature from './editfeature.js';
import reject from './reject.js';
import retry from './retry.js';
import help from './help.js';

// Command registry. To add a command, create a module exporting
// { command, description, handler } and list it here — the Telegram menu
// (setMyCommands) and /help are generated from this list.
export const commands = [status, feature, idea, editfeature, reject, retry, help];
