// ozo's Create page (route /create): "A whole new way of creating music." The Create view inside the shell.
import { useState } from 'react';
import { CaptureMount } from '../capture/Mount';
import { CreateView } from './CreateView';

export default function CreatePage() {
  const [player, setPlayer] = useState<{ analyser: AnalyserNode | null } | null>(null);
  return <><CreateView onPlayer={setPlayer} /><CaptureMount tool="create" name="Create" nodes={() => player?.analyser} /></>;
}
