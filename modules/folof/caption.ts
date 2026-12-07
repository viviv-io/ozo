// Caption words for folof's caption layer (voxel.ts): pure, so the runner, the page and the tests share it.

/** Fill {date} and {time} in caption words (a live caption reads the clock; renders pass their own words). */
export function fillCaption(text: string, now: Date = new Date()): string {
  if (!text.includes('{')) return text;
  const date = now.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  const time = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return text.replaceAll('{date}', date).replaceAll('{time}', time);
}

/** The caption's three lines from a text node's words (title, big line, sub line); missing lines are empty. */
export function captionLines(text: string): [string, string, string] {
  const [a = '', b = '', c = ''] = text.split('\n');
  return [a, b, c];
}
