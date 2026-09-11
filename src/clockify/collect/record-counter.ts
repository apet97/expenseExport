import { AppError } from "../../domain/errors.js";

const MAX_RECORDS = 20_000;

export interface RecordCounter {
  readonly total: number;
  increment(): void;
}

export function createRecordCounter(): RecordCounter {
  let total = 0;
  return {
    get total() {
      return total;
    },
    increment() {
      total += 1;
      if (total > MAX_RECORDS) throw new AppError("DATA_LIMIT_EXCEEDED");
    },
  };
}
