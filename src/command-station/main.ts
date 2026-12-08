// starfield's entry (command.html; made by viviv, the app was first called viviv command station): the Command center on its own, without ozo's rail, Holo or audio.
// The same module ozo shows at #/command (src/pages/command/Root.tsx), mounted here; nothing is copied. The Mac,
// iPhone and iPad apps (viviv-io/starfield, app/) open this page.
import '../../modules/legacy/storage'; // old codename names still work (retired 6 Dec 2026)
import 'maia-ui/styles.css';
import '../app.css';
import { mountCommandStation } from './mount';

mountCommandStation(document.getElementById('root')!);
