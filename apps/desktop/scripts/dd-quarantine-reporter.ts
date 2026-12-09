import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FullConfig, Reporter, TestCase } from "@playwright/test/reporter";

export const QUARANTINE_REPORT_FILENAME = "dd-quarantine.json";

type QuarantinedSpec = {
  file: string;
  line: number;
  title: string;
};

function quarantinedSpec(rootDir: string, test: TestCase): QuarantinedSpec {
  return {
    file: path.relative(rootDir, test.location.file),
    line: test.location.line,
    title: test.title,
  };
}

export default class DatadogQuarantineReporter implements Reporter {
  readonly #outputDir: string;
  #rootDir = "";
  readonly #specs: QuarantinedSpec[] = [];

  constructor(options: { outputDir?: string } = {}) {
    this.#outputDir = options.outputDir ?? process.cwd();
  }

  onBegin(config: FullConfig) {
    this.#rootDir = config.rootDir;
  }

  onTestEnd(test: TestCase) {
    const tags = test as {
      _ddIsAttemptToFix?: boolean;
      _ddIsQuarantined?: boolean;
    };
    if (tags._ddIsQuarantined === true && tags._ddIsAttemptToFix !== true) {
      this.#specs.push(quarantinedSpec(this.#rootDir, test));
    }
  }

  onEnd() {
    mkdirSync(this.#outputDir, { recursive: true });
    writeFileSync(
      path.join(this.#outputDir, QUARANTINE_REPORT_FILENAME),
      `${JSON.stringify({ quarantinedSpecs: this.#specs }, null, 2)}\n`
    );
  }
}
