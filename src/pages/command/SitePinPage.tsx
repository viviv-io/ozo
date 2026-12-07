// #/command/pin: the Site PIN card on its own page. fetef's "Site PIN: show / copy" and "Reset site PIN" open it, so the
// card is never behind the Command center's fold. The card does the work (reveal, copy, reset behind its confirm).
import { Page } from '../../ui/bits';
import SitePinCard from './SitePinCard';

export default function SitePinPage() {
  return <Page title="Site PIN" line="The one PIN for the private sites. It shows only when you ask, and hides again after 30 seconds."><SitePinCard /></Page>;
}
