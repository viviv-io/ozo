// The pops module: the shared registry, the mount, and ozo's own pops registered. The shell mounts <PopsMount />
// once inside its DockDeck (import { PopsMount } from '../../modules/pops'); other modules register with `pops`.
import '../binaural/pop';
import '../dilid/pop';
import '../folof/pop';
import '../fxpops/register';
import '../gigig/pop';
import '../kekek/pop';
import '../radio/pop';

export { PopsMount } from './PopsMount';
export { POPS_DECK, foldPop, openPop, popCommands, pops, togglePop, type PopDef, type PopModule } from './registry';
