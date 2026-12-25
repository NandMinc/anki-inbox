import type { Candidate, Resolution } from './candidates.ts';
import type { Capture } from './capture.ts';

export type InboxStatus = 'incoming' | 'approved' | 'added';

/** A capture on its way through the site. The site and the PC agent exchange these. */
export interface InboxItem extends Capture {
  id: string;
  status: InboxStatus;
  /** What the PC agent found in Yomitan; null until it has looked. */
  lookup: Resolution | null;
  choice: Candidate | null;
  /** The site's own dictionary doesn't have it, so the PC looks it up. */
  leftToPc: boolean;
  /** Something the user should know, e.g. why it came back from Outgoing. */
  problem: string | null;
  /** Changes with the attached picture's content; null without one. */
  image: string | null;
  createdAt: number;
}

export interface AgentWork {
  lookup: InboxItem[];
  approved: InboxItem[];
}

export type AgentResult =
  | { kind: 'added' }
  | { kind: 'duplicate' }
  | { kind: 'returned'; problem: string; lookup?: Resolution };
