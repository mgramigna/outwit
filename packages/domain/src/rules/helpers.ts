import type { DatasetViolation } from "../validate.ts";

export function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }

  if (a > b) {
    return 1;
  }

  return 0;
}

export function formatViolationPath(filePath: string, fieldPath: string): string {
  return fieldPath === "" ? filePath : `${filePath} › ${fieldPath}`;
}

export function recordOccurrence<K>(map: Map<K, Array<string>>, key: K, path: string): void {
  const existing = map.get(key);

  if (existing === undefined) {
    map.set(key, [path]);
  } else {
    existing.push(path);
  }
}

export function collectDuplicateViolations<K>(
  occurrences: ReadonlyMap<K, ReadonlyArray<string>>,
  describe: (key: K, otherPaths: ReadonlyArray<string>) => string,
  violations: Array<DatasetViolation>,
): void {
  for (const [key, paths] of occurrences) {
    if (paths.length <= 1) {
      continue;
    }

    for (let index = 0; index < paths.length; index++) {
      const currentPath = paths[index];

      if (currentPath === undefined) {
        continue;
      }

      const otherPaths = paths.filter((_, otherIndex) => otherIndex !== index);

      violations.push({
        path: currentPath,
        message: describe(key, otherPaths),
      });
    }
  }
}

export interface ContiguousSequenceOptions<T> {
  readonly items: ReadonlyArray<T>;
  readonly getNumber: (item: T) => number;
  readonly getItemPath: (index: number) => string;
  readonly containerPath: string;
  readonly label: string;
}

export function validateContiguousSequence<T>(
  options: ContiguousSequenceOptions<T>,
  violations: Array<DatasetViolation>,
): void {
  const { items, getNumber, getItemPath, containerPath, label } = options;

  if (items.length === 0) {
    return;
  }

  const occurrences = new Map<number, Array<string>>();
  let maxNumber = 0;

  for (let index = 0; index < items.length; index++) {
    const item = items[index];

    if (item === undefined) {
      continue;
    }

    const value = getNumber(item);

    if (value > maxNumber) {
      maxNumber = value;
    }

    recordOccurrence(occurrences, value, getItemPath(index));
  }

  collectDuplicateViolations(
    occurrences,
    (value, otherPaths) => `Duplicate ${label} ${value} (also used at ${otherPaths.join(", ")})`,
    violations,
  );

  const missing: Array<number> = [];

  for (let expected = 1; expected <= maxNumber; expected++) {
    if (!occurrences.has(expected)) {
      missing.push(expected);
    }
  }

  if (missing.length > 0) {
    violations.push({
      path: containerPath,
      message: `${label}s must run 1…${maxNumber} without gaps (missing: ${missing.join(", ")})`,
    });
  }
}

export function validateContiguousRounds(
  rounds: ReadonlyArray<number>,
  containerPath: string,
  label: string,
  violations: Array<DatasetViolation>,
): void {
  if (rounds.length === 0) {
    return;
  }

  const present = new Set<number>();
  let maxRound = 0;

  for (const round of rounds) {
    present.add(round);

    if (round > maxRound) {
      maxRound = round;
    }
  }

  const missing: Array<number> = [];

  for (let expected = 1; expected <= maxRound; expected++) {
    if (!present.has(expected)) {
      missing.push(expected);
    }
  }

  if (missing.length > 0) {
    violations.push({
      path: containerPath,
      message: `${label} must run 1…${maxRound} without gaps (missing: ${missing.join(", ")})`,
    });
  }
}
