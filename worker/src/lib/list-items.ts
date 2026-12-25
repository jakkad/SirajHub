import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { listItems } from "../db/schema";

export function appendListItem(db: Db, listId: string, itemId: string) {
  // Compute the position inside the insert so concurrent appends see the latest position.
  return db.insert(listItems).values({
    listId,
    itemId,
    position: sql`(select coalesce(max(${listItems.position}), -1) + 1
      from ${listItems} where ${eq(listItems.listId, listId)})`,
    addedAt: Date.now(),
  }).onConflictDoNothing({ target: [listItems.listId, listItems.itemId] });
}
