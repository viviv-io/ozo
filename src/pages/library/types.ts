import type { ComponentType } from 'react';
export interface Sound { id: string; path: string; name: string; pool: string; source: string; kind: string; bpm: number | null; key: string; seconds: number | null; tags: string[]; status: string; added: string; note: string }
export interface ViewProps { sounds: Sound[]; rights: Record<string, string>; onTag: (t: string) => void; selected: Set<string>; onSelect: (s: Sound) => void }
/** A library view: one small module per way of looking. Add one by adding a file and listing it in views.ts. */
export interface LibraryView { id: string; label: string; View: ComponentType<ViewProps>; needsRights?: boolean }
