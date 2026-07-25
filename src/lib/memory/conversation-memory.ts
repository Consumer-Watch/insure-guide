import { createComponentLogger } from "../logger";
import { createAdminClient } from "../supabase";

const log = createComponentLogger("memory");

const LONG_TERM_MEMORY_LIMIT = 5;

export interface MemoryIdentity {
  userId?: string;
  phoneNumber?: string;
  excludeSessionId?: string;
}

export async function getLongTermMemory(identity: MemoryIdentity): Promise<string> {
  const supabase = createAdminClient();

  let query = supabase
    .from("conversation_history")
    .select("summary, created_at, session_id")
    .not("summary", "is", null)
    .order("created_at", { ascending: false })
    .limit(LONG_TERM_MEMORY_LIMIT);

  if (identity.excludeSessionId) {
    query = query.neq("session_id", identity.excludeSessionId);
  }

  if (identity.userId) {
    query = query.eq("user_id", identity.userId);
  } else if (identity.phoneNumber) {
    query = query.eq("phone_number", identity.phoneNumber);
  } else {
    return "No prior conversations on record.";
  }

  const { data, error } = await query;
  if (error) {
    log.warn("failed to load long-term memory", { error: error.message });
    return "No prior conversations on record.";
  }

  const summaries = (data ?? [])
    .map((row) => row.summary?.trim())
    .filter(Boolean);

  if (summaries.length === 0) {
    return "No prior conversations on record.";
  }

  return summaries
    .map((summary, index) => `${index + 1}. ${summary}`)
    .join("\n");
}
