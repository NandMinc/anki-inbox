/**
 * One captured word. Every source (iPhone Shortcut, clipboard watcher, text hooker, ...) produces
 * this shape and nothing downstream may depend on which source it came from.
 */
export interface Capture {
  /** The word as it appeared, possibly inflected. */
  text: string;
  /** The sentence it appeared in, if known. */
  sentence?: string;
  source: CaptureSource;
}

export interface CaptureSource {
  /** Open-ended on purpose: 'cli', 'ios-shortcut', 'text-hook', ... */
  kind: string;
  /** Page, video, book or game title. */
  title?: string;
  url?: string;
}
