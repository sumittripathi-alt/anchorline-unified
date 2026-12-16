// Per-viewer UI preference: which book to show. Never affects trading (§9a).
import { cookies } from "next/headers";
import { defaultBookId } from "./metrics";
import { singleBookMode } from "./env";

export async function selectedBook(searchBook?: string | string[]): Promise<"X" | "P"> {
  if (singleBookMode()) return "P"; // no Practice book exists in Single-Book mode
  const q = Array.isArray(searchBook) ? searchBook[0] : searchBook;
  if (q === "X" || q === "P") return q;
  try {
    const c = (await cookies()).get("book")?.value;
    if (c === "X" || c === "P") return c;
  } catch { /* outside a request */ }
  try { return (await defaultBookId()) as "X" | "P"; } catch { return "X"; }
}
export const bookName = (id: string) => (id === "P" ? "Pilot" : "Practice");
