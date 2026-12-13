// The acts the legislatie driver follows besides the codes. The codes come from the legislatie
// server's own list (its CODES, read from the parser build); the acts below are followed with the
// same format and the same consolidation history, each in legislatie/<key>/ of the data repo.

export interface Act {
  /** The folder under legislatie/ and the `code` column of the dataset, e.g. "legea-265-2022". */
  readonly key: string;
  /** The act's short name, used in commit messages and the index, e.g. "Legea registrului comerțului". */
  readonly name: string;
  /** The act's own reference, e.g. "Legea nr. 265/2022". */
  readonly act: string;
  /** The portal's document id of the act's newest consolidation (its page lists the others). */
  readonly docId: number;
}

export const LAWS: readonly Act[] = [
  { key: "legea-265-2022", name: "Legea registrului comerțului", act: "Legea nr. 265/2022", docId: 257835 },
  { key: "legea-31-1990", name: "Legea societăților", act: "Legea nr. 31/1990", docId: 798 },
  { key: "legea-196-2018", name: "Legea asociațiilor de proprietari", act: "Legea nr. 196/2018", docId: 203233 },
  { key: "oug-44-2008", name: "OUG privind PFA, întreprinderile individuale și familiale", act: "OUG nr. 44/2008", docId: 91808 },
  // The methodological norms of Legea nr. 265/2022 (art. 137 has the Minister of Justice issue them) are
  // not on the portal as an act of their own (searched 2026-12-13): nothing to list until they are.
];
