// The contract between the shared pipeline and a source driver.
//
// A driver reads one official source and keeps its units as Markdown files under
// <data repo>/<name>/, committing what changed: the data repo's git history is the change history.
// From those files it builds its own config of the Hugging Face dataset. The pipeline embeds the
// config's texts, uploads every config that may publish in one Hub commit, and runs every driver
// even when another one fails.

/** Where the egress Worker is, when sources are read through it. */
export interface Egress {
  /** The Worker's origin, e.g. https://egress.example.workers.dev (no trailing slash). */
  readonly base: string;
  /** The Worker's bearer token. */
  readonly token: string;
}

export interface SyncContext {
  /** The data repo's working tree, a git checkout with its full history. */
  readonly dataDir: string;
  /** The egress Worker, or undefined to read the sources directly (local runs, tests). */
  readonly egress: Egress | undefined;
  /** Today, injectable for tests. */
  readonly now: () => Date;
  /** Stop starting new work after this many milliseconds from the start of the run (Infinity: no limit). */
  readonly budgetMs: number;
  readonly log: (line: string) => void;
}

export interface SyncResult {
  /**
   * Whether this config may be rebuilt and published from the data repo after this sync. False when
   * the source could not be read at all or the driver's checks held the night back: the Hub then
   * keeps the config's previous files.
   */
  readonly publish: boolean;
  /** What makes the run fail, each a line a person can act on (a held diff goes here). Empty on a clean night. */
  readonly problems: readonly string[];
  /** How many commits the driver added to the data repo. */
  readonly commits: number;
}

export interface ExportContext {
  /** The data repo's working tree. */
  readonly dataDir: string;
  /** The folder the dataset is built in; a driver writes only under <outDir>/<name>/. */
  readonly outDir: string;
  readonly log: (line: string) => void;
}

export interface ExportResult {
  /** The config's text files, relative to outDir, e.g. ["legislatie/articles.parquet"]. */
  readonly files: readonly string[];
  /**
   * The file, relative to outDir, whose rows are embedded: it has a `text` and a `sha256` column.
   * The pipeline writes <outDir>/<name>/embeddings-bge-m3.parquet from it.
   */
  readonly texts: string;
}

export interface Driver {
  /** The config's name on the Hub and its folder in the data repo: "legislatie", "onrc". */
  readonly name: string;
  /** Reads the source and commits what changed under <dataDir>/<name>/. A source failure is a result, not a throw. */
  sync(ctx: SyncContext): Promise<SyncResult>;
  /** Builds the config's Parquet files from the data repo's files and history. */
  export(ctx: ExportContext): Promise<ExportResult>;
}
