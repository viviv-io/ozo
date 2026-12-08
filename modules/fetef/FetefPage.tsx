// #/command/fetef: fetef full page, with room for the preview. The same search and state as the overlay.
import { Kbd } from 'maia-ui';
import { Fetef } from './Fetef';
import { FETEF_KEYS } from './core';

export default function FetefPage() {
  return (
    <div className="page-frame fetef-page">
      <header>
        <h1>fetef</h1>
        <p>Search everything ozo knows, act on it from the keyboard. <Kbd chord={FETEF_KEYS[0]} /> opens it over any page. Tab changes scope, → shows a result's actions, Alt+P pins, Alt+M records a macro.</p>
      </header>
      <Fetef mode="page" />
    </div>
  );
}
