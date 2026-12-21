// Loaded before the unit tests (package.json): they check the French texts,
// as the bench does, whatever the language of the machine running them.
import { setLang } from '../../extension/lib/i18n.js';

setLang('fr');
