import {
  withResponse,
  type ResponseAwarePromise,
} from "clockify-sdk-ts-115/with-response";
import { AppError } from "../../domain/errors.js";

export const PAGE_SIZE = 200;
export const MAX_PAGES = 100;

export function parseLastPage(headers: Headers): boolean {
  const raw = headers.get("Last-Page");
  if (raw === null) {
    throw new AppError("UPSTREAM_FAILED");
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new AppError("UPSTREAM_FAILED");
}

export async function collectBarePages<T>(
  fetchPage: (page: number) => ResponseAwarePromise<T[]>,
  accept: (item: T) => void,
): Promise<void> {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, headers } = await withResponse(fetchPage(page));
    if (!Array.isArray(data)) throw new AppError("UPSTREAM_FAILED");
    const lastPage = parseLastPage(headers);
    for (const item of data) accept(item);
    if (lastPage) return;
    if (data.length === 0) throw new AppError("UPSTREAM_FAILED");
    if (page === MAX_PAGES) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
}
