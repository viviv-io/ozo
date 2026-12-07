// Records (dev build only, #/command/records): the shapes /api/records returns. Only what is here leaves the server.

/** One fact row. `value` is there only when the fact passed the secret check; otherwise `withheld` says why. */
export interface Fact { label: string; value?: string; withheld?: string; dns: boolean }
/** A secret the record names. Only its Keychain service: the value is never read. `present` is null when the
 *  Keychain could not be asked (not a Mac, or the service name is not a plain one). */
export interface SecretRef { what: string; service: string; present: boolean | null }
export interface RecordView {
  id: string; title: string; kind: string; updated: string; status: string;
  facts: Fact[]; secrets: SecretRef[]; notes: string;
  /** Things in the file that were not shown, in plain words (a value under secrets, a note cut). */
  warnings: string[];
  file: string;
}
/** A file that could not be read or did not have the record shape. Nothing of its content is served. */
export interface Problem { file: string; error: string }
export interface Records { dir: string; records: RecordView[]; problems: Problem[]; keychain: boolean }
